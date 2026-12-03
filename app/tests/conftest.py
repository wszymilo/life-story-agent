from unittest.mock import AsyncMock, MagicMock

import pytest
from httpx import ASGITransport, AsyncClient

from api.deps import CurrentUser, get_current_user
from config import get_settings
from db.deps import (
    get_evaluation_repo,
    get_event_repo,
    get_recording_repo,
    get_user_repo,
)


@pytest.fixture
async def ctx():
    """Yield an authenticated test client plus mocked repositories."""
    from main import app

    event_repo = MagicMock()
    recording_repo = MagicMock()
    user_repo = MagicMock()
    evaluation_repo = MagicMock()

    event_repo.fetch_by_id = AsyncMock(return_value=None)
    event_repo.fetch_by_ids = AsyncMock(return_value=[])
    event_repo.update = AsyncMock()
    event_repo.delete = AsyncMock()
    event_repo.attach_narrative = AsyncMock()
    recording_repo.fetch_by_id = AsyncMock(return_value=None)
    recording_repo.fetch_by_event = AsyncMock(return_value=[])
    recording_repo.fetch_questions_by_event = AsyncMock(return_value=[])
    recording_repo.fetch_urls_by_event = AsyncMock(return_value=[])
    recording_repo.fetch_url = AsyncMock(return_value=None)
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
        yield client, (event_repo, recording_repo, user_repo, evaluation_repo)

    app.dependency_overrides.clear()


@pytest.fixture(autouse=True)
def _set_openai_api_key_for_tests(monkeypatch):
    """Guarantee a non-empty OpenAI API key for unit tests.

    Service guards (e.g. generate_meta_story, generate_summary) raise
    ValueError when settings.openai_api_key is empty. Unit tests either mock
    the OpenAI client or use fake services and never make real API calls, so a
    dummy key lets them pass the guard without depending on CI secrets or a
    local .env. monkeypatch restores the original value after each test.
    """
    monkeypatch.setattr(get_settings(), "openai_api_key", "test-key")
