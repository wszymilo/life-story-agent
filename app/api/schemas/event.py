import json
import uuid
from datetime import date, datetime
from typing import Any, Optional

from pydantic import BaseModel, Field, field_validator


class EventCreate(BaseModel):
    title: str = Field(..., min_length=1, max_length=255)
    time_anchor: Optional[str] = None
    time_anchor_date: Optional[date] = None
    place: Optional[str] = None


class EventUpdate(BaseModel):
    title: Optional[str] = None
    time_anchor: Optional[str] = None
    time_anchor_date: Optional[date] = None
    place: Optional[str] = None

    model_config = {"extra": "forbid"}


class NarrativeAttachRequest(BaseModel):
    """Encrypted Title and Narrative plus Time Anchor and provenance."""

    title: str = Field(..., min_length=1)
    summary: str = Field(..., min_length=1)
    time_anchor: Optional[str] = None
    time_anchor_date: Optional[date] = None
    source_event_ids: Optional[list[uuid.UUID]] = None


class EventResponse(BaseModel):
    id: uuid.UUID
    user_id: str
    title: Optional[str]
    time_anchor: Optional[str]
    time_anchor_date: Optional[date]
    place: Optional[str]
    status: str
    summary: Optional[str]
    source_event_ids: list[str] = Field(default_factory=list)
    created_at: datetime
    updated_at: datetime

    model_config = {"from_attributes": True}

    @field_validator("source_event_ids", mode="before")
    @classmethod
    def _parse_source_event_ids(cls, value: Any) -> list[str]:
        if value is None:
            return []
        if isinstance(value, str):
            return json.loads(value)
        return value


class AudioRecordingCreate(BaseModel):
    event_id: uuid.UUID
    sequence_order: int = 1
    recording_type: str = "initial_story"
    duration_seconds: Optional[float] = None


class AudioRecordingResponse(BaseModel):
    id: uuid.UUID
    event_id: uuid.UUID
    sequence_order: int
    audio_url: Optional[str]
    transcript: Optional[str]
    recording_type: str
    duration_seconds: Optional[float]
    created_at: datetime
    detail: Optional[str] = None

    model_config = {"from_attributes": True}


class FollowUpQuestionResponse(BaseModel):
    """A stored Follow-up Question read back from the Story."""

    id: uuid.UUID
    event_id: uuid.UUID
    question_text: str
    question_type: Optional[str] = None
    was_answered: bool
    audio_url: Optional[str]
    sequence_order: int
    created_at: datetime

    model_config = {"from_attributes": True}


class EventWithRecordingsResponse(EventResponse):
    recordings: list[AudioRecordingResponse] = []
    follow_up_questions: list[FollowUpQuestionResponse] = []


class RetryTranscriptionResponse(BaseModel):
    """Plaintext transcript returned to the browser for client-side encryption."""

    recording_id: uuid.UUID
    event_id: uuid.UUID
    transcript: str


class MetaGenerateRequest(BaseModel):
    sources: list[dict[str, object]]


class TranscriptUpdateRequest(BaseModel):
    transcript: str


class AnalyzeRequest(BaseModel):
    transcript: str


class FollowUpRequest(BaseModel):
    transcript: str
    existing_questions: list[str] = []


class QuestionCreateRequest(BaseModel):
    question_text: str
    question_type: Optional[str] = None
    context: Optional[str] = None
    target_area: Optional[str] = None


class CompleteEventRequest(BaseModel):
    transcripts: list[str]
    questions_and_answers: list[dict[str, str]] = []
