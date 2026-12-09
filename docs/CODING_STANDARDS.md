# Coding standards

These rules apply to every change in this repo. The Standards axis of `/code-review`
enforces them, and a documented rule here overrides the generic smell baseline. If a
rule genuinely cannot be met, say why in the PR rather than silently breaking it.

## Shared rules

### Short modules

- One job per module and per function. If you need a comment to separate two sections
  of a function, split the function instead.
- Prefer functions under roughly 40 lines and modules under roughly 300. These are
  review triggers, not hard limits; pass the line only when the alternative is worse.
- Prefer deep modules: a small public interface with the behaviour behind it. Apply the
  deletion test; if deleting a module makes complexity vanish, it was a pass-through.
- No speculative abstraction. Add a seam when something actually varies across it, not
  before.
- Keep I/O at the edges. Core logic takes values and returns results, so it can be
  tested without mocks.
- Tests are code and follow these rules too.

Review check: a reviewer can name the single job of each new module and function, and no
function needs scrolling to understand.

### Docstrings and JSDoc over comments

- Every public Python module, class, and function has a docstring: what it does, its
  inputs, its outputs, the errors it raises, and any side effects. Simple functions need
  one to three lines, not a paragraph.
- Every exported TypeScript function, hook, and service has an explicit signature and,
  where the purpose is not obvious, a short JSDoc block. Component props use an explicit
  interface.
- Comments explain **why**, never what. If a comment restates the code, delete it.
- No commented-out code. Git keeps the history.
- A stale docstring or type is a defect. When behaviour changes, update it in the same
  commit.

Review check: a reader understands the interface from the docstring or types alone, and
every comment records a decision, a constraint, or a surprise.

### No defensive programming

- Validate at the boundary: HTTP payloads, uploads, user input, environment values, and
  stored data. Once inside, trust the invariants established there.
- Do not re-check types or `None` internally, and do not guard against conditions the
  code above already excluded.
- Do not catch errors you cannot handle. Let them propagate.
- Python: catch only to add context or to apply a recovery policy the spec states. No
  bare `except`, no swallow-and-continue, no generic wrap that hides the original
  failure.
- TypeScript: no empty `catch`, no generic catch that hides the original error, and no
  fallback value that masks a bug.
- No silent fallbacks that mask bugs: default values, retries, and "best effort" paths
  are allowed only where the spec requires them, and they must be visible in the
  interface.

Review check: every `try`/`except` or `try`/`catch` names what it recovers from and why;
there are no guards that can never fire.

### Type safety

- Annotate public Python functions and methods. Use Pydantic models at API boundaries
  and dataclasses or typed dictionaries internally. Reserve `Any` for genuinely untyped
  boundaries and convert it immediately.
- TypeScript is strict. Do not use `any` unless the alternative is worse, and justify it
  in review. Use `unknown` at boundaries and narrow it before use.
- Exported non-component functions, hooks, and services declare parameter and return
  types. Component props use an explicit interface.
- Avoid type assertions (`as`) except immediately after validation. Do not use them to
  silence the compiler.

Review check: the compiler and the annotations carry the contract; a reader does not
have to infer types from usage.

### Domain vocabulary

- `GLOSSARY.md` is canonical. Use its terms in docs, UI copy, tests, issue titles, and
  review findings.
- Do not drift to the synonyms the glossary avoids. `Story`, not `event`; `Narrative`,
  not `summary`; `Storyteller`, not `user`.
- Code identifiers may keep the legacy names mapped in `docs/system-design.md`. UI files
  may keep names such as `EventDetailScreen` and `SummaryScreen`.
- If a needed concept is missing from the glossary, note it for domain modelling instead
  of inventing a synonym.

Review check: new names match the glossary or the documented code mapping.

### Tests

- Every new feature includes tests. Every bug fix includes a regression test.
- Backend tests use pytest and the fakes in `app/tests/fakes/`. Unit tests must not call
  OpenAI, Firebase, or the network.
- Frontend tests use Vitest and React Testing Library. Test user-visible behaviour, not
  implementation details.
- Tests follow the same standards as production code: clear names, one job, no hidden
  shared state.
- Run the full suite before commit. A skipped test needs a linked reason.

Review check: the tests would fail if the behaviour regressed, and they do not depend on
real external services.

### Acceptance criteria

- A ticket's acceptance criteria are its contract. Every criterion is met and proven by a
  test or a documented manual check before the ticket is done.
- Tick each criterion on the issue and cite the proving test or command in the review
  record.
- An unticked or unproven criterion is a defect, not a follow-up.

Review check: every acceptance criterion maps to a passing test or a documented manual
check, and the issue shows it ticked.

### Security and privacy

- Never commit secrets, credentials, `.env` files, or generated data.
- Persisted Storyteller text is encrypted in the browser. Plaintext may transit the
  backend for transcription, translation, or generation but is never persisted and is
  never written to durable logs or traces.
- Use parameterized SQL only. Never interpolate user input into SQL text.
- All API routes require authentication except `/auth/*`. Enforce ownership in the query
  as well as the handler.
- Do not log Story text, Transcripts, Narratives, tokens, or personal data.

Review check: a database dump or log export exposes no Storyteller text, and every data
access is scoped to the authenticated owner.

### Accessibility and language

- Minimum 18px text and 48x48px touch targets.
- Voice-first and obvious: the record action must be unmistakable, and any flow should
  take at most 2-3 taps.
- Use `aria-live` for status and errors, `aria-labelledby` and `aria-describedby` for
  dialogs, and `aria-label` for icon-only controls.
- No hardcoded user-facing strings. Add every key to both `pl.json` and `en.json`.
  Polish is the fallback language.
- Write warm, plain, patient copy. Handle "I don't remember" without pressure. Faith
  topics are sensitive.

Review check: the change is usable by an elderly Polish speaker on a phone, and no
user-facing string bypasses i18n.

### Semantic commits

- Use Conventional Commits: `type(scope): summary`. Types: `feat`, `fix`, `refactor`,
  `perf`, `test`, `docs`, `build`, `ci`, `chore`.
- Summary in the imperative mood, lower case, no trailing period, at most 72 characters.
  The body explains why and references the issue.
- One logical change per commit. Never mix a refactor with a behaviour change.
- Work on feature branches. Never push to `main`.

Review check: each commit could be reverted on its own without dragging unrelated work
with it.

## Python

- Target Python 3.12. Dependencies are managed with `uv` from `app/`.
- Use `async def` for I/O. Do not block the event loop with synchronous network, file,
  or database calls in request paths.
- Keep routes thin: validate with Pydantic, call a service, return a schema. SQL belongs
  in `app/db/repositories/`. Business logic belongs in `app/services/`.
- Use FastAPI dependencies for shared resources. The asyncpg pool is available at
  `request.app.state.pool`.
- Raise `HTTPException` with `fastapi.status` constants. Do not leak internal exception
  text to clients.
- Use `structlog` through `api.logging_config.get_logger()`. Log metadata, not content.
- Do not add ad-hoc OpenAI clients in routes. Reuse the existing services and schemas.
- Keep AI pipelines grounded. Narrative generation uses the Generator-Reviewer pattern
  with structured outputs and bounded retries.

Review check: async boundaries are explicit, SQL is inside a repository, and no route
contains business logic.

## TypeScript and React

- Target the strict TypeScript settings in `tsconfig.json`. Do not weaken them.
- Use function components and named exports. Declare props with an explicit `interface`.
- Use `ScreenLayout` for screens and the existing screen, component, hook, service, and
  `lib` split.
- Keep side effects in hooks. Do not use `useEffect` to compute derived state.
- Use React Context plus local state. Do not add a global state library without an ADR.
- Use the `services/api.ts` helpers for auth headers and error decoding. Use
  `extractErrorMessage` for user-facing errors.
- Keep API URLs relative (`/api/...`). Vite proxies to the backend in development.
- Encrypt persisted Story text with AES-256-GCM through `lib/crypto.ts` and the key from
  `lib/keyStore.ts`. Never send the key to the backend.
- Record audio as webm with MediaRecorder. Stop tracks and clear timers on unmount.
- Add accessible markup as part of the component, not as a later fix.

Review check: the component is typed, accessible, translated, and uses the existing
service and encryption seams.

## Related

- `AGENTS.md`: product context, non-negotiables, commands, workflow, and review gate.
- `app/AGENTS.md`: backend layout and conventions.
- `src/AGENTS.md`: frontend layout and conventions.
- `docs/agents/workflow.md`: `/implement-spec` overlay and review gate mechanics.
- `docs/agents/`: issue tracker, triage, and domain doc conventions.
- `docs/adr/`: settled architectural decisions.
- `GLOSSARY.md`: the project's domain vocabulary.
