from types import SimpleNamespace
from unittest.mock import patch, MagicMock
import numpy as np
import pytest
from app.transcription import supported_language, transcribe_recording, InvalidAudio


def test_arabic_remains_available_when_an_unrelated_language_ranks_first():
    assert supported_language([("ro", .71), ("ar", .025), ("en", .022)]) == "ar"
    assert supported_language([("en", .8), ("ar", .05)]) == "en"
    with pytest.raises(InvalidAudio):
        supported_language([])


@pytest.mark.parametrize("requested,selected", [("auto", "ar"), ("auto", "en"), ("ar", "ar"), ("en", "en")])
def test_transcription_uses_supported_language_and_does_not_translate(requested, selected):
    model = MagicMock()
    other = "en" if selected == "ar" else "ar"
    model.detect_language.return_value = ("ro", .7, [("ro", .7), (selected, .2), (other, .1)])
    model.transcribe.return_value = (iter([SimpleNamespace(text="question")]), SimpleNamespace(language=selected))
    with patch("app.transcription.decode_recording", return_value=np.ones(16000)), \
         patch("app.transcription.available_memory_bytes", return_value=None), \
         patch.dict("sys.modules", {"faster_whisper": SimpleNamespace(WhisperModel=MagicMock(return_value=model))}):
        assert transcribe_recording(b"audio", requested) == {"text": "question", "language": selected}
    assert model.transcribe.call_args.kwargs["language"] == selected
    assert model.transcribe.call_args.kwargs["task"] == "transcribe"
    assert model.detect_language.call_count == (1 if requested == "auto" else 0)
