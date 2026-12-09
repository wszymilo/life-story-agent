# Testing

The project has four test layers:

| Layer | Tool | Where | Command |
| --- | --- | --- | --- |
| Backend unit/integration | pytest | `app/tests/` | `cd app && uv run pytest` |
| Frontend unit/component | Vitest + React Testing Library | `src/**/*.test.tsx` | `npm run test:run` |
| Fake OpenAI proxy | pytest | `e2e/fake-openai/tests/` | `uv run --project e2e/fake-openai pytest -q` |
| End-to-end | Playwright | `e2e/` | `npm run e2e` |

This page covers the end-to-end suite: how to run it, extend it, capture and
debug it, and how fixtures, selectors, and artifacts work. For the stack layout
and prerequisites, see the "End-to-End (Playwright)" section in `README.md`.

## Running the suite

Prerequisites: Docker, Node 20+, Python 3.12 with `uv`, and Chromium.

```bash
npm ci
uv sync --project app
uv sync --project e2e/fake-openai
npx playwright install chromium
```

```bash
npm run e2e                    # boot the stack, reset the E2E DB, run every spec
npm run e2e:ui                 # Playwright UI mode
npm run e2e:popup              # non-gating real Google popup smoke test (needs network)
./scripts/e2e.sh --stack-only  # boot the stack and leave it running for manual checks
```

`scripts/e2e.sh` owns Postgres, the fake OpenAI proxy (`:4010`), the Firebase
Auth emulator (`:9099`), and uvicorn (`:8000`). Playwright owns Vite
(`:5173`) through its `webServer` setting. The run sets `VITE_E2E_HTTP=1` so Vite
stays on HTTP; normal `npm run dev` behaviour is unchanged. Stop any dev server
on port 5173 first.

The E2E database is reset once per run, before the stack starts. The suite is
serial: `workers: 1`, `retries: 0`. Each worker signs in a unique Storyteller, so
tests never assert global counts and do not truncate between specs.

The gating suite does not drive the Google popup. The `setup` project signs in
offline with a synthetic Google credential (see "Offline sign-in" below), so the
gate has no live CDN boundary and no auth retry. Playwright retries stay at
`retries: 0` for every project, including the non-gating popup project, whose
helper iframe loads `gapi` from `apis.google.com`; see "Non-gating popup test".
Never add a retry to mask a flaky journey.

Run a subset by passing a path or Playwright flags after the script:

```bash
./scripts/e2e.sh e2e/specs/smoke.spec.ts
./scripts/e2e.sh --project=chromium
./scripts/e2e.sh --grep "Timeline"
```

### Offline sign-in

The gating `setup` project signs in through the real Firebase JS SDK with a
synthetic Google credential instead of `signInWithPopup`. The Firebase Auth
emulator accepts a synthetic `id_token` and does not verify its signature, so
`e2e/support/fake-google-credential.ts` (imported inside the Vite page) calls
`signInWithCredential`. The emulator then mints a normal ID token, so onboarding,
storage state, IndexedDB keys, and backend token verification are unchanged.

`signInWithGoogleCredential` in `e2e/setup/credential-sign-in.ts` aborts every
`https://apis.google.com/**` request and then lands on `/`, where normal routing
sends an incomplete profile to onboarding. The popup relay needs gapi from that
CDN, so aborting it proves the gate never depends on an external host.

The real Google popup stays covered by `e2e/popup/google-popup.spec.ts`. That
project is non-gating, needs network, and is excluded from `npm run e2e`:

```bash
npm run e2e         # gating suite, offline; never runs the popup project
npm run e2e:popup   # non-gating real Google popup smoke test (network required)
```

`npm run e2e:popup` sets `E2E_POPUP=1`; the `popup` Playwright project only
exists when that variable is set. Treat a popup failure as a signal about the
real OAuth path, not as a gate failure.

### Offline request guard

`scripts/e2e.sh` exports `E2E_OFFLINE=1` for replay runs only (never for capture
or the popup test). Specs and setup files import `test` and `expect` from
`e2e/support/test.ts`, whose auto fixture installs a context route that aborts
any browser request to a non-local host. This blocks the traffic: a blocked
request that a journey actually needs makes that journey fail, while one the SDK
tolerates is aborted and logged. The guard does not cover Node-side helper
`fetch` calls, which target local hosts only.

The guard logs each block, for example:

```text
[offline guard] blocked external request: https://apis.google.com/js/api.js?onload=...
```

On mobile the Firebase SDK proactively loads `apis.google.com/js/api.js` for
redirect support. The guard aborts it, the SDK ignores the failure, and the suite
stays green. That is proof the gapi relay is not needed for authenticated
replay. Run `E2E_OFFLINE=1 npm run e2e` directly to see the blocks; the script
sets it for every replay run.

### Playwright projects

| Project | Device | Runs |
| --- | --- | --- |
| `setup` | Desktop Chrome | Offline credential sign-in and onboarding setup, writes persisted `storageState` |
| `chromium` | Desktop Chrome | Every journey |
| `mobile-chrome` | Pixel 7 | `captured-story` and `timeline-detail-delete` only |
| `capture` | Desktop Chrome, headed | Operator-only capture; selected with `E2E_CAPTURE=1` |
| `popup` | Desktop Chrome | Non-gating real Google popup; selected with `E2E_POPUP=1` |

`setup` runs once, signs in with the synthetic Google credential, and saves
browser state (including IndexedDB) under `e2e/.auth/`. Ordinary specs reuse that
state. Specs that need a fresh or onboarding state override `storageState`
explicitly. The `popup` project never runs under `npm run e2e`.

### Production seams

The suite relies on three env-gated seams. All are inert when unset and must
never be set in production. There are no auth bypasses and no test-only API
routes.

| Seam | Variable | Behaviour |
| --- | --- | --- |
| Frontend Firebase | `VITE_AUTH_EMULATOR_HOST` | Connect the Firebase JS SDK to the Auth emulator before auth |
| Backend OpenAI | `OPENAI_BASE_URL` | Point every `AsyncOpenAI` client at the fake proxy |
| Backend Firebase Admin | `FIREBASE_AUTH_EMULATOR_HOST` | Verify tokens against the emulator; fail closed when `ENVIRONMENT=production` |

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

## Extending the suite

Specs live in `e2e/specs/`. Shared helpers live in `e2e/support/`. Add a spec by
following an existing journey and reusing the helpers rather than duplicating
setup.

| Helper | Purpose |
| --- | --- |
| `support/auth.ts` | Read the persisted token and uid; mint a second Storyteller |
| `support/api.ts` | Seed and delete Stories through the real `/api` routes |
| `support/crypto.ts` | Generate the known AES-256-GCM key and seed it in IndexedDB |
| `support/db.ts` | Read Story rows directly from Postgres for ciphertext assertions |
| `support/recording.ts` | Drive the record button with fixture audio clips |
| `support/meta-story-sources.ts` | Seed two Complete Source Stories |
| `support/scenario.ts` | Select a replay scenario and reset the proxy cursor |
| `support/stub-completion.ts` | Stub the completion boundary for encryption-only journeys |
| `support/a11y.ts` | Run axe plus the 18px/48px assertions on a screen |
| `support/test.ts` | Playwright `test`/`expect` with the `E2E_OFFLINE=1` request guard; import every spec and setup file from here |

Rules of thumb:

- Import `test` and `expect` from `support/test`, not `@playwright/test`, so the
  offline request guard is installed for the run.
- Assert user-visible behaviour and observable contracts, not implementation
  details.
- Seed preconditions (two Complete Source Stories, a second Storyteller) through
  the API. Drive the journey under test through the UI.
- Call `selectScenario(...)` at the start of any test that triggers AI calls. It
  resets the proxy's global cursor; a test that advances the cursor poisons the
  next test.
- Follow the fixture call order exactly. An extra AI call (for example a Next
  Question or an extra TTS request) desynchronises the proxy and fails loudly.
- Use synthetic Polish-first data. Never put real Storyteller content in a spec.
- Update the E2E suite in the same change as any behaviour change it covers.

### Selectors

Role and accessible name are the default selector, for example:

```ts
page.getByRole('button', { name: 'Rozpocznij nagrywanie' })
page.getByLabel('Jak się nazywasz?', { exact: true })
```

Do not use CSS or structural selectors. Add a stable `data-testid` only for a
journey-critical control whose accessible name is dynamic or localized, and
document it below as a public contract. The suite currently needs no
`data-testid`; the accessibility helpers read one only to render a clearer
failure message when a test id happens to exist.

Polish is the product default (`i18nextLng=pl`). Role names in specs follow
`src/i18n/locales/pl.json`.

## Fixtures

The core journeys replay committed fixtures offline; the automated gate needs no
live OpenAI or Firebase access. Specs map to scenarios:

| Spec | Scenario |
| --- | --- |
| `captured-story` | `captured-grounded` |
| `language-toggle` | `english-toggle` |
| `meta-story-export` | `meta-story` |
| `refusal-own-words` | `captured-refusal` |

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

### Replay ignores the `model` field

Replay matches each request to the next recorded call in the active scenario and
ignores the top-level `model` field; every other field must match, and multipart
files match by SHA-256. Fixtures therefore survive a change to the
app-configured model, while any other prompt or shape drift fails loudly. The
`model` field is still recorded in fixtures for readability.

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
OpenAI and records as today. Replay is unaware of the flag.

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
3. A headed Chromium opens using the persisted setup state. The operator performs
   the scripted synthetic story, then resumes or stops the test.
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

## Debugging

Start with the artifacts from the failed test. Playwright writes them to
`e2e/artifacts/` (gitignored) and keeps the list reporter output that names the
failing locator and the readable diff from the proxy.

| Artifact | When | Where |
| --- | --- | --- |
| Trace | Failure only (`retain-on-failure`) | `e2e/artifacts/**/trace.zip` |
| Video | Failure only (`only-on-failure`) | `e2e/artifacts/**/video.webm` |
| Screenshot | Failure only (`only-on-failure`) | `e2e/artifacts/**/test-failed-*.png` |

Open a trace with `npx playwright show-trace e2e/artifacts/<test>/trace.zip`.
Re-run a single test in headed mode with `./scripts/e2e.sh e2e/specs/<spec>.ts
--headed`, and use `--debug` for the Playwright Inspector.

Stack logs from a run:

- Replay runs: `/tmp/life-story-agent-e2e-logs/` (`fake-openai.log`,
  `firebase-auth.log`, `backend.log`).
- Capture runs: `e2e/capture-logs/`.

A replay mismatch returns a non-2xx with the expected and actual request, naming
the call index. That almost always means the fixture call order drifted: recapture
the scenario or align the spec with the recorded order. Use
`./scripts/e2e.sh --stack-only` to poke the stack by hand, or `--capture ...
--dry-run` to verify flag wiring without a stack.

### Artifacts policy

Failure artifacts are produced for debugging; successful runs produce none.
Traces and video can contain plaintext request and response bodies, so treat
them as sensitive. They are gitignored, never uploaded for a green run, and kept
out of the repository. Synthetic data everywhere means a leaked artifact carries
no real memory.

## Quarantine policy

A test that flakes twice in one week is quarantined and fixed. Quarantine means
marking the test skipped with a comment linking the tracking issue, not leaving
it red or adding silent retries. Quarantined tests do not count toward the green
baseline. Fix or remove the test, then remove the quarantine marker.

Playwright-level retries stay at `retries: 0` for every project. The gating suite
has no auth retry: the offline credential sign-in never crosses a live CDN. The
non-gating popup test crosses the `apis.google.com` boundary, so it can be flaky,
but it is never part of the gate and gets no retry either. Any gating test that
flakes twice in a week is quarantined and fixed rather than given a retry. Never
use retries to mask a nondeterministic journey.

## Stability baseline

The local suite is the blocking gate and must finish under eight minutes per run
on one machine. Current measured runtime is about three to four minutes.

The stabilisation baseline is twenty consecutive green local runs, each under
eight minutes, recorded before the suite is called stable. Record each run in a
table like the one below; a red run resets the streak.

The suite is stable. Twenty consecutive green local runs were recorded on the
post-review commit (`6728b01`). Every run was 17 passed with the offline guard
active, ranging from 2m54s to 2m57s, well under the eight-minute limit:

| Run | Date | Commit | Duration | Result |
| --- | --- | --- | --- | --- |
| 1 | 2026-12-09 | 6728b01 | 2m55s | green |
| 2 | 2026-12-09 | 6728b01 | 2m57s | green |
| 3 | 2026-12-09 | 6728b01 | 2m54s | green |
| 4 | 2026-12-09 | 6728b01 | 2m56s | green |
| 5 | 2026-12-09 | 6728b01 | 2m56s | green |
| 6 | 2026-12-09 | 6728b01 | 2m55s | green |
| 7 | 2026-12-09 | 6728b01 | 2m55s | green |
| 8 | 2026-12-09 | 6728b01 | 2m56s | green |
| 9 | 2026-12-09 | 6728b01 | 2m55s | green |
| 10 | 2026-12-09 | 6728b01 | 2m56s | green |
| 11 | 2026-12-09 | 6728b01 | 2m54s | green |
| 12 | 2026-12-09 | 6728b01 | 2m56s | green |
| 13 | 2026-12-09 | 6728b01 | 2m56s | green |
| 14 | 2026-12-09 | 6728b01 | 2m55s | green |
| 15 | 2026-12-09 | 6728b01 | 2m55s | green |
| 16 | 2026-12-09 | 6728b01 | 2m56s | green |
| 17 | 2026-12-09 | 6728b01 | 2m56s | green |
| 18 | 2026-12-09 | 6728b01 | 2m56s | green |
| 19 | 2026-12-09 | 6728b01 | 2m57s | green |
| 20 | 2026-12-09 | 6728b01 | 2m56s | green |
