"""Streaming replay: stored SSE is served as real chunks."""

from __future__ import annotations

from fastapi.testclient import TestClient

from fake_openai.app import create_app

STREAM_REQUEST = {
    "model": "gpt-4o-mini",
    "messages": [{"role": "user", "content": "Opowiedz"}],
    "stream": True,
}
SSE = (
    b'data: {"choices":[{"delta":{"content":"Dzie"}}]}\n\n'
    b'data: {"choices":[{"delta":{"content":"n dobry"}}]}\n\n'
    b"data: [DONE]\n\n"
)


def test_streaming_replay_emits_chunks(replay_settings, make_scenario):
    make_scenario(
        "demo",
        [
            {
                "endpoint": "/v1/chat/completions",
                "request": STREAM_REQUEST,
                "response": SSE,
                "ext": "sse",
                "stream": True,
            }
        ],
    )
    client = TestClient(create_app(replay_settings))
    client.post("/__scenario", json={"id": "demo"})

    with client.stream("POST", "/v1/chat/completions", json=STREAM_REQUEST) as response:
        assert response.status_code == 200
        assert response.headers["content-type"].startswith("text/event-stream")
        chunks = list(response.iter_raw())

    assert len(chunks) >= 3
    assert b"".join(chunks) == SSE
    assert chunks[0].startswith(b"data: ") and chunks[-1] == b"data: [DONE]\n\n"
