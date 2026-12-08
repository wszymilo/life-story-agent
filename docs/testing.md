# Testing

This page covers the E2E harness. For the replay gate and stack prerequisites,
see the "End-to-End (Playwright)" section in `README.md`. This page focuses on
the operator capture workflow that records OpenAI interactions into scenario
fixtures.

## Accessibility checks

`e2e/specs/accessibility.spec.ts` scans login, onboarding, Timeline, recording,
and summary. Each screen runs `scanScreen` from `e2e/support/a11y.ts`, which:

- runs `@axe-core/playwright` with the WCAG 2.0/2.1 A and AA tags and fails on
  serious or critical violations;
- walks visible text nodes in the app root (`#root`) and requires at least 18px,
  skipping `<option>`, `aria-hidden`, and hidden content;
- requires visible buttons, links, form controls, and `[role=button]` targets to
  be at least 48x48px, with 1px of rounding tolerance.

Failures name the screen, the element (selector and accessible name), the actual
size, and the minimum expected. Add accessible names or bump Tailwind text and
touch-target classes rather than weakening the checks.

## Security checks

`e2e/specs/security.spec.ts` proves the privacy guarantees with synthetic data.
It completes a Story through the Summary screen using the stubbed completion
helper, so the real client-side encryption and `POST /api/events/{id}/narrative`
path still runs. The stored Title and Narrative are read directly from Postgres
(`e2e/support/db.ts`) and must be ciphertext: the plaintext is absent and the
known test key decrypts both columns back to the seeded text. The same spec
mints a second Storyteller through the Auth emulator and asserts that reading
or listing the first Storyteller's Story returns 404. No test-only backend
routes, auth bypasses, or live OpenAI calls are involved.

## Fixtures are committed and replayed

The core journeys replay committed fixtures offline; the automated gate needs no
live OpenAI or Firebase access. The specs and their scenarios are:

- `captured-story` on `captured-grounded`
- `language-toggle` on `english-toggle`
- `meta-story-export` on `meta-story`
- `refusal-own-words` on `captured-refusal`

`captured-refusal` was captured deterministically with `--force-refusal` (see
"Forced refusal capture" below); the others depend on live model output.

Both the desktop `chromium` project and the `mobile-chrome` Pixel 7 project run
the recording and Timeline journeys. The remaining journeys run on desktop only.

Fixtures still need a human to record or recapture; the workflow below records
OpenAI interactions into a scenario folder. The automated gate replays the
committed capture instead of driving the capture itself.

The security journey (#137) stubs the AI completion boundary with a synthetic,
grounded response so it can assert encryption at rest without replaying a full
captured Story. The rest of that journey stays real: the Summary screen encrypts
client-side and calls the real narrative endpoint. The stub is a deliberate,
documented limitation, not a hidden bypass.

## Capture workflow

The fake OpenAI proxy runs in `capture` mode for a capture session. It rewrites
each outbound request to the chosen per-endpoint model, forwards to real OpenAI,
and writes requests, responses, audio, transcripts, and the manifest into
`e2e/fixtures/openai/<scenario>/`.

### Command

```bash
npm run e2e:capture -- --scenario <id> \
  [--chat-model <id>] \
  [--tts-model <id>] \
  [--transcription-model <id>] \
  [--force-refusal]
```

The model flags are optional. Omitted flags use the pinned defaults:

| Endpoint | Flag | Default |
| --- | --- | --- |
| `/v1/chat/completions` | `--chat-model` | `gpt-4o-mini` |
| `/v1/audio/speech` | `--tts-model` | `gpt-4o-mini-tts` |
| `/v1/audio/transcriptions` | `--transcription-model` | `whisper-1` |

The script resolves the effective models once and passes them to the proxy with
`POST /__scenario` as `{ "id": "<scenario>", "models": { ... } }`. The proxy
applies the same pinned defaults for any missing model key. Both the script and
the manifest show the effective models for the session.

### API key

The real `OPENAI_API_KEY` comes only from the process environment:

```bash
export OPENAI_API_KEY=sk-...
npm run e2e:capture -- --scenario captured-grounded
```

Never read it from a committed file and never write it to fixtures or logs. The
backend still talks to the local proxy with a dummy key; only the proxy sees the
real key. Set `OPENAI_UPSTREAM_BASE_URL` to override the upstream base URL
(default `https://api.openai.com/v1`).

### Forced refusal capture

`--force-refusal` makes the proxy answer the grounding reviewer with a fixed
ungrounded verdict, so a `captured-refusal` fixture can be recorded without
depending on the live model refusing. The flag is passed to `POST /__scenario`
as `"force_refusal": true`. It is test infrastructure only; replay ignores it.

The proxy detects the reviewer as the `/v1/chat/completions` call whose
`response_format.json_schema.name` is `GroundingValidation`, falling back to a
schema whose `required` fields include `is_grounded`. Other structured calls,
such as `TranscriptAnalysis`, `FollowUpQuestion`, and the evaluation schemas, are
left alone and still forward. With the flag on, the reviewer call is still
recorded (request, response, and manifest entry) but is answered locally with a
valid `chat.completion` (`finish_reason: "stop"`) whose content is
`{"is_grounded": false, "reason": "forced_refusal_for_fixture_capture"}`.
Every other call, including the interview analysis and follow-up calls,
generator, title, time-anchor, transcription, and TTS, still forwards to real
OpenAI and records as today.

The app still runs its real retry loop, so the Narrative-generation phase of a
`captured-refusal` capture records exactly six chat calls, in order:

1. generator (no `response_format`)
2. reviewer (`GroundingValidation`, forced ungrounded)
3. regenerator (no `response_format`)
4. reviewer (forced ungrounded)
5. regenerator (no `response_format`)
6. reviewer (forced ungrounded)

After the third ungrounded verdict `NarrativeUngroundedError` raises, so no title
or time-anchor call follows. The earlier interview phase still records its own
`TranscriptAnalysis` and `FollowUpQuestion` calls normally.

```bash
export OPENAI_API_KEY=sk-...
npm run e2e:capture -- --scenario captured-refusal --force-refusal
./scripts/e2e.sh --capture --scenario captured-refusal --force-refusal --dry-run
```

The dry run prints `Force refusal: enabled` and shows `"force_refusal":true` in
the `POST /__scenario` body.

### What happens

1. The script starts Postgres, the proxy in capture mode, the Auth emulator, and
   uvicorn, using the same env as the replay gate.
2. It selects the scenario and effective models through `POST /__scenario`.
3. A headed Chromium opens at `/` using the persisted setup state. The operator
   performs the scripted synthetic story, then resumes or stops the test.
4. The proxy writes the scenario folder and manifest as calls happen.
5. On exit the script prints the fixture directory and reminds the operator to
   sanitize before committing.

### Scenario folder

```text
e2e/fixtures/openai/<scenario>/
  manifest.json
  requests/      # recorded requests, one file per call
  responses/     # recorded responses (JSON, SSE, or audio)
  audio/         # uploaded transcription audio
  transcripts/   # transcribed text
```

`manifest.json` records the scenario id, the effective per-endpoint models, the
prompt version, the capture date, input references, and the ordered calls.

### Dry run

`--dry-run` prints the planned scenario, effective models, upstream, and the
`POST /__scenario` body without starting the stack, contacting OpenAI, or
requiring a key. It exists for checking flag parsing and env wiring.

```bash
./scripts/e2e.sh --capture --scenario captured-grounded --dry-run
```

This is an operator/debug aid only. It does not capture anything.

### Recapture triggers

Recapture a scenario when any of these change:

- a prompt used by the scenario,
- a per-endpoint model,
- a response schema the frontend or backend parses,
- the core flow the scenario drives.

Recapture only the affected scenarios, not the whole matrix.

### Sanitization checklist

Before committing captured fixtures, scan every file in the scenario folder:

- [ ] No API keys or bearer tokens.
- [ ] No email addresses.
- [ ] No real names.
- [ ] No auth tokens or session identifiers.
- [ ] No real Storyteller content.

Use synthetic stories only. If a real voice is used for realism, obtain explicit
consent, keep it outside the repository, and keep it out of CI artifacts.

### Untracked capture data

Capture logs go to `e2e/capture-logs/`. Raw exploratory runs go to
`e2e/fixtures/openai/**/raw-runs/`. Both stay untracked. Committed fixtures
remain trackable so they can be reviewed like code.
