"""Contract tests for Follow-up Questions on the Story read endpoint."""

import uuid
from datetime import datetime, timezone
from unittest.mock import AsyncMock


def make_event(event_id: str) -> dict:
    """Build a minimal owned Story row."""
    return {
        "id": event_id,
        "user_id": "user-1",
        "title": "enc-title",
        "time_anchor": None,
        "time_anchor_date": None,
        "place": None,
        "status": "draft",
        "summary": None,
        "source_event_ids": [],
        "created_at": datetime(2024, 1, 1, tzinfo=timezone.utc),
        "updated_at": datetime(2024, 1, 1, tzinfo=timezone.utc),
    }


def make_question(event_id: str, **overrides) -> dict:
    """Build a Follow-up Question row, with optional field overrides."""
    question = {
        "id": uuid.uuid4(),
        "event_id": uuid.UUID(event_id),
        "question_text": "enc-question",
        "question_type": None,
        "was_answered": False,
        "audio_url": None,
        "sequence_order": 1,
        "created_at": datetime(2024, 1, 1, tzinfo=timezone.utc),
    }
    question.update(overrides)
    return question


class TestEventFollowUpQuestions:
    async def test_returns_answered_and_unanswered_questions_in_order(self, ctx):
        """Answered and unanswered questions surface in order with audio links."""
        client, (event_repo, recording_repo, *_rest) = ctx
        event_id = uuid.uuid4()
        event_repo.fetch_by_id = AsyncMock(return_value=make_event(str(event_id)))

        answered = make_question(
            str(event_id),
            question_text="enc-first",
            question_type="reflective",
            was_answered=True,
            audio_url="user/evt/first.webm",
            sequence_order=1,
        )
        unanswered = make_question(
            str(event_id),
            question_text="enc-second",
            was_answered=False,
            audio_url=None,
            sequence_order=2,
        )
        recording_repo.fetch_questions_by_event = AsyncMock(
            return_value=[answered, unanswered]
        )

        resp = await client.get(f"/api/events/{event_id}")

        assert resp.status_code == 200
        questions = resp.json()["follow_up_questions"]
        assert [q["sequence_order"] for q in questions] == [1, 2]
        assert [q["was_answered"] for q in questions] == [True, False]
        assert [q["audio_url"] for q in questions] == [
            "user/evt/first.webm",
            None,
        ]
        assert [q["question_text"] for q in questions] == ["enc-first", "enc-second"]
        assert [q["question_type"] for q in questions] == ["reflective", None]
        recording_repo.fetch_questions_by_event.assert_awaited_once_with(
            str(event_id), "user-1"
        )

    async def test_questions_are_empty_when_none_exist(self, ctx):
        """A Story with no questions returns an empty list."""
        client, (event_repo, recording_repo, *_rest) = ctx
        event_id = uuid.uuid4()
        event_repo.fetch_by_id = AsyncMock(return_value=make_event(str(event_id)))
        recording_repo.fetch_questions_by_event = AsyncMock(return_value=[])

        resp = await client.get(f"/api/events/{event_id}")

        assert resp.status_code == 200
        assert resp.json()["follow_up_questions"] == []

    async def test_create_question_persists_question_type(self, ctx):
        """Storing a question keeps its type so reads can return it."""
        client, (event_repo, recording_repo, *_rest) = ctx
        event_id = uuid.uuid4()
        event_repo.fetch_by_id = AsyncMock(return_value=make_event(str(event_id)))
        recording_repo.delete_unanswered = AsyncMock()
        recording_repo.next_sequence_order = AsyncMock(return_value=3)
        recording_repo.insert_question = AsyncMock(
            return_value={
                "id": uuid.uuid4(),
                "question_text": "enc-new",
                "question_type": "reflective",
                "sequence_order": 3,
                "was_answered": False,
                "created_at": datetime(2024, 1, 1, tzinfo=timezone.utc),
            }
        )

        resp = await client.post(
            f"/api/events/{event_id}/questions",
            json={"question_text": "enc-new", "question_type": "reflective"},
        )

        assert resp.status_code == 201
        assert resp.json()["question_type"] == "reflective"
        stored = recording_repo.insert_question.call_args.args[0]
        assert stored["question_type"] == "reflective"
