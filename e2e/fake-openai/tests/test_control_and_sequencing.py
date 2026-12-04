"""Health, scenario control, sequencing, and cursor reset."""

from __future__ import annotations

from fastapi.testclient import TestClient

from fake_openai.app import create_app

CHAT = {"model": "gpt-4o-mini", "messages": [{"role": "user", "content": "hi"}]}
CHAT_RESPONSE = {
    "id": "chatcmpl-1",
    "choices": [{"index": 0, "message": {"role": "assistant", "content": "pierwsza"}}],
}
CHAT_RESPONSE_2 = {
    "id": "chatcmpl-2",
    "choices": [{"index": 0, "message": {"role": "assistant", "content": "druga"}}],
}


def test_health_reports_mode_and_active_scenario(replay_settings, make_scenario):
    make_scenario(
        "demo",
        [{"endpoint": "/v1/chat/completions", "request": CHAT, "response": CHAT_RESPONSE}],
    )
    client = TestClient(create_app(replay_settings))

    health = client.get("/__health")
    assert health.status_code == 200
    assert health.json() == {"status": "ok", "mode": "replay", "scenario": None}

    selected = client.post("/__scenario", json={"id": "demo"})
    assert selected.status_code == 200
    assert selected.json()["scenario"] == "demo"
    assert selected.json()["calls"] == 1

    assert client.get("/__health").json()["scenario"] == "demo"


def test_replay_serves_calls_in_order_and_scenario_reset_rewinds(
    replay_settings, make_scenario
):
    make_scenario(
        "demo",
        [
            {"endpoint": "/v1/chat/completions", "request": CHAT, "response": CHAT_RESPONSE},
            {
                "endpoint": "/v1/chat/completions",
                "request": CHAT,
                "response": CHAT_RESPONSE_2,
            },
        ],
    )
    client = TestClient(create_app(replay_settings))
    client.post("/__scenario", json={"id": "demo"})

    first = client.post("/v1/chat/completions", json=CHAT)
    second = client.post("/v1/chat/completions", json=CHAT)
    assert first.json()["id"] == "chatcmpl-1"
    assert second.json()["id"] == "chatcmpl-2"

    client.post("/__scenario", json={"id": "demo"})
    replayed = client.post("/v1/chat/completions", json=CHAT)
    assert replayed.json()["id"] == "chatcmpl-1"


def test_request_before_scenario_fails_loudly(replay_settings):
    client = TestClient(create_app(replay_settings))
    response = client.post("/v1/chat/completions", json=CHAT)
    assert response.status_code == 500
    assert response.json()["error"] == "no_scenario"


def test_extra_call_after_fixture_exhausted_fails(replay_settings, make_scenario):
    make_scenario(
        "demo",
        [{"endpoint": "/v1/chat/completions", "request": CHAT, "response": CHAT_RESPONSE}],
    )
    client = TestClient(create_app(replay_settings))
    client.post("/__scenario", json={"id": "demo"})

    assert client.post("/v1/chat/completions", json=CHAT).status_code == 200
    exhausted = client.post("/v1/chat/completions", json=CHAT)
    assert exhausted.status_code == 409
    assert exhausted.json()["error"] == "unexpected_call"


def test_unknown_scenario_returns_404(replay_settings):
    client = TestClient(create_app(replay_settings))
    response = client.post("/__scenario", json={"id": "missing"})
    assert response.status_code == 404
    assert response.json()["error"] == "scenario_not_found"


def test_scenario_requires_id(replay_settings):
    client = TestClient(create_app(replay_settings))
    response = client.post("/__scenario", json={"models": {}})
    assert response.status_code == 400
    assert response.json()["error"] == "invalid_scenario"
