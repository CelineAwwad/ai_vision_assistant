"""Offline Arabic FastPitch + Vocos speech; no implicit downloads in requests."""
from io import BytesIO
from pathlib import Path
import wave
import numpy as np


def synthesize_arabic(text: str, rate: float) -> bytes:
    import tts_arabic
    from tts_arabic.urls import files_dict
    root = Path(tts_arabic.__file__).parent
    for name in ("fastpitch", "vocos44", "shakkelha"):
        if not (root / files_dict[name]["file"]).is_file():
            raise FileNotFoundError("Run scripts/setup_arabic_speech.py before using Arabic speech.")
    samples = tts_arabic.tts(text, speaker=2, pace=rate, model_id="fastpitch",
                             vocoder_id="vocos44", vowelizer="shakkelha", cuda=None)
    pcm = (np.clip(np.asarray(samples).reshape(-1), -1, 1) * 32767).astype("<i2")
    if not pcm.size:
        raise ValueError("Arabic model returned empty audio")
    output = BytesIO()
    with wave.open(output, "wb") as wav:
        wav.setnchannels(1)
        wav.setsampwidth(2)
        wav.setframerate(44100)
        wav.writeframes(pcm.tobytes())
    return output.getvalue()
