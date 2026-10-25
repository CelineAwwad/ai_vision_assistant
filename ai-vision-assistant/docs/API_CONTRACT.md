# API contract (draft)

## Implemented
- `GET /health` → `200 {"status":"ok","service":"ai-vision-backend"}`

## Proposed; do not call yet
- `POST /frames` — ingest a single frame for processing.
- `GET /frames` — list selected stored frames.
- `POST /questions` — answer a question with evidence.
- `GET /history` — list past Q&A.
- Live video transport — TBD; design after technology testing.

Agree on request/response schemas, security and retention rules **before** implementing the proposed routes.
