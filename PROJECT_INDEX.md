## Project Index (local)

Repo root: `mindbloom-studio-main\mindbloom-studio-main`

### Frontend (Vite)

- **Entry HTML**: `index.html`
- **React entry**: `src/main.tsx`
- **App root**: `src/App.tsx`
- **Dev server**: `vite.config.ts` → `server.port = 5000`
- **Proxy to backend**: `vite.config.ts` → `server.proxy["/api"].target = "http://127.0.0.1:8000"`
- **Scripts**: `package.json`
  - `npm run dev` (vite)
  - `npm run build` (vite build → outputs `dist/`)

### Backend (FastAPI)

- **App entrypoint**: `server/main.py`
  - `app = FastAPI(...)`
  - endpoints are declared directly as `@app.get("/api/...")`, `@app.post("/api/...")`, etc.
  - local run block: `uvicorn.run("server.main:app", ..., port=8000, reload=True)`
- **Python deps**: `requirements.txt`
- **Env loading**: `server/main.py` calls `load_dotenv()` (expects `.env` in repo root)

### Frontend ↔ Backend integration

- Frontend uses relative paths like `fetch("/api/...")` (see `src/lib/api.ts`), which relies on Vite proxy in dev.

### Replit migration notes (things to watch)

- Replit artifacts present: `.replit`, `replit.md`
- Backend still imports `from replit import db` in `server/main.py` and other modules.
- `start.sh` exists (bash); on Windows you’ll likely run uvicorn directly in PowerShell instead.

### Local run (Windows / PowerShell)

From this folder (`mindbloom-studio-main\mindbloom-studio-main`):

- **Backend (8000)**:
  - `python -m uvicorn server.main:app --host 0.0.0.0 --port 8000 --reload`
- **Frontend (5000)**:
  - `npm install`
  - `npm run dev`

