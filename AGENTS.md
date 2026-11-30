# Life Story Preservation Agent - Agent Instructions

## Project Context
- **Primary user**: 80-year-old mother, Polish-speaking only, mobile-first (Android PWA)
- **Language**: Polish (MVP), English (bootcamp demo)

## Key User Experience Requirements
- Large text (min 18px), large buttons (min 48x48px touch targets)
- Voice-primary interaction with obvious record button
- Handle "I don't remember/know" gracefully
- Max 2-3 taps to any function
- Warm, patient, empathetic responses (Catholic user - sensitive to faith topics)

## Tech Stack
- **Frontend**: React 18 PWA, Tailwind CSS (custom components), React Context + local state, MediaRecorder API
- **Backend**: Python 3.12, FastAPI, OpenAI Python SDK, asyncpg + PostgreSQL 15 (VPS), local filesystem storage, Firebase Auth (firebase-admin)
- **AI**: OpenAI GPT-4o-mini (LLM), Whisper (STT), GPT-4o-mini-tts (TTS)

## Domain Concepts
Canonical vocabulary lives in `GLOSSARY.md`. Key terms:
- **Storyteller**: The person who owns and tells Stories.
- **Story**: A single entry on the timeline; either a **Captured Story** (told directly) or a **Meta-story** (composed from 2+ Source Stories). Once Complete, it has a Title and a Narrative.
- **Narrative**: The AI-generated, read-only written telling of a Story.
- **Follow-up Question**: AI-generated question to deepen a Captured Story.
- **Timeline**: A Storyteller's Stories ordered by Time Anchor.
- **Export**: An action producing a shareable document from Complete Stories (not tracked).

Note: **Session** is not a domain concept; it is the transient capture flow.

## Important Constraints
- Generator-Reviewer pattern for grounded summaries (no hallucination)
- All API routes require auth except `/auth/*`
- PWA must work on Android Chrome
- Audio format: webm via MediaRecorder API

## Dev Commands
- Backend: `cd app && uv run uvicorn main:app --reload`
- Frontend: `npm run dev` (Vite)
- Backend tests: `cd app && uv run pytest`
- Frontend tests: `npm test` (vitest) or `npm run test:run`
- Lint/Typecheck: Run per-stack (check package.json / pyproject.toml)

## Running Locally for Manual Testing

### Start Backend (Terminal 1)
```bash
cd app && uv run uvicorn main:app --reload
```
- Runs on: http://localhost:8000
- Health check: http://localhost:8000/health

### Start Frontend (Terminal 2)
```bash
npm run dev
```
- Runs on: http://localhost:5173
- Auto-proxies `/api/*` → http://localhost:8000

### Testing Flow
1. Open http://localhost:5173
2. Enter email on login screen → "Send Magic Link"
3. Check email for magic link → click it
4. Redirects to Timeline (protected route)

## Testing Requirements
- ALL new features must include tests
- Backend: pytest for API routes and services
- Frontend: Vitest + React Testing Library for components/hooks
- Run tests after implementation

## Git Operations - IMPORTANT
- **DO NOT automatically commit and push changes**
- Always ask the user before committing: "Ready to commit - shall I proceed?"
- Wait for explicit confirmation before running git push
- Exception: Only if user explicitly asks to commit/push

## Important Notes
- Python imports require running from app/ directory (e.g., `cd app && uv run uvicorn main:app`)
- The project uses self-hosted PostgreSQL 15 (asyncpg) for data and a local filesystem volume for audio storage
- The project uses Firebase for Auth
- Use local `.env` for credentials (never commit to git)
- **Always check whether the API you are going to use is up-to-date (year: 2026) and in line with installed versions of libraries. SDKs and APIs evolve; verify the installed version matches the documentation and examples you are following.**

## Critical Files
- `app/` - FastAPI backend (routes, schemas, services, repositories)
- `src/` - React frontend (screens, components, hooks)
- `deploy/backend/init.sql` - database schema

## What Makes This Project Unique
1. Target user is elderly - accessibility drives UI decisions
2. Polish language first-class support
3. Generator-Reviewer pattern for factual grounding
4. Contextual enrichment (planned): Wikipedia historical facts for story timeframe (world + Poland)

## Design Documentation
- `docs/system-design.md` - design document for the application - keep it up-to-date as new features are added

When implementing:
- Use `app/`/`src/` directory structure per this file (not `backend/`/`frontend/`)
- Use GPT-4o-mini as LLM
- Reference `docs/system-design.md` for service patterns and API contracts, but adapt to your decisions

## Coding Conventions
- Explain each change in the code
- Use DRY, KISS and SOLID principles while coding.
- Make sure the code is tested
- If unsure - **ASK**

## Agent skills

### Issue tracker

Issues and specs live as GitHub issues on `wszymilo/life-story-agent` via the `gh` CLI. See `docs/agents/issue-tracker.md`.

### Triage labels

Five canonical triage roles, each label string equal to its name. See `docs/agents/triage-labels.md`.

### Domain docs

Single-context: `GLOSSARY.md` + `docs/adr/` at the repo root. See `docs/agents/domain.md`.
