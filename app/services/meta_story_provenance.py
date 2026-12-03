"""Eligibility rules for a Meta-story's Source Stories."""

from datetime import datetime

from db.repositories import EventRepository


class InvalidSourceStoryError(Exception):
    """A Source Story is missing, foreign, or not Complete."""


class SourceStoryNotOlderError(Exception):
    """A Source Story is not strictly older than the Meta-story."""


async def validate_source_stories(
    event_repo: EventRepository,
    *,
    source_ids: list[str],
    user_id: str,
    meta_created_at: datetime,
) -> None:
    """Ensure every source is owned, Complete, and older than the Meta-story.

    An empty source list is a Captured Story and needs no validation. A
    Meta-story needs at least two unique Source Stories. Raises
    InvalidSourceStoryError for missing, foreign, Draft, or too few sources,
    and SourceStoryNotOlderError when a source is not strictly older.
    """
    if not source_ids:
        return

    unique_ids = list(dict.fromkeys(source_ids))
    if len(unique_ids) < 2:
        raise InvalidSourceStoryError(
            "A Meta-story requires at least two Source Stories"
        )

    sources = await event_repo.fetch_by_ids(unique_ids, user_id)
    found_ids = {str(source["id"]) for source in sources}

    if any(source_id not in found_ids for source_id in unique_ids):
        raise InvalidSourceStoryError("Source Story not found")

    for source in sources:
        if source["status"] != "complete":
            raise InvalidSourceStoryError("Source Story is not Complete")
        if not source["created_at"] < meta_created_at:
            raise SourceStoryNotOlderError(
                "Source Story must be older than the Meta-story"
            )
