"""Real OpenCV quality checks with mocked inference (no weights/downloads)."""
import json
from unittest.mock import patch

import cv2
import numpy as np
import pytest

from app.pipeline import process_image


def encode(image):
    ok, data = cv2.imencode('.png', image)
    assert ok
    return data.tobytes()


@pytest.fixture
def clear_frame():
    rng = np.random.default_rng(42)
    return encode(rng.integers(80, 180, (128, 128), dtype=np.uint8))


@pytest.fixture
def inference():
    with patch('app.pipeline.detect_objects') as detector, patch('app.pipeline.extract_text') as ocr:
        detector.return_value = [{'label': 'chair', 'confidence': .9, 'box': [1., 2., 30., 40.]}]
        ocr.return_value = [{'text': 'مكتبة Library 204', 'confidence': .8,
                             'box': [[1,2],[30,2],[30,10],[1,10]]}]
        yield detector, ocr


def test_success_combines_existing_stages_and_keeps_original_bytes(clear_frame, inference):
    detector, ocr = inference
    result = process_image(clear_frame)
    assert result['status'] == 'processed'
    assert result['quality']['should_process'] is True
    assert result['quality']['brightness_status'] == 'acceptable'
    assert result['objects'] == detector.return_value
    assert result['text'] == ocr.return_value
    assert result['errors'] == []
    detector.assert_called_once_with(clear_frame)
    ocr.assert_called_once_with(clear_frame)
    assert json.loads(json.dumps(result)) == result


@pytest.mark.parametrize('kind,reason', [('blur', 'blurry'), ('dark','too_dark'), ('bright','too_bright')])
def test_unsuitable_frames_skip_both_models(kind, reason, inference):
    detector, ocr = inference
    if kind == 'blur':
        rng = np.random.default_rng(42)
        image = cv2.GaussianBlur(rng.integers(80,180,(128,128),dtype=np.uint8),(15,15),5)
    else:
        image = np.full((128,128), 15 if kind == 'dark' else 245, np.uint8)
    result = process_image(encode(image))
    assert result['status'] == 'skipped'
    assert reason in result['quality']['reasons']
    assert result['objects'] == result['text'] == result['errors'] == []
    detector.assert_not_called()
    ocr.assert_not_called()


def test_duplicate_skips_models(clear_frame, inference):
    result = process_image(clear_frame, previous_frame=clear_frame)
    assert result['status'] == 'skipped'
    assert result['quality']['reasons'] == ['duplicate']
    for mock in inference:
        mock.assert_not_called()


def test_different_previous_frame_can_process(clear_frame, inference):
    previous = np.zeros((128,128),np.uint8)
    previous[:, :64] = 255
    result = process_image(clear_frame, previous_frame=encode(previous), duplicate_difference=0)
    assert result['status'] == 'processed'
    assert result['quality']['is_duplicate'] is False


@pytest.mark.parametrize('payload', [b'', b'not an image', b'\x89PNG\r\n\x1a\n'])
def test_invalid_frame_returns_structured_quality_error(payload, inference):
    result = process_image(payload)
    assert result['status'] == 'error'
    assert result['quality'] is None
    assert result['errors'][0]['stage'] == 'quality'
    assert result['objects'] == result['text'] == []
    for mock in inference:
        mock.assert_not_called()


@pytest.mark.parametrize('previous', [b'', b'invalid'])
def test_invalid_previous_frame_is_reported(clear_frame, previous, inference):
    result = process_image(clear_frame, previous_frame=previous)
    assert result['status'] == 'error'
    assert result['errors'][0]['stage'] == 'quality'
    for mock in inference:
        mock.assert_not_called()


def test_thresholds_are_forwarded_to_existing_filter(clear_frame, inference):
    with patch('app.pipeline.evaluate_frame', return_value={'should_process': False, 'reasons':['blurry']}) as quality:
        result = process_image(clear_frame, previous_frame=clear_frame, blur_threshold=250,
                               min_brightness=60, max_brightness=200, duplicate_difference=3)
    quality.assert_called_once_with(clear_frame, previous_frame=clear_frame, blur_threshold=250,
                                    min_brightness=60, max_brightness=200, duplicate_difference=3)
    assert result['status'] == 'skipped'


@pytest.mark.parametrize('kwargs', [dict(blur_threshold=-1), dict(min_brightness=230,max_brightness=220),
                                    dict(min_brightness=-1), dict(max_brightness=256),
                                    dict(duplicate_difference=-1), dict(duplicate_difference=129)])
def test_invalid_configuration_raises_before_inference(clear_frame, inference, kwargs):
    with pytest.raises(ValueError):
        process_image(clear_frame, **kwargs)
    for mock in inference:
        mock.assert_not_called()


@pytest.mark.parametrize('stage', ['detection','ocr'])
def test_one_model_failure_keeps_other_results(clear_frame, inference, stage):
    detector, ocr = inference
    failed, succeeded, key = (detector, ocr, 'text') if stage == 'detection' else (ocr, detector, 'objects')
    failed.side_effect = RuntimeError('model unavailable')
    result = process_image(clear_frame)
    assert result['status'] == 'partial'
    assert result[key] == succeeded.return_value
    assert result['quality']['should_process'] is True
    assert result['errors'] == [{'stage':stage,'type':'RuntimeError','message':'model unavailable'}]
    detector.assert_called_once_with(clear_frame)
    ocr.assert_called_once_with(clear_frame)


def test_both_model_failures_are_reported(clear_frame, inference):
    for mock in inference:
        mock.side_effect = RuntimeError('unavailable')
    result = process_image(clear_frame)
    assert result['status'] == 'error'
    assert [e['stage'] for e in result['errors']] == ['detection','ocr']
    assert result['objects'] == result['text'] == []


def test_empty_detections_are_successful_processing(clear_frame, inference):
    for mock in inference:
        mock.return_value = []
    result = process_image(clear_frame)
    assert result['status'] == 'processed'
    assert result['errors'] == []


def test_frame_history_is_not_shared_between_calls(clear_frame, inference):
    assert process_image(clear_frame, previous_frame=clear_frame)['status'] == 'skipped'
    assert process_image(clear_frame)['status'] == 'processed'

def test_sharp_dark_frame_runs_inference_without_inventing_ocr():
    import cv2
    import numpy as np
    from unittest.mock import patch

    frame = np.tile(np.array([16, 50], dtype=np.uint8), (96, 48))
    ok, raw = cv2.imencode(".png", frame)
    assert ok
    image = raw.tobytes()
    with patch("app.pipeline.detect_objects", return_value=[]), \
            patch("app.pipeline.extract_text", return_value=[]) as ocr, \
            patch("app.pipeline.is_enabled", return_value=False):
        result = process_image(image)
    assert result["status"] == "processed"
    assert result["quality"]["enhanced"] == "gamma"
    assert result["quality"]["brightness"] >= 40
    assert ocr.call_args.args[0] != image
    assert result["text"] == []
