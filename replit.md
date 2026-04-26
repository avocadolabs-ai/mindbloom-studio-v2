# Project Overview

This is a React + TypeScript + Vite frontend application migrated from Lovable to Replit.

## Stack

- **Framework**: React 18 with TypeScript
- **Build Tool**: Vite 5
- **Styling**: Tailwind CSS with shadcn/ui components
- **Routing**: React Router DOM v6
- **State/Data**: TanStack Query (React Query)
- **Forms**: React Hook Form + Zod validation
- **Animation**: Framer Motion
- **Charts**: Recharts

## Development

Run the app with `npm run dev` — it starts on port 5000.

## Project Structure

- `src/` — all application source code
  - `pages/` — route-level page components (Index, History, Notes, Exam, Pricing, Invite, Legal)
  - `components/` — reusable UI components (includes shadcn/ui)
  - `hooks/` — custom React hooks
  - `lib/` — utility functions and API client (`api.ts`)
- `server/` — FastAPI backend (uvicorn on port 8000)
  - `notes.py` — Knowledge Base CRUD on replit.db (Phase 2)
  - `exam.py`, `history.py`, `memory.py` — feature modules
- `public/` — static assets
- `index.html` — HTML entry point

## Roadmap
- **Phase 1 (done)**: Multilingual AI agent for learning + content creation (7 langs, exam practice, history, memory).
- **Phase 2 (in progress)**: AI-driven personal knowledge management — `/notes` page (T7+T8 done), one-click save from generated content (T9), auto-archive exam mistakes (T10), Agent RAG over notes (T11), spaced-repetition review (T12).
- **Phase 3 (future)**: Content creator full workflow tool.

## Deployment

This is a static frontend app. Build with `npm run build` which outputs to `dist/`.
