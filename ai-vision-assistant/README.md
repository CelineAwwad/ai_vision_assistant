# AI Vision Assistant

Semester project: **An AI That Describes the World Out Loud**.

This is an **initial, mobile-agnostic scaffold**, not the completed AI assistant.

## Project structure
- `backend/`: FastAPI API and Python tests
- `web/`: React + TypeScript dashboard
- `mobile/`: placeholder until professor clarifies native vs PWA
- `docs/`: tech stack, API contract, roadmap
- `tests/`: future end-to-end evaluations

## Prerequisites (Windows)
- Python 3.11 or newer
- Node.js 22 LTS or newer with npm
- Git
- VS Code (recommended)

## 1. Start backend (PowerShell)
From the project root:

```powershell
cd backend
py -3 -m venv .venv
.\.venv\Scripts\Activate.ps1
python -m pip install -r requirements-dev.txt
python -m uvicorn app.main:app --reload
```

Open http://127.0.0.1:8000/health ; expected result:
`{"status":"ok","service":"ai-vision-backend"}`

If PowerShell blocks activation, skip it and run `.\.venv\Scripts\python.exe -m pip install -r requirements-dev.txt` and `.\.venv\Scripts\python.exe -m uvicorn app.main:app --reload` instead.

Backend tests (from `backend/`):

```powershell
python -m pytest
```

## 2. Start dashboard (another PowerShell window)
From the project root:

```powershell
cd web
npm install
npm run dev
```

Open http://127.0.0.1:5173 — dashboard should show **Backend: Connected** when FastAPI is running.

Vite uses `.env` with `VITE_API_URL` if backend URL changes; see `web/.env.example`.

## 3. Push to GitHub (repo created on GitHub first)
From the extracted `ai-vision-assistant/` folder:

```powershell
git init
git branch -M main
git add .
git commit -m "Initial project scaffold"
git remote add origin https://github.com/YOUR_USERNAME/ai-vision-assistant.git
git push -u origin main
```

Create an **empty private** GitHub repository (do not initialize with README, `.gitignore`, or license) before running the remote commands. Git authentication may open a browser or require Git Credential Manager. Never commit keys, `.env`, captured faces, audio or stored frames.

## 4. Partner setup
Invite your partner under GitHub repository **Settings → Collaborators**. Once accepted:

```powershell
git clone https://github.com/YOUR_USERNAME/ai-vision-assistant.git
cd ai-vision-assistant
```

Then repeat backend and dashboard setup. For teamwork, create feature branches and open pull requests instead of both pushing to `main` directly.

## Status
- Implemented: `/health`, basic web status page and backend test.
- Not implemented: streaming, image upload, database, OCR, AI, speech, mobile.
- Pending: professor's decision regarding PWA/native mobile app.
