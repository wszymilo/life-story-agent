"""Shared fixtures for fake OpenAI proxy tests."""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

import pytest

from fake_openai.matching import endpoint_label
from fake_openai.settings import Settings

DEFAULT_CONTENT_TYPES = {
    "json": "application/json",
    "txt": "text/plain",
    "sse": "text/event-stream",
    "mp3": "audio/mpeg",
}


@pytest.fixture
def fixtures_dir(tmp_path: Path) -> Path:
    return tmp_path / "fixtures" / "openai"


@pytest.fixture
def make_scenario(fixtures_dir: Path):
    def _make(scenario: str, calls: list[dict[str, Any]]) -> Path:
        root = fixtures_dir / scenario
        (root / "requests").mkdir(parents=True)
        (root / "responses").mkdir()

        manifest_calls = []
        for index, call in enumerate(calls):
            endpoint = call["endpoint"]
            label = endpoint_label(endpoint)

            request = call["request"]
            if "body" not in request and "fields" not in request:
                request = {
                    "endpoint": endpoint,
                    "content_type": "application/json",
                    "body": request,
                }

            request_rel = f"requests/{index:03d}-{label}.json"
            (root / request_rel).write_text(json.dumps(request, indent=2))

            extension = call.get("ext", "json")
            content_type = call.get(
                "content_type", DEFAULT_CONTENT_TYPES.get(extension, "application/octet-stream")
            )
            response_rel = f"responses/{index:03d}-{label}.{extension}"
            response = call["response"]
            if isinstance(response, (bytes, bytearray)):
                (root / response_rel).write_bytes(response)
            elif extension == "json":
                (root / response_rel).write_text(json.dumps(response, indent=2))
            else:
                (root / response_rel).write_text(response)

            manifest_calls.append(
                {
                    "index": index,
                    "endpoint": endpoint,
                    "request": request_rel,
                    "response": response_rel,
                    "response_content_type": content_type,
                    "stream": call.get("stream", False),
                    "status_code": call.get("status_code", 200),
                }
            )

        manifest = {
            "scenario": scenario,
            "models": {
                "chat": "gpt-4o-mini",
                "tts": "gpt-4o-mini-tts",
                "transcription": "whisper-1",
            },
            "prompt_version": "test",
            "captured_at": "2026-12-03T12:00:00Z",
            "input": {},
            "calls": manifest_calls,
        }
        (root / "manifest.json").write_text(json.dumps(manifest, indent=2))
        return root

    return _make


@pytest.fixture
def replay_settings(fixtures_dir: Path) -> Settings:
    return Settings(mode="replay", fixtures_dir=fixtures_dir, prompt_version="test")
