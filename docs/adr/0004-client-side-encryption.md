# Client-side encryption in the browser

All user text (Titles, Transcripts, Narratives) is encrypted in the browser with AES-256-GCM before it reaches the backend, and the per-user key never leaves the browser, so a backend compromise or database dump cannot expose stories. This costs the backend any ability to read, search, or generate from stored content, which forces the Dance Flow (decrypt, send plaintext, generate, encrypt, store) and a client-side export in the browser.

## Considered Options

- **Server-side encryption at rest**: rejected because it still exposes plaintext to the backend and its logs.
- **No encryption**: rejected as unacceptable for intimate personal memories.

## Consequences

- The Dance Flow pattern for Meta-story generation.
- Export runs entirely in the browser; there is no backend export endpoint.
