from datetime import datetime, timezone
import json
from unittest.mock import MagicMock, patch

import cv2
from fastapi.testclient import TestClient
import numpy as np
import pytest
from sqlalchemy.exc import OperationalError

from app.main import app
from app.database import save_observation

client = TestClient(app)


def frame(value=None):
    image = (np.random.default_rng(42).integers(80,180,(128,128),dtype=np.uint8)
             if value is None else np.full((128,128),value,np.uint8))
    return cv2.imencode('.png',image)[1].tobytes()


@pytest.fixture
def inference():
    with patch('app.pipeline.detect_objects') as objects, patch('app.pipeline.extract_text') as ocr, patch('app.main.generate_embedding', return_value=[0.1] * 384):
        objects.return_value = [{'label':'chair','confidence':.9,'box':[1,2,30,40]}]
        ocr.return_value = [{'text':'مكتبة Library','confidence':.9,
                             'box':[[1,2],[30,2],[30,10],[1,10]]}]
        yield objects, ocr


@pytest.fixture
def database():
    """Mock the existing engine boundary; no alternative database/schema."""
    rows=[]
    engine=MagicMock()
    connection=MagicMock()
    engine.begin.return_value.__enter__.return_value=connection
    engine.connect.return_value.__enter__.return_value=connection
    def execute(statement, params=None):
        result=MagicMock()
        if 'INSERT INTO observations' in str(statement):
            row={'id':len(rows)+1,'observed_at':datetime(2026,11,15,tzinfo=timezone.utc),
                 'description':params['description'],
                 'objects_detected':json.loads(params['objects_detected'])}
            rows.append(row)
            result.mappings.return_value.one.return_value=row
        elif 'INSERT INTO frames' in str(statement):
            result.scalar_one.return_value = 42
        else:
            result.mappings.return_value=sorted(rows,key=lambda r:r['id'],reverse=True)[:50]
        return result
    connection.execute.side_effect=execute
    with patch('app.database.engine',engine), patch('app.main.engine',engine):
        yield rows, engine, connection


def upload(payload, filename='frame.png', media='image/png'):
    return client.post('/frames',files={'file':(filename,payload,media)})


def test_upload_pipeline_insert_and_existing_retrieval(database,inference):
    rows, engine, connection=database
    response=upload(frame())
    assert response.status_code==200
    data=response.json()
    assert {k:data[k] for k in ['filename','format','width','height']}=={
        'filename':'frame.png','format':'PNG','width':128,'height':128}
    assert data['status']=='processed' and data['storage_status']=='saved'
    assert data['id'] == 42
    assert data['objects_detected'] == data['objects']
    inserts = [call for call in connection.execute.call_args_list if 'INSERT INTO frames' in str(call.args[0])]
    assert len(inserts) == 1
    params = inserts[0].args[1]
    assert params['ocr_text'] == 'مكتبة Library'
    assert len(json.loads(params['embedding'])) == 384
    assert data['quality']['should_process'] is True
    assert data['objects']==inference[0].return_value
    assert data['text']==inference[1].return_value
    assert data['observation']['description']=='مكتبة Library'
    assert data['observation']['observed_at']
    assert data['observation']['objects_detected']==data['objects']
    engine.begin.assert_called_once()
    observed=client.get('/observations')
    assert observed.status_code==200
    assert observed.json()==[data['observation']]
    assert len(rows)==1


@pytest.mark.parametrize('value,reason',[(15,'too_dark'),(245,'too_bright'),(128,'blurry')])
def test_rejected_upload_keeps_metadata_without_inference_or_insert(database,inference,value,reason):
    response=upload(frame(value))
    assert response.status_code==200
    data=response.json()
    assert data['status']=='skipped' and data['storage_status']=='not_saved'
    assert reason in data['quality']['reasons']
    assert data['observation'] is None
    assert data['objects']==data['text']==[]
    assert database[0]==[]
    database[1].begin.assert_not_called()
    for model in inference:model.assert_not_called()


@pytest.mark.parametrize('stage',['detection','ocr','both'])
def test_inference_failures_never_insert_observation(database,inference,stage):
    if stage in ['detection','both']:inference[0].side_effect=RuntimeError('model unavailable')
    if stage in ['ocr','both']:inference[1].side_effect=RuntimeError('model unavailable')
    data=upload(frame()).json()
    assert data['status']==('error' if stage=='both' else 'partial')
    assert data['storage_status']=='not_saved' and data['observation'] is None
    assert data['errors']
    database[1].begin.assert_not_called()


@pytest.mark.parametrize('payload,media,code',[(b'','image/png',400),
    (b'invalid','image/png',400),(b'notes','text/plain',400),
    (b'0'*(10*1024*1024+1),'image/png',413)])
def test_upload_validation_precedes_pipeline_and_storage(payload,media,code):
    with patch('app.main.process_image') as pipeline, patch('app.main.save_processed_frame') as save:
        assert upload(payload,media=media).status_code==code
        pipeline.assert_not_called()
        save.assert_not_called()


def test_database_failure_is_explicit_and_does_not_leak_sql(inference):
    with patch('app.main.save_processed_frame',side_effect=OperationalError('secret sql',{},RuntimeError('secret detail'))):
        response=upload(frame())
    assert response.status_code==503
    data=response.json()
    assert data['status']=='processed' and data['storage_status']=='error'
    assert data['observation'] is None
    assert data['errors'][-1]['stage']=='storage'
    assert 'secret' not in response.text


def test_no_text_or_objects_is_valid_success(database,inference):
    for model in inference:model.return_value=[]
    data=upload(frame()).json()
    assert data['status']=='processed' and data['storage_status']=='saved'
    assert data['observation']['description']=='No text recognized.'
    assert data['observation']['objects_detected']==[]


def test_insert_uses_parameters_jsonb_and_existing_columns(database):
    objects=[{'label':'chair','confidence':.9,'box':[1,2,3,4]}]
    description="مكتبة ' quoted"
    saved=save_observation(description,objects)
    statement,params=database[2].execute.call_args.args
    assert 'CAST(:objects_detected AS JSONB)' in str(statement)
    assert 'RETURNING id, observed_at, description, objects_detected' in str(statement)
    assert description not in str(statement)
    assert params['description']==description
    assert json.loads(params['objects_detected'])==objects
    assert saved['description']==description


def test_insert_failure_exits_transaction_with_exception():
    engine=MagicMock()
    connection=engine.begin.return_value.__enter__.return_value
    connection.execute.side_effect=OperationalError('INSERT',{},RuntimeError('failed'))
    with patch('app.database.engine',engine),pytest.raises(OperationalError):
        save_observation('text',[])
    assert engine.begin.return_value.__exit__.call_args.args[0] is OperationalError


def test_generated_description_retains_separate_ocr_and_tts(database,inference,monkeypatch):
    monkeypatch.setenv('VLM_ENABLED','true')
    with patch('app.pipeline.describe_scene',return_value='A chair is visible beside a sign.'):
        data=upload(frame()).json()
    assert data['storage_status']=='saved'
    assert data['scene_description']==data['tts_text']=='A chair is visible beside a sign.'
    assert data['text']==inference[1].return_value
    assert data['observation']['description']=='A chair is visible beside a sign.\n\nRecognized text:\nمكتبة Library'
    assert client.get('/observations').json()==[data['observation']]


def test_vlm_error_still_saves_existing_successful_observation(database,inference,monkeypatch):
    monkeypatch.setenv('VLM_ENABLED','true')
    with patch('app.pipeline.describe_scene',side_effect=RuntimeError('offline')):
        data=upload(frame()).json()
    assert data['storage_status']=='saved' and data['scene_status']=='error'
    assert data['observation']['description']=='مكتبة Library'
    assert data['scene_description'] is None and data['tts_text'] is None
