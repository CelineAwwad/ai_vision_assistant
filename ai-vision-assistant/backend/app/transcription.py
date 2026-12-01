"""Local transcription of short microphone recordings."""
from io import BytesIO
import os

import numpy as np

from app.scene_description import available_memory_bytes


class InvalidAudio(ValueError):
    pass


def decode_recording(audio: bytes) -> np.ndarray:
    import av

    chunks = []
    samples = 0
    try:
        with av.open(BytesIO(audio)) as container:
            if not container.streams.audio:
                raise InvalidAudio("The recording contains no audio track.")
            resampler = av.AudioResampler(format="s16", layout="mono", rate=16000)

            def append(frames):
                nonlocal samples
                for frame in frames:
                    samples += frame.samples
                    if samples > 30 * 16000:
                        raise InvalidAudio("Recordings must be at most 30 seconds.")
                    chunks.append(frame.to_ndarray().ravel())

            for frame in container.decode(audio=0):
                append(resampler.resample(frame))
            append(resampler.resample(None))
    except (av.error.FFmpegError, ValueError) as exc:
        if isinstance(exc, InvalidAudio):
            raise
        raise InvalidAudio("The recording is damaged or uses an unsupported audio format.") from exc
    if not chunks:
        raise InvalidAudio("The recording is empty.")
    return np.concatenate(chunks).astype(np.float32) / 32768


def supported_language(probabilities) -> str:
    """Choose between the languages this assistant supports, not all Whisper languages."""
    supported = [(lang, probability) for lang, probability in probabilities
                 if lang in {"ar", "en"} and probability > 0]
    if not supported:
        raise InvalidAudio("Could not identify English or Arabic speech. Please repeat a longer question.")
    return max(supported, key=lambda candidate: candidate[1])[0]


def transcribe_recording(audio: bytes, language: str) -> dict:
    samples = decode_recording(audio)
    if not samples.any():
        return {"text": "", "language": None}
    available = available_memory_bytes()
    if available is not None and available < 1536 * 1024**2:
        raise MemoryError("Insufficient available RAM for transcription.")
    from faster_whisper import WhisperModel

    # Release the model at the end of the request before the vision pipeline runs.
    model = WhisperModel(os.getenv("WHISPER_MODEL", "small"), device="cpu", compute_type="int8",
                         cpu_threads=4, local_files_only=True)
    chosen_language = language
    if language == "auto":
        # Short Arabic utterances can rank below unrelated languages. Restrict the
        # choice to Arabic and English while retaining automatic switching.
        _, _, probabilities = model.detect_language(audio=samples, vad_filter=True)
        chosen_language = supported_language(probabilities)
    segments, info = model.transcribe(
        samples, language=chosen_language, task="transcribe",
        beam_size=5, temperature=0, vad_filter=True, condition_on_previous_text=False,
    )
    transcript = " ".join(segment.text.strip() for segment in segments).strip()
    return {"text": transcript, "language": chosen_language if transcript else None}
