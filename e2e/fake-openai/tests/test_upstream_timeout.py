"""Capture-mode upstream timeout: configuration, logging, and diagnosable failure."""

from __future__ import annotations

from pathlib import Path

import httpx
from fastapi.testclient import TestClient
from structlog.testing import capture_logs

from fake_openai.app import build_upstream_client, create_app
from fake_openai.settings import Settings

CHAT = {"model": "gpt-4o-mini", "messages": [{"role": "user", "content": "Opowiedz"}]}


async def test_default_upstream_timeout_is_generous():
    async with build_upstream_client(Settings()) as client:
        assert client.timeout.read >= 120.0


async def test_upstream_timeout_comes_from_settings():
    async with build_upstream_client(Settings(upstream_timeout_seconds=42.5)) as client:
        assert client.timeout.read == 42.5


def test_settings_read_upstream_timeout_from_env(monkeypatch):
    monkeypatch.setenv("FAKE_OPENAI_UPSTREAM_TIMEOUT_SECONDS", "77")
    assert Settings.from_env().upstream_timeout_seconds == 77.0


def _capture_settings(fixtures_dir: Path, timeout: float) -> Settings:
    return Settings(
        mode="capture",
        fixtures_dir=fixtures_dir,
        api_key="sk-test-key",
        upstream_base_url="https://upstream.test/v1",
        upstream_timeout_seconds=timeout,
    )


async def _raises_timeout(request: httpx.Request) -> httpx.Response:
    raise httpx.ReadTimeout("upstream too slow", request=request)


async def test_upstream_timeout_returns_504_naming_request(fixtures_dir):
    settings = _capture_settings(fixtures_dir, timeout=0.05)
    async with build_upstream_client(
        settings, transport=httpx.MockTransport(_raises_timeout)
    ) as upstream:
        with TestClient(create_app(settings, http_client=upstream)) as client:
            client.post("/__scenario", json={"id": "cap"})
            with capture_logs() as logs:
                response = client.post("/v1/chat/completions", json=CHAT)

    assert response.status_code == 504
    body = response.json()
    assert body["error"] == "upstream_timeout"
    assert body["endpoint"] == "/v1/chat/completions"
    assert body["request"] == "requests/000-chat.json"
    assert any(
        entry["event"] == "upstream_timeout"
        and entry["request"] == "requests/000-chat.json"
        for entry in logs
    )
