import wave
from io import BytesIO
from unittest.mock import patch

import pytest
from fastapi.testclient import TestClient

from app.main import _inference_lock, app
from app.pipeline import process_image
from app.transcription import InvalidAudio

client = TestClient(app)


@pytest.mark.parametrize(
    ("audio", "media", "language", "expected"),
    [
        (b"", "audio/webm", "en", 400),
        (b"audio", "text/plain", "en", 415),
        (b"audio", "audio/mp4", "fr", 400),
        (b"audio", "audio/ogg", "ar", 422),
    ],
)
def test_invalid_recordings(audio, media, language, expected):
    with patch("app.main.transcribe_recording", side_effect=InvalidAudio("Bad audio")):
        response = client.post("/transcribe", files={"file": ("clip", audio, media)},
                               data={"language": language})
    assert response.status_code == expected


def test_audio_language_and_transcript():
    result = {"text": "ما لون الباب؟", "language": "ar"}
    with patch("app.main.transcribe_recording", return_value=result) as transcribe:
        response = client.post("/transcribe", files={"file": ("clip", b"audio", "audio/mp4")},
                               data={"language": "ar"})
    assert response.json() == result
    transcribe.assert_called_once_with(b"audio", "ar")


def test_digital_silence_requires_no_model():
    pytest.importorskip("av")
    clip = BytesIO()
    with wave.open(clip, "wb") as audio:
        audio.setparams((1, 2, 16000, 0, "NONE", "not compressed"))
        audio.writeframes(bytes(32000))
    response = client.post("/transcribe", files={"file": ("silence.wav", clip.getvalue(), "audio/wav")})
    assert response.status_code == 200
    assert response.json() == {"text": "", "language": None}


def test_transcription_memory_error():
    with patch("app.main.transcribe_recording", side_effect=MemoryError):
        response = client.post("/transcribe", files={"file": ("clip", b"audio", "audio/webm")})
    assert response.status_code == 503
    assert "RAM" in response.json()["detail"]


def test_transcription_rejects_requests_during_vision_inference():
    with _inference_lock, patch("app.main.transcribe_recording") as transcribe:
        response = client.post("/transcribe", files={"file": ("clip", b"audio", "audio/webm")})
    assert response.status_code == 503
    assert "busy" in response.json()["detail"]
    transcribe.assert_not_called()


def test_whisper_allocator_error_is_reported_as_low_memory():
    from types import SimpleNamespace
    from unittest.mock import Mock
    import numpy as np

    fixture = SimpleNamespace(WhisperModel=Mock(side_effect=RuntimeError(
        "mkl_malloc: failed to allocate memory")))
    with (
        patch.dict("sys.modules", {"faster_whisper": fixture}),
        patch("app.transcription.decode_recording", return_value=np.ones(100)),
        patch("app.transcription.available_memory_bytes", return_value=None),
    ):
        response = client.post("/transcribe", files={"file": ("clip", b"audio", "audio/mp4")})
    assert response.status_code == 503
    assert "RAM" in response.json()["detail"]


def test_question_uses_original_image_with_available_evidence(monkeypatch):
    monkeypatch.setenv("VLM_ENABLED", "true")
    detected = [{"label": "chair", "box": [1, 2, 3, 4]}]
    with (
        patch("app.pipeline.evaluate_frame", return_value={"should_process": True}),
        patch("app.pipeline.detect_objects", return_value=detected),
        patch("app.pipeline.extract_text", side_effect=RuntimeError),
        patch("app.pipeline.describe_scene", return_value="A chair.") as ask,
    ):
        result = process_image(b"original", question="What is beside the door?")
    ask.assert_called_once_with(b"original", objects=detected, text=[],
                                question="What is beside the door?", language="en")
    assert result["status"] == "partial"
    assert result["answer"] == result["tts_text"] == "A chair."
    assert result["scene_description"] is None


def test_question_answer_does_not_create_history():
    from PIL import Image

    image = BytesIO()
    Image.new("RGB", (32, 32)).save(image, format="PNG")
    result = {"status": "processed", "answer": "Blue.", "tts_text": "Blue."}
    with (
        patch("app.main.process_image", return_value=result) as pipeline,
        patch("app.main.save_observation") as save,
    ):
        response = client.post("/frames", files={"file": ("image.png", image.getvalue(), "image/png")},
                               data={"question": "What color is the door?", "language": "en"})
    pipeline.assert_called_once_with(image.getvalue(), question="What color is the door?", language="en")
    save.assert_not_called()
    assert response.json()["storage_status"] == "not_saved"
    assert response.json()["tts_text"] == "Blue."

def test_multilingual_auto_detection_rejects_uncertain_speech(monkeypatch):
    import sys
    from types import SimpleNamespace
    from unittest.mock import Mock
    import numpy as np
    from app import transcription

    monkeypatch.setattr(transcription, "decode_recording", lambda _: np.ones(12))
    monkeypatch.setattr(transcription, "available_memory_bytes", lambda: None)
    model = Mock()
    monkeypatch.setitem(sys.modules, "faster_whisper", SimpleNamespace(WhisperModel=Mock(return_value=model)))
    for language, sentence, confidence, expected in (
        ("en", "What is in front of me?", .95, "en"),
        ("ar", "شو في قدامي؟", .9, "ar"),
        ("en", "Uncertain", .2, None),
        ("fr", "Bonjour", .99, None),
    ):
        model.transcribe.return_value = ([SimpleNamespace(text=sentence, avg_logprob=-.2, no_speech_prob=.1)],
                                         SimpleNamespace(language=language, language_probability=confidence))
        result = transcription.transcribe_recording(b"audio", "auto")
        assert model.transcribe.call_args.kwargs["language"] is None
        assert result == {"text": sentence if expected else "", "language": expected}
