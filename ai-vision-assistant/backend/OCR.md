# CPU OCR

`app.ocr.extract_text` uses a cached EasyOCR English/Arabic reader with `gpu=False`.
It returns text, rounded confidence and JSON-safe quadrilateral boxes in original
image coordinates. Invalid/empty encoded images raise `ValueError`.

```python
from app.ocr import extract_text

results = extract_text(image_bytes)
baseline = extract_text(image_bytes, automatic=False)
binary = extract_text(image_bytes, preprocessing="otsu")
```

The default path proposes a foreground region on simple light/dark backgrounds.
It retains detached components such as Arabic dots, adds margins, and rejects busy
backgrounds, substantial clipped components and likely multiline foreground.
Uncertain proposals fall back to EasyOCR on the original image. Analysis is bounded
to 1600 pixels on the longest side; accepted crops are downscaled to at most 96
pixels high and 1280 wide, preserving aspect ratio. Images are never enlarged.
The proposal mask does not replace recognition pixels. Otsu recognition is opt-in
because thresholding can erase text and dots in photographs.

Simple lines are ordered top-to-bottom from box positions. Within a line, Arabic-only
boxes go right-to-left and English/numeric boxes left-to-right. Characters inside
strings are untouched. Same-line mixed Arabic/Latin text retains engine order.
`automatic=False` preserves the full-image baseline and engine reading order.

## Verification and limits

Run from backend using the existing project environment:

```powershell
../.venv/Scripts/python.exe -m pytest tests -q -p no:cacheprovider
```

The backend suite has 57 passing tests, including validation, detached components,
crop/fallback conditions, resize/coordinate mapping, punctuation preservation,
and Arabic/English/bilingual line ordering. Model recognition is mocked in unit
tests; local image experiments were separate and are excluded from Git.

Saved-box replay on 13 synthetic sign images improved exact matches from 8/13 to
10/13 after multiline ordering, preserving all eight previously exact results.
This is postprocessing replay, not a new full-model benchmark or representative
camera accuracy. Automatic foreground proposals declined all 13 photo-like scenes;
recognition used EasyOCR fallback. Two simpler Arabic graphics were recognized
exactly with automatic crops. Do not generalize those small-sample results.

Remaining issues include the parking sign's wrong characters, a blue bookstore
letter substitution and a reception arrow recognized as a hyphen. Generic
punctuation stripping was deliberately avoided. Complex columns, severe perspective,
overlapping boxes and same-line bilingual layouts need further work. Cropping cannot
guarantee retention of low-contrast or tiny dots. Real, manually transcribed phone
photographs are needed before claiming dependable scene OCR.

No OCR HTTP endpoint or integration with YOLO, frame filtering or the database is
introduced here. PaddleOCR remains an isolated experiment and is not a dependency.
Existing EasyOCR/OpenCV/NumPy dependencies are reused. EasyOCR may download its
models on first use; local evaluation used existing caches with downloads disabled.
Keep model weights, photos, experiment reports/results and virtual environments local.
