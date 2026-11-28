"""Offline neural speech, with one resident voice to bound memory use."""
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
    from piper import PiperVoice, SynthesisConfig

    with _lock:
        if _language != language:
            _voice = None
            _language = None
            name = "ar_JO-kareem-medium" if language == "ar" else "en_US-lessac-high"
            path = Path(__file__).resolve().parents[1] / "models" / (name + ".onnx")
            _voice = PiperVoice.load(str(path), use_cuda=False)
            _language = language
        output = BytesIO()
        with wave.open(output, "wb") as wav:
            _voice.synthesize_wav(text, wav, syn_config=SynthesisConfig(length_scale=1 / rate))
        return output.getvalue()


@router.post("/speech")
def speech(request: SpeechRequest):
    if request.language not in {"en", "en-US", "ar"} or not request.text.strip():
        raise HTTPException(400, "Enter text and choose English or Arabic.")
    try:
        audio = synthesize(request.text.strip(), "ar" if request.language == "ar" else "en", request.rate)
    except Exception as exc:
        raise HTTPException(503, "Local voice unavailable. Install requirements-speech.txt and run scripts/setup_live_models.py.") from exc
    return Response(audio, media_type="audio/wav", headers={"Cache-Control": "no-store"})
