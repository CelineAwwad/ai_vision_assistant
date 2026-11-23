# AI Vision Assistant mobile

This Expo SDK 58 and React Native app includes the original accessible photo
scan, gallery, settings, and read-aloud controls. Expo Go opens the
[Safari live camera and voice workflow](../docs/SAFARI_LIVE.md). Use the
Safari guide when both developers use Windows and iPhones. The native WebRTC
screen below remains available for native development builds.

## Native development build

1. Use a trusted local Wi-Fi network. Confirm your local PostgreSQL database has
   the existing multimedia-memory migration, following
   [the approved setup](../docs/MULTIMEDIA_MEMORY.md). The live feature adds no database
   migration. Start the existing Qwen server on loopback and keep the existing
   YOLO, EasyOCR and Faster-Whisper models available.
2. In the backend environment install the optional requirements and set
   `MEMORY_ENABLED=true`, `LIVE_ENABLED=true`, and `VLM_ENABLED=true` in the
   ignored backend `.env`. Stop any backend already using port 8000 before
   running the following from `ai-vision-assistant/backend`:

   ```powershell
   ..\.venv\Scripts\python.exe -m pip install -r requirements-live.txt
   ..\.venv\Scripts\python.exe -m uvicorn app.main:app --env-file .env --host 0.0.0.0 --port 8000
   ```

   Use one backend worker. The live peers reside in that worker. Keep this
   development server off public networks. Permit traffic for the backend on
   your private network only. Phone and viewer must be able to reach the
   host's UDP ICE candidates. Host ICE is local only, with no configured TURN.
3. In `ai-vision-assistant/mobile`, run `npm ci`, then
   `npx expo run:android --device` with Android Studio, a compatible JDK, and
   an attached device, or `npx expo run:ios --device` on a Mac with Xcode and
   signing configured. Generated native projects and test output stay ignored.
4. In Settings, enter the computer's LAN address, such as
   `http://192.168.1.20:8000`, and test the connection. If platform policy
   blocks local cleartext HTTP, use a trusted private HTTPS endpoint or
   configure local development networking for the native debug build.
   `localhost` on a phone refers to the phone itself.
5. Start Vite from the web directory and open `http://localhost:5173` on the
   computer. In the phone's **Live** tab, tap **Start live camera** and grant
   camera permission. Paste the phone's pairing code into the dashboard's
   **Live mobile camera** card and click **Connect camera**. The code grants
   video access for the active session and should be shared only with the
   intended viewer.

## Exercise the workflow

- Move the phone camera across a clear scene. The video should keep playing
  while the backend samples frames. The phone shows whether a useful frame
  was saved or rejected. Change the view to produce a new observation.
- Tap **Record question**, choose English or Arabic, and stop recording. Review
  or edit the transcript, then choose **Ask about current scene** or
  **Ask about history**. Use **Speak answer** or the existing automatic speech
  setting. During recording, automatic AI sampling pauses so further samples
  do not compete with voice requests. Use **Resume automatic analysis** to
  restore it. If a sample was already processing, wait and retry.
- Open **History** on the phone and test recent, content, and time searches.
  Select a saved frame to see its image, OCR and objects. Object and text
  modes narrow the server's ranked content results to the selected field.
  The phone keeps
  its own memory session token per server. The dashboard pairing code gives
  access to the live video. It does not share the phone's history credentials.
- Verify denial of camera and microphone permission, disconnecting from
  Wi-Fi, stopping the camera, and leaving the app in the background. Also
  retest gallery selection, HEIC-to-JPEG upload, voice speed, VoiceOver or
  TalkBack, and larger text on the physical device.

## Streaming and storage

Video-only WebRTC sends the camera to FastAPI and relays it to one paired
dashboard viewer. A separate sampler keeps the latest bounded JPEG in
memory. At most one automatic analysis runs per session, and the existing
global inference guard rejects overlapping expensive work. OpenCV, YOLO,
EasyOCR and Qwen analyze sampled frames, and useful frames use the existing
session-scoped PostgreSQL memory. The continuous video is never recorded.
The microphone is recorded separately for transcription, up to 25 seconds.
Historical questions use the same memory API as the web app.

## Checks

```powershell
npm run typecheck
npm test
npx expo export --platform android --no-bytecode
npx expo export --platform ios --no-bytecode
```

A bundle export checks JavaScript packaging. Native camera, microphone,
voices, device permissions and LAN connectivity require the device checks
above.
