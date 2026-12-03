# Source Stories are older by creation time

A Meta-story's Source Stories must each have a `created_at` strictly earlier than the Meta-story's own `created_at`, so every provenance edge points backwards in creation order and composition is acyclic by construction; no runtime cycle guard is needed. Meta-stories may themselves be Source Stories, because a newer Story can only cite older ones.

## Considered Options

- **Time Anchor date**: rejected because it is nullable and expresses narrative chronology, not composition order, so it cannot make acyclicity structural.
- **Insertion order (serial id)**: rejected because `created_at` already provides a strict, monotonic ordering without a schema change.
- **Runtime cycle guard**: rejected because the creation-time rule makes cycles impossible by construction.

## Consequences

- Source eligibility is enforced server-side at attach time: each source must be owned, **Complete**, and have `created_at` strictly less than the Meta-story's `created_at`. Equal timestamps are rejected.
- The UI filter to **Complete** Stories is a convenience; the backend remains authoritative.
