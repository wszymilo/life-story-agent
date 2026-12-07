# Fake OpenAI proxy

Test infrastructure for the E2E suite. It sits in front of OpenAI in `replay`
mode (offline, deterministic, used by the test gate) or `capture` mode (forwards
to real OpenAI and records fixtures). It is never imported by `app/` runtime code.

## Layout

```text
e2e/fake-openai/
  fake_openai/
    app.py        # FastAPI routes, replay and capture flow
    settings.py   # environment settings and pinned model defaults
    matching.py   # canonical requests, model-insensitive matching, diffs
    scenarios.py  # fixture loading and replay cursor
    capture.py    # request/response/audio/transcript and manifest writer
    __main__.py   # python -m fake_openai
  tests/
```

## Start it

From the repo root:

```bash
uv run --project e2e/fake-openai python -m fake_openai
# or
uv run --project e2e/fake-openai uvicorn fake_openai.app:app --port 4010
```

Health check:

```bash
curl http://localhost:4010/__health
```

Select a scenario and reset the call cursor:

```bash
curl -X POST http://localhost:4010/__scenario \
  -H 'content-type: application/json' \
  -d '{"id": "captured-grounded", "models": {"chat": "gpt-4o-mini"}}'
```

`models` is optional and partial. Missing keys use the pinned defaults
`gpt-4o-mini` (chat), `gpt-4o-mini-tts` (TTS), and `whisper-1` (transcription).

`force_refusal` is an optional boolean (default `false`) used only in capture
mode. When true, the grounding reviewer call (the `/v1/chat/completions` request
whose structured output schema is `GroundingValidation`) is recorded and
answered locally with a valid `chat.completion` whose content is
`{"is_grounded": false, "reason": "forced_refusal_for_fixture_capture"}`, without
forwarding upstream. The proxy matches the schema name, falling back to a schema
whose `required` fields include `is_grounded`. Other structured calls, such as
`TranscriptAnalysis`, `FollowUpQuestion`, and the evaluation schemas, still
forward and record as today. This drives the app's real Generator-Reviewer retry
loop to `narrative_ungrounded`, so a `captured-refusal` fixture can be recorded
deterministically. Replay ignores `force_refusal` entirely, including its type;
only capture mode validates it as a boolean.

```bash
curl -X POST http://localhost:4010/__scenario \
  -H 'content-type: application/json' \
  -d '{"id": "captured-refusal", "force_refusal": true}'
```

## Environment variables

| Variable | Default | Purpose |
| --- | --- | --- |
| `FAKE_OPENAI_MODE` | `replay` | `replay` or `capture` |
| `FAKE_OPENAI_PORT` | `4010` | Port used by `python -m fake_openai` |
| `FAKE_OPENAI_FIXTURES` | `e2e/fixtures/openai` | Fixture root |
| `OPENAI_API_KEY` | empty | Capture-mode upstream key, from the environment only |
| `OPENAI_UPSTREAM_BASE_URL` | `https://api.openai.com/v1` | Capture-mode upstream |
| `FAKE_OPENAI_PROMPT_VERSION` | `dev` | Value written to the capture manifest |
| `FAKE_OPENAI_UPSTREAM_TIMEOUT_SECONDS` | `120` | Capture-mode read timeout; a timed-out forward returns a 504 naming the recorded request |

Never commit an API key. Capture reads the key from the environment only.

## Endpoints

- `GET /__health`
- `POST /__scenario` (`{"id": "<scenario>", "models"?: {...}, "force_refusal"?: bool}`)
- `POST /v1/audio/transcriptions` (multipart)
- `POST /v1/chat/completions` (JSON, including structured outputs and `stream: true`)
- `POST /v1/audio/speech` (JSON, streaming audio)

In replay mode requests must match the recorded calls in order. Only the `model`
field is ignored; every other field must match, and multipart files must match by
SHA-256. A mismatch returns a non-2xx response with a readable diff and never
falls back to a default response. Streaming responses replay as real SSE chunks.

## Fixtures

```text
e2e/fixtures/openai/<scenario>/
  manifest.json
  requests/000-transcription.json
  responses/000-transcription.txt
  responses/001-chat.json
  responses/002-speech.mp3
  audio/main.webm
  transcripts/main.txt
```

The manifest records the scenario, effective per-endpoint models, prompt version,
capture date, input references, and ordered calls.

Request records are either JSON:

```json
{
  "endpoint": "/v1/chat/completions",
  "content_type": "application/json",
  "body": {"model": "gpt-4o-mini", "messages": [], "stream": true}
}
```

or multipart, where files are identified by SHA-256:

```json
{
  "endpoint": "/v1/audio/transcriptions",
  "content_type": "multipart/form-data",
  "fields": {"language": "pl", "response_format": "text", "model": "whisper-1"},
  "files": {
    "file": [
      {"filename": "recording.webm", "content_type": "audio/webm", "sha256": "..."}
    ]
  }
}
```

Replay ignores the top-level `model` field in both shapes. The `model` field is
still recorded for readability.

## Tests

```bash
cd e2e/fake-openai
uv run pytest -q
```
