"""HTTP tests for the meta-story fail-closed refusal."""

from datetime import date
from unittest.mock import AsyncMock, MagicMock

import pytest
from httpx import ASGITransport, AsyncClient

from api.deps import CurrentUser, get_current_user
from api.routes import events as events_route
from db.deps import get_user_repo
from services.narrative_errors import NarrativeUngroundedError


def _sources() -> list[dict]:
    return [
        {"title": "Alpha", "summary": "First", "date": "1948", "transcripts": []},
        {"title": "Beta", "summary": "Second", "date": "1965", "transcripts": []},
    ]


@pytest.fixture
async def ctx():
    from main import app

    user_repo = MagicMock()
    user_repo.fetch_language = AsyncMock(return_value="pl")

    app.dependency_overrides[get_current_user] = lambda: CurrentUser(
        id="user-1", email="u@x.com"
    )
    app.dependency_overrides[get_user_repo] = lambda: user_repo

    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        yield client

    app.dependency_overrides.clear()


class TestMetaGenerateRefusal:
    async def test_ungrounded_meta_returns_422_metadata_only(
        self, ctx, monkeypatch
    ):
        refusal = NarrativeUngroundedError(
            attempts=3,
            retries=2,
            transcripts=0,
            answers=0,
            reason="grounding_failed",
            suggested_title="Childhood on the Farm",
            suggested_time_anchor=date(1948, 1, 1),
            sources=2,
        )
        monkeypatch.setattr(
            events_route, "generate_meta_story", AsyncMock(side_effect=refusal)
        )
        monkeypatch.setattr(events_route, "get_langfuse", lambda: None)
        evaluate_output = AsyncMock()
        monkeypatch.setattr(
            "services.evaluation.evaluate_output", evaluate_output
        )

        resp = await ctx.post(
            "/api/events/meta-generate",
            json={"sources": _sources()},
        )

        assert resp.status_code == 422
        detail = resp.json()["detail"]
        assert detail == {
            "code": "narrative_ungrounded",
            "attempts": 3,
            "retries": 2,
            "material": {"sources": 2},
            "reason": "grounding_failed",
            "suggested_title": "Childhood on the Farm",
            "suggested_time_anchor": "1948-01-01",
        }
        assert "summary" not in detail
        assert "title" not in detail
        evaluate_output.assert_not_awaited()
