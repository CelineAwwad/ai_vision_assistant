"""Local transcription of short microphone recordings."""
from io import BytesIO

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


def transcribe_recording(audio: bytes, language: str) -> dict:
    samples = decode_recording(audio)
    if not samples.any():
        return {"text": "", "language": None}
    available = available_memory_bytes()
    if available is not None and available < 1536 * 1024**2:
        raise MemoryError("Insufficient available RAM for transcription.")
    from faster_whisper import WhisperModel

    # Release the model at the end of the request before the vision pipeline runs.
    try:
        model = WhisperModel("small", device="cpu", compute_type="int8",
                             cpu_threads=4, local_files_only=True)
        segments, info = model.transcribe(
            samples, language=None if language == "auto" else language,
            beam_size=3, vad_filter=True, condition_on_previous_text=False,
        )
        transcript = " ".join(segment.text.strip() for segment in segments
                              if getattr(segment, "avg_logprob", 0) >= -1.0
                              and getattr(segment, "no_speech_prob", 0) < 0.6).strip()
        if language == "auto" and (info.language not in {"en", "ar"} or
                                    getattr(info, "language_probability", 1) < 0.55):
            transcript = ""
    except RuntimeError as exc:
        message = str(exc).lower()
        if "failed to allocate memory" in message or "out of memory" in message:
            raise MemoryError("Insufficient available RAM for transcription.") from exc
        raise
    return {"text": transcript, "language": info.language if transcript else None}
