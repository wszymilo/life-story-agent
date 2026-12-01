"""HTTP tests for retry-transcription plaintext and encrypted storage."""

import uuid
from unittest.mock import AsyncMock, MagicMock

import pytest
from httpx import ASGITransport, AsyncClient

from api.deps import CurrentUser, get_current_user
from db.deps import get_evaluation_repo, get_event_repo, get_recording_repo, get_user_repo

CIPHERTEXT = "ZmFrZS1jaXBoZXJ0ZXh0LW9wYXF1ZQ=="


def make_event(user_id="user-1"):
    return {
        "id": str(uuid.uuid4()),
        "user_id": user_id,
        "title": "Story",
        "time_anchor": None,
        "time_anchor_date": None,
        "place": None,
        "status": "draft",
        "summary": None,
        "created_at": "2024-01-01T00:00:00Z",
        "updated_at": "2024-01-01T00:00:00Z",
    }


def make_recording(event_id, transcript=None):
    return {
        "id": str(uuid.uuid4()),
        "event_id": str(event_id),
        "sequence_order": 1,
        "audio_url": "user/evt/rec.webm",
        "transcript": transcript,
        "recording_type": "initial_story",
        "duration_seconds": None,
        "created_at": "2024-01-01T00:00:00Z",
    }


@pytest.fixture
async def ctx():
    """Return (client, event_repo, recording_repo, user_repo) with mocked auth."""
    from main import app

    event_repo = MagicMock()
    recording_repo = MagicMock()
    user_repo = MagicMock()
    evaluation_repo = MagicMock()
    event_repo.fetch_by_id = AsyncMock(return_value=None)
    event_repo.fetch_trace_id = AsyncMock(return_value="trace-1")
    event_repo.update = AsyncMock()
    recording_repo.fetch_by_id = AsyncMock(return_value=None)
    recording_repo.update_transcript = AsyncMock()
    recording_repo.fetch_by_event = AsyncMock(return_value=[])
    user_repo.fetch_language = AsyncMock(return_value="pl")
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
        yield client, event_repo, recording_repo, user_repo

    app.dependency_overrides.clear()


class TestRetryTranscription:
    async def test_retry_returns_plaintext_without_persisting(
        self, ctx, monkeypatch
    ):
        client, event_repo, recording_repo, _user_repo = ctx
        event = make_event()
        recording = make_recording(event["id"])
        event_repo.fetch_by_id = AsyncMock(return_value=event)
        recording_repo.fetch_by_id = AsyncMock(return_value=recording)

        async def fake_transcribe(audio_url, language):
            return "Moje wspomnienia z dzieciństwa"

        monkeypatch.setattr(
            "api.routes.events.transcribe_audio_url", fake_transcribe
        )

        resp = await client.post(
            f"/api/events/recordings/{recording['id']}/transcribe"
        )

        assert resp.status_code == 200
        body = resp.json()
        assert body["transcript"] == "Moje wspomnienia z dzieciństwa"
        assert body["recording_id"] == recording["id"]
        assert body["event_id"] == event["id"]
        recording_repo.update_transcript.assert_not_called()

    async def test_retry_404_when_event_not_owned(self, ctx, monkeypatch):
        client, _event_repo, recording_repo, _user_repo = ctx
        recording = make_recording(uuid.uuid4())
        recording_repo.fetch_by_id = AsyncMock(return_value=recording)

        async def fake_transcribe(audio_url, language):
            return "should not run"

        monkeypatch.setattr(
            "api.routes.events.transcribe_audio_url", fake_transcribe
        )

        resp = await client.post(
            f"/api/events/recordings/{recording['id']}/transcribe"
        )

        assert resp.status_code == 404
        recording_repo.update_transcript.assert_not_called()

    async def test_encrypted_transcript_update_persists_ciphertext(self, ctx):
        client, event_repo, recording_repo, _user_repo = ctx
        event = make_event()
        updated = make_recording(event["id"], transcript=CIPHERTEXT)
        event_repo.fetch_by_id = AsyncMock(return_value=event)
        recording_repo.fetch_by_id = AsyncMock(return_value=updated)

        resp = await client.put(
            f"/api/events/recordings/{updated['id']}/transcript",
            json={"transcript": CIPHERTEXT},
        )

        assert resp.status_code == 200
        recording_repo.update_transcript.assert_called_once_with(
            updated["id"], CIPHERTEXT
        )
        assert resp.json()["transcript"] == CIPHERTEXT
