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

The dashboard can watch the video using **Pair dashboard**. Live mode requests a frame relay without continuous YOLO detection. Voice questions require Whisper and the enabled Qwen backend. Question frames and audio are temporary and do not appear in scan history.

## Features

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

Inference and database access stay on the backend. Only preferences persist on the phone; captured photos use temporary cache. The Scan tab saves individual captures. The Live tab relays temporary JPEG frames over WebSocket. History has no image previews because the backend does not store/serve images. Search endpoints return different fields; details display only returned information. Dates without an explicit timezone use the phone's local timezone. Interface text is English; choosing an Arabic voice does not translate results.

This is a university scene-description prototype, not a navigation aid. Camera, audio, networking and VoiceOver need real-device verification; an exported bundle alone does not establish that they work on the phone.

## SDK 58 verification

The app targets Expo SDK 58 with React Native 0.88.1 and React 19.3.0 to match the user's installed Expo Go. TypeScript, all six API tests, all 20 Expo Doctor checks, and an iOS JavaScript export (`npx expo export --platform ios --no-bytecode`) passed after the upgrade. Native camera, speech and accessibility behavior still need verification on the iPhone.

npm reports three moderate dependency advisories. No forced SDK-changing audit fix was applied.

Photo uploads use an `expo-file-system` File, which provides bytes to Expo 58 multipart encoding. The legacy `{ uri, name, type }` upload object is unsupported by that encoder. The regression test serializes the multipart request and verifies its file field, filename, JPEG MIME type, and image bytes.
