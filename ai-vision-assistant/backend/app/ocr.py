from functools import lru_cache
import unicodedata

import cv2
import numpy as np


@lru_cache(maxsize=1)
def get_ocr_reader():
    """Load English and Arabic OCR models on CUDA when available."""
    import easyocr
    import torch

    return easyocr.Reader(["en", "ar"], gpu=torch.cuda.is_available())


def find_text_region(image: np.ndarray) -> tuple[int, int, int, int] | None:
    """Propose one complete line on a simple background, otherwise defer to EasyOCR.

    This is a foreground heuristic, not a general scene text detector. Keep small
    components (Arabic dots) and reject uncertain backgrounds or multiple lines.
    Coordinates are exclusive xyxy bounds in the original image.
    """
    height, width = image.shape[:2]
    ratio = min(1.0, 1600 / max(height, width))
    small = cv2.resize(image, (max(1, round(width * ratio)), max(1, round(height * ratio))),
                       interpolation=cv2.INTER_AREA) if ratio < 1 else image
    gray = cv2.cvtColor(small, cv2.COLOR_BGR2GRAY)
    border = np.concatenate((gray[0], gray[-1], gray[:, 0], gray[:, -1]))
    low, high = np.percentile(border, [10, 90])
    if low >= 180 and high - low <= 45:
        polarity = cv2.THRESH_BINARY_INV
    elif high <= 75 and high - low <= 45:
        polarity = cv2.THRESH_BINARY
    else:
        return None
    _, mask = cv2.threshold(gray, 0, 255, polarity + cv2.THRESH_OTSU)
    # Scene texture and large solid objects are not safe text proposals.
    if np.count_nonzero(mask) > mask.size * 0.30:
        return None
    _, _, stats, _ = cv2.connectedComponentsWithStats(mask, connectivity=8)
    foreground = stats[1:]
    touching = ((foreground[:, 0] == 0) | (foreground[:, 1] == 0)
                | (foreground[:, 0] + foreground[:, 2] >= gray.shape[1])
                | (foreground[:, 1] + foreground[:, 3] >= gray.shape[0]))
    if np.any(touching & (foreground[:, 4] > max(48, mask.size * 0.0001))):
        return None  # Do not silently discard a clipped letter or large edge object.
    components = [s for s in foreground
                  if s[cv2.CC_STAT_AREA] >= 1
                  and s[0] > 0 and s[1] > 0
                  and s[0] + s[2] < gray.shape[1]
                  and s[1] + s[3] < gray.shape[0]]
    if not components or len(components) > 128:
        return None
    parts = np.asarray(components)
    if parts[:, cv2.CC_STAT_AREA].sum() < 20:
        return None
    # Separate text lines must stay with the neural detector, not be squashed.
    bodies = parts[parts[:, 3] >= parts[:, 3].max() * 0.4]
    centers = bodies[:, 1] + bodies[:, 3] / 2
    if np.ptp(centers) > np.median(bodies[:, 3]) * 0.75:
        return None
    x0, y0 = parts[:, :2].min(axis=0)
    x1, y1 = (parts[:, :2] + parts[:, 2:4]).max(axis=0)
    if x1 - x0 < 16 or y1 - y0 < 8 or (x1 - x0) / (y1 - y0) < 1.2:
        return None
    # Expand the union of ALL components, rather than each letter in isolation.
    margin = max(4, int(np.ceil((y1 - y0) * 0.08)))
    sx, sy = width / gray.shape[1], height / gray.shape[0]
    return (max(0, int(np.floor((x0 - margin) * sx))),
            max(0, int(np.floor((y0 - margin) * sy))),
            min(width, int(np.ceil((x1 + margin) * sx))),
            min(height, int(np.ceil((y1 + margin) * sy))))


def _prepare_image(image, automatic):
    region = find_text_region(image) if automatic else None
    if region is None:
        return image, (0, 0), (1.0, 1.0)
    x0, y0, x1, y1 = region
    crop = image[y0:y1, x0:x1]
    height, width = crop.shape[:2]
    scale = min(1.0, 96 / height, 1280 / width)
    # No enlargement: a crop cannot recover information absent in the source.
    if scale < 1:
        crop = cv2.resize(crop, (max(1, round(width * scale)), max(1, round(height * scale))),
                          interpolation=cv2.INTER_AREA)
    return crop, (x0, y0), (width / crop.shape[1], height / crop.shape[0])


def _arabic_reading_order(results):
    """Order simple lines top-to-bottom; preserve strings and mixed-line order."""
    if len(results) < 2:
        return results
    bounds = [np.asarray(item['box']) for item in results]
    lines = []
    for index, box in enumerate(bounds):
        top, bottom = box[:, 1].min(), box[:, 1].max()
        for line in lines:
            other = bounds[line[0]]
            ot, ob = other[:, 1].min(), other[:, 1].max()
            if min(bottom, ob) - max(top, ot) >= 0.5 * max(1, min(bottom - top, ob - ot)):
                line.append(index)
                break
        else:
            lines.append([index])
    ordered = []
    lines.sort(key=lambda line: float(np.median([
        (bounds[i][:, 1].min() + bounds[i][:, 1].max()) / 2 for i in line])))
    for line in lines:
        directions = {unicodedata.bidirectional(char)
                      for index in line for char in results[index]['text']}
        if 'AL' in directions and 'L' not in directions:
            line = sorted(line, key=lambda i: float(bounds[i][:, 0].mean()), reverse=True)
        elif 'AL' not in directions:
            line = sorted(line, key=lambda i: float(bounds[i][:, 0].mean()))
        # Same-line mixed scripts have no single safe global horizontal direction.
        ordered.extend(results[i] for i in line)
    return ordered


def extract_text(image_bytes: bytes, *, preprocessing: str = "none",
                 automatic: bool = True) -> list[dict]:
    """OCR with conservative automatic crops and original-image coordinates.

    Set automatic=False for the original full-image baseline. Otsu remains opt-in.
    Busy backgrounds and uncertain/multiline regions use the original detector.
    """
    if preprocessing not in {"none", "otsu"}:
        raise ValueError("Unsupported OCR preprocessing")
    if not image_bytes:
        raise ValueError("Invalid image data")
    image = cv2.imdecode(np.frombuffer(image_bytes, dtype=np.uint8), cv2.IMREAD_COLOR)
    if image is None:
        raise ValueError("Invalid image data")
    prepared, offset, scale = _prepare_image(image, automatic)
    if preprocessing == "otsu":
        gray = cv2.cvtColor(prepared, cv2.COLOR_BGR2GRAY)
        prepared = cv2.threshold(gray, 0, 255, cv2.THRESH_BINARY + cv2.THRESH_OTSU)[1]
    extracted = []
    for box, text, confidence in get_ocr_reader().readtext(prepared, detail=1):
        points = np.asarray(box, dtype=float) * np.asarray(scale) + np.asarray(offset)
        points[:, 0] = np.clip(points[:, 0], 0, image.shape[1] - 1)
        points[:, 1] = np.clip(points[:, 1], 0, image.shape[0] - 1)
        extracted.append({'text': text, 'confidence': round(float(confidence), 3),
                          'box': points.tolist()})
    return _arabic_reading_order(extracted) if automatic else extracted
