
from io import BytesIO

import cv2
import numpy as np
from PIL import Image

from app.image_processing import calculate_blur_score, is_blurry


def test_blurry_image_has_lower_score():
    # Create an image containing lots of visible detail
    rng = np.random.default_rng(42)
    sharp = rng.integers(
        0, 256, size=(256, 256), dtype=np.uint8
    )

    # Create a blurred version of the exact same image
    blurry = cv2.GaussianBlur(sharp, (15, 15), 5)

    # Convert both images to PNG bytes
    _, sharp_encoded = cv2.imencode(".png", sharp)
    _, blurry_encoded = cv2.imencode(".png", blurry)

    sharp_bytes = sharp_encoded.tobytes()
    blurry_bytes = blurry_encoded.tobytes()

    # Calculate sharpness scores
    sharp_score = calculate_blur_score(sharp_bytes)
    blurry_score = calculate_blur_score(blurry_bytes)

    print(f"\nSharp image score: {sharp_score:.2f}")
    print(f"Blurry image score: {blurry_score:.2f}")

    # A blurred image should score lower
    assert sharp_score > blurry_score


def test_invalid_image_data():
    # Invalid bytes should be rejected
    try:
        calculate_blur_score(b"not an image")
        assert False, "Expected ValueError"
    except ValueError:
        pass


from app.image_processing import is_duplicate


def create_test_image(image):
    """Convert an OpenCV image into PNG bytes."""
    success, encoded = cv2.imencode(".png", image)
    assert success
    return encoded.tobytes()


def test_identical_frames():
    rng = np.random.default_rng(42)
    image = rng.integers(0, 256, (128, 128), dtype=np.uint8)

    frame = create_test_image(image)

    assert is_duplicate(frame, frame) is True


def test_slightly_modified_frames():
    rng = np.random.default_rng(42)
    image = rng.integers(0, 256, (128, 128), dtype=np.uint8)

    # Make a small brightness adjustment to the same scene
    modified_image = cv2.convertScaleAbs(
        image, alpha=1.0, beta=5
    )

    first_frame = create_test_image(image)
    second_frame = create_test_image(modified_image)

    assert is_duplicate(first_frame, second_frame) is True


def test_different_frames():
    # Two images with clearly different visual structures
    first = np.zeros((128, 128), dtype=np.uint8)
    first[:, :64] = 255

    second = np.zeros((128, 128), dtype=np.uint8)
    second[:64, :] = 255

    first_frame = create_test_image(first)
    second_frame = create_test_image(second)

    assert is_duplicate(first_frame, second_frame) is False


def test_no_previous_frame():
    image = np.zeros((128, 128), dtype=np.uint8)
    frame = create_test_image(image)

    assert is_duplicate(frame, None) is False


from app.image_processing import evaluate_frame


def test_evaluate_clear_frame():
    rng = np.random.default_rng(42)
    image = rng.integers(80, 180, (128, 128), dtype=np.uint8)
    frame = create_test_image(image)

    result = evaluate_frame(frame)

    assert result["should_process"] is True
    assert result["reasons"] == []


def test_evaluate_blurry_frame():
    rng = np.random.default_rng(42)
    image = rng.integers(80, 180, (128, 128), dtype=np.uint8)
    blurry = cv2.GaussianBlur(image, (15, 15), 5)
    frame = create_test_image(blurry)

    result = evaluate_frame(frame)

    assert result["is_blurry"] is True
    assert result["should_process"] is False
    assert "blurry" in result["reasons"]


def test_evaluate_dark_frame():
    image = np.full((128, 128), 15, dtype=np.uint8)
    frame = create_test_image(image)

    result = evaluate_frame(frame)

    assert result["brightness_status"] == "too_dark"
    assert result["should_process"] is False
    assert "too_dark" in result["reasons"]


def test_evaluate_bright_frame():
    image = np.full((128, 128), 245, dtype=np.uint8)
    frame = create_test_image(image)

    result = evaluate_frame(frame)

    assert result["brightness_status"] == "too_bright"
    assert result["should_process"] is False
    assert "too_bright" in result["reasons"]


def test_evaluate_duplicate_frame():
    rng = np.random.default_rng(42)
    image = rng.integers(80, 180, (128, 128), dtype=np.uint8)
    frame = create_test_image(image)

    result = evaluate_frame(frame, previous_frame=frame)

    assert result["is_duplicate"] is True
    assert result["should_process"] is False
    assert "duplicate" in result["reasons"]
