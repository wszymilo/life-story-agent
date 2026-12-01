"""Typed refusal raised when narrative generation cannot be grounded."""

from dataclasses import dataclass
from datetime import date


@dataclass
class NarrativeUngroundedError(Exception):
    """Refusal after the Generator-Reviewer retry cap.

    Carries metadata only: attempt and retry counts, material counts, a coarse
    reason code, and a Title/Time Anchor derived from the verbatim source. It
    never carries generated prose.
    """

    attempts: int
    retries: int
    transcripts: int
    answers: int
    reason: str
    suggested_title: str
    suggested_time_anchor: date | None

    def __str__(self) -> str:
        return (
            f"narrative_ungrounded attempts={self.attempts} "
            f"retries={self.retries}"
        )

    @property
    def material(self) -> dict[str, int]:
        return {"transcripts": self.transcripts, "answers": self.answers}
