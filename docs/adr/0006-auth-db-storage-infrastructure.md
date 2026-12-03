# Firebase Auth with self-hosted PostgreSQL and local filesystem

Authentication uses Firebase (magic link and Google OAuth) while data lives in a self-hosted PostgreSQL 15 container and audio on a local Docker volume, giving reliable auth without a managed database bill, at the cost of running and backing up the database ourselves. Because there is no Supabase-style row-level security, authorization is enforced entirely in the API layer, and audio is served only through authenticated streaming endpoints.

## Considered Options

- **Unified Supabase (auth, Postgres, storage)**: rejected to remove a managed dependency and keep the database and audio on the VPS.
- **Fully managed database**: rejected for cost and control.

## Consequences

- No database row-level security; all access control is API-level.
- Audio files stay private to the volume and are streamed through the backend.
