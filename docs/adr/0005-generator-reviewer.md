# Generator-Reviewer instead of single-pass summarization

Narrative generation uses a two-step generate-then-validate loop with structured grounding checks and up to two retries, because a fabricated detail in a family legacy is a corruption of memory. It costs 2-3x more LLM calls and adds latency over a single pass, which is accepted for the grounding guarantee.

## Considered Options

- **Single-pass generation**: rejected because prompt engineering alone cannot guarantee every claim has a source.
- **Human review only**: rejected because it does not scale and the target user cannot fact-check the model.
