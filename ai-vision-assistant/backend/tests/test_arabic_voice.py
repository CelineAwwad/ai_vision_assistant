from unittest.mock import patch
from app.speech import synthesize


def test_arabic_uses_new_engine_instead_of_kareem():
    with patch("app.arabic_speech.synthesize_arabic", return_value=b"new audio") as voice:
        assert synthesize("مرحباً", "ar", 0.9) == b"new audio"
        voice.assert_called_once_with("مرحباً", 0.9)
