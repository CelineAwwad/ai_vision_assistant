from unittest.mock import patch
from app import speech


def test_repeated_short_warning_reuses_audio_but_language_and_rate_are_separate():
    speech.cached_short_speech.cache_clear()
    try:
        with patch.object(speech, "synthesize", return_value=b"audio") as render:
            for _ in range(2):
                assert speech.cached_short_speech("Possible obstacle ahead.", "en", 1.0) == b"audio"
            assert render.call_count == 1
            speech.cached_short_speech("Possible obstacle ahead.", "ar", 1.0)
            speech.cached_short_speech("Possible obstacle ahead.", "en", 0.9)
            assert render.call_count == 3
    finally:
        speech.cached_short_speech.cache_clear()
