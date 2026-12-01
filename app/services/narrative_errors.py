"""Typed refusal raised when narrative generation cannot be grounded."""

from dataclasses import dataclass
from datetime import date


@dataclass
class NarrativeUngroundedError(Exception):
    """Refusal after the Generator-Reviewer retry cap.

    Carries metadata only: attempt and retry counts, material counts, a coarse
    reason code, and a Title/Time Anchor derived from the verbatim source. It
    never carries generated prose. Captured Stories report transcript and answer
    counts; a Meta-story reports its source count instead.
    """

    attempts: int
    retries: int
    transcripts: int
    answers: int
    reason: str
    suggested_title: str
    suggested_time_anchor: date | None
    sources: int | None = None

    def __str__(self) -> str:
        return (
            f"narrative_ungrounded attempts={self.attempts} "
            f"retries={self.retries}"
        )

    @property
    def material(self) -> dict[str, int]:
        if self.sources is not None:
            return {"sources": self.sources}
        return {"transcripts": self.transcripts, "answers": self.answers}

    def to_detail(self) -> dict:
        """Return the stable 422 payload shared by both refusal routes."""
        return {
            "code": "narrative_ungrounded",
            "attempts": self.attempts,
            "retries": self.retries,
            "material": self.material,
            "reason": self.reason,
            "suggested_title": self.suggested_title,
            "suggested_time_anchor": (
                self.suggested_time_anchor.isoformat()
                if self.suggested_time_anchor
                else None
            ),
        }
