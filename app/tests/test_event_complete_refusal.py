"""HTTP tests for the fail-closed complete response."""

import uuid
from datetime import date
from unittest.mock import AsyncMock, MagicMock

import pytest
from httpx import ASGITransport, AsyncClient

from api.deps import CurrentUser, get_current_user
from db.deps import get_event_repo, get_user_repo
from services import event_completion
from services.narrative_errors import NarrativeUngroundedError


def make_event(**overrides):
    event = {
        "id": str(uuid.uuid4()),
        "user_id": "user-1",
        "title": "Draft story",
        "time_anchor": None,
        "time_anchor_date": None,
        "place": None,
        "status": "draft",
        "summary": None,
        "source_event_ids": [],
        "created_at": "2024-01-01T00:00:00Z",
        "updated_at": "2024-01-01T00:00:00Z",
    }
    event.update(overrides)
    return event


@pytest.fixture
async def ctx():
    """Return (client, event_repo) with mocked auth and repositories."""
    from main import app

    event_repo = MagicMock()
    user_repo = MagicMock()
    event_repo.fetch_by_id = AsyncMock(return_value=make_event())
    event_repo.fetch_trace_id = AsyncMock(return_value=None)
    event_repo.update = AsyncMock()
    event_repo.attach_narrative = AsyncMock()
    user_repo.fetch_language = AsyncMock(return_value="pl")

    app.dependency_overrides[get_current_user] = lambda: CurrentUser(
        id="user-1", email="u@x.com"
    )
    app.dependency_overrides[get_event_repo] = lambda: event_repo
    app.dependency_overrides[get_user_repo] = lambda: user_repo

    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        yield client, event_repo

    app.dependency_overrides.clear()


class TestCompleteRefusal:
    async def test_ungrounded_narrative_returns_422_metadata_only(self, ctx, monkeypatch):
        client, event_repo = ctx
        event_id = uuid.uuid4()

        refusal = NarrativeUngroundedError(
            attempts=3,
            retries=2,
            transcripts=1,
            answers=1,
            reason="grounding_failed",
            suggested_title="Childhood near Krakow",
            suggested_time_anchor=date(1948, 1, 1),
        )
        monkeypatch.setattr(
            event_completion,
            "generate_summary",
            AsyncMock(side_effect=refusal),
        )

        resp = await client.post(
            f"/api/events/{event_id}/complete",
            json={
                "transcripts": ["Childhood near Krakow in 1948."],
                "questions_and_answers": [
                    {"question": "Where?", "answer": "Near Krakow."}
                ],
            },
        )

        assert resp.status_code == 422
        detail = resp.json()["detail"]
        assert detail == {
            "code": "narrative_ungrounded",
            "attempts": 3,
            "retries": 2,
            "material": {"transcripts": 1, "answers": 1},
            "reason": "grounding_failed",
            "suggested_title": "Childhood near Krakow",
            "suggested_time_anchor": "1948-01-01",
        }
        assert "summary" not in detail

        event_repo.update.assert_not_awaited()
        event_repo.attach_narrative.assert_not_awaited()
