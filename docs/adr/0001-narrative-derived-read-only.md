# Narrative is derived and read-only

The Generator-Reviewer pattern guarantees that every claim in a Story's Narrative has a source in its Transcripts. Hand-editing a Narrative would let unsourced claims in silently, defeating that guarantee. A Narrative is therefore always generated from its sources and is read-only; corrections are made by re-recording and regenerating.

## Considered Options

- **Editable Narrative**: rejected because it breaks the grounding guarantee and turns the Narrative into a competing source of truth.
