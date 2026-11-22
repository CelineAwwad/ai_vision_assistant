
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


@pytest.mark.parametrize("payload", [b"", b"not an image", b"\x89PNG\r\n\x1a\n"])
def test_invalid_image_does_not_load_model(payload):
    with patch("app.ocr.get_ocr_reader") as reader:
        with pytest.raises(ValueError, match="Invalid image data"):
            extract_text(payload)
        reader.assert_not_called()


def test_unknown_preprocessing_does_not_load_model():
    with patch("app.ocr.get_ocr_reader") as reader:
        with pytest.raises(ValueError, match="Unsupported OCR preprocessing"):
            extract_text(create_test_image(), preprocessing="unknown")
        reader.assert_not_called()


def test_otsu_preserves_dimensions_and_produces_binary_pixels():
    import numpy as np

    pixels = np.tile(np.arange(256, dtype=np.uint8), (60, 1))
    buffer = BytesIO()
    Image.fromarray(pixels).save(buffer, format="PNG")
    with patch("app.ocr.get_ocr_reader") as reader:
        reader.return_value.readtext.return_value = []
        extract_text(buffer.getvalue(), preprocessing="otsu")
        image = reader.return_value.readtext.call_args.args[0]
    assert image.shape == (60, 256)
    assert set(np.unique(image)) == {0, 255}


def test_default_preserves_original_color_image():
    import cv2
    import numpy as np

    payload = create_test_image()
    with patch("app.ocr.get_ocr_reader") as reader:
        reader.return_value.readtext.return_value = []
        extract_text(payload)
        actual = reader.return_value.readtext.call_args.args[0]
    expected = cv2.imdecode(np.frombuffer(payload, np.uint8), cv2.IMREAD_COLOR)
    np.testing.assert_array_equal(actual, expected)


def test_numpy_results_are_json_serializable_with_original_coordinates():
    import json
    import numpy as np

    box = np.array([[1, 2], [80, 2], [80, 30], [1, 30]], dtype=np.int32)
    with patch("app.ocr.get_ocr_reader") as reader:
        reader.return_value.readtext.return_value = [(box, "مكتبة المدرسة", np.float32(0.87654))]
        result = extract_text(create_test_image(), preprocessing="otsu")
    assert json.loads(json.dumps(result))[0]["box"] == box.tolist()
    assert result[0]["confidence"] == 0.877
