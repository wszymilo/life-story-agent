# Workflow: /implement-spec with a review gate

This repo uses `/implement-spec` for spec-driven work. Tickets are a task graph, not a
step list. Independent tickets may run in parallel, each in its own worktree and branch.

## Roles

- **Implementer subagent**: builds one ticket test-first with the `tdd` skill, verifies and
  ticks every acceptance criterion with evidence, then merges the current integration
  branch tip into its branch.
- **Orchestrator**: runs `/code-review` after each implementer and after each fix round,
  and runs `scripts/check-acceptance-criteria.sh <ticket>` before merging.
- **Fix subagent**: addresses review findings in a fresh context.
- **Merger subagent**: merges a ticket only after its review record is clean.

The orchestrator owns the review gate. No separate review agent role is needed.

## Per-ticket review gate

1. Create the ticket worktree and branch from the integration branch.
2. Implement the ticket test-first. Walk every acceptance criterion, prove each with a
   test or a documented manual check, and tick it on the issue. An unmet or unproven
   criterion blocks the ticket.
3. Merge the current integration branch tip into the ticket branch and resolve conflicts.
4. Capture the review base:
   `BASE=$(git merge-base <integration-branch> <ticket-branch>)`.
   If the ticket started from an older integration tip, use that tip as the base.
5. Run `/code-review $BASE`. The review covers Standards and Spec in parallel.
6. Fix every documented-standard breach and every spec gap. Before fixing, record the
   reviewed commit: `REVIEWED=$(git rev-parse HEAD)`.
7. Run `/code-review $REVIEWED` on the remediation diff. Fix and re-review until clean.
8. If a fix round is structural or touches unrelated code, also re-run
   `/code-review $BASE` on the cumulative ticket diff.
9. Run `scripts/check-acceptance-criteria.sh <ticket>` and confirm it passes.
10. Hand the branch to the merger subagent with the review record. Merge only when clean.
11. Remove the ticket worktree

The final `/code-review` from `/implement-spec` still runs on the integration branch
after all tickets. It catches cross-ticket issues that per-ticket reviews cannot see.

## Parallelism

- Each ticket reviews against its own base, so ticket reviews can run concurrently.
- Never merge a ticket without its own clean review record.
- The integration branch is the only shared merge point.
- Re-merge the integration tip before the final ticket review so the reviewed HEAD is
  what merges.

## Blocking findings

- A documented-standard breach is blocking.
- A missing or wrong behaviour against the spec is blocking.
- An unticked or unproven acceptance criterion is blocking.
- A Fowler smell from the review baseline is a judgement call. Accept it with a note in
  the review record when the alternative is worse.
- Do not merge with open blocking findings.

## Review record

Post this in the ticket or PR body so the next round has a fixed point:

```text
Review base: <sha>
Initial review: <sha>, <clean | findings>
Remediation reviewed: <sha>, <clean | findings>
Final reviewed HEAD: <sha>
Acceptance criteria: <met>/<total>, evidence: <tests or commands>
Outcome: clean
```

## Stop rule

If three fix rounds fail to clear the same finding, stop and ask the human. Do not keep
looping and do not merge with the finding open.

## Standards source

`/code-review` uses `docs/CODING_STANDARDS.md` as the documented standards source. The
spec comes from the originating issue or spec file. Keep both current.
