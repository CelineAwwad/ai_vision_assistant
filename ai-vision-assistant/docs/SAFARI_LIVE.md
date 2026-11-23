# Expo Go and Safari live camera

Expo Go keeps the existing Scan, History and Settings tabs. The Live tab opens
the system browser. Use Safari as the iPhone's default browser, or open the
camera page directly in Safari. The native Live screen is still available in
development builds that include the WebRTC module.

## One-time Windows and iPhone setup

1. Connect the Windows computer and iPhone to the same trusted Wi-Fi. Run
   `ipconfig` and note the computer's Wi-Fi IPv4 address. Avoid guest Wi-Fi
   and networks that isolate clients. On the computer, install
   [mkcert](https://github.com/FiloSottile/mkcert#installation) from its official
   release or a trusted package manager.
2. Run the following PowerShell commands. Replace the example IP with the
   computer's current LAN address. They install a local development CA on the
   computer and create a server certificate outside the repository.

   ```powershell
   $lan = '192.168.1.20'
   $tls = Join-Path $env:LOCALAPPDATA 'AI Vision Assistant\Safari TLS'
   New-Item -ItemType Directory -Force $tls | Out-Null
   mkcert -install
   mkcert -cert-file (Join-Path $tls 'cert.pem') -key-file (Join-Path $tls 'key.pem') $lan localhost 127.0.0.1 ::1
   $ca = (mkcert -CAROOT).Trim()
   certutil -decode (Join-Path $ca 'rootCA.pem') (Join-Path $tls 'vision-root.cer')
   ```

3. Privately transfer **only** `vision-root.cer` to your own iPhone and open it
   from Files. Install the downloaded profile in Settings, then turn on its
   full trust in **Settings → General → About → Certificate Trust Settings**.
   Verify that the certificate came from your computer. Trusting a root
   certificate allows it to vouch for websites. Keep `rootCA-key.pem` and
   `key.pem` private, and remove the development profile from the phone when
   testing is finished. [Apple certificate instructions](https://support.apple.com/en-ie/102390)
4. On Windows, allow TCP port 5173 for Node and WebRTC UDP traffic for the
   backend Python process on the **Private** network profile only. Exact
   rules depend on your firewall configuration. Keep FastAPI bound to
   loopback. Do not forward either port from the router or run a public
   tunnel. No TURN, external account, or public service is required on a
   compatible LAN.

## Run the project

1. Start the existing Qwen service. In `ai-vision-assistant/backend`, confirm
   the existing multimedia-memory migration has been approved and applied.
   Set `MEMORY_ENABLED=true`, `LIVE_ENABLED=true`, and `VLM_ENABLED=true` in
   the ignored backend `.env`. Keep just one FastAPI process on port 8000.

   ```powershell
   ..\.venv\Scripts\python.exe -m pip install -r requirements-live.txt
   ..\.venv\Scripts\python.exe -m uvicorn app.main:app --env-file .env --host 127.0.0.1 --port 8000
   ```

2. In a separate PowerShell terminal in `ai-vision-assistant/web`, use the
   same certificate folder. Stop an already-running Vite process on 5173
   before starting HTTPS.

   ```powershell
   $tls = Join-Path $env:LOCALAPPDATA 'AI Vision Assistant\Safari TLS'
   $env:VISION_HTTPS_CERT = Join-Path $tls 'cert.pem'
   $env:VISION_HTTPS_KEY = Join-Path $tls 'key.pem'
   $env:VITE_API_URL = '/api'
   npm.cmd exec -- vite --host 0.0.0.0 --port 5173 --strictPort
   ```

   Open `https://localhost:5173` on Windows for the dashboard. Vite serves
   the camera page over HTTPS and proxies allowed same-origin API calls to
   loopback FastAPI. The unauthenticated legacy observation endpoint remains
   accessible through this proxy only from the development computer.
3. Start Expo Go as usual from `ai-vision-assistant/mobile` using
   `npm.cmd start`. In Expo Settings, save
   `https://192.168.1.20:5173/api` with your LAN IP. Confirm that
   `https://192.168.1.20:5173/live-camera` opens in Safari without a
   certificate warning. If the LAN address changes, regenerate the leaf
   certificate for the new address.
4. In Expo Go, tap **Live → Open Live Camera**. The trusted HTTPS page uses
   the Expo app's memory session. The session handoff appears briefly in the URL
   fragment and is removed on page load before sharing the page. Do not
   share the initial launch URL. Tap **Start camera**, grant permission,
   and copy the pairing code to the Windows dashboard's Live camera
   card. Only give the viewing code to the intended viewer.
5. Keep Safari in the foreground, point the camera at a clear view, and
   wait for the useful-frame status. Record an English or Arabic question,
   then review the transcript. Choose **Ask about current scene** or
   **Ask about history**, then **Speak answer**. Recording and questions
   pause automatic analysis. If transcription hits a low-memory error,
   free RAM and use **Retry transcription**. Tap **Resume automatic analysis** when done.
   Stopping the camera or leaving Safari closes the live session. Try
   starting again to test reconnection. Expo Go History uses the same scoped
   memory when launched through the app. Opening the URL directly in a fresh
   Safari tab starts a separate browser memory session.

## Network behavior

HTTPS covers the page, permissions, and API signaling. Video is sent by
WebRTC directly between peers and the FastAPI relay using host ICE candidates.
HTTPS reachability alone does not prove that ICE can connect. Both devices
must be able to reach the computer's UDP candidates. Guest networks, VPNs,
client isolation, and firewall rules can still block it. A different-network
setup would require a separately secured configuration and usually TURN.
The development setup uses local host candidates and a single paired viewer.

If the page opens but video does not connect, first verify the camera
permission, same Wi-Fi, Private profile firewall rules, and the computer's
current IP. If Safari rejects the page, fix certificate authority trust
and the certificate's IP rather than continuing past its warning.
