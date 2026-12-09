# System Design: Life Story Preservation Agent

## 1. Executive Summary

The **Life Story Preservation Agent** is a conversational AI system designed to help an elderly **Storyteller** capture, organize, and preserve life memories through natural voice interaction. The system acts as a patient oral historian: it records the Storyteller's spoken **Stories**, transcribes them, asks intelligent **Follow-up Questions** to deepen each Story, and organizes everything into a chronological **Timeline** that can be exported as shareable legacy documents.

The primary design driver is accessibility for an 80-year-old Polish-speaking Storyteller on an Android smartphone: large touch targets, voice-first interaction, and warm, respectful AI responses.

### 1.1 Terminology

This document uses the domain vocabulary defined in `GLOSSARY.md`. Some code identifiers still use older names:

| Domain term | Code identifier |
|---|---|
| Story | `events` table, `/api/events`, `event_id` |
| Storyteller | `users` table (keyed by Firebase UID) |
| Narrative | `events.summary` |
| Recording | `audio_recordings` |
| Answer | `audio_recordings` where `recording_type = 'follow_up_response'` |
| Follow-up Question | `follow_up_questions` |
| Time Anchor | `events.time_anchor`, `events.time_anchor_date` |
| Place | `events.place` |
| Meta-story | a Story whose `source_event_ids` name its Source Stories |

**Session** and **Interview** are not domain concepts; they name the transient capture flow that produces a Captured Story. UI component files keep their current names (`EventDetailScreen`, `SummaryScreen`, `InterviewScreen`).

---

## 2. High-Level System Architecture

The system follows a three-tier architecture with a Progressive Web App (PWA) frontend, a FastAPI backend, and self-hosted services (PostgreSQL + local filesystem on a VPS) with managed AI inference.

```mermaid
graph TB
    subgraph Client["Frontend (React 18 PWA)"]
        A[Login Screen]
        B[Onboarding Screen]
        C[Recording Screen]
        D[Follow-up Screen]
        E[Narrative Screen]
        F[Timeline Screen]
        G[Story Detail Screen]
        H[Dashboard Screen]
    end

    subgraph API["Backend (FastAPI)"]
        I[Auth Middleware]
        J[Stories API]
        K[Follow-up Question API]
        L[TTS API]
        M[Narrative Generator]
        N[Meta-story Generator]
        P[Evaluation API]
    end

    subgraph AI["AI Services (OpenAI)"]
        Q[Whisper STT]
        R[GPT-4o-mini]
        S[TTS gpt-4o-mini-tts]
    end

    subgraph External["Services"]
        T[("PostgreSQL 15 (VPS Docker volume)")]
        U[Firebase Auth]
        V["Local filesystem (VPS Docker volume)"]
    end

    A --> I
    B --> J
    C --> J
    D --> K
    E --> M
    F --> J
    G --> J
    H --> P

    I --> U
    J -->|asyncpg| T
    J -->|aiofiles| V
    K --> R
    L --> S
    M --> R
    N --> R
    P --> T

    C -.->|audio upload| J
    J -.->|transcribe| Q
    D -.->|generate speech| L
    M -.->|validate| R
```

### Component Responsibilities

| Component | Technology | Responsibility |
|-----------|-----------|----------------|
| Frontend | React 18, Tailwind CSS, Vite | PWA with voice-first UI, client-side encryption, manifest-only installability (no offline cache) |
| Backend | Python 3.12, FastAPI, asyncpg | REST API, auth middleware, service orchestration |
| Database | PostgreSQL 15 (Docker on VPS) | Storyteller profiles, Stories, Recordings, Follow-up Questions, Evaluations |
| Auth | Firebase Auth | Magic link + Google OAuth, Firebase ID tokens |
| Storage | Local filesystem (Docker volume on VPS) | Audio files served through the backend |
| LLM | OpenAI GPT-4o-mini | Transcript analysis, Follow-up Questions, Narratives, Titles |
| STT | OpenAI Whisper | Audio transcription with Polish language support |
| TTS | OpenAI gpt-4o-mini-tts | Streaming text-to-speech for Questions and Narratives |

---

## 3. Key Design Decisions

### 3.1 Progressive Web App (PWA) over Native App

**Decision**: Build a PWA instead of a native Android app.

**Rationale**:
- No app store submission or approval process
- Works on any phone with a modern browser
- Single codebase for all platforms
- Automatic updates on next load, with no app-store approval
- Access to MediaRecorder API for audio capture

**Trade-off**: No offline caching and no push notifications in v1; installability is manifest-only (ADR-0003).

**Rejected**: a network-only service worker. It gives no user-visible update benefit over a normal deploy and risks drifting into caching, which would contradict ADR-0003-T5.

### 3.2 Client-Side Encryption

**Decision**: Encrypt all persisted Storyteller-generated content in the browser before it is stored.

**Rationale**:
- Protects sensitive life stories even if backend is compromised
- Aligns with privacy-by-design principles for the Storyteller
- Prevents plaintext exposure in logs, backups, or DB dumps

**Trade-off**: Backend cannot search, index, or process encrypted content directly. Meta-story generation requires the Dance Flow pattern (decrypt → send plaintext → receive → encrypt → store).

### 3.3 Generator-Reviewer over Single-Pass Narrative Generation

**Decision**: Use a two-step generate-then-validate pattern instead of a single LLM call.

**Rationale**:
- Structured output validation (`response_format=GroundingValidation`) provides deterministic fact-checking
- Retry loop with feedback improves quality measurably
- Demonstrates agentic AI pattern (bootcamp requirement)

**Trade-off**: 2-3x more LLM calls per Narrative, increased latency (~3-5s vs ~1s).

### 3.4 Streaming TTS over Stored Audio

**Decision**: Stream TTS audio directly to the client instead of storing audio files.

**Rationale**:
- TTS generation is fast (~500ms for short text)
- No storage management or cleanup needed
- No cache invalidation complexity

**Trade-off**: Repeated TTS for the same text regenerates audio each time.

### 3.5 Firebase Auth + Self-Hosted PostgreSQL

**Decision**: Use Firebase Authentication with a self-hosted PostgreSQL database and local filesystem storage.

**Rationale**:
- Firebase provides reliable magic link + Google OAuth authentication
- Backend verifies Firebase ID tokens directly (no Supabase Auth JWT)
- PostgreSQL 15 in Docker with a persistent volume for structured data
- Local filesystem Docker volume for audio files (no network hop, lower latency)
- Single VPS eliminates dependency on external managed services

**Trade-off**: Two separate auth systems (Firebase for auth, PostgreSQL for data) vs. a unified Supabase Auth approach. Operating the database requires VPS maintenance (backups, upgrades) vs. a fully managed service.

---

## 4. Core Storyteller Journey (Data Flow)

The following sequence diagram illustrates the complete "happy path" from the Storyteller pressing "Record" to seeing the Story on the Timeline.

```mermaid
sequenceDiagram
    actor Storyteller
    participant FE as Frontend (PWA)
    participant BE as Backend (FastAPI)
    participant STT as Whisper (OpenAI)
    participant LLM as GPT-4o-mini (OpenAI)
    participant TTS as TTS (OpenAI)
    participant DB as PostgreSQL (VPS)
    participant FS as Local Filesystem (VPS)

    Storyteller->>FE: Tap "Add Memory" (create Draft Story)
    FE->>BE: POST /api/events (create Draft Story)
    BE->>DB: INSERT events (status='draft')
    DB-->>BE: event_id
    BE-->>FE: {event_id, status: 'draft'}

    Storyteller->>FE: Press Record, tell the Story
    FE->>FE: MediaRecorder API (webm)
    FE->>BE: POST /api/events/{id}/recordings (multipart)
    BE->>FS: Write audio.webm
    FS-->>BE: file_path
    BE->>STT: transcribe_audio_url(path, language='pl')
    STT-->>BE: transcript (Polish)
    BE->>DB: INSERT audio_recordings (path, transcript)
    DB-->>BE: recording_id
    BE-->>FE: {recording_id, transcript, audio_path}
    FE->>FE: Display transcript

    Storyteller->>FE: Tap "Continue"
    FE->>BE: POST /api/events/{id}/analyze
    BE->>LLM: analyze_transcript(transcript)
    LLM-->>BE: {time_anchor, place, people, themes}
    BE->>DB: UPDATE events (time_anchor, place)
    BE-->>FE: {needs_time, needs_place, subjects}

    loop Follow-up Questions (0-N)
        FE->>BE: POST /api/events/{id}/follow-up
        BE->>LLM: generate_follow_up_question(context)
        LLM-->>BE: {question_text, question_type}
        BE->>DB: INSERT follow_up_questions
        DB-->>BE: question_id
        BE->>TTS: generate_speech(question_text)
        TTS-->>BE: audio_bytes
        BE-->>FE: {question_id, question_text} + audio stream
        FE->>FE: Play TTS audio

        alt Storyteller answers
            Storyteller->>FE: Record answer
            FE->>BE: POST /api/events/{id}/recordings
            BE->>STT: transcribe
            STT-->>BE: answer_transcript
            BE->>DB: INSERT recording + UPDATE was_answered=true
        else Storyteller skips
            Storyteller->>FE: Tap Skip
            FE->>FE: Discard question client-side
        end
    end

    Storyteller->>FE: Tap "End the interview"
    FE->>BE: POST /api/events/{id}/complete
    BE->>DB: SELECT recordings + questions for event
    DB-->>BE: transcripts & Q&A
    BE->>M: generate_summary(transcripts, Q&A)
    M->>LLM: _generate_summary_text
    LLM-->>M: summary_v1
    M->>LLM: _validate_grounding(summary, source)
    LLM-->>M: {is_grounded, feedback}
    alt Not grounded (max 2 retries)
        M->>LLM: _generate_summary_with_feedback
        LLM-->>M: summary_v2
        M->>LLM: _validate_grounding
        LLM-->>M: {is_grounded, feedback}
    end
    alt Grounded
        M->>LLM: _generate_title(summary)
        LLM-->>M: title
        M->>LLM: _extract_time_anchor(content)
        LLM-->>M: time_anchor_date
        M-->>BE: {summary, title, time_anchor_date, was_retried}
        BE-->>FE: generated content (plaintext)
        FE->>FE: encrypt(title), encrypt(summary)
        FE->>BE: POST /api/events/{id}/narrative (ciphertext)
        BE->>DB: UPDATE events (ciphertext, status='complete', time_anchor_date)
        DB-->>BE: updated event
        BE-->>FE: completed Story
        FE->>FE: Navigate to Timeline
    else Ungrounded after retries
        M-->>BE: GroundingFailedError
        BE-->>FE: 422 narrative_ungrounded (metadata only)
        FE->>FE: Story stays Draft
        FE->>FE: Offer "Leave as Draft" or "End with own words"
    end
```

The follow-up loop runs 0-N times and ends only when the Storyteller taps **End the
interview**. Answering the last stored Follow-up Question asks for the next one; the
client never completes the interview on its own.

---

## 5. Generator-Reviewer Pattern

The most critical AI component is the **Generator-Reviewer tandem** for Narrative generation. It applies to both Captured Stories and Meta-stories (D6). This pattern ensures that generated Narratives remain strictly grounded in the source material, preventing hallucinations when documenting the Storyteller's memories.

```mermaid
flowchart TD
    A[Transcripts + Q&A<br/>or Source Stories] --> B[Generator LLM]
    B -->|summary_v1| C[Reviewer LLM]
    C -->|"{is_grounded, feedback}"| D{Grounded?}
    D -->|Yes| E[Generate Title]
    D -->|No| F{Retries < 2?}
    F -->|Yes| G[Regenerator LLM<br/>with feedback]
    G --> C
    F -->|No| H[Refuse generated Narrative<br/>422 narrative_ungrounded]
    H --> I[Story stays Draft]
    H --> J[Own-Words Narrative<br/>grounded by construction]
    E --> K[Extract Time Anchor]
    J --> M[Derive Title + Time Anchor<br/>from verbatim material]
    K --> L[Return Narrative + Title + Time Anchor]
    M --> L
```

### How It Works

1. **Generator** (`_generate_summary_text`): Creates a flowing Narrative from Transcripts and Answers using a biographer system prompt. Language-aware (Polish by default).
2. **Reviewer** (`_validate_grounding`): Uses GPT-4o-mini with **structured outputs** (`response_format=GroundingValidation`) to validate that every claim in the Narrative has a source in the Transcript. Checks for hallucinations, distortions, and missing key facts.
3. **Retry Loop**: If the reviewer rejects the Narrative, the feedback is passed to a regenerator with a corrected prompt. Maximum 2 retries. The retry ladder is unchanged; no special "third strategy" prompt is added.
4. **Title Extraction**: A separate LLM call generates a 3-8 word Title from the validated Narrative. A Storyteller-defined Title always wins: the generated Title is used only when the Story has no Title. For an Own-Words Narrative, Title and Time Anchor are derived from the verbatim material instead.
5. **Time Anchor Extraction**: Another LLM call extracts the primary date for Timeline sorting (e.g., "1956" → `1956-01-01`). If extraction fails, the Time Anchor is unknown.
6. **Fail-closed**: After two retries an ungrounded generated Narrative is refused: it is never returned or persisted. The endpoint responds `422` with code `narrative_ungrounded` and metadata only (attempts, retry count, material counts, coarse reason). The Story stays Draft. The Storyteller is offered two actions: **Leave as Draft** (Captured Stories only; the Story remains on the Timeline and can be continued through the normal draft flow) or **End with own words**, which produces an **Own-Words Narrative** grounded by construction and attaches it through ADR-0007 (for a Captured Story: the main Transcript followed by the Question/Answer pairs; for a Meta-story: the Source Stories' Titles and Narratives, decrypted client-side). A failed Meta-story is not persisted; its Source Stories remain intact, and the client offers **Cancel** or **End with own words**.

**Rejected alternatives**: returning the last attempt (violates ADR-0005); a one-tap "Try again" on unchanged material (a hidden extra retry); a special conservative third-strategy prompt (speculative, deferred to a real-LLM spike); auto-completing with the Own-Words Narrative (silently lowers the quality bar); persisting an ungrounded draft marker (leaks rejected text and contradicts the write-once attach); documenting a Meta-story exception (ADR-0005 applies generically, and stitching is where invented continuity appears).

### Why This Matters

For the Storyteller, accuracy is paramount: a fabricated detail in a family legacy document is not just an error, it is a corruption of memory. The structured output validation provides deterministic grounding checks that simple prompt engineering cannot guarantee.

---

## 6. Client-Side Encryption & Dance Flow

All Storyteller-generated textual content (Titles, Narratives, Transcripts) is encrypted **in the browser** before being persisted. The guarantee is **at rest**: plaintext may transit backend memory for transcription and generation, but it is never stored, and durable logs and traces stay metadata-only. The backend cannot read persisted Storyteller content.

```mermaid
flowchart LR
    subgraph Browser["Browser (Client)"]
        A[Web Crypto API]
        B[AES-256-GCM Key]
        C[IndexedDB KeyStore]
    end

    subgraph Network["Network"]
        D[HTTPS]
    end

    subgraph Backend["Backend (FastAPI)"]
        E[API Routes]
        F[asyncpg + repositories]
    end

    subgraph Database["PostgreSQL (Docker on VPS)"]
        G[(PostgreSQL)]
        H[Local audio volume]
    end

    A -->|generateKey| B
    B -->|exportKey| C
    C -->|importKey| B

    B -->|"encrypt(plaintext)"| D
    D -->|ciphertext| E
    E -->|ciphertext| F
    F -->|ciphertext| G

    G -->|ciphertext| F
    F -->|ciphertext| E
    E -->|ciphertext| D
    D -->|ciphertext| B
    B -->|decrypt| I[Plaintext UI]
```

### Encryption Details

- **Algorithm**: AES-256-GCM via Web Crypto API
- **Key Management**: One key per Storyteller, generated on first login, stored in IndexedDB (never leaves browser)
- **Ciphertext Format**: `base64(iv || ciphertext || authTag)` where IV = 12 bytes
- **Narrative Persistence**: a Narrative (generated or own-words) is attached exactly once via `POST /api/events/{id}/narrative`; the generic event update does not accept `summary`, `status`, or provenance (`source_event_ids`) (ADR-0007)
- **Graceful Degradation**: If decryption fails (e.g., missing key), the raw ciphertext is displayed rather than crashing

### The Dance Flow Pattern (Meta-story Generation)

When combining multiple Stories into a Meta-story, the backend cannot generate the Narrative from encrypted DB data. Instead:

**Dance Flow** is a named implementation pattern, not a domain term; the domain vocabulary in `GLOSSARY.md` does not include it.

```mermaid
sequenceDiagram
    participant FE as Frontend
    participant Crypto as Web Crypto
    participant BE as Backend
    participant LLM as GPT-4o-mini
    participant DB as PostgreSQL

    FE->>BE: GET stories (ciphertext)
    BE-->>FE: encrypted Titles, Narratives, Transcripts
    FE->>Crypto: decrypt each field
    Crypto-->>FE: plaintext sources
    FE->>BE: POST /api/events/meta-generate {sources}
    BE->>LLM: generate_meta_story(plaintext)
    LLM-->>BE: {title, summary}
    BE-->>FE: {title, summary} (plaintext)
    FE->>Crypto: encrypt(title), encrypt(summary)
    Crypto-->>FE: ciphertext
    FE->>BE: POST /api/events (encrypted Title, draft)
    BE-->>FE: new Story id
    FE->>BE: POST /api/events/{id}/narrative (encrypted Narrative + provenance)
    BE-->>FE: completed Story
```

This **Dance Flow** ensures that:
1. All Stories persisted in the database remain consistently encrypted
2. The LLM receives plaintext in flight for coherent generation
3. The result is encrypted in the browser before persistence, then attached once via `POST /api/events/{id}/narrative`
4. No plaintext Storyteller content is persisted by the backend or captured in durable logs/traces; plaintext transits only in memory

Meta-story Narratives use the same Generator-Reviewer loop as Captured Stories (D6). When the reviewer refuses the generated Meta-story Narrative, nothing is persisted: the Source Stories remain **Complete**, and the client may end with an **Own-Words Narrative** composed client-side from the decrypted Source Stories' Titles and Narratives.

**Known gap:** audio recordings are stored as plaintext audio on the local volume and sent server-side to Whisper; audio-at-rest encryption is out of scope for now.

---

## 7. Technology Stack

| Layer | Technology | Version | Purpose |
|-------|-----------|---------|---------|
| Frontend Framework | React | 18 | UI components, state management |
| Frontend Build | Vite | 6 | Dev server, bundling, PWA manifest |
| Styling | Tailwind CSS | 3 | Utility-first CSS, responsive design |
| UI Components | Custom (Tailwind) | — | Hand-built accessible components |
| State Management | React Context + local state | — | Auth state, profile, feature state |
| Auth Context | React Context | — | Global auth state, profile |
| Frontend Auth | Firebase JS SDK | — | Magic link + Google OAuth, ID token management |
| Backend Framework | FastAPI | 0.115 | REST API, dependency injection |
| Python | CPython | 3.12 | Runtime |
| Async HTTP | httpx | — | External APIs (OpenAI, etc.) |
| Database Driver | asyncpg | 0.31 | Async PostgreSQL client |
| Async File I/O | aiofiles | 25.1 | Local filesystem audio read/write |
| Auth/JWT | firebase-admin | — | Firebase ID token verification |
| Logging | structlog | — | Structured JSON logging |
| Rate Limiting | slowapi | — | API rate limiting |
| LLM Client | OpenAI Python SDK | — | GPT-4o-mini, TTS, Whisper |
| Database | PostgreSQL | 15 | Self-hosted (Docker volume on VPS) |
| Object Storage | Local filesystem | — | Docker volume for audio files |
| Error Tracking | Sentry | — | Exception capture |
| Tracing | LangFuse | — | Full LLM trace observability with token usage, cost tracking, and scoring |
| Hosting (BE) | VPS (Docker Compose) | — | FastAPI + PostgreSQL + Caddy containers |
| Hosting (FE) | Vercel | — | Static + edge deployment |

---

## 8. Data Model

```mermaid
erDiagram
    USERS ||--o{ RELATIVES : has
    USERS ||--o{ EVENTS : owns
    EVENTS ||--o{ AUDIO_RECORDINGS : contains
    EVENTS ||--o{ FOLLOW_UP_QUESTIONS : generates
    EVENTS ||--o{ EVALUATION_RESULTS : evaluated

    USERS {
        text id PK "Firebase UID (e.g. Qbx31ENEd5OyeFjscO7uNwkFm4U2)"
        string email UK
        string name
        date birth_date
        string country_of_origin
        string preferred_language
        datetime created_at
        datetime updated_at
    }

    RELATIVES {
        uuid id PK
        text user_id FK "references users.id"
        string name
        string relationship
        datetime created_at
    }

    EVENTS {
        uuid id PK
        text user_id FK "references users.id"
        string title
        string time_anchor
        date time_anchor_date
        string place
        enum status
        text summary
        json source_event_ids
        string trace_id
        datetime created_at
        datetime updated_at
    }

    AUDIO_RECORDINGS {
        uuid id PK
        uuid event_id FK
        int sequence_order
        string audio_url
        text transcript
        enum recording_type
        float duration_seconds
        datetime created_at
    }

    FOLLOW_UP_QUESTIONS {
        uuid id PK
        uuid event_id FK
        int sequence_order
        text question_text
        boolean was_answered
        string audio_url
        datetime created_at
    }

    EVALUATION_RESULTS {
        uuid id PK
        uuid event_id FK
        string eval_type
        float factual_accuracy
        float coherence
        float completeness
        float overall_score
        string evaluator_model
        datetime created_at
    }
```

### Key Design Notes

- **Auth Strategy**: Backend verifies Firebase ID tokens on every request via `firebase-admin` SDK. Database has no RLS (Row Level Security disabled); all data access is controlled by the API layer.
- **Storyteller ID Type**: `users.id` stores Firebase UIDs (alphanumeric strings like `Qbx31ENEd5OyeFjscO7uNwkFm4U2`). All `user_id` foreign keys are TEXT to match.
- **Ciphertext Storage**: `events.title`, `events.summary`, and `audio_recordings.transcript` contain AES-256-GCM ciphertext in production
- **Story Status**: `draft` (Captured Story still being told) or `complete` (Narrative produced, generated or own-words)
- **Meta-story Linking**: `events.source_event_ids` is a JSON array referencing Source Stories for composed Narratives. It is persisted on attach and exposed on read. Every source must be owned, **Complete**, and have `created_at` strictly earlier than the Meta-story's `created_at` (ADR-0009). Equal timestamps are rejected. There is no runtime cycle guard; acyclicity follows from the creation-time rule.
- **Trace Linking**: `events.trace_id` stores the LangFuse trace ID for Story-wide observability
- **Client-Side Export**: ZIP export is generated entirely in the browser via JSZip. The frontend fetches audio blobs via `GET /api/events/{id}/recordings/{rid}/audio`, builds markdown from decrypted data, and assembles the ZIP client-side. No backend export endpoint exists.
- **Relatives**: the `relatives` table exists but is not used by any Story flow (deferred).

### Domain Model Alignment

The vocabulary in `GLOSSARY.md` supersedes older terms. The code still uses `events`
for Stories and `summary` for Narratives; UI files keep legacy names such as
`EventDetailScreen` and `SummaryScreen`. The model decisions below are implemented:

- **Narrative is read-only** (ADR-0001, ADR-0007): a Narrative is attached exactly once via `POST /api/events/{id}/narrative` while the Story is a Draft with no Narrative. The generic `PUT /api/events/{id}` rejects `summary`, `status`, and provenance (`source_event_ids`).
- **Fail-closed and Own-Words** (ADR-0005, D5): after two retries an ungrounded generated Narrative is refused with `422 narrative_ungrounded` and metadata only, never returned or persisted. A Captured Story stays a Draft, and the Storyteller may **Leave as Draft** or **End with own words**, which attaches an **Own-Words Narrative** through the same write-once path. A failed Meta-story is not persisted and offers **Cancel** or **End with own words**.
- **Meta-story Reviewer** (ADR-0005, D6): `meta_story_generator.py` runs the same Generator-Reviewer loop as Captured Stories. A refused Meta-story Narrative is not persisted; its Source Stories remain intact.
- **Meta-story provenance is structured and sources are immutable** (ADR-0002, ADR-0009): `source_event_ids` is persisted on attach and exposed on read; each source must be owned, Complete, and created strictly earlier than the Meta-story. Provenance is write-once, and there is no runtime cycle guard because the creation-time rule makes composition acyclic by construction.
- **Per-Story language**: Stories do not yet record the language they were told in; generation uses the Storyteller's current preference.
- **Explicit Answer link**: Answers are matched to Follow-up Questions by `audio_url`, not by reference.

---

## 9. Deployment Architecture

```mermaid
graph TB
    subgraph Storyteller["Storyteller (Android Chrome)"]
        A[PWA App]
    end

    subgraph Vercel["Vercel Edge Network"]
        B[Static Assets]
        C[Serverless Functions]
    end

    subgraph VPS["VPS (Docker Compose)"]
        D[Caddy Reverse Proxy :20146]
        E[FastAPI Backend :8000]
    end

    subgraph VPS_Data["VPS (Docker Volumes)"]
        F[(PostgreSQL 15)]
        G[Audio Files Volume]
    end

    subgraph OpenAI["OpenAI Platform"]
        J[Whisper API]
        K[GPT-4o-mini API]
        L[TTS API]
    end

    subgraph Observability["Observability Stack"]
        M[Sentry]
        N[LangFuse]
        O[structlog / stdout]
    end

    A -->|HTTPS| B
    A -->|API Calls via Cloudflare<br/>xapi.lifestoryagent.uk| D
    D -->|reverse_proxy localhost:8000| E
    E -->|asyncpg| F
    E -->|aiofiles| G
    E -->|HTTP/JSON| J
    E -->|HTTP/JSON| K
    E -->|HTTP/JSON| L
    E -->|DSN| M
    E -->|SDK| N
    E -->|JSON logs| O
```

### Environment Configuration

| Service | Local Dev | Production |
|---------|-----------|------------|
| Frontend | `http://localhost:5173` | `https://www.lifestoryagent.uk` (Vercel) |
| Backend | `http://localhost:8000` | `https://xapi.lifestoryagent.uk` (Cloudflare → Caddy `:20146`) |
| Database | PostgreSQL 15 Docker container | PostgreSQL 15 Docker container (same VPS) |
| Storage | Local Docker volume | Local Docker volume (same VPS) |
| AI APIs | OpenAI (live) | OpenAI (live) |

---

## 10. Security & Privacy

### Authentication & Authorization

- **Firebase Auth**: Storytellers authenticate via email magic links or Google OAuth. No passwords to remember.
- **Firebase ID Token Validation**: Backend validates Firebase ID tokens on every request using `firebase-admin` SDK. Tokens are verified against Firebase's public keys.
- **Admin Access**: Dashboard access controlled by comparing `current_user.email` against `ADMIN_EMAIL` environment variable.

### Data Protection

- **Client-Side Encryption**: AES-256-GCM for all Storyteller-generated text. Keys never transmitted.
- **API-Level Access Control**: All database access is controlled by the API layer which validates Firebase ID tokens before every operation. Ownership is enforced per endpoint (Stories and Recordings are scoped to the authenticated Storyteller).
- **Private Storage**: Audio files are stored on a local Docker volume; all playback goes through authenticated streaming endpoints. The volume is not exposed directly to the internet.
- **HTTPS Everywhere**: Production terminates TLS at Cloudflare and at Caddy on the VPS (Cloudflare Origin CA certificate).

### Rate Limiting & Abuse Prevention

- **slowapi**: Rate limiting applied to all API routes.
- **File Size Limits**: 25MB max for audio uploads.
- **Content Type Validation**: Audio endpoints reject non-audio MIME types.

---

## 11. Observability & Evaluations

### Structured Logging

All backend services use `structlog` for JSON-structured logging:

```json
{
  "event": "summary_generation_completed",
  "duration_ms": 3420.5,
  "was_retried": true,
  "retry_count": 1,
  "summary_length": 1240,
  "title": "Childhood in Communist Poland",
  "has_time_anchor": true
}
```

### Error Tracking

- **Sentry**: Captures unhandled exceptions with full stack traces and request context.
- **Global Exception Handler**: FastAPI catches all unhandled exceptions, logs them, and returns sanitized 500 responses.

### LLM Tracing (LangFuse)

LangFuse is fully integrated for production LLM observability. Every Story capture gets a trace that spans all LLM calls across requests.

```mermaid
graph TD
    A[Storyteller taps Add Memory] --> B[start_trace story_session]
    B --> C[POST /api/events]
    C --> D[Story created with trace_id]
    D --> E[Recording + Transcription]
    E --> F[start_span transcription]
    F --> G[log_generation Whisper]
    G --> H[Token usage + cost logged]
    E --> I[Follow-up Loop]
    I --> J[start_span transcript_analysis]
    J --> K[log_generation GPT-4o-mini]
    K --> L[Token usage + cost logged]
    I --> M[start_span follow_up_question]
    M --> N[log_generation GPT-4o-mini]
    N --> O[Token usage + cost logged]
    E --> P[Story Completion]
    P --> Q[start_span summary_generation]
    Q --> R[log_generation x6 summary, validate, retry, title, time_anchor]
    R --> S[Token usage + cost logged per sub-call]
    P --> T[update_trace status=complete]
    T --> U{Eval Enabled?}
    U -->|Yes| V[log_score factual_accuracy, coherence...]
    U -->|No| W[Skip]
```

#### Trace Architecture

- **Trace Scope**: One trace per Story capture. `trace_id` is stored in `events.trace_id` and propagated across all subsequent requests for that Story.
- **Spans**: Each major operation (transcription, analysis, follow-up, Narrative generation) creates a named span under the trace.
- **Generations**: Every individual LLM call is logged as a generation with prompt preview, completion preview, model name, and metadata.

#### Token Usage & Cost Tracking

Every LLM generation automatically extracts `response.usage` and computes cost:

| Model | Rate | Tracked In |
|-------|------|------------|
| GPT-4o-mini | $0.15/1M input, $0.60/1M output | All chat completions |
| Whisper-1 | $0.006/minute | Transcription calls |
| gpt-4o-mini-tts | $0.015/1K characters | TTS calls |

Costs are attached to generation metadata and visible in the LangFuse UI.

#### Error Status Tracking

When an LLM call fails, the generation is logged with `status="error"` and structured error metadata:
```python
log_generation(
    prompt="...",
    completion="",
    model="gpt-4o-mini",
    metadata={"error": "Timeout", "error_type": "APITimeoutError"},
    status="error",
)
```

#### Context Propagation

`trace_ctx` and `span_ctx` are stored as Python `ContextVar`s. Route handlers read `trace_id` from the Story row and call `set_trace_context()` so services automatically attach to the correct trace without explicit parameter passing.

### Evaluation Framework

A dedicated evaluation pipeline measures AI output quality:

| Metric | Description |
|--------|-------------|
| **Factual Accuracy** | Does the Narrative contain only facts from the source? |
| **Coherence** | Is the Narrative flowing and well-structured? |
| **Completeness** | Are key events and details included? |
| **Overall Score** | Aggregate quality metric |

```mermaid
flowchart LR
    A[Narrative / Meta-story<br/>Generated] --> B{Eval Enabled?}
    B -->|Yes<br/>10% sample| C[LLM Evaluator]
    C -->|scores| D[Store in<br/>evaluation_results]
    D --> E[Dashboard Screen]
    C -->|scores| F[log_score to<br/>LangFuse trace]
    B -->|No / Skip| G[Skip]
```

- **Sampling**: Configurable via `EVAL_SAMPLE_RATE` (default 10%)
- **Storage**: `evaluation_results` table linked to Stories
- **LangFuse Scores**: Evaluation scores are attached directly to traces via `log_score()`:
  - Narrative Evaluations: `factual_accuracy`, `coherence`, `completeness`, `overall_score`
  - Question Evaluations: `question_relevance`, `question_specificity`, `question_open_endedness`, `question_diversity`, `question_expected_richness`
- **Dashboard**: Admin-only endpoint (`/api/evaluations/dashboard`) with aggregate statistics
- **Evaluator Model**: Separate LLM call with structured scoring rubric

---

## 12. Testing Strategy

Four layers, each covering what the one below cannot:

| Layer | Tool | Scope | Command |
|-------|------|-------|---------|
| Backend | pytest | Routes, services, repositories against fakes | `cd app && uv run pytest` |
| Frontend | Vitest + React Testing Library | Components, hooks, screens | `npm run test:run` |
| Fake OpenAI proxy | pytest | Replay sequencing, capture manifest | `uv run --project e2e/fake-openai pytest -q` |
| End-to-end | Playwright | Real frontend, real FastAPI, Postgres, Auth emulator, fake proxy | `npm run e2e` |

### End-to-end suite

The E2E suite boots the real frontend (Vite on `:5173`), the real FastAPI backend
(`:8000`), Postgres (`:5432`), a Firebase Auth emulator (`:9099`), and a
capture-and-replay proxy in front of OpenAI (`:4010`). In replay mode it is
deterministic and offline: no live Firebase or OpenAI access.

```bash
npm run e2e                    # boot the stack, reset the E2E DB, run the gating suite
npm run e2e:ui                 # Playwright UI mode
npm run e2e:popup              # non-gating real Google popup test (needs network)
./scripts/e2e.sh --stack-only  # boot the stack without running Playwright
npm run e2e:capture -- --scenario <id> [--chat-model <id>] [--tts-model <id>] [--transcription-model <id>]
```

`scripts/e2e.sh` owns Postgres, the fake proxy, the Auth emulator, and uvicorn;
Playwright owns Vite. The suite is serial (`workers: 1`, `retries: 0`) with
`chromium`, `mobile-chrome` (Pixel 7), operator-only `capture`, and non-gating
`popup` projects. The gating setup signs in with a synthetic Google credential
through the real Firebase SDK, so it needs no `apis.google.com`; `E2E_OFFLINE=1`
makes the request guard abort any non-local browser request. `npm run e2e` never runs the
popup project. Full operating details, including the capture workflow, live in
`docs/testing.md`.

### Test-only seams

Three env-gated seams let the E2E stack run without production credentials. Each
is inert when unset, and none adds a test-only API route or auth bypass.

| Seam | Variable | Behaviour |
|------|----------|-----------|
| Frontend Firebase | `VITE_AUTH_EMULATOR_HOST` | Connect the Firebase JS SDK to the Auth emulator |
| Backend OpenAI | `OPENAI_BASE_URL` | Point every `AsyncOpenAI` client at the fake proxy |
| Backend Firebase Admin | `FIREBASE_AUTH_EMULATOR_HOST` | Verify tokens against the emulator; fail closed under `ENVIRONMENT=production` |

---

## 13. Planned Extensions

| Extension | Description | Status |
|-----------|-------------|--------|
| **i18n / Polish UI** | Full Polish translation of UI labels and AI prompts | **Implemented**: Polish (pl) and English (en) with 188 translation keys per locale |
| **Per-Story Language** | Persist the language each Story was told in, instead of using the Storyteller's current preference | Planned |
| **Wikipedia Context Enrichment** | Query historical facts for story timeframe (world + Poland-specific) | Stretch goal, deferred |
| **Photo Upload Integration** | Upload photos to spark memories | Out of scope for v1 |
| **Offline Mode** | Queue recordings when offline, sync when connected | Out of scope for v1 |
| **Family Sharing** | Invite family members to view timeline | Out of scope for v1 |
| **Push Notifications** | Gentle reminders to record a memory | Out of scope for v1 |
| **Relative Date Parsing** | "When I was 10" → compute from birth_date | Deferred; basic numeric parsing covers 80% |

---

## 14. API Contract Summary

| Endpoint | Method | Auth | Description |
|----------|--------|------|-------------|
| `/health` | GET | No | Deployment health check |
| `/health/ready` | GET | No | Readiness including DB connectivity |
| `/auth/me` | GET | Yes | Current authenticated Storyteller |
| `/api/users/me` | GET/PUT | Yes | Storyteller profile CRUD |
| `/api/users/me/relatives` | POST/DELETE | Yes | Relatives management (deferred) |
| `/api/events` | GET/POST | Yes | List / create Stories |
| `/api/events/{id}` | GET/DELETE | Yes | Story details (with Recordings and ordered Follow-up Questions) / delete |
| `/api/events/{id}/narrative` | POST | Yes | Attach a Narrative once (generated or own-words) |
| `/api/events/{id}/complete` | POST | Yes | End the interview, generate Narrative (returns plaintext for client-side encryption) |
| `/api/events/{id}/recordings` | POST | Yes | Upload audio + transcribe |
| `/api/events/{id}/recordings/{rid}/audio` | GET | Yes | Stream audio playback |
| `/api/events/{id}/analyze` | POST | Yes | Analyze Transcript |
| `/api/events/{id}/follow-up` | POST | Yes | Generate Follow-up Question |
| `/api/events/{id}/questions` | POST | Yes | Store Follow-up Question |
| `/api/events/recordings/{id}/transcribe` | POST | Yes | Retry transcription for Recording |
| `/api/events/recordings/{id}/transcript` | PUT | Yes | Update encrypted Transcript |
| `/api/users/me/language` | PUT | Yes | Update preferred language |
| `/api/events/meta-generate` | POST | Yes | Generate Meta-story from Source Stories |
| `/api/tts/generate` | POST | Yes | Generate speech (streaming) |
| `/api/evaluations/dashboard` | GET | Admin | Evaluation statistics |
| `/api/evaluations/scores` | POST | Yes | Store evaluation scores |

---

*Document version: 2.4 | Last updated: 2026-12-09*
