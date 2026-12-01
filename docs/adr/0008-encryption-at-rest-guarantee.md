# Client-side encryption guarantees data at rest, not in flight

The per-user key never leaves the browser, so all persisted Storyteller text is ciphertext and a database dump or backend compromise cannot expose it. Features that need computation, however, must see plaintext: Whisper transcribes audio server-side and GPT-4o-mini generates Narratives from plaintext Transcripts and sources. The guarantee is therefore at-rest only: plaintext may transit backend and provider memory in flight, but it is never persisted and is not captured in durable logs or traces. Audio recordings are excluded for now (stored as plaintext audio) and are a tracked gap.

## Considered Options

- **End-to-end encryption**: rejected because it would require client-side Whisper and LLM inference (infeasible on the target Android device) or make the features non-implementable.
- **Server-side encryption at rest**: already rejected in ADR-0004 because plaintext would still reach the backend and its logs.

## Consequences

- `retry-transcribe` must return plaintext to the client for encryption and never write it to the database.
- Langfuse `@observe` input/output capture must be disabled on text-bearing functions; logs stay metadata-only.
- OpenAI (Whisper, GPT-4o-mini, evaluation) is an in-flight processor and sits outside the at-rest threat model.
- Audio-at-rest encryption remains a known gap, tracked separately.
