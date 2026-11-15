# Combined Qwen scene-description validation ? 15 November 2026

## Verdict

The complete existing API/database pipeline works with the selected Qwen2.5-VL-3B
Q4_K_M model and Q8 projector on CPU. Description accuracy is not reliable enough
for unattended narration: the classroom person is still missed, counts and
relationships can be wrong, and prompt instructions are not a factual validator.
Keep VLM generation opt-in. Ready for experimental implementation review only,
not a claim that accurate scene understanding or autonomous TTS is complete.

## Changes

- Original image bytes still go directly to the VLM, not OCR crops or templates.
- Supporting data now includes image dimensions, original-coordinate boxes,
  confidence and unchanged Arabic/English OCR. Detections are explicitly incomplete.
- Prompt asks for visible people/posture, cautious counts and supported relationships,
  and warns against empty/all/each/every claims, invented sign text and activities.
- Output budget increased from 96 to 160 tokens. Truncated output is rejected.
- A Windows available-RAM check rejects new VLM work below 512 MiB. The separate
  test supervisor monitors all server descendants and stops only its own servers
  for critical RAM, excessive working set or deadline. It never stops user apps.
- Inference failures retain existing OCR/object observations with scene_status=error
  and null scene_description/tts_text, never a fabricated fallback description.
- No frontend/schema/model/credential/dependency changes. VLM_ENABLED stays false
  by default. .env was read for live PostgreSQL but not changed or displayed.

## Real end-to-end measurements

Three POST /frames uploads used actual OpenCV, CPU YOLO and EasyOCR, then Qwen
with original pixels and actual inference evidence, then the existing PostgreSQL
insert helper. Qwen stayed loaded across all requests and comparison calls.
Configuration: four threads, 2048 context, 512 image-token cap, 160 output-token
cap, one slot, zero GPU layers and disabled projector GPU offload.
Server startup was 16.38 s; both servers were ready at 44.25 s. Startup is excluded
from request times; first request includes lazy YOLO/EasyOCR initialization.

| Image | End-to-end seconds | PostgreSQL insert + GET retrieval |
|---|---|---|
| objects.jpg | 87.76 | verified |
| bilingual_02_library.jpg | 66.93 | verified |
| english_01_parking.jpg | 64.44 | verified |

All three were HTTP 200, scene_status=generated, storage_status=saved.
ID, timestamp, description and JSONB objects were verified via the existing
/observations endpoint and direct SELECT by the returned ID. OCR remains a
separate text array in the response, and is retained verbatim in a labeled
section of the existing description column. tts_text contains only the generated
paragraph, not the appended OCR section. No speech synthesis was added.
A dark image was skipped without VLM inference or a new observation.

These outputs were stored to test persistence, not certified as true descriptions.
The sign samples are synthetic photo-like images from the earlier pack; the
classroom is a local photograph with source unspecified. This is not a broad
or independently labeled accuracy evaluation.

### Corrected combined memory measurement

The first sampler tracked the backend virtualenv launcher and missed its Python
child, so its reported combined peak is invalid. A one-image repeat corrected
this by sampling both complete process trees every 100 ms. The classroom upload
took 80.03 s and repeated save/retrieval and rejection checks.

| Measurement | Observed |
|---|---|
| Simultaneous combined process-tree peak RSS | 5.48 GiB |
| Qwen process-tree peak RSS | 4.15 GiB |
| Backend process-tree peak RSS | 1.52 GiB |
| Available RAM before corrected run | 8.88 GiB |
| Minimum system available RAM in corrected run | 3.61 GiB |

Peaks for individual processes need not occur simultaneously. Summed RSS can
double-count shared pages and is not total OS memory consumption. The first
run started with 5.98 GiB available and reached a 1.03 GiB system reserve.
No resource guard triggered. Combined peak and latency have now been measured;
concurrent multi-user load has not. The supervisor closed its own test servers.

## Actual generated descriptions and evidence comparison

Image-only requests used identical original pixels, prompt, runtime and output
limit but empty OCR/object notes. They immediately followed the full-image requests
on the same server. Cached image/prompt prefixes explain their much faster times;
do not compare these as independent full-pipeline speed benchmarks.

### objects.jpg

**Actual evidence-assisted output:**

> The image depicts an empty classroom with several wooden desks and chairs arranged in rows. Each desk has a book placed on it, and some backpacks are placed on the chairs. The classroom has a window on the right side, allowing natural light to enter. The walls are painted in a light color, and the floor is tiled. The overall atmosphere is quiet and orderly.

**Image-only output (9.22 s, cache-assisted):**

> The image shows an empty classroom with several wooden desks arranged in rows. Each desk has a small backpack or bag placed on it. The classroom has a window on the right side, allowing natural light to enter. The walls are painted in a light color, and there are benches along the walls. The floor is tiled with white tiles.

### bilingual_02_library.jpg

**Actual evidence-assisted output:**

> The image shows a sign for a library. The sign is rectangular and mounted on a wall, featuring a dark blue background with a white icon of an open book in the center. The text on the sign is in both Arabic and English. The Arabic text reads "المكتبة," which translates to "Library" in English. The sign is secured to the wall with two visible screws.

**Image-only output (7.90 s, cache-assisted):**

> The image shows a sign for a library. The sign is rectangular and has a dark background with a white border. It features a stylized image of an open book on the left side and the word "Library" written in English on the right side. The sign is mounted on a wall using two metal brackets, one on each side.

### english_01_parking.jpg

**Actual evidence-assisted output:**

> The image shows a yellow parking sign with the text "PARKING 15" in bold black letters. The sign is mounted on a pole and is attached to a tree with green leaves. The background includes a tree and some foliage, indicating an outdoor setting.

### Manual quality assessment

- Classroom: both modes miss the clearly visible person leaning forward at a
  rear desk. Evidence-assisted output invents a book on every desk and a quiet/
  orderly atmosphere; image-only output invents a bag on every desk. YOLO
  detected 12 objects but no person, so it did not supply a corrective person cue.
- Library: evidence helps retain the Arabic word ??????? alongside English.
  However, it incorrectly places the book icon in the center and reports two
  screws instead of four. Image-only correctly puts the icon on the left but
  omits Arabic and invents two mounting brackets. No overall accuracy gain is proven.
- Parking: the VLM visually reads PARKING 15 despite the incorrect Arabic-like
  OCR notes. This supports actual image use rather than merely verbalizing OCR.
  Its pole/tree attachment claim is not established by the visible image.
- No numerical VLM accuracy score is justified for these few manually reviewed
  scenes. No descriptions were manually rewritten or replaced with templates.

### Extra bounded investigations, not production changes

A candidate-caption self-review took 13.10 s and repeated
the same inaccurate classroom text. It was not integrated as a validator.
A separate original-image plus four generic quadrant-view trial took 129.91 s
with 4.12 GiB peak VLM RSS, and still missed the person:

> The image depicts a classroom with several wooden desks and chairs arranged in rows. The desks are empty, and each desk has a book placed on it. The classroom has large windows with blinds, allowing natural light to enter. The walls are painted in a light color, and there is a radiator mounted on the wall. The floor is tiled with white tiles.

Thus neither self-review nor the tested detail views is claimed as a solution.
They were excluded from production to avoid added latency without demonstrated
quality benefit. The selected Qwen model/runtime was never switched.

## Remaining work and PR readiness

Functional integration has passed tests and is ready for experimental PR review.
Accuracy is NOT ready for enabling by default or unattended spoken guidance.
More prompt wording alone has not solved the demonstrated omissions. Keep raw
OCR separate and do not equate scene_status=generated with verified truth.
Further work needs representative real-camera ground truth and independent
grounding/rejection criteria, especially for people, quantifiers and activities.
Within the fixed Qwen requirement, any new strategy must demonstrate a benefit
rather than hide failures with substitutions or confidence thresholds.

Existing FastAPI routes, database engine, tables
and React files are preserved. Models/runtime were reused without downloads.
Raw responses and process measurements remain ignored in vlm_experiments/.

Final automated verification: **112 backend tests passed in 19.75 s**, with one
existing FastAPI/Starlette TestClient deprecation warning. Focused tests covered
original image payload, confidence/position evidence, low RAM, truncation, optional
VLM failure behavior, separate OCR/TTS fields and observation persistence contracts.
