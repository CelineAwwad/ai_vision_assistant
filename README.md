# AI Vision Assistant

### An AI That Describes the World Out Loud

**Multimedia Database and Image Processing — Fall 2026–2027**  
Faculty of Engineering and Technology · Department of Computer and Communication

AI Vision Assistant is a university assistive prototype for blind and visually impaired users. An iPhone streams camera images to a local backend; the user can ask spoken questions in English or Arabic and hear grounded responses. The system also stores periodic privacy-processed snapshots for historical questions and displays the live view on a browser dashboard.

> **Safety:** This is **not** a navigation or collision-prevention system and does not replace a white cane or guide dog. Environmental warnings are experimental; silence does not mean a clear path.

## Features and scope

| Area | Functionality | Status / scope |
|---|---|---|
| Live streaming | Expo Camera JPEGs over WebSocket to FastAPI; code-paired React dashboard | Live feed tested successfully on the partner’s iPhone; FPS measurement pending |
| Live voice | Foreground audio streaming, pause detection, Faster-Whisper transcription, automatic English/Arabic selection, spoken Qwen answers, listening resumes | Live voice interaction tested successfully on the partner’s device; quantitative accuracy measurements pending |
| Photo scan | Blur/exposure/duplicate screening, YOLO11n objects, EasyOCR English/Arabic text, local Qwen answers | Quality gates apply to standard scans, **not** every live snapshot |
| Multimedia archive | Standard scans with searchable metadata, binary JPEG, optional vector embedding; separate live snapshots with time/session/image | Archive schemas differ |
| Historical search | Time-based live lookup, Qwen selection from sampled live images; pgvector semantic search for standard scans | Search accuracy unmeasured |
| Privacy | YuNet face detection and Gaussian blurring before live relay/storage; session pairing | Face detection can miss faces; live snapshots save automatically |
| Environmental warnings | Sampled Qwen observations of doors, foreground obstacles and signs; audible cues | Experimental and not reliable for collision avoidance |
| Retention | Count-based pruning of live archive | No age-based expiry in this branch |

## Technology stack

| Layer | Technologies and role |
|---|---|
| Mobile | Expo SDK 58, React Native 0.88.1, React 19.3.0, TypeScript, Expo Camera, Expo Audio, AsyncStorage |
| Dashboard | React 19, TypeScript and Vite, for live viewing, results and archive |
| API | Python, FastAPI, Uvicorn, SQLAlchemy and psycopg; HTTP and WebSockets |
| Database | PostgreSQL with pgvector, `BYTEA`, JSONB and timestamped records |
| Image processing | OpenCV, NumPy, Pillow; blur/exposure/difference hash, face blurring and OCR crops |
| Detection and OCR | Ultralytics YOLO11n; EasyOCR English/Arabic |
| Visual AI — local | Qwen2.5-VL-3B-Instruct through llama.cpp; standard local vision-language analysis |
| Visual AI — alternative | Codex CLI test adapter; sends question images to the remote Codex service (requires account connectivity and authorization) |
| Semantic retrieval | Sentence Transformers `all-MiniLM-L6-v2`, 384-dimensional embeddings for standard scan metadata |
| Speech recognition | Faster-Whisper Small, typically CPU INT8 |
| Speech synthesis | English Piper Lessac; Arabic FastPitch + Vocos + Shakkelha via `tts_arabic` |

**AI processing options:** The project contains a **local Qwen mode** and an **alternative Codex CLI testing mode**. Qwen processes images locally; Codex CLI sends image/question content to a remote service and therefore requires connectivity and appropriate privacy consent. Experimental door and relative-depth providers are separate from the normal local-Qwen workflow.

## Architecture and workflow

```mermaid
flowchart LR
    C[Expo camera] -->|JPEG WebSocket| F[FastAPI live session]
    F --> P[YuNet face blur]
    P --> D[Paired React dashboard]
    P --> S[(PostgreSQL live snapshots)]
    P --> W[Sampled Qwen warning checks]
    M[Expo microphone] --> STT[Faster-Whisper]
    STT --> QA[Current or historical Q&A]
    S --> QA
    QA --> V[Local Qwen via llama.cpp]
    QA -. optional CLI test mode .-> X[Codex CLI remote service]
    V --> T[Local speech synthesis]
    X -. test adapter results .-> T
    T --> A[Expo audio playback]
    W --> A
    U[Photo scan/upload] --> CV[Quality, YOLO, EasyOCR]
    CV --> E[(Scan archive + pgvector)]
```

**Two different paths:** Standard photo scans undergo quality filtering, object recognition, OCR and metadata/embedding storage. The live feed runs separately, blurring and relaying images while periodically saving live JPEG snapshots. Historical Q&A can use previous live snapshots. Not every live snapshot has YOLO/OCR metadata.

## Mobile interaction and accessibility

- The saved server address can trigger an attempt to start Live after a three-second startup timer. Users also have permission, start and end controls.
- During active Live use, Expo Audio streams 16 kHz mono PCM. Speech-energy and pause detection enable hands-free spoken questions **in the foreground**; the app resumes listening after spoken answers.
- Faster-Whisper selects English or Arabic from the utterance. Live does **not** require editable transcript confirmation before submitting a question.
- Voice indicators, spoken cues, labeled controls and accessible announcements make the mobile workflow easier to use. Full accessibility support should not be assumed solely from those controls.
- Backgrounding the app or leaving Live ends capture.

## Database, search, and privacy

**Standard scan archive:** `observations` holds earlier results. `frames` can contain the binary JPEG in `BYTEA`, image properties, OCR, object labels, descriptions, timestamps, and an optional `vector(384)` embedding. The semantic search endpoint ranks up to ten embedded scan records by vector similarity over metadata.

**Live archive:** `live_frames` stores privacy-processed JPEG bytes, a session code and capture time. `live_frame_answers` caches responses for frame/question/language; `live_questions` holds question records. Live frame storage is automatic after capture is authorized—**there is no separate saving ON/OFF switch in this branch**. Up to 24 sampled historical live frames may be compared in sheets of six through Qwen; relative-time lookup finds the nearest retained frame in the current session.

**Retention:** Each new live insertion prunes by count: defaults are `LIVE_SESSION_FRAMES=120` and `LIVE_TOTAL_FRAMES=1000`. This is **not** a seven-day policy. There is no implemented age-based live expiry. Separate scoped memory APIs have deletion endpoints but do not manage the live archive.

**Privacy limitations:** YuNet+Gaussian blur protects detected faces in relayed/stored live frames; small, profile and occluded faces can be missed. The LAN architecture and pairing codes should not be described as account-based authentication or full anonymization. Obtain consent from everyone taking part in tests and avoid sensitive scenes.

## Frame limits and scheduling

| Component | Configured behavior — not a measured rate |
|---|---|
| Capture/transport | JPEG after acknowledgment plus 500 ms, approximately **2 FPS ceiling** before processing/network overhead |
| Frame validation | JPEG only; maximum 1 MiB and 2 megapixels |
| YOLO background | Optional, at most once/second; **disabled by default for the mobile live publisher** |
| Live snapshots | Default minimum 5 seconds between periodic saves; question-triggered snapshots may add saves |
| Live retention | 120 frames per session, 1,000 total (defaults); count-based pruning |
| Historical retrieval | 24 sampled images max, 6 per sheet, 45 s overall search budget |
| Qwen | One concurrent inference slot, questions wait up to 10 s, 180 s visual HTTP read timeout |
| Spoken question | Approximately 1.15 s silence trigger, maximum 24 s per utterance |
| Warning checks | Normal Qwen checks at least 2 s apart, one check in flight, 20 s repeat cooldown |

A warning can be delayed or missed because inference shares resources; no reliable distance measurement or guaranteed question-priority suppression is established.

## Windows setup

**Prerequisites:** Windows, Python, Node/npm, an iPhone with compatible Expo Go, PostgreSQL with pgvector, model downloads, and phone/computer on a trusted LAN. Do not commit `.env`, models or keys. The database commands below are **for a fresh approved database only**, not an existing project database.

**1. Start existing database container (if provisioned):**

```powershell
docker start ai-vision-db
```

For a **new, empty** database, from `ai-vision-assistant/backend`:

```powershell
Get-Content db/schema.sql -Raw | docker exec -i ai-vision-db psql -v ON_ERROR_STOP=1 -U vision_user -d vision_db
Get-Content db/002_live_frames.sql -Raw | docker exec -i ai-vision-db psql -v ON_ERROR_STOP=1 -U vision_user -d vision_db
```

`db/001_multimedia_memory.sql` is separate and optional for `MEMORY_ENABLED=true`.

**2. Backend environment and models:** From `ai-vision-assistant/backend`:

```powershell
py -3 -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements-speech.txt
.\.venv\Scripts\python.exe -m pip install --no-deps -r requirements-arabic-speech.txt
.\.venv\Scripts\python.exe -m pip install gdown
.\.venv\Scripts\python.exe scripts/setup_live_models.py
.\.venv\Scripts\python.exe scripts/setup_arabic_speech.py
.\.venv\Scripts\python.exe -c "from faster_whisper.utils import download_model; download_model('small')"
```

Copy `backend/.env.example` to `backend/.env` if needed, configure `DATABASE_URL`, set `VLM_ENABLED=true` and use the correct `VLM_BASE_URL` for Qwen. Model weights must be installed separately.

**3. Local Qwen**, in a directory containing the runtime and model files (documented GPU-offload example):

```powershell
.\runtime\llama-server.exe -m .\Qwen2.5-VL-3B-Instruct-Q4_K_M.gguf --mmproj .\mmproj-Qwen2.5-VL-3B-Instruct-Q8_0.gguf -ngl 99 --ctx-size 2048 --parallel 1 --alias qwen2.5-vl-3b --host 127.0.0.1 --port 8082
```

Adjust GPU offloading to your laptop capabilities and ensure `VLM_BASE_URL` matches the selected port; the backend's fallback port is 8081.

**4. Start each app in a separate terminal:**

```powershell
# backend/
.\.venv\Scripts\python.exe -m uvicorn app.main:app --host 0.0.0.0 --port 8000

# mobile/
npm.cmd ci
npm.cmd start -- --lan

# web/
npm.cmd ci
npm.cmd run dev
```

In Expo Go, configure `http://<Windows-Wi-Fi-IP>:8000`; the normal branch documents **HTTP/WS** on a trusted LAN. Open the dashboard at `http://127.0.0.1:5173` on the laptop. This branch does **not** include the HTTPS proxy assumed in PR #14's setup instructions. Do not use this unsecured LAN configuration on public networks or for sensitive user data.

## Testing and performance

Testing was assessed on **2 December 2026**, using the selected `feature/codex-cli-added` implementation. This section distinguishes automated checks, controlled component benchmarks, and feedback from physical-device use. Component benchmarks **do not** represent complete end-to-end iPhone response times.

### Testing environment

- **Laptop:** Dell G5 5500; Intel Core i7-10750H (6 cores / 12 threads); 15.77 GiB usable RAM; NVIDIA GeForce GTX 1660 Ti (6 GiB VRAM); Windows 10 Pro.
- **Mobile device:** iPhone 15 Pro, iOS 27.2.1 (team-reported).
- **AI modes:** Remote Codex CLI test adapter and local Qwen option. Codex CLI version 0.171.0 was used for component tests; the remote model was not explicitly pinned. Local Qwen could not be benchmarked because of a reported insufficient-RAM issue.

### Automated verification

| Check | Result |
|---|---|
| Backend pytest | **203 passed**, 0 failed, 0 skipped |
| Mobile tests | **32 passed**, 0 failed |
| Mobile TypeScript | **Passed** |
| Web TypeScript | **Passed** |
| Web production build | **Passed** |
| iOS JavaScript/assets export | **Passed** (not a native iOS compilation or physical-device test) |

### Controlled performance measurements

| Component benchmark | Result | Scope |
|---|---|---|
| Codex CLI visual answer — English | **3.87 s average** (3 trials) | Image + written question → complete answer |
| Codex CLI visual answer — Arabic | **4.11 s average** (3 trials) | Image + written question → complete answer |
| English TTS, warmed | **0.35 s average** (2 trials) | WAV synthesis only, not phone playback |
| Arabic TTS, warmed | **0.13 s average** (2 trials) | WAV synthesis only, not phone playback |
| EasyOCR initial / warmed | **13.96 s first call** / **0.056 s warm average** | Warm average over 5 trials |

The Codex measurements **exclude** phone capture, network streaming, microphone input, speech recognition, retrieval, and audible playback. Cold-start overhead affects the first use of OCR and speech models.

### Small controlled accuracy checks

| Test | Result | Important qualification |
|---|---|---|
| Codex image-answer fixtures | **6/6 correct** | Simple synthetic shapes and colors; not real-world accuracy |
| English OCR fixtures | **3/3 correct** | Clean rendered text after normalization |
| Arabic OCR fixtures | **3/3 correct** | Clean rendered text after normalization |
| Closed-door diagnostic images | **3/3 classified as expected** | 1 positive and 2 negatives; archived images, not live accuracy |

### Real-device feedback and remaining measurements

The team reported that **live camera streaming and live voice interaction worked on an iPhone in Codex CLI mode**. The team also reported insufficient RAM when using local Qwen. These are functional observations rather than controlled performance measurements.

| Metric | Status |
|---|---|
| Actual live FPS and streaming latency | Not measured |
| Spoken English/Arabic question-to-answer latency | Not measured |
| Time until answer is audible on iPhone | Not measured |
| Historical retrieval accuracy | Not measured |
| Real-world scene-answer and camera OCR accuracy | Not measured |
| Live warning false-alarm/miss rate and delay | Not measured |
| CPU/RAM while live streaming | Not measured |
| Formal VoiceOver / visually impaired user assessment | Not measured |

The recorded checks do **not** prove live navigation safety, general obstacle coverage, or real-world model accuracy. General obstacle/depth models were disabled in the selected Codex launcher; closed-door warnings remain experimental.

## Known limitations and future work

1. **Local Qwen resource demand:** The team reported insufficient available RAM for reliable Qwen use. Codex CLI was usable in their experience but relies on a remote authenticated service with network and account dependencies.
2. **Cold-start delays:** Initial OCR took 13.96 seconds in the controlled component test, compared with approximately 0.056 seconds per warm request. Speech synthesis also has model-startup overhead.
3. **Speech and image reliability:** Background noise, language switching, small signs, poor lighting and rapid motion can affect recognition; real-world accuracy has not been quantified.
4. **Sampling and memory:** Around a 2 FPS *configured ceiling* and periodic five-second snapshots may miss brief scenes. Historical sampling and incomplete embeddings may also exclude a relevant frame.
5. **Experimental hazard detection:** Only limited archived closed-door checks were measured. General obstacle/depth providers were disabled for the selected Codex launcher; no reliable collision distance or safe-route guarantee exists.
6. **Privacy and deployment:** Live snapshots are saved automatically without a separate storage switch. Face detection can miss faces; count-based pruning is not age-based expiration. Production-grade network access and authorization are outside the current prototype.
7. **Further evaluation:** Actual live FPS, end-to-end voice latency, historical recall accuracy, live warning performance and a formal VoiceOver evaluation remain unmeasured.

## Team responsibilities

The following division of work was confirmed by the two team members.

| Responsibility | Team member |
|---|---|
| Image processing (OpenCV) | Celine Awwad |
| Object detection and OCR (YOLO / EasyOCR) | Celine Awwad |
| Vision-language AI integration (Qwen) | Celine Awwad |
| Speech recognition and speech output (STT / TTS) | Celine Awwad |
| Multimedia memory and historical search | Celine Awwad |
| Mobile application (React Native / Expo) | Sajed Nasser |
| Web dashboard (React) | Sajed Nasser |
| Backend and APIs (FastAPI) | Sajed Nasser |
| Database design and storage (PostgreSQL) | Sajed Nasser |
| Privacy and face blurring | Sajed Nasser |
| Obstacle and closed-door warnings | Sajed Nasser |
| Live camera streaming (WebSocket) | Celine Awwad and Sajed Nasser |
| Testing, debugging, and system integration | Celine Awwad and Sajed Nasser |
