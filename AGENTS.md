# Life Story Preservation Agent

An AI oral historian that helps an elderly, Polish-speaking Storyteller capture life
memories by voice. The primary user is the author's 80-year-old mother on an Android
phone. The product is a PWA with a FastAPI backend.

## Non-negotiables

- Accessibility drives the UI: minimum 18px text, 48x48px touch targets, voice-first
  interaction, an obvious record button, and at most 2-3 taps to any function.
- Polish is first-class. The target user reads Polish only. UI copy lives in
  `src/i18n/locales/pl.json` and `en.json`; Polish is the fallback.
- Be warm, patient, and empathetic. Faith topics are sensitive; never mock or rush them.
- Client-side encryption: persisted Storyteller text is ciphertext at rest. Plaintext may
  transit the backend for AI work but is never persisted and never written to durable
  logs or traces.
- Narratives are grounded by the Generator-Reviewer pattern. No fabricated detail reaches
  a family legacy.
- Every API route requires authentication except `/auth/*`.

## Read first

- `GLOSSARY.md`: canonical domain vocabulary.
- `docs/adr/`: settled architectural decisions.
- `docs/system-design.md`: architecture, data flow, and API contracts.
- `docs/CODING_STANDARDS.md`: standards enforced by `/code-review`.
- `docs/testing.md`: how to run, extend, capture, and debug the E2E suite.
- `docs/agents/workflow.md`: `/implement-spec` overlay and review gate.
- `app/AGENTS.md`: backend layout and conventions.
- `src/AGENTS.md`: frontend layout and conventions.

## Domain in one minute

A **Storyteller** owns **Stories** on a **Timeline**. A **Story** is either a **Captured Story**
told directly or a **Meta-story** composed from two or more **Source Stories**.
A **Narrative** is the derived, read-only telling. **Session** and **Interview** are not
domain concepts; they name the transient capture flow.

Use glossary terms in docs, UI, tests, and issue titles. Code identifiers may keep the
legacy names listed in `docs/system-design.md`.

## Commands

Backend, from `app/`:

```bash
uv sync
uv run uvicorn main:app --reload
uv run ruff check .
uv run mypy main.py --ignore-missing-imports --no-error-summary
uv run pytest
```

Frontend, from the repo root:

```bash
npm run dev
npm run lint
npm run typecheck
npm run test:run
npm run build
```

End-to-end, from the repo root (needs Docker and Chromium):

```bash
npm run e2e                    # boot the stack, reset the E2E DB, run the gating suite
npm run e2e:ui                 # Playwright UI mode
npm run e2e:popup              # non-gating real Google popup test (needs network)
./scripts/e2e.sh --stack-only  # boot the stack without running Playwright
npm run e2e:capture -- --scenario <id> [--chat-model <id>] [--tts-model <id>] [--transcription-model <id>]
```

The E2E suite is offline in replay mode. The gating setup signs in with a
synthetic Google credential through the real Firebase SDK, and `E2E_OFFLINE=1`
makes the request guard abort any non-local browser request; the real popup runs only
under `npm run e2e:popup`. Test-only seams are inert unless set:
`VITE_AUTH_EMULATOR_HOST`, `OPENAI_BASE_URL`, and `FIREBASE_AUTH_EMULATOR_HOST`
(fails closed under `ENVIRONMENT=production`). See `docs/testing.md`.

Full local CI:

```bash
./scripts/ci-local.sh                 # fast pre-push checks
./scripts/ci-local.sh <ticket-number> # also verify the ticket's acceptance criteria
```

Manual local run: backend at `http://localhost:8000` with health at `/health`; frontend
at `http://localhost:5173` with `/api/*` proxied to the backend.

## Work

Work arrives as GitHub issues. Use `gh` per `docs/agents/issue-tracker.md`. The frontier
is a `ready-for-agent` ticket whose blockers are closed.

Use `/implement-spec` for spec-driven work. Tickets form a task graph; independent tickets
may run in parallel, each in its own worktree and branch. Every change ships with tests.

### Worktree configuration

Use `/home/wszymilo/code/PY/.worktrees` as the root location for creating git worktrees.
Worktree directory name follows `wt-<unique slug>` format.

### Acceptance criteria

A ticket's acceptance criteria are its contract. An implementer is not done until every
criterion is met, proven by a test or a documented manual check, and ticked on the issue.
The orchestrator includes the ticket's criteria in every implementer prompt and every
`/code-review` brief, and runs `scripts/check-acceptance-criteria.sh <ticket>` before
merging the ticket. An unticked or unproven criterion is blocking; an unmet criterion means
the ticket is not done.

Before writing an invariant ("the only", "all other"), apply the
[Spec invariants](docs/agents/workflow.md#spec-invariants) rule.

### Review gate

The orchestrator runs the review. Before a ticket merges to the integration branch:

1. Merge the current integration branch tip into the ticket branch and resolve conflicts.
2. Verify every acceptance criterion is met and ticked with evidence, then run
   `scripts/check-acceptance-criteria.sh <ticket>`.
3. Run `/code-review <base>`, where base is the ticket's integration base SHA. The review
   covers Standards and Spec.
4. Fix every documented-standard breach and every spec gap. Record the reviewed SHA.
5. Run `/code-review <reviewed-sha>` on the remediation diff. Repeat until clean.
6. Merge only with a clean review record.

The final integration review still runs after all tickets. See
`docs/agents/workflow.md` for the review-record template and stop rule.

## Git

- Use Conventional Commits.
- Work on feature branches. Never push to `main`.
- Do not commit or push without explicit confirmation. Ask: "Ready to commit, shall I
  proceed?"
- Never commit secrets, `.env`, credentials, or generated data.

## Boundaries

- `app/`: FastAPI backend, services, repositories, backend tests.
- `src/`: React PWA, screens, components, hooks, frontend tests.
- `deploy/`: Docker, database schema, deployment.
- `docs/`: design, ADRs, agent docs, standards.
- `scripts/`: local CI and dead-code checks.

## Documentation upkeep

Keep `docs/system-design.md` current when behaviour or contracts change. Keep
`GLOSSARY.md` current when domain language changes.

## Dependencies

APIs and SDKs evolve. Before using a library API, check that the installed version matches
the documentation and examples you follow. Prefer current docs over memory.

## Agent skills

### Issue tracker

Issues and specs live as GitHub issues on `wszymilo/life-story-agent` via the `gh` CLI.
See `docs/agents/issue-tracker.md`.

### Triage labels

Five canonical triage roles, each label string equal to its name. See
`docs/agents/triage-labels.md`.

### Domain docs

Single-context: `GLOSSARY.md` plus `docs/adr/` at the repo root. See
`docs/agents/domain.md`.
