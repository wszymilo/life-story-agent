# Backend AGENTS

FastAPI backend for the Life Story Preservation Agent. Python 3.12, managed with `uv`.

## Layout

- `main.py`: app wiring, middleware, and router registration.
- `api/routes/`: HTTP endpoints. Keep them thin.
- `api/schemas/`: Pydantic request and response models.
- `api/deps.py`: authentication dependency (`get_current_user`).
- `services/`: business logic and AI pipelines.
- `db/client.py`: asyncpg pool.
- `db/deps.py`: repository dependencies.
- `db/repositories/`: SQL access.
- `config.py`: settings from the environment.
- `tests/`: pytest suite; `tests/fakes/` holds external-service fakes.

## Request flow

A route validates input, calls a service, and returns a schema. Services own business
logic. Repositories own SQL. Do not put SQL in routes or HTTP concerns in services.

## Async and dependency injection

- Use `async def` for I/O. No blocking network, file, or database calls in the request
  path.
- Get the pool from `request.app.state.pool` through FastAPI dependencies.
- Repositories take the pool in their constructor.
- Use `Depends` for shared dependencies.

## Auth and ownership

- All `/api/*` routes use `get_current_user` except auth routes.
- Enforce ownership in queries (`user_id`), not only in handlers.
- Cross-user access returns 404, not 403, to avoid leaking existence.

## Errors

- Raise `HTTPException` with `fastapi.status` constants.
- Let unexpected errors propagate to middleware and Sentry. Do not swallow them.
- Do not expose internal exception text to clients.

## Logging

- Use `api.logging_config.get_logger()` or `structlog`.
- Log metadata only. Never log Story text, Transcripts, Narratives, tokens, or secrets.
- LangFuse traces for text-bearing functions must not capture input or output.

## Database

- Parameterized SQL only.
- Column names in dynamic `UPDATE` or `INSERT` statements must come from trusted Pydantic
  dumps or hardcoded dicts, never raw user input.
- Schema lives in `deploy/backend/init.sql`.
- There is no ORM.

## AI services

- LLM: GPT-4o-mini. STT: Whisper. TTS: gpt-4o-mini-tts.
- Narrative generation uses the Generator-Reviewer pattern with structured outputs and
  bounded retries.
- Reuse the existing services and schemas. Do not add ad-hoc OpenAI clients in routes.
- Keep LangFuse tracing metadata-only for text-bearing calls.

## Storage

- Write audio through `services/storage.py` to the local filesystem.
- Serve audio only through authenticated backend routes.

## Config and secrets

- Settings come from `config.get_settings()` and environment variables.
- Use `.env` locally; never commit it.
- Do not log or return secrets.

## Tests

- Run from `app/`: `uv run pytest`.
- Use pytest with `pytest-asyncio` in auto mode.
- Use the fakes in `tests/fakes/`. Unit tests must not call OpenAI, Firebase, or the
  network.
- Add a regression test for every bug fix.

## Quality

```bash
cd app
uv sync
uv run ruff check .
uv run mypy main.py --ignore-missing-imports --no-error-summary
uv run pytest
```

## Gotchas

- Python imports resolve from `app/`; run commands there.
- `pythonpath = ["."]` and `testpaths = ["tests"]` are set in `app/pyproject.toml`.
- mypy is non-blocking in CI, and `app/pyproject.toml` exempts `api.routes.*` modules.
- The database schema is applied on first Docker start from `deploy/backend/init.sql`.
- CI runs ruff, mypy, and pytest from `app/`.
