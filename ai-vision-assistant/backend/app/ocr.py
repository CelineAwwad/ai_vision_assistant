
from functools import lru_cache

import cv2
import easyocr
import numpy as np


@lru_cache(maxsize=1)
def get_ocr_reader():
    """Load English and Arabic OCR models only once."""
    return easyocr.Reader(["en", "ar"], gpu=False)


def extract_text(image_bytes: bytes) -> list[dict]:
    """Extract text, confidence scores and bounding boxes."""

    # Convert encoded image bytes into an array
    image_array = np.frombuffer(image_bytes, dtype=np.uint8)

    # Decode JPEG/PNG bytes into actual image pixels
    image = cv2.imdecode(image_array, cv2.IMREAD_COLOR)

    if image is None:
        raise ValueError("Invalid image data")

    # Load the model and recognize text
    reader = get_ocr_reader()
    results = reader.readtext(image, detail=1)

    extracted = []

    for box, text, confidence in results:
        extracted.append({
            "text": text,
            "confidence": round(float(confidence), 3),
            "box": box
        })

    return extracted
