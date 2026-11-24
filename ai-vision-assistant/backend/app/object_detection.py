
from functools import lru_cache

import cv2
import numpy as np


@lru_cache(maxsize=1)
def get_detection_model():
    """Load the pretrained YOLO model only once."""
    from ultralytics import YOLO

    return YOLO("yolo11n.pt")


def detect_objects(image_bytes: bytes) -> list[dict]:
    """Detect objects in a JPEG or PNG image."""

    image_array = np.frombuffer(image_bytes, dtype=np.uint8)
    image = cv2.imdecode(image_array, cv2.IMREAD_COLOR)

    if image is None:
        raise ValueError("Invalid image data")

    model = get_detection_model()

    # Run object detection on the CPU
    results = model.predict(
        source=image,
        device="cpu",
        conf=0.25,
        verbose=False
    )

    detected = []

    for result in results:
        for box in result.boxes:
            class_id = int(box.cls[0])

            detected.append({
                "label": result.names[class_id],
                "confidence": round(float(box.conf[0]), 3),
                "box": [
                    round(float(value), 1)
                    for value in box.xyxy[0].tolist()
                ]
            })

    return detected
