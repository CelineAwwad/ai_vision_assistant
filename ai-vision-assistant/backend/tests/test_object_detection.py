
from io import BytesIO
from unittest.mock import MagicMock, patch

import numpy as np
import pytest
from PIL import Image

from app.object_detection import detect_objects


def create_test_image():
    image = Image.new("RGB", (100, 100), "white")
    buffer = BytesIO()
    image.save(buffer, format="PNG")
    return buffer.getvalue()


def test_detect_objects_success():
    image_bytes = create_test_image()

    # Simulate YOLO detecting one chair
    fake_box = MagicMock()
    fake_box.cls = [0]
    fake_box.conf = [0.92]
    fake_box.xyxy = [np.array([10, 20, 80, 90])]

    fake_result = MagicMock()
    fake_result.boxes = [fake_box]
    fake_result.names = {0: "chair"}

    with patch("app.object_detection.get_detection_model") as mock_model:
        mock_model.return_value.predict.return_value = [fake_result]
        result = detect_objects(image_bytes)

    assert len(result) == 1
    assert result[0]["label"] == "chair"
    assert result[0]["confidence"] == 0.92
    assert result[0]["box"] == [10.0, 20.0, 80.0, 90.0]


def test_detect_objects_empty():
    image_bytes = create_test_image()

    fake_result = MagicMock()
    fake_result.boxes = []

    with patch("app.object_detection.get_detection_model") as mock_model:
        mock_model.return_value.predict.return_value = [fake_result]
        result = detect_objects(image_bytes)

    assert result == []


def test_detect_objects_invalid_image():
    with pytest.raises(ValueError, match="Invalid image data"):
        detect_objects(b"invalid image")
