
import cv2
import numpy as np


def calculate_blur_score(image_bytes: bytes) -> float:
    """Calculate image sharpness using Laplacian variance."""

    # Convert uploaded image bytes into a NumPy array
    image_array = np.frombuffer(image_bytes, dtype=np.uint8)

    # Decode the bytes into an OpenCV image
    image = cv2.imdecode(image_array, cv2.IMREAD_GRAYSCALE)

    if image is None:
        raise ValueError("Invalid image data")

    # Measure how strongly image intensity changes around edges
    laplacian = cv2.Laplacian(image, cv2.CV_64F)

    # Return the variance as our sharpness score
    return float(laplacian.var())


def is_blurry(image_bytes: bytes, threshold: float = 100.0) -> bool:
    """Return True when the image's sharpness score is low."""

    score = calculate_blur_score(image_bytes)
    return score < threshold


def calculate_brightness(image_bytes: bytes) -> float:
    """Calculate average image brightness from 0 to 255."""

    image_array = np.frombuffer(image_bytes, dtype=np.uint8)
    image = cv2.imdecode(image_array, cv2.IMREAD_GRAYSCALE)

    if image is None:
        raise ValueError("Invalid image data")

    return float(image.mean())


def check_brightness(
    image_bytes: bytes,
    min_brightness: float = 40.0,
    max_brightness: float = 220.0
) -> str:
    """Classify the image as dark, acceptable, or too bright."""

    brightness = calculate_brightness(image_bytes)

    if brightness < min_brightness:
        return "too_dark"

    if brightness > max_brightness:
        return "too_bright"

    return "acceptable"



def calculate_frame_hash(image_bytes: bytes) -> int:
    """Create a 128-bit image fingerprint using horizontal and vertical differences."""

    image_array = np.frombuffer(image_bytes, dtype=np.uint8)
    image = cv2.imdecode(image_array, cv2.IMREAD_GRAYSCALE)

    if image is None:
        raise ValueError("Invalid image data")

    # Horizontal differences: 8 x 8 = 64 bits
    horizontal_image = cv2.resize(image, (9, 8))
    horizontal_diff = (
    np.abs(
        horizontal_image[:, 1:].astype(np.int16)
        - horizontal_image[:, :-1].astype(np.int16)
    ) > 10
)
    # Vertical differences: 8 x 8 = 64 bits
    vertical_image = cv2.resize(image, (8, 9))
    vertical_diff = (
    np.abs(
        vertical_image[1:, :].astype(np.int16)
        - vertical_image[:-1, :].astype(np.int16)
    ) > 10
)

    # Combine both comparisons into a 128-bit fingerprint
    frame_hash = 0

    for value in np.concatenate((
        horizontal_diff.flatten(),
        vertical_diff.flatten()
    )):
        frame_hash = (frame_hash << 1) | int(value)

    return frame_hash


def is_duplicate(
    current_image: bytes,
    previous_image: bytes | None,
    max_difference: int = 5
) -> bool:
    """Check whether two frames look nearly identical."""

    if previous_image is None:
        return False

    current_hash = calculate_frame_hash(current_image)
    previous_hash = calculate_frame_hash(previous_image)

    # Count the number of different bits
    difference = (current_hash ^ previous_hash).bit_count()

    return difference <= max_difference



def evaluate_frame(
    image_bytes: bytes,
    previous_frame: bytes | None = None,
    blur_threshold: float = 100.0,
    min_brightness: float = 40.0,
    max_brightness: float = 220.0,
    duplicate_difference: int = 5
) -> dict:
    """Evaluate whether a camera frame is suitable for processing."""

    blur_score = calculate_blur_score(image_bytes)
    brightness = calculate_brightness(image_bytes)

    blurry = blur_score < blur_threshold
    too_dark = brightness < min_brightness
    too_bright = brightness > max_brightness

    # Compare only when a previous frame exists
    duplicate = is_duplicate(
        image_bytes,
        previous_frame,
        max_difference=duplicate_difference
    )

    reasons = []

    if blurry:
        reasons.append("blurry")

    if too_dark:
        reasons.append("too_dark")

    if too_bright:
        reasons.append("too_bright")

    if duplicate:
        reasons.append("duplicate")

    return {
        "blur_score": round(blur_score, 2),
        "brightness": round(brightness, 2),
        "is_blurry": blurry,
        "is_duplicate": duplicate,
        "brightness_status": (
            "too_dark" if too_dark
            else "too_bright" if too_bright
            else "acceptable"
        ),
        "should_process": len(reasons) == 0,
        "reasons": reasons
    }






def improve_mild_darkness(image_bytes, quality, *, blur_threshold=100.0,
                          min_brightness=40.0, max_brightness=220.0):
    """Try one bounded gamma correction on a sharp, moderately underexposed frame."""
    if quality["reasons"] != ["too_dark"] or quality["brightness"] < 25:
        return image_bytes, quality
    image = cv2.imdecode(np.frombuffer(image_bytes, dtype=np.uint8), cv2.IMREAD_COLOR)
    if image is None:
        return image_bytes, quality
    table = np.rint(255 * (np.arange(256) / 255) ** 0.70).astype(np.uint8)
    # Use a lossless temporary image so the retry cannot improve merely by re-encoding.
    ok, encoded = cv2.imencode(".png", cv2.LUT(image, table))
    if not ok:
        return image_bytes, quality
    candidate = encoded.tobytes()
    improved = evaluate_frame(candidate, blur_threshold=blur_threshold,
                              min_brightness=min_brightness, max_brightness=max_brightness)
    if not improved["should_process"] or improved["brightness"] <= quality["brightness"]:
        return image_bytes, quality
    return candidate, {**improved, "enhanced": "gamma"}
