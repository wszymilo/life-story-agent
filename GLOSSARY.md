# Life Story Preservation

A voice-first system that helps an elderly storyteller capture memories as recorded, transcribed, and narrated stories on a chronological timeline.

## Language

### Actor

**Storyteller**:
The person who owns and tells **Stories**.
_Avoid_: User, account holder, narrator

### Stories

**Story**:
A single entry on the timeline; either a **Captured Story** or a **Meta-story**. Once **Complete**, it has a **Title** and a **Narrative**.
_Avoid_: Event, memory, entry, session (as domain terms)

**Captured Story**:
A **Story** told directly by the **Storyteller**: its own **Recordings** and **Transcripts**, plus the **Follow-up Questions** it answered.
_Avoid_: Original story, base story

**Meta-story**:
A **Story** composed from two or more other **Stories**, which it references as its **Source Stories**.
_Avoid_: Combined story, merged story

**Source Stories**:
The **Stories** a **Meta-story** is composed from.
_Avoid_: Inputs, parents

**Draft**:
A **Captured Story** still being told, without a final **Narrative**. Only Captured Stories can be Draft; a **Meta-story** exists only once it is **Complete**.
_Avoid_: Work in progress, unfinished

**Complete**:
A **Story** finalized with a **Narrative**, either generated or an **Own-Words Narrative**; eligible for export and as a source of a **Meta-story**. A **Captured Story** becomes Complete only through the Storyteller's explicit finish action, once transcription has produced its main **Transcript** and its **Narrative** is produced.
_Avoid_: Finished, done

**Timeline**:
A Storyteller's **Stories** ordered chronologically by **Time Anchor**, with undated Stories last.
_Avoid_: Feed, list

**Title**:
A short human-readable name for a **Story**.
_Avoid_: Heading, label, name (as domain terms)

**Time Anchor**:
The canonical "when" of a **Story**, as the Storyteller's phrase plus a resolved date used for ordering. It may be unknown.
_Avoid_: Date, timestamp

**Place**:
The canonical "where" of a **Story**. It may be unknown.
_Avoid_: Location, venue

**Story Language**:
The language a **Story** is told or generated in. For a **Captured Story**, set read-only from the Storyteller's language when the main **Recording** is captured; for a **Meta-story**, set from the Storyteller's language at creation.
_Avoid_: Locale

**Narrative**:
The written telling of a **Story**, derived from its **Transcripts** and **Answers**, or, for a **Meta-story**, from its source **Stories**. It is derived and read-only; corrections are made by re-recording and regenerating.
_Avoid_: Summary, digest

**Own-Words Narrative**:
A **Narrative** composed only of the Storyteller's own **Transcripts** and **Answers**, or, for a **Meta-story**, its **Source Stories**, used when a grounded generated **Narrative** cannot be produced. It is grounded by construction, derived, and read-only.
_Avoid_: Fallback summary, raw transcript, dump

**Recording**:
An audio clip belonging to a **Captured Story**: either its main telling (exactly one) or an **Answer** (zero or more).
_Avoid_: Audio file, clip

**Transcript**:
The written text of a **Recording**, produced from its audio. A **Recording**'s audio is the source of truth.
_Avoid_: Text, caption

### Questions and Answers

**Follow-up Question**:
A question asked to deepen a **Captured Story** by exploring it from another angle.
_Avoid_: Clarifying question, probe

**Answer**:
A **Recording** that responds to one **Follow-up Question**. A question may have zero or one Answer.
_Avoid_: Response, reply

### Evaluations

**Narrative Evaluation**:
A quality assessment of a **Story**'s **Narrative**: factual accuracy, coherence, completeness, and an overall score.
_Avoid_: Summary evaluation

**Question Evaluation**:
A quality assessment of a **Follow-up Question**: relevance, specificity, open-endedness, diversity, and expected richness.
_Avoid_: Prompt evaluation
