# AI Vision Assistant mobile

React Native and Expo SDK 58 prototype for a physical iPhone with compatible Expo Go. No app-store publishing or native build is required for this workflow.

## Start

From this directory:

```powershell
npm install
npm start
```

Install Expo Go on your iPhone, connect both devices to the same Wi-Fi, and scan the terminal QR code using the iPhone Camera app. If prompted, sign into the same free Expo account on the computer (`npx expo login`) and phone. Allow local-network access. This project targets SDK 58 to match the Expo Go version on your iPhone. After upgrading dependencies, stop the old server with Ctrl+C, run `npm start -- --clear`, and scan the new QR code.

## Connect the backend

Start Docker Desktop, then in a separate terminal:

```powershell
docker start ai-vision-db
cd "C:\Users\Sajed Nasser\Desktop\ai_vision_assistant\ai-vision-assistant\backend"
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
.\.venv\Scripts\python.exe -m uvicorn app.main:app --host 0.0.0.0 --port 8000
```

Run `ipconfig` and find the computer's Wi-Fi IPv4 address. In the app Settings, enter `http://YOUR_WIFI_IPV4:8000`, then tap **Test connection and save**. Localhost on the phone refers to the phone, not the computer. If blocked, allow Python and Node through Windows Firewall on your private network. Open the server's `/health` URL in iPhone Safari to check connectivity independently.

The existing backend schema (including pgvector and the frames embedding column) must be installed. The backend merge must be reviewed separately; the mobile app does not finish or commit that merge. Initial inference may download models and take longer. The app waits up to three minutes for analysis and never automatically retries uploads, to avoid duplicate rows.

## Live camera

Start FastAPI, open **Live** in Expo Go, and choose **Start camera and microphone**. Grant camera and microphone access. Point at the scene, ask a question in your saved speech language (English by default, or Arabic in Settings), then pause for about a second. The app transcribes the utterance, checks for a question or visual request, and sends the frame from when you began speaking to Qwen. It reads the answer, then listens again. **End live session**, changing tabs, or backgrounding the app ends capture.

The dashboard can watch the video using **Pair dashboard**. Live mode requests a frame relay without continuous YOLO detection. Voice questions require Whisper and the enabled Qwen backend. Question snapshots are saved in the live frame archive. Audio recordings are temporary.

While streaming, ask about the current view or an earlier moment aloud. Examples include “Describe the previous frame”, “What was on the table one minute ago?” and “What did the sign I passed earlier say?” Arabic examples include “شو كان قدامي قبل دقيقة؟” and “صف الصورة السابقة”. The backend routes these through `POST /live/{code}/ask`. Time references use the snapshot from when speaking started. The camera continues sending and saving frames while the answer is prepared and spoken.

Earlier-frame questions use retained images from the current live session. Specific times select the nearest available frame within a short tolerance. Broad questions search up to 24 evenly sampled earlier frames, in groups of six, then answer from the selected full image. This sampling can miss brief appearances. The app shows the selected frame time and includes its approximate age in speech. If an image cannot be found, the app asks for a more specific time. Tab cleanup is planned separately.

## Features

The **Frames** tab displays saved live captures and scans with stored images, newest first. Select an image and tap **Ask by voice**. Whisper transcribes the question in the saved language, Qwen answers using that selected historical image, and Piper reads the answer. You can keep asking about the same image until you tap **Stop voice questions** or leave the screen. Voice capture pauses when the app goes into the background. Use **Load older frames** to browse beyond the first 24 images. Expired live images report an error and can be removed from the view by refreshing.

The gallery uses `GET /saved-frames` with a timestamp, source and ID cursor. Scan questions use `POST /saved-frames/scans/{id}/question`; live questions use the existing saved-live-frame endpoint. Restart FastAPI after updating to load the new routes.

- Native camera and photo selection; converts HEIC to JPEG and limits width to 1600 pixels.
- Quality guidance, partial results, storage errors, scene descriptions, detected objects, and OCR.
- Read-aloud and stop controls. Automatic speech is opt-in; speed and English/Arabic voice preferences persist locally.
- Recent frames, semantic, object, text and time searches.
- VoiceOver labels, large controls, text scaling, safe-area layout.

## Checks

```powershell
npm run typecheck
npm test
npx expo install --check
npm run export:ios
```

Device acceptance checklist:

1. Connect to `/health` from the phone and save the server address.
2. Deny camera access and verify photo selection and the Settings shortcut remain available.
3. Capture a clear, textured scene; verify results and saved History.
4. Capture a blurry or dark scene; verify retry guidance and no false saved confirmation.
5. Select an HEIC photo and confirm JPEG upload works.
6. Test all search modes, empty results, and a disconnected server.
7. Enable VoiceOver and larger text; check controls, tabs and reading order.
8. Test speech, stop, voice language and speed. Turn off iPhone Silent Mode if speech is inaudible.

## Scope

Inference and database access stay on the backend. Only preferences persist on the phone; captured photos use temporary cache. The Scan tab saves individual captures. The Live tab sends up to two JPEG frames per second over WebSocket. The backend blurs detected faces before relay, inference and storage. The dashboard displays saved live images and supports questions about selected frames. Search endpoints return different fields; details display only returned information. Dates without an explicit timezone use the phone's local timezone. Interface text is English; choosing an Arabic voice does not translate results.

This is a university scene-description prototype, not a navigation aid. Camera, audio, networking and VoiceOver need real-device verification; an exported bundle alone does not establish that they work on the phone.

## SDK 58 verification

The app targets Expo SDK 58 with React Native 0.88.1 and React 19.3.0 to match the user's installed Expo Go. TypeScript, all six API tests, all 20 Expo Doctor checks, and an iOS JavaScript export (`npx expo export --platform ios --no-bytecode`) passed after the upgrade. Native camera, speech and accessibility behavior still need verification on the iPhone.

npm reports three moderate dependency advisories. No forced SDK-changing audit fix was applied.

Photo uploads use an `expo-file-system` File, which provides bytes to Expo 58 multipart encoding. The legacy `{ uri, name, type }` upload object is unsupported by that encoder. The regression test serializes the multipart request and verifies its file field, filename, JPEG MIME type, and image bytes.


### Live frame storage, warnings and neural speech

Install backend speech dependencies and download the local models once, from the backend directory.

```powershell
.\.venv\Scripts\python -m pip install -r requirements-speech.txt
.\.venv\Scripts\python scripts/setup_live_models.py
Get-Content db/002_live_frames.sql -Raw | docker exec -i ai-vision-db psql -v ON_ERROR_STOP=1 -U vision_user -d vision_db
```

Piper supplies the English Lessac high-quality voice and Arabic Kareem medium voice. Expo Audio plays the returned WAV. The backend keeps one voice loaded at a time. Speech files on the phone are deleted after playback or cancellation.

The default archive interval is five seconds, with 120 frames per session and 1,000 live frames across sessions. Oldest live snapshots and their cached answers are removed at those limits. Set LIVE_SAVE_INTERVAL, LIVE_SESSION_FRAMES and LIVE_TOTAL_FRAMES in backend/.env to adjust them. A question also saves the current backend frame when speaking starts. Images use PostgreSQL BYTEA in live_frames.image and, for new standard scans, frames.image. Repeating the same question about a retained frame reuses its cached answer. Binary storage avoids re-uploading that image, while new questions still require model inference.

Qwen checks a sampled blurred frame for a closed door, a foreground obstacle, or a warning sign about every ten seconds while listening. Checks pause for a spoken question, expire after ten seconds, and report unavailable if the model fails. Repeated spoken warnings have a twenty-second cooldown. These are experimental visual observations and may miss hazards or report false positives. Continue using established mobility aids.

Face blurring runs on the backend. The phone's native camera preview shows the original camera view. YuNet can miss faces, especially profiles, small faces, or occluded faces. If the face detector fails, that frame is dropped from relay and storage. Snapshot persistence and speech playback errors allow listening to resume.

The saved live archive is available in the web dashboard, including after streaming stops. Local API endpoints are GET /live/recordings, GET /live/{code}/frames, GET /live/{code}/frames/{id}/image, POST /live/{code}/snapshot, POST /live/{code}/frames/{id}/question and POST /speech. Question requests accept JSON with question and language. Speech requests accept text, language and rate. Deploy within the project's trusted local network.
