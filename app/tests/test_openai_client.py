"""Tests for the shared OpenAI client factory."""

from unittest.mock import MagicMock

from config import get_settings
from services import openai_client


def test_passes_base_url_when_configured(monkeypatch):
    """base_url is forwarded when OPENAI_BASE_URL is set."""
    monkeypatch.setattr(get_settings(), "openai_base_url", "http://localhost:4010/v1")
    fake_client = MagicMock()
    monkeypatch.setattr(openai_client, "AsyncOpenAI", fake_client)

    openai_client.create_openai_client(api_key="test-key")

    fake_client.assert_called_once_with(
        api_key="test-key",
        base_url="http://localhost:4010/v1",
    )


def test_omits_base_url_when_empty(monkeypatch):
    """base_url is not passed when OPENAI_BASE_URL is empty."""
    monkeypatch.setattr(get_settings(), "openai_base_url", "")
    fake_client = MagicMock()
    monkeypatch.setattr(openai_client, "AsyncOpenAI", fake_client)

    openai_client.create_openai_client(api_key="test-key")

    fake_client.assert_called_once_with(api_key="test-key")


def test_falls_back_to_settings_api_key(monkeypatch):
    """The factory uses the configured API key when none is passed."""
    monkeypatch.setattr(get_settings(), "openai_base_url", "")
    fake_client = MagicMock()
    monkeypatch.setattr(openai_client, "AsyncOpenAI", fake_client)

    openai_client.create_openai_client()

    fake_client.assert_called_once_with(api_key=get_settings().openai_api_key)
