# A Narrative is attached once, never updated

A Story's Narrative is client-encrypted, so the backend can neither read it nor prove that submitted ciphertext came from generation. Persistence is therefore a dedicated, write-once attach: `POST /api/events/{id}/narrative` accepts the encrypted Title, Narrative, and Time Anchor only while the Story is Draft and has no Narrative, then marks it Complete. The generic `PUT /api/events/{id}` no longer accepts `summary` or `status`. This keeps a Complete Story's Narrative read-only and removes the arbitrary-replacement path required by ADR-0001, while accepting that the first attach relies on client honesty because ciphertext is opaque to the server.

## Considered Options

- **Write through the generic `PUT`**: rejected because it is an arbitrary Narrative update and violates ADR-0001.
- **One-time generation token**: rejected because it proves a generation ran but not that the ciphertext is its output, adding state and expiry for no real provenance gain.
- **Separate `narratives` store**: rejected for now; it gives the same guarantee with more schema and read-path churn.
- **Hybrid public-key encryption**: rejected for now; letting the server encrypt its own generation would give true provenance, but it changes the symmetric-key model frozen in ADR-0004.

## Consequences

- Captured Stories and Meta-stories both persist through the attach path; a Meta-story attaches its provenance alongside the Narrative.
- Re-attaching a Narrative is a conflict; the only correction path remains re-record and regenerate (ADR-0001).
- The backend's guarantee is structural (one attach, Draft-only, no generic write), not cryptographic proof of content.
