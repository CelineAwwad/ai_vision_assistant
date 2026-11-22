# Backend API contract

## Implemented endpoints

- `GET /health`: unchanged `200 {"status":"ok","service":"ai-vision-backend"}`.
- `GET /observations`: unchanged array of the latest 50 observations ordered by
  `observed_at DESC`. Existing fields: `id`, `observed_at`, `description`,
  `objects_detected`. The React dashboard can continue reading this format.
- `POST /frames`: multipart upload using the existing `file` field. JPEG/PNG only,
  nonempty, at most 10 MiB. Decode/format verification precedes inference.
  Invalid type/data returns 400; oversized uploads return 413 as before.

## Upload response

The existing `filename`, `format`, `width`, `height` fields remain top-level.
Additional fields are `status`, `quality`, `objects`, `text`, `errors`,
`storage_status` and `observation`. See backend/PIPELINE.md for pipeline semantics.
Quality scores/reasons and OCR/object boxes retain the existing component formats.

- Accepted inference with no stage errors: `status="processed"`. Insert exactly one
  observation using the existing engine/table. Return `storage_status="saved"`
  and the inserted observation, including its database-generated timestamp and ID.
- Quality rejection: `status="skipped"`, `storage_status="not_saved"`, null observation.
  Valid upload metadata remains available. No model inference or insertion occurs.
- Partial/failed inference: return the pipeline status/results/errors, do not insert.
- Storage failure after successful inference: HTTP 503, retain processing results,
  `storage_status="error"`, null observation and a sanitized storage error.
  This never claims that a failed database transaction was saved.

Valid uploads otherwise retain HTTP 200; consumers must inspect processing and
storage statuses. An empty objects/text list is not itself an inference failure.

With the VLM disabled, the existing `description` column stores literal recognized strings separated by
newlines, or `No text recognized.` if there is no text. This default is not an AI scene
summary. `objects_detected` stores the unchanged list of object dictionaries in
JSONB. Full OCR boxes/confidence and quality are returned but are not persisted;
adding columns for them is outside this change. Existing observations are unchanged.

Uploaded image bytes are transient: no existing file storage or image-path column
was found. No image files, duplicate tables or database connections are introduced.
The endpoint is stateless; duplicate comparison remains available to callers of
`process_image(..., previous_frame=...)`. No global cross-user frame history is kept.

## Local PostgreSQL setup

The existing database module reads `DATABASE_URL` from the process environment.
It does not automatically load dotenv files. Copy backend/.env.example to the
Git-ignored backend/.env and enter the EXISTING vision_user password for vision_db. Do not create/reset users or commit credentials. Percent-encode
special characters in the password portion of the URL.

From backend, load that file using the already-installed uvicorn standard extras:

```powershell
../.venv/Scripts/python.exe -m uvicorn app.main:app --reload --env-file .env
```

An exported `DATABASE_URL` is also supported. The existing observations table must
already exist; its schema is unchanged. No migration or startup table creation runs.
Real PostgreSQL insertion and retrieval were verified with the existing local
credentials loaded from .env; a rejected upload left the record count unchanged.
Keep .env ignored.

## Still separate work

GET /frames, questions, Q&A history, live transport, retention,
authentication and image-file storage remain unimplemented. No new routes are added.

## Optional actual-image VLM experiment

VLM_ENABLED=false by default. See backend/VLM.md for direct original-image input,
separate scene_description/tts_text/text fields and generation status. Successful
generation stores a scene paragraph plus labeled verbatim OCR in the existing
description field; no schema or frontend field changes. Disabled/error generation
retains the original OCR-only persistence behavior. No automatic model download
or replacement is performed.
