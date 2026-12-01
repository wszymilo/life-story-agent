"""HTTP tests for the write-once Narrative attach and generic-update rejection."""

import uuid
from datetime import date, datetime, timezone
from unittest.mock import AsyncMock, MagicMock

import pytest
from httpx import ASGITransport, AsyncClient

from api.deps import CurrentUser, get_current_user
from db.deps import get_evaluation_repo, get_event_repo, get_recording_repo, get_user_repo


def make_event(**overrides):
    event = {
        "id": str(uuid.uuid4()),
        "user_id": "user-1",
        "title": "Story",
        "time_anchor": None,
        "time_anchor_date": None,
        "place": None,
        "status": "draft",
        "summary": None,
        "source_event_ids": [],
        "created_at": datetime(2024, 1, 1, tzinfo=timezone.utc),
        "updated_at": datetime(2024, 1, 1, tzinfo=timezone.utc),
    }
    event.update(overrides)
    return event


@pytest.fixture
async def ctx():
    """Return (client, event_repo) with mocked auth and repositories."""
    from main import app

    event_repo = MagicMock()
    recording_repo = MagicMock()
    user_repo = MagicMock()
    evaluation_repo = MagicMock()
    event_repo.attach_narrative = AsyncMock(return_value=None)
    event_repo.fetch_by_id = AsyncMock(return_value=None)
    event_repo.fetch_by_ids = AsyncMock(return_value=[])
    event_repo.update = AsyncMock()
    recording_repo.fetch_by_event = AsyncMock(return_value=[])
    evaluation_repo.delete_for_event = AsyncMock()

    app.dependency_overrides[get_current_user] = lambda: CurrentUser(
        id="user-1", email="u@x.com"
    )
    app.dependency_overrides[get_event_repo] = lambda: event_repo
    app.dependency_overrides[get_recording_repo] = lambda: recording_repo
    app.dependency_overrides[get_user_repo] = lambda: user_repo
    app.dependency_overrides[get_evaluation_repo] = lambda: evaluation_repo

    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        yield client, event_repo

    app.dependency_overrides.clear()


class TestAttachNarrative:
    async def test_attach_stores_ciphertext_and_marks_complete(self, ctx):
        client, event_repo = ctx
        event_id = uuid.uuid4()
        source_ids = [uuid.uuid4(), uuid.uuid4()]
        completed = make_event(
            id=str(event_id),
            title="enc-title",
            summary="enc-narrative",
            status="complete",
            source_event_ids=[str(source_id) for source_id in source_ids],
        )
        event_repo.fetch_by_id = AsyncMock(return_value=make_event(id=str(event_id)))
        event_repo.fetch_by_ids = AsyncMock(
            return_value=[
                make_event(
                    id=str(source_id),
                    status="complete",
                    summary="src",
                    created_at=datetime(2023, 1, 1, tzinfo=timezone.utc),
                )
                for source_id in source_ids
            ]
        )
        event_repo.attach_narrative = AsyncMock(return_value=completed)

        resp = await client.post(
            f"/api/events/{event_id}/narrative",
            json={
                "title": "enc-title",
                "summary": "enc-narrative",
                "time_anchor": "Spring 1945",
                "time_anchor_date": "1945-04-01",
                "source_event_ids": [str(source_id) for source_id in source_ids],
            },
        )

        assert resp.status_code == 200
        body = resp.json()
        assert body["status"] == "complete"
        assert body["summary"] == "enc-narrative"
        assert body["source_event_ids"] == [str(source_id) for source_id in source_ids]
        event_repo.attach_narrative.assert_awaited_once_with(
            str(event_id),
            "user-1",
            {
                "title": "enc-title",
                "summary": "enc-narrative",
                "time_anchor": "Spring 1945",
                "time_anchor_date": date(1945, 4, 1),
                "source_event_ids": [str(source_id) for source_id in source_ids],
            },
        )

    async def test_re_attach_is_conflict(self, ctx):
        client, event_repo = ctx
        event_id = uuid.uuid4()
        event_repo.attach_narrative = AsyncMock(return_value=None)
        event_repo.fetch_by_id = AsyncMock(
            return_value=make_event(id=str(event_id), status="complete", summary="old")
        )

        resp = await client.post(
            f"/api/events/{event_id}/narrative",
            json={"title": "enc-title", "summary": "enc-narrative"},
        )

        assert resp.status_code == 409

    async def test_missing_story_is_not_found(self, ctx):
        client, event_repo = ctx
        event_repo.attach_narrative = AsyncMock(return_value=None)
        event_repo.fetch_by_id = AsyncMock(return_value=None)

        resp = await client.post(
            f"/api/events/{uuid.uuid4()}/narrative",
            json={"title": "enc-title", "summary": "enc-narrative"},
        )

        assert resp.status_code == 404

    async def test_foreign_story_is_not_found(self, ctx):
        client, event_repo = ctx
        event_repo.attach_narrative = AsyncMock(return_value=None)
        event_repo.fetch_by_id = AsyncMock(return_value=None)

        resp = await client.post(
            f"/api/events/{uuid.uuid4()}/narrative",
            json={"title": "enc-title", "summary": "enc-narrative"},
        )

        assert resp.status_code == 404
        event_repo.fetch_by_id.assert_awaited_once()
        assert event_repo.fetch_by_id.call_args.args[1] == "user-1"


class TestSourceEligibility:
    def _prepare(self, event_repo, event_id, source_ids):
        event_repo.fetch_by_id = AsyncMock(return_value=make_event(id=str(event_id)))
        event_repo.fetch_by_ids = AsyncMock(return_value=source_ids)
        event_repo.attach_narrative = AsyncMock(
            return_value=make_event(id=str(event_id), status="complete")
        )

    async def _attach(self, client, event_id, source_ids):
        return await client.post(
            f"/api/events/{event_id}/narrative",
            json={
                "title": "enc-title",
                "summary": "enc-narrative",
                "source_event_ids": [str(source_id) for source_id in source_ids],
            },
        )

    async def test_single_unique_source_is_client_error(self, ctx):
        client, event_repo = ctx
        event_id = uuid.uuid4()
        source = make_event(
            id=str(uuid.uuid4()),
            status="complete",
            created_at=datetime(2023, 1, 1, tzinfo=timezone.utc),
        )
        self._prepare(event_repo, event_id, source_ids=[source])

        resp = await self._attach(
            client, event_id, [uuid.UUID(source["id"]), uuid.UUID(source["id"])]
        )

        assert resp.status_code == 400
        event_repo.attach_narrative.assert_not_called()

    async def test_missing_source_is_client_error(self, ctx):
        client, event_repo = ctx
        event_id = uuid.uuid4()
        self._prepare(event_repo, event_id, source_ids=[])

        resp = await self._attach(client, event_id, [uuid.uuid4(), uuid.uuid4()])

        assert resp.status_code == 400
        event_repo.attach_narrative.assert_not_called()

    async def test_foreign_source_does_not_leak_existence(self, ctx):
        client, event_repo = ctx
        event_id = uuid.uuid4()
        owned_source = make_event(
            id=str(uuid.uuid4()),
            status="complete",
            created_at=datetime(2023, 1, 1, tzinfo=timezone.utc),
        )
        self._prepare(event_repo, event_id, source_ids=[owned_source])

        resp = await self._attach(
            client, event_id, [uuid.UUID(owned_source["id"]), uuid.uuid4()]
        )

        assert resp.status_code == 400
        event_repo.attach_narrative.assert_not_called()

    async def test_draft_source_is_client_error(self, ctx):
        client, event_repo = ctx
        event_id = uuid.uuid4()
        draft_sources = [
            make_event(
                id=str(uuid.uuid4()),
                status="draft",
                created_at=datetime(2023, 1, 1, tzinfo=timezone.utc),
            )
            for _ in range(2)
        ]
        self._prepare(event_repo, event_id, source_ids=draft_sources)

        resp = await self._attach(
            client, event_id, [uuid.UUID(source["id"]) for source in draft_sources]
        )

        assert resp.status_code == 400
        event_repo.attach_narrative.assert_not_called()

    @pytest.mark.parametrize(
        "source_created_at",
        [
            datetime(2024, 1, 1, tzinfo=timezone.utc),
            datetime(2024, 6, 1, tzinfo=timezone.utc),
        ],
    )
    async def test_source_not_strictly_older_is_unprocessable(
        self, ctx, source_created_at
    ):
        client, event_repo = ctx
        event_id = uuid.uuid4()
        sources = [
            make_event(
                id=str(uuid.uuid4()),
                status="complete",
                created_at=source_created_at,
            )
            for _ in range(2)
        ]
        self._prepare(event_repo, event_id, source_ids=sources)

        resp = await self._attach(
            client, event_id, [uuid.UUID(source["id"]) for source in sources]
        )

        assert resp.status_code == 422
        event_repo.attach_narrative.assert_not_called()

    async def test_older_complete_source_is_accepted(self, ctx):
        client, event_repo = ctx
        event_id = uuid.uuid4()
        sources = [
            make_event(
                id=str(uuid.uuid4()),
                status="complete",
                created_at=datetime(2023, 1, 1, tzinfo=timezone.utc),
            )
            for _ in range(2)
        ]
        self._prepare(event_repo, event_id, source_ids=sources)

        resp = await self._attach(
            client, event_id, [uuid.UUID(source["id"]) for source in sources]
        )

        assert resp.status_code == 200
        event_repo.attach_narrative.assert_awaited_once()

    async def test_meta_story_can_be_a_source(self, ctx):
        client, event_repo = ctx
        event_id = uuid.uuid4()
        sources = [
            make_event(
                id=str(uuid.uuid4()),
                status="complete",
                summary="meta narrative",
                source_event_ids=["older-1", "older-2"],
                created_at=datetime(2023, 1, 1, tzinfo=timezone.utc),
            )
            for _ in range(2)
        ]
        self._prepare(event_repo, event_id, source_ids=sources)

        resp = await self._attach(
            client, event_id, [uuid.UUID(source["id"]) for source in sources]
        )

        assert resp.status_code == 200
        event_repo.attach_narrative.assert_awaited_once()


class TestGenericUpdateRejectsNarrativeFields:
    @pytest.mark.parametrize(
        "field,value",
        [
            ("summary", "enc-narrative"),
            ("status", "complete"),
            ("source_event_ids", ["evt-a"]),
        ],
    )
    async def test_put_rejects_forbidden_field(self, ctx, field, value):
        client, event_repo = ctx
        event_id = uuid.uuid4()
        event_repo.fetch_by_id = AsyncMock(return_value=make_event(id=str(event_id)))

        resp = await client.put(
            f"/api/events/{event_id}",
            json={"title": "Updated", field: value},
        )

        assert resp.status_code == 422
        event_repo.update.assert_not_called()


class TestReadProvenance:
    async def test_get_event_exposes_source_event_ids_as_list(self, ctx):
        client, event_repo = ctx
        event_id = uuid.uuid4()
        event_repo.fetch_by_id = AsyncMock(
            return_value=make_event(
                id=str(event_id), source_event_ids='["evt-a", "evt-b"]'
            )
        )

        resp = await client.get(f"/api/events/{event_id}")

        assert resp.status_code == 200
        assert resp.json()["source_event_ids"] == ["evt-a", "evt-b"]
