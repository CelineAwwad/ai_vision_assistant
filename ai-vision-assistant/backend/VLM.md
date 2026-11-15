# Actual-image scene descriptions (experimental, opt-in)

> Latest: [combined real API/PostgreSQL validation](VLM_PIPELINE_VALIDATION.md). The flow works, but people/count hallucinations remain; keep generation opt-in.

This feature uses a VLM to analyze original image pixels. It is not a template
formatter or a text-only LLM over object/OCR labels. Existing YOLO and EasyOCR
outputs are supplied as fallible supporting evidence, clearly marked as untrusted.

## Runtime selection

Preferred trial: Qwen2.5-VL-3B-Instruct Q4_K_M plus its Q8 multimodal projector,
served by a separate portable Windows x64 CPU llama.cpp process. This avoids a
Transformers/PyTorch VLM installation and keeps the MX130 unused. Both model and
projector are required; the language GGUF by itself does not analyze images.

Official artifact sizes checked before download:

| Candidate | Language + projector files | Planning trade-off |
|---|---|---|
| Qwen2.5-VL-3B Q4_K_M + Q8 projector | 2,774,658,784 bytes (2.58 GiB) | Preferred detailed-image trial; largest memory/CPU demand here |
| SmolVLM2-2.2B Q4_K_M + Q8 projector | 1,705,125,856 bytes (1.59 GiB) | Smaller alternative, not installed or benchmarked |
| SmolVLM2-500M Q8 + Q8 projector | 545,593,888 bytes (0.51 GiB) | Lowest footprint; likely less detailed reasoning, not installed or benchmarked |

These are disk sizes, not runtime RAM requirements. Qwen's documented image/text
understanding makes it the preferred candidate for this task, but does not prove
that it is more accurate on this project's camera images. SmolVLM2 is designed
for efficient image/video use; no direct local accuracy/speed comparison has yet
been performed. No model switching is automatic. Qwen CPU latency and peak RAM
must be measured before enabling it alongside the existing inference pipeline.

Sources:
- https://huggingface.co/Qwen/Qwen2.5-VL-3B-Instruct
- https://huggingface.co/ggml-org/Qwen2.5-VL-3B-Instruct-GGUF/tree/main
- https://huggingface.co/HuggingFaceTB/SmolVLM2-500M-Video-Instruct
- https://huggingface.co/ggml-org/SmolVLM2-2.2B-Instruct-GGUF/tree/main
- https://github.com/ggml-org/llama.cpp/blob/master/docs/multimodal.md

## API and persistence

Default VLM_ENABLED=false preserves the existing inference and storage behavior.
No runtime or model is started/downloaded by the backend. After a separately
started local multimodal server is healthy, configure process environment or the
Git-ignored .env and restart FastAPI:

```dotenv
VLM_ENABLED=true
VLM_BASE_URL=http://127.0.0.1:8081
VLM_MODEL=qwen2.5-vl-3b
```

On fully processed frames, the existing /frames route uses the same pipeline and
database helper. New response fields:

- scene_description: generated English text, or null.
- tts_text: the same clean generated text, with no appended OCR metadata; null on failure.
- scene_status: disabled, skipped, generated or error.
- scene_error: sanitized error type/message when generation fails.

The original text list remains separate and unchanged, including OCR boxes and
confidence. Objects and quality fields are also unchanged. The original image is
sent as a base64 data URL; automatic OCR crops are never substituted for this input.
Only one VLM request is admitted per backend process, with no unbounded waiting
queue, max_tokens=160 and a 180-second read timeout. Rejected/failed inference frames
never call the VLM. These bounds do not guarantee real-time performance.

If the optional VLM fails, successful YOLO/OCR observations still use the previous
storage path. No fake scene description or TTS sentence is generated. scene_status
and scene_error identify the failure independently of base processing status.

With a successful description, the existing description TEXT column stores the
scene paragraph followed by a clearly labeled Recognized text section containing
verbatim OCR strings. This retains OCR text without changing schema, objects JSONB,
GET /observations fields, or the React dashboard. Structured OCR geometry/confidence
remains response-only, as before. Historical observations are unchanged. The new
scene/tts fields are returned by POST /frames; they are not new database columns or
separate fields in GET /observations. Future TTS retrieval may require an agreed
contract for separating these sections. No audio generation is implemented here.

## CPU bounds and quality limitations

The isolated benchmark imports only the HTTP VLM client, not YOLO or EasyOCR.
It uses original local images and previously cached supporting evidence. Runtime
GPU layers are zero and projector offload is disabled. The benchmark enforces a
5.5 GiB process peak limit, 512 MiB system available-memory reserve, 180-second
startup/request limits and a ten-minute total benchmark budget. It shuts down its
own server afterward. Monitor the actual measurements, not just the 16 GB installed RAM.

Prompts request visible objects, activities and spatial relationships, uncertainty,
and natural English. Models can still hallucinate; instructions do not guarantee
factuality or resistance to text instructions embedded in images. OCR/YOLO errors
must not be treated as confirmed image facts. Inspect raw sample outputs manually.
Quantization, limited vision tokens and short output limits can lose fine details.
This is experimental scene description, not a safety assessment or activity tracker.
No unmeasured latency or quality numbers should be reported as observed results.

Local model/runtime files are under C:\vlm-local, outside the repository; ignored
vlm_experiments contains benchmark scripts/logs/results. No model files, camera
images, credentials or environments belong in Git. The existing PostgreSQL schema,
engine and frontend are reused. Model-specific measurements are recorded locally
only after a real run, and should be summarized separately from mocked unit tests.

## Measured isolated Qwen trial ? 15 November 2026

Runtime: portable Windows CPU llama.cpp build 12409 (commit 5a4afd807), Q4_K_M
language weights plus Q8 projector. No Python VLM packages were installed.
The initial resource check found 6.31 GiB disk free and 3.64 GiB RAM available.
The user closed applications; the isolated benchmark began with 5.46 GiB RAM
available. Downloads used verified byte-range continuation after time limits
and incomplete transfers; completed bytes were retained rather than redownloaded.
Only the selected Qwen files and 25 MB portable CPU runtime were downloaded.

| Measurement | Observed |
|---|---|
| Server startup, no warm-up | 20.84 s |
| Peak VLM process working set | 4.06 GiB |
| Minimum system available RAM | 2.24 GiB |
| GPU layers / projector offload | 0 / disabled |
| Context / image token cap / output cap | 2048 / 256 / 96 |
| CPU threads / server slots | 4 / 1 |

These are single requests after startup, not repeated averages. Inference time
includes HTTP image transfer, vision encoding, prompt evaluation and text decoding.
Qwen was loaded alone; YOLO/EasyOCR were not imported by this benchmark. Supporting
evidence came from earlier cached outputs. Whole-pipeline concurrent memory and
latency have not been measured. The server was intentionally stopped afterward.
No RAM/time guard triggered and neither request failed. The recorded Windows exit
code 1 reflects deliberate process termination, not a model inference failure.

### Actual, unedited outputs and manual quality review

**objects.jpg ? 37.77 seconds**

> The image shows an empty classroom with wooden desks and chairs. Each desk has a backpack placed on it. The classroom has a window on the right side, allowing natural light to enter. The walls are painted in a light color, and the floor is tiled.

**bilingual_02_library.jpg ? 31.60 seconds**

> The image shows a sign that reads "المكتبة" (Library) in both Arabic and English. The sign is mounted on a wall, featuring a blue background with a white icon of an open book. The sign is secured with two metal screws, one on each side.

The classroom output misses the visible person leaning forward at a rear desk
and falsely generalizes backpacks to every desk. The library output correctly
identifies sign content, icon and mounting, but reports two fasteners instead
of four. Neither output was corrected or replaced by a template. These are
material factual errors despite plausible fluent text and successful inference.

### Recommendation

Keep Qwen as the selected opt-in experimental VLM, not the production narration
default. It fits and completes these isolated requests with available memory,
but roughly 32?38 seconds per scene is unsuitable for continuous real-time
camera narration, and the observed factual errors require broader evaluation.
VLM_ENABLED remains false and the real .env is unchanged. scene_status=generated
means the model returned text; it does not certify factual correctness. tts_text
is prepared for a future speech layer, not automatically spoken or verified.

SmolVLM2-500M Q8 is the smallest proposed next candidate for latency/RAM testing;
SmolVLM2-2.2B Q4 is an intermediate option. Their smaller artifact sizes are
verified, but no local accuracy, RAM or speed advantage has been measured.
Do not silently replace Qwen or assume a smaller model fixes hallucinations.
No SmolVLM model was installed or tested; a switch requires user approval.

Before enabling alongside existing models: test previously unseen real scenes
with people, relationships, signs and ambiguous activity; measure combined peak
memory and latency; assess omission/count hallucinations and evidence reliance.
The actual VLM+YOLO+OCR+PostgreSQL live flow was not exercised concurrently here.
API/persistence integration was verified with mocked VLM responses and the
existing database boundary. **109 backend tests passed** (10.85 s) with the
same existing TestClient deprecation warning. No schema/frontend changes.

Example manual startup after reviewing resource limits (use local files only):

```powershell
C:/vlm-local/runtime/llama-server.exe -m C:/vlm-local/Qwen2.5-VL-3B-Instruct-Q4_K_M.gguf --mmproj C:/vlm-local/mmproj-Qwen2.5-VL-3B-Instruct-Q8_0.gguf -ngl 0 --no-mmproj-offload --ctx-size 2048 --threads 4 --threads-batch 4 --parallel 1 --batch-size 128 --ubatch-size 64 --image-max-tokens 256 --alias qwen2.5-vl-3b --host 127.0.0.1 --port 8081 --no-warmup
```

The experimental benchmark script adds process/RAM/deadline guards; a manually
started server does not inherit them. Raw measurements and outputs remain
ignored under vlm_experiments/. Measurements were collected before PR preparation; no automatic merge is performed.

The current prompt now carries confidence/position evidence and people/count checks,
with a 160-token output budget, truncation rejection and a Windows low-RAM reserve
check. Earlier isolated-trial settings/results above remain historical. See the
latest combined report for actual quality failures, corrected total RAM, and live
PostgreSQL verification.
