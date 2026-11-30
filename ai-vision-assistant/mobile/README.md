# AI Vision Assistant mobile

The Expo Go app includes Scan, History, Settings, and a Live tab. Live sends
JPEG frames directly from Expo Camera over WebSocket to FastAPI. The dashboard
uses a separate WebSocket to view the latest privacy-processed frame.

## Windows and iPhone setup

1. Connect the computer and iPhone to the same trusted Wi-Fi. Note the Wi-Fi
   IPv4 address from `ipconfig`. Allow Node TCP port 5173 on the Windows Private
   network profile. Keep FastAPI on loopback and avoid public port forwarding.
2. Use a trusted HTTPS certificate that covers the computer's LAN IP and
   `localhost`. For a new certificate, generate it with
   [mkcert](https://github.com/FiloSottile/mkcert#installation) outside the repository.
   Transfer only the public development CA certificate to the iPhone, install
   the profile, and enable full trust under **Settings > General > About >
   Certificate Trust Settings**. Keep the server and CA private keys on Windows.
   See [Apple's certificate instructions](https://support.apple.com/en-ie/102390).
3. Start PostgreSQL and the existing Qwen service. The backend uses the existing
   [multimedia-memory schema](../docs/MULTIMEDIA_MEMORY.md) and the existing
   YOLO, EasyOCR and Faster-Whisper models. From `ai-vision-assistant/backend`,
   set `LIVE_ENABLED=true`, `MEMORY_ENABLED=true` and `VLM_ENABLED=true` in
   `.env`, then run:

   ```powershell
   ..\.venv\Scripts\python.exe -m pip install -r requirements-speech.txt
   ..\.venv\Scripts\python.exe scripts/setup_face_privacy.py
   ..\.venv\Scripts\python.exe -m uvicorn app.main:app --env-file .env --host 127.0.0.1 --port 8000 --ws-max-size 1048576 --ws-max-queue 2
   ```

   Run one backend worker so the phone and viewer can use the same in-memory
   pairing session. The face privacy setup verifies the detector checksum and
   keeps its weights in the ignored backend model directory.
4. From `ai-vision-assistant/web`, use the paths to your existing certificates:

   ```powershell
   $env:VISION_HTTPS_CERT = "$env:USERPROFILE\ai-vision-certs\localhost.pem"
   $env:VISION_HTTPS_KEY = "$env:USERPROFILE\ai-vision-certs\localhost-key.pem"
   $env:VITE_API_URL = '/api'
   npm.cmd exec -- vite --host 0.0.0.0 --port 5173 --strictPort
   ```

5. From `ai-vision-assistant/mobile`, run `npm.cmd ci` if dependencies need
   installing, then `npm.cmd start`. Scan the QR code with Expo Go. In the app's
   **Settings**, save `https://192.168.0.102:5173/api`, substituting your
   computer's LAN IP. Vite proxies HTTPS requests and WSS upgrades to FastAPI.
6. Tap **Live > Start live camera** and grant camera permission. On Windows,
   open `https://localhost:5173`, paste the phone's pairing code into **Live
   mobile camera**, and click **Connect camera**. Share the pairing code only
   with the intended viewer.

## Exercise the workflow

- Check that the dashboard receives frames with saving off. Stop and start
  a new session with **Allow saved camera observations** selected. Show a
  clear scene and check the phone's **History** for the image and timestamp.
  Stop the camera to withdraw consent for future saves. Previously saved
  moments can be deleted separately in History.
- Choose English or Arabic, tap **Record question**, and stop recording.
  Review or edit the transcript. Choose **Ask about current scene** or
  **Ask about history**, then **Speak answer**. Automatic analysis pauses
  during the voice workflow. Use **Resume automatic analysis** to restore it.
- Test stopping, reconnecting, Wi-Fi loss, leaving the app in the background,
  and denying the camera or microphone permission. The pairing code gives
  access to the active video session only. History uses a separate session token.

## Streaming and storage

The server defaults to a 2 FPS cap with one frame awaiting acknowledgment.
The dashboard requests its next frame after displaying the current frame.
Automatic analysis samples at most once every 20 seconds by default. Face
blurring runs before frames can be displayed remotely, analyzed, or saved.
With storage consent, the existing OpenCV, YOLO, EasyOCR, and Qwen pipeline
stores useful frames and metadata in the existing PostgreSQL memory tables.
The video stream itself is ephemeral. Speech audio is sent separately for
transcription.

## Checks

```powershell
npm.cmd run typecheck
npm.cmd test
npm.cmd run export:ios
```

The iOS export checks packaging. Camera, microphone, playback, permissions,
and LAN connectivity require physical-device testing.
