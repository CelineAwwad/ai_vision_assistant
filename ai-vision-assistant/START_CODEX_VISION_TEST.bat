@echo off
setlocal
cd /d "%~dp0"
echo CODEX TEST: Images and questions are sent to your signed-in Codex account.
echo Stop the backend on port 8000 first. Stop Qwen if you want to free RAM.
echo Closed-door checks are enabled. Sidewalk-obstacle and depth models are disabled.
pause
if not exist "backend\models\doorway\doorway_seg_yolo26n.onnx" goto missing_detectors
start "AI Vision - Codex Adapter" cmd /k "cd /d backend && .venv\Scripts\python.exe -m uvicorn app.codex_vision_bridge:app --host 127.0.0.1 --port 8083"
set "VLM_ENABLED=true"
set "VLM_BASE_URL=http://127.0.0.1:8083"
set "CODEX_VISION_TEST=1"
set "OBSTACLE_PROVIDER=pretrained_doors"
start "AI Vision - Codex Backend" cmd /k "cd /d backend && .venv\Scripts\python.exe -m uvicorn app.main:app --host 0.0.0.0 --port 8000"
echo Keep the database and Expo running. Wait for both servers to start.
echo Revert: close these two terminals, then run START_AI_VISION.bat.
pause

exit /b 0
:missing_detectors
echo Detector weights missing. Run: backend\.venv\Scripts\python.exe backend\scripts\setup_pretrained_hazards.py
pause
exit /b 1
