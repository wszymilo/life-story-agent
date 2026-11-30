# Meta-story provenance is structured and its sources are immutable

A Meta-story's Source Stories are stored as structured references, never embedded as a Sources list inside the Narrative, so the Narrative stays a pure telling and provenance remains queryable. Source Stories are chosen from existing Complete Stories at creation and are never edited afterwards, which means every source edge points to an older Story and composition is acyclic by construction, so no runtime cycle guard is needed.

## Considered Options

- **Embedded Sources list in the Narrative**: rejected because it mixes metadata with prose and cannot be reliably parsed.
- **Editable source lists**: rejected because later edits would introduce cycles and require runtime checks.
