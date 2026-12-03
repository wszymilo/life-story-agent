"""Route-level tests: the backend stores Story text as opaque ciphertext."""

import base64
import uuid
from datetime import datetime, timezone
from unittest.mock import AsyncMock, MagicMock

import pytest
from httpx import ASGITransport, AsyncClient

from api.deps import CurrentUser, get_current_user
from db.deps import get_evaluation_repo, get_event_repo, get_recording_repo, get_user_repo

PLAINTEXT_TITLE = "Wspomnienia mojej mamy"
CIPHERTEXT_TITLE = base64.b64encode(b"\x01" * 12 + b"\x02" * 48).decode()
CIPHERTEXT_NARRATIVE = base64.b64encode(b"\x03" * 12 + b"\x04" * 64).decode()
CIPHERTEXT_TRANSCRIPT = base64.b64encode(b"\x05" * 12 + b"\x06" * 96).decode()


def make_event(**overrides):
    event = {
        "id": str(uuid.uuid4()),
        "user_id": "user-1",
        "title": None,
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


def make_recording(event_id, transcript=None):
    return {
        "id": str(uuid.uuid4()),
        "event_id": str(event_id),
        "sequence_order": 1,
        "audio_url": "user/evt/rec.webm",
        "transcript": transcript,
        "recording_type": "initial_story",
        "duration_seconds": None,
        "created_at": datetime(2024, 1, 1, tzinfo=timezone.utc),
    }


@pytest.fixture
async def ctx():
    """Return (client, repos) with mocked auth and repositories."""
    from main import app

    event_repo = MagicMock()
    recording_repo = MagicMock()
    user_repo = MagicMock()
    evaluation_repo = MagicMock()
    event_repo.create = AsyncMock()
    event_repo.fetch_by_id = AsyncMock(return_value=None)
    event_repo.fetch_by_ids = AsyncMock(return_value=[])
    event_repo.attach_narrative = AsyncMock(return_value=None)
    recording_repo.fetch_by_id = AsyncMock(return_value=None)
    recording_repo.update_transcript = AsyncMock()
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
        yield client, event_repo, recording_repo

    app.dependency_overrides.clear()


class TestCreateStoresCiphertext:
    async def test_create_passes_opaque_title_to_repository(self, ctx):
        client, event_repo, _recording_repo = ctx
        created = make_event(title=CIPHERTEXT_TITLE)
        event_repo.create = AsyncMock(return_value=created)

        resp = await client.post("/api/events", json={"title": CIPHERTEXT_TITLE})

        assert resp.status_code == 201
        assert resp.json()["title"] == CIPHERTEXT_TITLE
        assert resp.json()["title"] != PLAINTEXT_TITLE
        stored = event_repo.create.await_args.args[0]
        assert stored["title"] == CIPHERTEXT_TITLE


class TestAttachStoresCiphertext:
    async def test_attach_passes_opaque_title_and_narrative_to_repository(self, ctx):
        client, event_repo, _recording_repo = ctx
        event_id = uuid.uuid4()
        event_repo.fetch_by_id = AsyncMock(return_value=make_event(id=str(event_id)))
        event_repo.attach_narrative = AsyncMock(
            return_value=make_event(
                id=str(event_id),
                title=CIPHERTEXT_TITLE,
                summary=CIPHERTEXT_NARRATIVE,
                status="complete",
            )
        )

        resp = await client.post(
            f"/api/events/{event_id}/narrative",
            json={"title": CIPHERTEXT_TITLE, "summary": CIPHERTEXT_NARRATIVE},
        )

        assert resp.status_code == 200
        body = resp.json()
        assert body["title"] == CIPHERTEXT_TITLE
        assert body["summary"] == CIPHERTEXT_NARRATIVE
        stored = event_repo.attach_narrative.await_args.args[2]
        assert stored["title"] == CIPHERTEXT_TITLE
        assert stored["summary"] == CIPHERTEXT_NARRATIVE
        assert PLAINTEXT_TITLE not in stored.values()


class TestTranscriptUpdateStoresCiphertext:
    async def test_update_transcript_passes_ciphertext_through_unchanged(self, ctx):
        client, event_repo, recording_repo = ctx
        event = make_event()
        recording = make_recording(event["id"], transcript=CIPHERTEXT_TRANSCRIPT)
        event_repo.fetch_by_id = AsyncMock(return_value=event)
        recording_repo.fetch_by_id = AsyncMock(return_value=recording)

        resp = await client.put(
            f"/api/events/recordings/{recording['id']}/transcript",
            json={"transcript": CIPHERTEXT_TRANSCRIPT},
        )

        assert resp.status_code == 200
        assert resp.json()["transcript"] == CIPHERTEXT_TRANSCRIPT
        recording_repo.update_transcript.assert_awaited_once_with(
            recording["id"], CIPHERTEXT_TRANSCRIPT
        )
