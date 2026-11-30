# Multimedia memory

The database previously stored observation time, description and YOLO JSON. It did
not store frame bytes, structured OCR, session ownership or questions and answers.
The schema is a SQL bootstrap file with no migration runner. The existing
pgvector declaration is unused by the application. Memory uses PostgreSQL
full-text search and no new AI model.

## Local database setup

The migration adds two tables, indexes, and constraints in a single transaction.
It leaves the original observations table and its rows untouched. Each developer
should apply it once to their own approved local development database.

From `ai-vision-assistant/backend`, use PostgreSQL 17 client tools on your PATH.
Use the local database owner or an account with permission to create tables in
`public`. The commands prompt for a password when required. Adjust the username
or port if your local setup differs.

```powershell
$dbArgs = @('-h', '127.0.0.1', '-p', '5432', '-U', 'vision_user', '-d', 'vision_db')
psql @dbArgs -X -c "SELECT current_database(), inet_server_addr(), to_regclass('public.memory_frames'), to_regclass('public.memory_answers'); SELECT count(*) FROM public.observations;"
$backup = Join-Path $env:LOCALAPPDATA ("vision_db-before-memory-" + (Get-Date -Format 'yyyyMMdd-HHmmss') + ".dump")
pg_dump @dbArgs -Fc -f $backup
pg_restore -l $backup
```

Confirm the database is local, both table checks are null, and the backup lists
the original observations. If both tables already exist, skip the migration
and verify the schema. If only one exists, investigate before continuing.
Apply the migration only after a successful backup.

```powershell
psql @dbArgs -X -v ON_ERROR_STOP=1 -f .\db\001_multimedia_memory.sql
psql @dbArgs -X -c "\d public.memory_frames"
psql @dbArgs -X -c "\d public.memory_answers"
psql @dbArgs -X -c "SELECT count(*) FROM public.observations;"
```

The migration is one-time and a rerun after success fails without changing the
schema. After verifying both tables and the original row count, set
`MEMORY_ENABLED=true` in the local backend `.env` and restart FastAPI. Qwen and
Vite can remain running. Without the opt-in, the dashboard uses the legacy
workflow. Earlier observations still appear in Recent Observations. Their
original image bytes were never saved, so they cannot participate in image search.

## Frame selection

With memory enabled, the dashboard supplies a separate opaque browser-tab
session token for description uploads. The backend compares the bytes of the
latest stored manual image in that session. If the bytes match, the existing
OpenCV comparison skips another insert. A different manual image, or revisiting
an image after another stored image, remains eligible.

For a future camera client, send a `stream_id` multipart field and the
`X-Memory-Session` header to `POST /frames`. Use a new stream ID when a new
capture session starts. OpenCV compares the incoming frame with the last stored
frame in the same stream using its existing perceptual hash. Quality checks
still reject blurred images or unsuitable exposure. Frames without usable
scene, OCR, or object evidence are skipped for storage. A PostgreSQL
transaction lock serializes the comparison and insert per session and stream.
This is frame selection, without a permanent analysis cache. No live capture
or streaming UI is implemented here.

## Search and questions

The memory panel lists the session's stored frames, with optional time range
and content filters. PostgreSQL ranks normalized matches against OCR, labels,
and scene descriptions. A small English and Arabic synonym set supports queries
such as sign, library, door and backpack. This is lexical retrieval with
synonyms, with limited paraphrase coverage. There are no embeddings. The
historical Q&A route picks the best scoped match, then passes its stored
original image, timestamp, and evidence to Qwen. Missing matches return an
uncertainty message and do not call Qwen. Explicit safety queries are declined.
Answers retain the timestamp of their source, can be spoken by the dashboard,
and appear in the historical Q&A list. Selected-image Q&A remains available.

## Privacy and retention

New memory routes require a random 256-bit session token. Only a hash of the
token is stored, and reads and deletes are scoped by that hash. The web tab
retains the token on reload. The development token is a bearer secret, with no
user account or recovery facility. Keep the development server local. Before
using memory on a network, use HTTPS and replace tab tokens with authenticated
user or session ownership. The legacy observation endpoint has no ownership
data and should remain local.

Camera retention is off by default (MEMORY_RETENTION_DAYS=0). To opt into
the proposed seven-day policy, set MEMORY_RETENTION_DAYS=7 and enable memory
before starting FastAPI. The backend schedules a cleanup immediately at
startup and then every hour. Each run removes up to 250 camera-memory frames
strictly older than the UTC cutoff in one transaction. Backlogs are
processed over subsequent runs. The log reports counts and cutoffs.
Linked historical answers are removed by the existing foreign-key cascade.
Manual uploads and legacy observations are outside this policy.

A session owner can explicitly call DELETE /memory/frames?before= with an
ISO 8601 timestamp and their session header, or DELETE /memory/frames/{id}
for one stored frame. Both actions exclude legacy observations.

Content queries try PostgreSQL full-text search with English/Arabic aliases
first. With Qwen enabled, an unmatched content query can check up to eight
recent metadata summaries from the same session and requested time range.
Relative-time questions still select the closest saved timestamp.

## Manual checks

1. Start Qwen and FastAPI as usual, and open the dashboard. Record an English
   or Arabic question. Check that it stays editable until **Ask Question** is
   pressed and that silence prompts a retry. Select an image and play an answer
   through **Speak Answer**.
2. After schema approval and enabling memory, upload a clear image with
   readable text or an object. Verify it appears in Multimedia Memory. Submit
   the same image immediately and verify the duplicate is skipped.
3. Filter by time and try a subject from the image, such as library. Use
   **Show stored image**, then **Ask about history**. Verify the answer
   shows the saved timestamp. Try an unrelated subject and confirm uncertainty.
4. Verify that another independent session cannot retrieve that image or its
   answers. Run retention tests with new test records only.

The dashboard polls backend reachability every 15 seconds and retains legacy observation history.
The memory panel adds a frame timeline and historical Q&A after storage is
enabled. Live display depends on future mobile capture and streaming.
