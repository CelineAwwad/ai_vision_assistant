
from io import BytesIO
from unittest.mock import patch

import pytest
from PIL import Image

from app.ocr import extract_text


def create_test_image():
    image = Image.new("RGB", (100, 60), "white")
    buffer = BytesIO()
    image.save(buffer, format="PNG")
    return buffer.getvalue()


def test_ocr_extracts_text():
    image_bytes = create_test_image()

    # Simulate a successful OCR model response
    fake_results = [
        (
            [[0, 0], [80, 0], [80, 30], [0, 30]],
            "ROOM 204",
            0.95
        )
    ]

    with patch("app.ocr.get_ocr_reader") as mock_reader:
        mock_reader.return_value.readtext.return_value = fake_results

        result = extract_text(image_bytes)

    assert len(result) == 1
    assert result[0]["text"] == "ROOM 204"
    assert result[0]["confidence"] == 0.95
    assert len(result[0]["box"]) == 4


def test_ocr_no_text_detected():
    image_bytes = create_test_image()

    with patch("app.ocr.get_ocr_reader") as mock_reader:
        mock_reader.return_value.readtext.return_value = []

        result = extract_text(image_bytes)

    assert result == []


def test_ocr_rejects_invalid_image():
    with pytest.raises(ValueError, match="Invalid image data"):
        extract_text(b"not an image")


def test_ocr_handles_arabic_text():
    image_bytes = create_test_image()

    fake_results = [
        (
            [[0, 0], [90, 0], [90, 30], [0, 30]],
            "مكتبة المدرسة",
            0.88
        )
    ]

    with patch("app.ocr.get_ocr_reader") as mock_reader:
        mock_reader.return_value.readtext.return_value = fake_results

        result = extract_text(image_bytes)

    assert result[0]["text"] == "مكتبة المدرسة"
    assert result[0]["confidence"] == 0.88
