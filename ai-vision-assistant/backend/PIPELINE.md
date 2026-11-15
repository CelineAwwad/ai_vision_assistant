# Image processing pipeline

`app.pipeline.process_image` connects the existing frame quality checks, CPU YOLO
object detection and Arabic/English EasyOCR recognition. It has no HTTP, database,
frontend, file-storage or camera-session dependencies.

```python
from app.pipeline import process_image

result = process_image(image_bytes, previous_frame=previous_successful_frame)
if result["status"] == "processed":
    previous_successful_frame = image_bytes
```

Input is encoded JPEG/PNG bytes, matching the existing component functions.
`previous_frame` is optional; the caller owns history per camera/session. No frames
are retained globally. Passing the last successfully processed frame avoids
advancing duplicate history when a frame is skipped. A caller may choose a different
policy for partial results. OCR receives the original image bytes, independently
of the YOLO output; OCR boxes are already mapped to original-image coordinates.

## Result

Every returned result has the same keys:

- `status`: `processed`, `skipped`, `partial` or `error`.
- `quality`: the unchanged `evaluate_frame` result, or `None` if quality evaluation fails.
- `objects`: the unchanged `detect_objects` list, otherwise `[]`.
- `text`: the unchanged `extract_text` list, otherwise `[]`.
- `errors`: a list of `{stage, type, message}` records. Stages are `quality`,
  `detection` and `ocr`. Error details are intended for internal callers; an eventual
  HTTP layer can choose its own public error representation.

Quality contains blur score, brightness, blur/duplicate flags, brightness status,
`should_process` and rejection reasons. Unsuitable frames return `skipped` with
quality reasons and empty inference outputs; neither inference function is called.
Invalid image/history data returns `error` before inference. One inference failure
returns `partial` and preserves the successful stage's data; two return `error`.
Empty detections or no text are valid results and still return `processed` when
both stages complete. Inference exceptions are captured per stage, never silently
reported as successful processing. Interrupts are not swallowed.

Optional keyword thresholds match the existing quality evaluator:
`blur_threshold=100.0`, `min_brightness=40.0`, `max_brightness=220.0`,
`duplicate_difference=5`. Invalid threshold ranges raise `ValueError` before work.

## Models and limitations

The existing cached loaders and CPU settings are reused; no new model, package or
GPU path is introduced. Rejected frames do not invoke either loader. Model modules
are imported normally, so this does not promise zero framework import cost.
For actual inference use the existing model setup: run from backend so the current
YOLO loader finds the local `yolo11n.pt`, and prepopulate EasyOCR's model cache.
The existing loaders may download missing models on first use; this integration
does not change that behavior or install anything automatically itself.

Filtering thresholds and duplicate hash behavior are unchanged. Duplicate hashes
are approximate and can collide. Quality defaults may reject readable but low-detail
signs, dark scenes or high-key graphics; tune thresholds using representative frames.
Existing OCR detection, recognition, mixed-layout and arrow/icon limitations remain.
Execution is synchronous and sequential. Concurrency, stream state and model lifecycle changes remain separate tasks.
The HTTP and storage integration is described below.

## Verification

From backend:

```powershell
../.venv/Scripts/python.exe -m pytest tests -q -p no:cacheprovider
```

Pipeline tests exercise real OpenCV quality evaluation with synthetic encoded
images and mocked inference. Coverage includes acceptable/rejected/duplicate frames,
invalid images/history, threshold forwarding/validation, combined Arabic/English
output, empty successful results, per-model/both-model failure handling, JSON
serialization and isolated frame history. No model weights or photos are required
for these tests. This checks integration and control flow, not new model accuracy.

## FastAPI and observation storage integration

The existing POST /frames route validates uploads and calls process_image in
FastAPI's worker threadpool. Existing upload metadata remains top-level; pipeline
and storage fields are additive. Only status=processed results are inserted.
Rejections, invalid input, partial inference and failed inference never insert.

The existing SQLAlchemy engine and observations table are reused. The new
save_observation helper uses engine.begin(), parameterized SQL, JSONB objects and
RETURNING to obtain the database timestamp and ID atomically. GET /observations
and the React dashboard response shape are unchanged. Literal OCR strings go in
description; there are no AI-generated scene descriptions. Full OCR boxes/confidence
and quality are response-only. Images remain transient; no schema change is needed.
Endpoint duplicate history is stateless. See ../docs/API_CONTRACT.md for details.

## Integration verification

The full backend suite passed: 95 tests, with one existing TestClient deprecation
warning. Tests cover quality rejection, validation, inference failures, transactional
insert behavior, retrieval compatibility and storage failure responses.

Real CPU inference found 12 classroom objects and recognized المكتبة / Library on
a bilingual sign. Final live verification on 15 November 2026 used POST /frames
with an actual image and existing local models. PostgreSQL stored one observation;
its ID, timestamp, OCR description and JSONB objects were checked directly, and
GET /observations returned the identical row. A rejected dark frame added zero
records. No database users, passwords or schema were changed during verification.

Copy .env.example to a Git-ignored .env and configure the existing database credentials.
Start from backend with --env-file .env; no credentials are included in the repository.
Verification photos, raw results and model weights remain local and Git-ignored.

## Optional VLM scene descriptions

See VLM.md for the opt-in original-image Qwen client. It runs only after the base
quality/detection/OCR stages succeed. scene_description and tts_text are separate
from the unchanged text list, and scene_status/scene_error explicitly report the
optional stage. A VLM failure does not discard successfully processed evidence.
When generated, the existing description column contains the scene paragraph and
a labeled verbatim OCR section. With generation disabled/failed, previous OCR-only
storage remains. No schema, frontend or database connection changes are required.
