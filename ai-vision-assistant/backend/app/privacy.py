"""Blur detected faces before images are relayed, analyzed or stored."""
from functools import lru_cache
from pathlib import Path
from threading import Lock

import cv2
import numpy as np

_lock = Lock()


class PrivacyUnavailable(RuntimeError):
    pass


@lru_cache(maxsize=1)
def detector():
    root = Path(__file__).resolve().parents[1] / "models"
    model = root / "face_detection_yunet_2026may.onnx"
    if not model.is_file():
        raise PrivacyUnavailable("YuNet model missing. Run python scripts/setup_face_privacy.py.")
    # OpenCV on Windows may fail to open an ONNX file in a Unicode path.
    weights = np.frombuffer(model.read_bytes(), dtype=np.uint8)
    return cv2.FaceDetectorYN.create("onnx", weights, np.empty(0, np.uint8), (320, 320), 0.65, 0.3, 500)


def blur_faces(data: bytes) -> bytes:
    try:
        return _blur(data)
    except (AttributeError, cv2.error, OSError, RuntimeError, ValueError) as exc:
        raise PrivacyUnavailable("Face privacy processing failed.") from exc


def _blur(data: bytes) -> bytes:
    image = cv2.imdecode(np.frombuffer(data, np.uint8), cv2.IMREAD_COLOR)
    if image is None:
        raise ValueError("Cannot decode image for face privacy.")
    height, width = image.shape[:2]
    scale = min(1.0, 960 / max(height, width))
    small = cv2.resize(image, (round(width * scale), round(height * scale))) if scale < 1 else image
    with _lock:
        model = detector()
        model.setInputSize((small.shape[1], small.shape[0]))
        _, faces = model.detect(small)
    for face in faces if faces is not None else ():
        x, y, w, h = face[:4] / scale
        left, top = max(0, int(x - w * .2)), max(0, int(y - h * .25))
        right, bottom = min(width, int(x + w * 1.2)), min(height, int(y + h * 1.25))
        if right <= left or bottom <= top:
            continue
        crop = image[top:bottom, left:right]
        # Strong blur across an expanded face box, including the hairline and edges.
        image[top:bottom, left:right] = cv2.GaussianBlur(crop, (0, 0), max(w, h) * .18)
    extension = ".png" if data.startswith(b"\x89PNG") else ".jpg"
    ok, encoded = cv2.imencode(extension, image, [cv2.IMWRITE_JPEG_QUALITY, 80])
    if not ok:
        raise RuntimeError("Could not encode the blurred image.")
    return encoded.tobytes()
