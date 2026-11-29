# Technology stack (working decisions)

| Component | Decision | Status |
|---|---|---|
| Backend API | Python + FastAPI | Selected |
| Web dashboard | React + TypeScript + Vite | Selected (initial UI) |
| Image processing | OpenCV | Planned, not installed |
| OCR | EasyOCR (candidate) | To evaluate |
| Object detection | YOLO family (candidate) | To evaluate |
| Database | PostgreSQL + pgvector | Planned, not installed |
| Image storage | Local directory for prototype | Planned |
| AI/VLM | To select based on hardware/cost | Pending |
| Speech recognition | Whisper (candidate) | Pending |
| Speech playback | To select after mobile decision | Pending |
| Live video | WebSocket JPEG frames | Expo Go to FastAPI and paired dashboard |
| Mobile | Native app vs PWA | Pending professor decision |
| Team source control | Git + GitHub | Selected |

## Ground rules
- No facial recognition.
- Minimize stored frames and delete old data.
- Test only with consenting participants.
- Do not assert that an environment is safe.
- Admit uncertainty rather than making up visual details.
- Support at least two of English, French, Arabic.

## Current scope
Only the FastAPI `/health` route and a React page consuming that route are implemented.
Streaming, AI, OCR, frame ingestion, data storage, and the mobile client are **not implemented**.
