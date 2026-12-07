"""Capture-mode reviewer refusal override: short-circuit, passthrough, replay."""

from __future__ import annotations

import json
from pathlib import Path

import httpx
from fastapi.testclient import TestClient

from fake_openai.app import create_app
from fake_openai.capture_forward import REFUSAL_REASON
from fake_openai.settings import Settings

GENERATOR_REQUEST = {
    "model": "app-chat",
    "messages": [{"role": "user", "content": "Opowiedz o życiu"}],
}
REVIEWER_REQUEST = {
    "model": "app-chat",
    "messages": [{"role": "user", "content": "Sprawdź podsumowanie"}],
    "response_format": {
        "type": "json_schema",
        "json_schema": {
            "name": "GroundingValidation",
            "schema": {
                "type": "object",
                "properties": {
                    "is_grounded": {"type": "boolean"},
                    "reason": {"type": "string"},
                },
                "required": ["is_grounded", "reason"],
            },
            "strict": True,
        },
    },
}


def _capture_settings(fixtures_dir: Path) -> Settings:
    return Settings(
        mode="capture",
        fixtures_dir=fixtures_dir,
        api_key="sk-test-key",
        upstream_base_url="https://upstream.test/v1",
        prompt_version="2026-12-07",
    )


def _capture_client(fixtures_dir: Path, forwarded: list[dict]) -> TestClient:
    async def handler(request: httpx.Request) -> httpx.Response:
        forwarded.append(json.loads(request.content))
        return httpx.Response(
            200,
            json={
                "id": "chatcmpl-generator",
                "object": "chat.completion",
                "created": 0,
                "model": "gpt-4o-mini",
                "choices": [
                    {
                        "index": 0,
                        "message": {"role": "assistant", "content": "Podsumowanie"},
                        "finish_reason": "stop",
                    }
                ],
            },
        )

    upstream = httpx.AsyncClient(transport=httpx.MockTransport(handler))
    return TestClient(create_app(_capture_settings(fixtures_dir), http_client=upstream))


def test_force_refusal_short_circuits_reviewer(fixtures_dir):
    forwarded: list[dict] = []
    client = _capture_client(fixtures_dir, forwarded)
    selected = client.post(
        "/__scenario", json={"id": "refusal", "force_refusal": True}
    )
    assert selected.status_code == 200
    assert selected.json()["force_refusal"] is True

    response = client.post("/v1/chat/completions", json=REVIEWER_REQUEST)

    assert response.status_code == 200
    message = response.json()["choices"][0]["message"]
    verdict = json.loads(message["content"])
    assert verdict == {"is_grounded": False, "reason": REFUSAL_REASON}
    assert response.json()["choices"][0]["finish_reason"] == "stop"

    assert forwarded == []

    root = fixtures_dir / "refusal"
    manifest = json.loads((root / "manifest.json").read_text())
    assert len(manifest["calls"]) == 1
    call = manifest["calls"][0]
    assert call["endpoint"] == "/v1/chat/completions"
    assert call["response_content_type"] == "application/json"
    assert call["status_code"] == 200

    recorded_request = json.loads((root / call["request"]).read_text())
    assert recorded_request["body"]["response_format"] == REVIEWER_REQUEST["response_format"]
    recorded_response = json.loads((root / call["response"]).read_text())
    assert json.loads(recorded_response["choices"][0]["message"]["content"]) == verdict


def test_force_refusal_forwards_non_reviewer_calls(fixtures_dir):
    forwarded: list[dict] = []
    client = _capture_client(fixtures_dir, forwarded)
    client.post("/__scenario", json={"id": "refusal", "force_refusal": True})

    response = client.post("/v1/chat/completions", json=GENERATOR_REQUEST)

    assert response.status_code == 200
    assert response.json()["id"] == "chatcmpl-generator"
    assert forwarded == [{**GENERATOR_REQUEST, "model": "gpt-4o-mini"}]

    manifest = json.loads((fixtures_dir / "refusal" / "manifest.json").read_text())
    assert len(manifest["calls"]) == 1
    assert manifest["calls"][0]["response"].endswith(".json")


def test_force_refusal_defaults_off(fixtures_dir):
    forwarded: list[dict] = []
    client = _capture_client(fixtures_dir, forwarded)
    selected = client.post("/__scenario", json={"id": "refusal"})
    assert selected.json()["force_refusal"] is False

    client.post("/v1/chat/completions", json=REVIEWER_REQUEST)

    assert len(forwarded) == 1


def test_force_refusal_rejects_non_boolean(fixtures_dir):
    client = _capture_client(fixtures_dir, [])
    response = client.post(
        "/__scenario", json={"id": "refusal", "force_refusal": "yes"}
    )
    assert response.status_code == 400
    assert response.json()["error"] == "invalid_force_refusal"


def test_replay_ignores_force_refusal(replay_settings, make_scenario):
    make_scenario(
        "demo",
        [
            {
                "endpoint": "/v1/chat/completions",
                "request": REVIEWER_REQUEST,
                "response": {
                    "id": "chatcmpl-recorded",
                    "choices": [
                        {
                            "index": 0,
                            "message": {"role": "assistant", "content": "recorded"},
                            "finish_reason": "stop",
                        }
                    ],
                },
            }
        ],
    )
    client = TestClient(create_app(replay_settings))
    selected = client.post("/__scenario", json={"id": "demo", "force_refusal": True})
    assert selected.status_code == 200
    assert "force_refusal" not in selected.json()

    response = client.post("/v1/chat/completions", json=REVIEWER_REQUEST)
    assert response.status_code == 200
    assert response.json()["id"] == "chatcmpl-recorded"


def test_replay_ignores_malformed_force_refusal(replay_settings, make_scenario):
    make_scenario(
        "demo",
        [
            {
                "endpoint": "/v1/chat/completions",
                "request": REVIEWER_REQUEST,
                "response": {
                    "id": "chatcmpl-recorded",
                    "choices": [
                        {
                            "index": 0,
                            "message": {"role": "assistant", "content": "recorded"},
                            "finish_reason": "stop",
                        }
                    ],
                },
            }
        ],
    )
    client = TestClient(create_app(replay_settings))

    selected = client.post("/__scenario", json={"id": "demo", "force_refusal": "yes"})
    assert selected.status_code == 200

    response = client.post("/v1/chat/completions", json=REVIEWER_REQUEST)
    assert response.status_code == 200
    assert response.json()["id"] == "chatcmpl-recorded"
