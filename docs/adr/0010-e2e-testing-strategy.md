# Core journeys get a deterministic local E2E gate

Manual click-through after every major change is slow and misses cross-layer regressions because the unit, component, and backend tests mock the seams where those regressions appear. We will add a Playwright E2E suite that runs the real frontend, FastAPI backend, Postgres, Firebase Auth emulator, and a capture-and-replay proxy in front of OpenAI, covering the core Story lifecycle with synthetic data. It runs locally first and becomes a blocking PR gate once stable; GitHub CI integration is a follow-up, not part of wave one. The suite is deterministic, offline, serial, and synthetic, and it does not measure AI quality.

## Considered Options

- **Cypress**: rejected because Firebase Google popups and cross-origin redirects are awkward, WebKit support is weak, and parallelisation depends on a paid cloud service.
- **Frontend-only tests with mocked `/api`**: rejected because they miss Firebase token verification, uploads, encryption at rest, and backend contracts, which are exactly the seams the existing tests already mock. They remain useful as component tests.
- **E2E against staging with real Firebase and OpenAI**: rejected because it is flaky, costly, slow, and puts Storyteller content into CI artifacts.
- **Live OpenAI in the gate**: rejected because it is nondeterministic and cannot be a blocking check. AI quality belongs to a separate evaluation suite.

## Consequences

- Production code needs two env-gated seams: `connectAuthEmulator` in the frontend and `OPENAI_BASE_URL` in the backend. Both are inert when unset and must never be set in production.
- Scenario fixtures must be recaptured when a prompt, model, response schema, or core flow changes. This maintenance is accepted.
- The suite uses synthetic Stories only. Trace, video, and screenshot artifacts can contain plaintext and are treated as sensitive.
- Magic-link sign-in is out of scope until the domain and Firebase configuration agree. E2E signs in with Google through the Auth emulator.
- The suite is serial in wave one. Parallelism is a later optimisation, not a requirement.
