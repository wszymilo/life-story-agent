"""Shared factory for the async OpenAI client."""

from openai import AsyncOpenAI

from config import get_settings


def create_openai_client(api_key: str | None = None) -> AsyncOpenAI:
    """Build the async OpenAI client used by every AI service.

    ``base_url`` is passed only when configured so the client behaves exactly
    as before when ``OPENAI_BASE_URL`` is empty.
    """
    settings = get_settings()
    resolved_key = api_key if api_key is not None else settings.openai_api_key
    if settings.openai_base_url:
        return AsyncOpenAI(api_key=resolved_key, base_url=settings.openai_base_url)
    return AsyncOpenAI(api_key=resolved_key)
