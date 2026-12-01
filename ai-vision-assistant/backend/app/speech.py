"""Offline neural speech, with one resident voice to bound memory use."""
from functools import lru_cache
from io import BytesIO
from pathlib import Path
from threading import Lock
import wave

from fastapi import APIRouter, HTTPException, Response
from pydantic import BaseModel, Field

router = APIRouter()
_lock = Lock()
_voice = None
_language = None


class SpeechRequest(BaseModel):
    text: str = Field(min_length=1, max_length=4000)
    language: str = "en"
    rate: float = Field(default=1, ge=.5, le=1.3)


def synthesize(text: str, language: str, rate: float) -> bytes:
    global _voice, _language

    with _lock:
        if language == "ar":
            # Release the English voice before loading the independent Arabic engine.
            _voice = None
            _language = None
            from app.arabic_speech import synthesize_arabic
            return synthesize_arabic(text, rate)
        from piper import PiperVoice, SynthesisConfig
        if _language != language:
            _voice = None
            _language = None
            name = "en_US-lessac-high"
            path = Path(__file__).resolve().parents[1] / "models" / (name + ".onnx")
            _voice = PiperVoice.load(str(path), use_cuda=False)
            _language = language
        output = BytesIO()
        with wave.open(output, "wb") as wav:
            _voice.synthesize_wav(text, wav, syn_config=SynthesisConfig(length_scale=1 / rate))
        return output.getvalue()


@lru_cache(maxsize=24)
def cached_short_speech(text: str, language: str, rate: float) -> bytes:
    return synthesize(text, language, rate)


@router.post("/speech")
def speech(request: SpeechRequest):
    if request.language not in {"en", "en-US", "ar"} or not request.text.strip():
        raise HTTPException(400, "Enter text and choose English or Arabic.")
    try:
        render = cached_short_speech if len(request.text.strip()) <= 180 else synthesize
        audio = render(request.text.strip(), "ar" if request.language == "ar" else "en", request.rate)
    except Exception as exc:
        raise HTTPException(503, "Local voice unavailable. Install requirements-speech.txt and run scripts/setup_live_models.py and scripts/setup_arabic_speech.py.") from exc
    return Response(audio, media_type="audio/wav", headers={"Cache-Control": "no-store"})
