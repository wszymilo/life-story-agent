"""Attach an encrypted Narrative to an owned Draft Story exactly once."""

from datetime import date
from typing import Optional

from fastapi import HTTPException, status

from db.repositories import EventRepository
from services.meta_story_provenance import (
    InvalidSourceStoryError,
    SourceStoryNotOlderError,
    validate_source_stories,
)


async def attach_narrative_to_story(
    event_repo: EventRepository,
    *,
    event_id: str,
    user_id: str,
    title: str,
    summary: str,
    time_anchor: Optional[str],
    time_anchor_date: Optional[date],
    source_event_ids: list[str],
) -> dict:
    """Attach a Narrative to an owned Draft Story exactly once.

    Returns the updated row. Raises 404 when no owned Story exists, 409 when
    the Story already has a Narrative or is not a Draft, 400 for ineligible
    Source Stories, and 422 when a Source Story is not older.
    """
    event = await event_repo.fetch_by_id(event_id, user_id)
    if event is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Event not found"
        )
    if event["status"] != "draft" or event["summary"] is not None:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Event already has a narrative",
        )

    try:
        await validate_source_stories(
            event_repo,
            source_ids=source_event_ids,
            user_id=user_id,
            meta_created_at=event["created_at"],
        )
    except InvalidSourceStoryError as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)
        ) from exc
    except SourceStoryNotOlderError as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT, detail=str(exc)
        ) from exc

    updated = await event_repo.attach_narrative(
        event_id,
        user_id,
        {
            "title": title,
            "summary": summary,
            "time_anchor": time_anchor,
            "time_anchor_date": time_anchor_date,
            "source_event_ids": source_event_ids,
        },
    )
    if updated is None:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Event already has a narrative",
        )
    return updated
