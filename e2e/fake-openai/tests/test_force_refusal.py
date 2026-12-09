"""Capture-mode reviewer refusal override: short-circuit, passthrough, replay."""

from __future__ import annotations

import json
from pathlib import Path

import httpx
import pytest
from fastapi.testclient import TestClient

from fake_openai.app import create_app
from fake_openai.capture_forward import REFUSAL_REASON, _is_reviewer_request
from fake_openai.settings import Settings

FIXTURES_ROOT = Path(__file__).resolve().parents[3] / "e2e" / "fixtures" / "openai"


def _captured_chat_requests() -> list[Path]:
    """Return every captured chat request record, across all scenarios."""
    return sorted(FIXTURES_ROOT.glob("*/requests/*-chat.json"))


GENERATOR_REQUEST = {
    "model": "app-chat",
    "messages": [{"role": "user", "content": "Opowiedz o życiu"}],
}
TRANSCRIPT_ANALYSIS_REQUEST = {
    "model": "app-chat",
    "messages": [{"role": "user", "content": "Analizuj transkrypt"}],
    "response_format": {
        "type": "json_schema",
        "json_schema": {
            "name": "TranscriptAnalysis",
            "schema": {
                "type": "object",
                "properties": {"summary": {"type": "string"}},
                "required": ["summary"],
            },
            "strict": True,
        },
    },
}
FOLLOW_UP_QUESTION_REQUEST = {
    "model": "app-chat",
    "messages": [{"role": "user", "content": "Zadaj pytanie"}],
    "response_format": {
        "type": "json_schema",
        "json_schema": {
            "name": "FollowUpQuestion",
            "schema": {
                "type": "object",
                "properties": {"question_text": {"type": "string"}},
                "required": ["question_text"],
            },
            "strict": True,
        },
    },
}
EVALUATION_SCORES_REQUEST = {
    "model": "app-chat",
    "messages": [{"role": "user", "content": "Oceń"}],
    "response_format": {
        "type": "json_schema",
        "json_schema": {
            "name": "EvaluationScores",
            "schema": {
                "type": "object",
                "properties": {"overall_score": {"type": "integer"}},
                "required": ["overall_score"],
            },
            "strict": True,
        },
    },
}
QUESTION_EVALUATION_SCORES_REQUEST = {
    "model": "app-chat",
    "messages": [{"role": "user", "content": "Oceń pytanie"}],
    "response_format": {
        "type": "json_schema",
        "json_schema": {
            "name": "QuestionEvaluationScores",
            "schema": {
                "type": "object",
                "properties": {"overall_score": {"type": "integer"}},
                "required": ["overall_score"],
            },
            "strict": True,
        },
    },
}
STRUCTURED_NON_REVIEWER_REQUESTS = [
    pytest.param(TRANSCRIPT_ANALYSIS_REQUEST, id="transcript-analysis"),
    pytest.param(FOLLOW_UP_QUESTION_REQUEST, id="follow-up-question"),
    pytest.param(EVALUATION_SCORES_REQUEST, id="evaluation-scores"),
    pytest.param(QUESTION_EVALUATION_SCORES_REQUEST, id="question-evaluation-scores"),
]
UNNAMED_GROUNDING_REQUEST = {
    "model": "app-chat",
    "messages": [{"role": "user", "content": "Sprawdź"}],
    "response_format": {
        "type": "json_schema",
        "json_schema": {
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
REVIEWER_SCENARIO = [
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
]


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


@pytest.mark.parametrize("structured_request", STRUCTURED_NON_REVIEWER_REQUESTS)
def test_force_refusal_forwards_other_structured_calls(
    fixtures_dir, structured_request
):
    """Non-reviewer structured calls forward and record unchanged."""
    forwarded: list[dict] = []
    client = _capture_client(fixtures_dir, forwarded)
    client.post("/__scenario", json={"id": "refusal", "force_refusal": True})

    response = client.post("/v1/chat/completions", json=structured_request)

    assert response.status_code == 200
    assert response.json()["id"] == "chatcmpl-generator"
    assert forwarded == [{**structured_request, "model": "gpt-4o-mini"}]

    root = fixtures_dir / "refusal"
    manifest = json.loads((root / "manifest.json").read_text())
    assert len(manifest["calls"]) == 1
    recorded_request = json.loads((root / manifest["calls"][0]["request"]).read_text())
    assert (
        recorded_request["body"]["response_format"]
        == structured_request["response_format"]
    )


def test_force_refusal_matches_unnamed_grounding_schema(fixtures_dir):
    """A grounding schema without a name still matches by required fields."""
    forwarded: list[dict] = []
    client = _capture_client(fixtures_dir, forwarded)
    client.post("/__scenario", json={"id": "refusal", "force_refusal": True})

    response = client.post("/v1/chat/completions", json=UNNAMED_GROUNDING_REQUEST)

    verdict = json.loads(response.json()["choices"][0]["message"]["content"])
    assert verdict == {"is_grounded": False, "reason": REFUSAL_REASON}
    assert forwarded == []


@pytest.mark.skipif(
    not _captured_chat_requests(), reason="no captured chat fixtures committed"
)
def test_reviewer_classifier_matches_every_captured_chat_shape():
    """The classifier agrees with every real captured chat request shape."""
    grounding = 0
    structured_other = 0

    for path in _captured_chat_requests():
        record = json.loads(path.read_text())
        body = record.get("body", {})
        incoming = {
            "endpoint": record["endpoint"],
            "content_type": record["content_type"],
            "body": body,
        }

        response_format = body.get("response_format")
        json_schema = (
            response_format.get("json_schema")
            if isinstance(response_format, dict)
            else None
        )
        expected = (
            isinstance(json_schema, dict)
            and json_schema.get("name") == "GroundingValidation"
        )

        assert _is_reviewer_request(incoming) is expected, path.name

        if expected:
            grounding += 1
        elif response_format is not None:
            structured_other += 1

    assert grounding >= 1, "fixtures must include a GroundingValidation call"
    assert structured_other >= 1, (
        "fixtures must include a structured non-reviewer call"
    )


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
    make_scenario("demo", REVIEWER_SCENARIO)
    client = TestClient(create_app(replay_settings))
    selected = client.post("/__scenario", json={"id": "demo", "force_refusal": True})
    assert selected.status_code == 200
    assert "force_refusal" not in selected.json()

    response = client.post("/v1/chat/completions", json=REVIEWER_REQUEST)
    assert response.status_code == 200
    assert response.json()["id"] == "chatcmpl-recorded"


def test_replay_ignores_malformed_force_refusal(replay_settings, make_scenario):
    make_scenario("demo", REVIEWER_SCENARIO)
    client = TestClient(create_app(replay_settings))

    selected = client.post("/__scenario", json={"id": "demo", "force_refusal": "yes"})
    assert selected.status_code == 200

    response = client.post("/v1/chat/completions", json=REVIEWER_REQUEST)
    assert response.status_code == 200
    assert response.json()["id"] == "chatcmpl-recorded"
