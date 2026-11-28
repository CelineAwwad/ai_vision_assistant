from io import BytesIO
from unittest.mock import Mock
import asyncio

import cv2
import numpy as np
import pytest
from fastapi.testclient import TestClient
from PIL import Image

from app import privacy, live, hazards
from app.main import app


def picture():
    image = np.random.default_rng(5).integers(0, 256, (100, 100, 3), dtype=np.uint8)
    return cv2.imencode('.png', image)[1].tobytes()


def test_face_region_blurred_and_background_preserved(monkeypatch):
    detector = Mock()
    detector.detect.return_value = (None, np.array([[30, 30, 30, 30]], dtype=np.float32))
    monkeypatch.setattr(privacy, 'detector', lambda: detector)
    original = picture()
    result = privacy.blur_faces(original)
    before = cv2.imdecode(np.frombuffer(original, np.uint8), cv2.IMREAD_COLOR)
    after = cv2.imdecode(np.frombuffer(result, np.uint8), cv2.IMREAD_COLOR)
    assert np.array_equal(before[:10], after[:10])
    assert after[30:60, 30:60].var() < before[30:60, 30:60].var() / 10


def test_privacy_failure_drops_frame_and_storage(monkeypatch):
    def fail(_):
        raise RuntimeError('missing model')
    save = Mock()
    monkeypatch.setattr(live, 'blur_faces', fail)
    monkeypatch.setattr(live.live_storage, 'save_frame', save)
    encoded = BytesIO()
    Image.new('RGB', (48, 32), 'red').save(encoded, format='JPEG')
    with TestClient(app) as client, client.websocket_connect('/live/publish?detect=false') as phone:
        code = phone.receive_json()['code']
        phone.send_bytes(encoded.getvalue())
        assert phone.receive_json()['privacy_status'] == 'unavailable'
        assert live.sessions[code].frame == b''
        assert client.post('/live/' + code + '/snapshot').status_code == 409
    save.assert_not_called()


def test_upload_privacy_failure_prevents_inference(monkeypatch):
    import app.main as main
    process = Mock()
    monkeypatch.setattr(main, 'process_image', process)
    monkeypatch.setattr(main, 'blur_faces', Mock(side_effect=RuntimeError('missing model')))
    response = TestClient(app).post('/frames', files={'file': ('frame.png', picture(), 'image/png')})
    assert response.status_code == 503
    process.assert_not_called()


def test_warning_cancellation_releases_model_slot(monkeypatch):
    monkeypatch.setattr(hazards, 'is_enabled', lambda: True)
    started = None
    class Client:
        def __init__(self, **_): pass
        async def __aenter__(self): return self
        async def __aexit__(self, *_): pass
        async def post(self, *_, **__):
            started.set()
            await asyncio.Event().wait()
    monkeypatch.setattr(hazards.httpx, 'AsyncClient', Client)
    async def scenario():
        nonlocal started
        started = asyncio.Event()
        job = asyncio.create_task(hazards.inspect_hazards(b'image'))
        await started.wait()
        job.cancel()
        with pytest.raises(asyncio.CancelledError): await job
        assert hazards._slot.acquire(blocking=False)
        hazards._slot.release()
    asyncio.run(scenario())
