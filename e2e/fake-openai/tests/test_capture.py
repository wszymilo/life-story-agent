"""Capture mode: model rewrite, forwarding, and fixture/manifest writing."""

from __future__ import annotations

import json
import re
from pathlib import Path

import httpx
from fastapi.testclient import TestClient

from fake_openai.app import create_app
from fake_openai.settings import Settings

AUDIO_BYTES = b"captured-webm-audio"
CHAT_MODEL_RE = re.compile(rb'name="model"\r\n\r\n([^\r\n]+)')


def _capture_settings(fixtures_dir: Path) -> Settings:
    return Settings(
        mode="capture",
        fixtures_dir=fixtures_dir,
        api_key="sk-test-key",
        upstream_base_url="https://upstream.test/v1",
        prompt_version="2026-12-04",
        port=4010,
    )


def _upstream(seen_models: dict[str, str]):
    async def handler(request: httpx.Request) -> httpx.Response:
        assert request.headers["authorization"] == "Bearer sk-test-key"
        path = request.url.path
        if path.endswith("/audio/transcriptions"):
            match = CHAT_MODEL_RE.search(request.content)
            seen_models["transcription"] = match.group(1).decode() if match else ""
            return httpx.Response(
                200, text="Transkrypt wspomnienia.", headers={"content-type": "text/plain"}
            )
        if path.endswith("/chat/completions"):
            body = json.loads(request.content)
            seen_models["chat"] = body["model"]
            return httpx.Response(
                200,
                json={
                    "id": "chatcmpl-captured",
                    "choices": [
                        {"index": 0, "message": {"role": "assistant", "content": "Odpowiedź"}}
                    ],
                },
            )
        if path.endswith("/audio/speech"):
            body = json.loads(request.content)
            seen_models["tts"] = body["model"]
            return httpx.Response(
                200, content=b"ID3-captured-mp3", headers={"content-type": "audio/mpeg"}
            )
        return httpx.Response(404)

    return handler


def _client(fixtures_dir: Path, seen_models: dict[str, str]) -> TestClient:
    upstream = httpx.AsyncClient(transport=httpx.MockTransport(_upstream(seen_models)))
    return TestClient(create_app(_capture_settings(fixtures_dir), http_client=upstream))


def _post_transcription(client: TestClient) -> httpx.Response:
    return client.post(
        "/v1/audio/transcriptions",
        data={"language": "pl", "response_format": "text", "model": "app-whisper"},
        files={"file": ("recording.webm", AUDIO_BYTES, "audio/webm")},
    )


def _post_chat(client: TestClient) -> httpx.Response:
    return client.post(
        "/v1/chat/completions",
        json={
            "model": "app-chat",
            "messages": [{"role": "user", "content": "Opowiedz"}],
        },
    )


def _post_speech(client: TestClient) -> httpx.Response:
    return client.post(
        "/v1/audio/speech",
        json={
            "model": "app-tts",
            "voice": "nova",
            "input": "Dzień dobry",
            "response_format": "mp3",
        },
    )


def test_capture_rewrites_chat_and_defaults_others(fixtures_dir):
    seen: dict[str, str] = {}
    client = _client(fixtures_dir, seen)
    selected = client.post("/__scenario", json={"id": "cap", "models": {"chat": "cap-chat"}})
    assert selected.status_code == 200

    transcript = _post_transcription(client)
    chat = _post_chat(client)
    speech = _post_speech(client)

    assert transcript.status_code == 200 and transcript.text == "Transkrypt wspomnienia."
    assert chat.json()["id"] == "chatcmpl-captured"
    assert speech.content == b"ID3-captured-mp3"
    assert seen == {
        "transcription": "whisper-1",
        "chat": "cap-chat",
        "tts": "gpt-4o-mini-tts",
    }

    root = fixtures_dir / "cap"
    manifest = json.loads((root / "manifest.json").read_text())
    assert manifest["scenario"] == "cap"
    assert manifest["models"] == {
        "chat": "cap-chat",
        "tts": "gpt-4o-mini-tts",
        "transcription": "whisper-1",
    }
    assert manifest["prompt_version"] == "2026-12-04"
    assert manifest["captured_at"].endswith("Z")
    assert manifest["input"] == {"audio": "audio/main.webm", "transcript": "transcripts/main.txt"}
    assert [call["endpoint"] for call in manifest["calls"]] == [
        "/v1/audio/transcriptions",
        "/v1/chat/completions",
        "/v1/audio/speech",
    ]
    assert [call["index"] for call in manifest["calls"]] == [0, 1, 2]

    assert (root / "audio" / "main.webm").read_bytes() == AUDIO_BYTES
    assert (root / "transcripts" / "main.txt").read_text() == "Transkrypt wspomnienia."

    recorded_transcription = json.loads(
        (root / manifest["calls"][0]["request"]).read_text()
    )
    recorded_chat = json.loads((root / manifest["calls"][1]["request"]).read_text())
    assert recorded_transcription["fields"]["model"] == "app-whisper"
    assert recorded_chat["body"]["model"] == "app-chat"

    for call in manifest["calls"]:
        assert (root / call["request"]).is_file()
        assert (root / call["response"]).is_file()


def test_capture_overrides_tts_and_transcription(fixtures_dir):
    seen: dict[str, str] = {}
    client = _client(fixtures_dir, seen)
    client.post(
        "/__scenario",
        json={"id": "cap", "models": {"tts": "cap-tts", "transcription": "cap-whisper"}},
    )

    _post_transcription(client)
    _post_speech(client)

    assert seen == {"transcription": "cap-whisper", "tts": "cap-tts"}
    manifest = json.loads((fixtures_dir / "cap" / "manifest.json").read_text())
    assert manifest["models"] == {
        "chat": "gpt-4o-mini",
        "tts": "cap-tts",
        "transcription": "cap-whisper",
    }


def test_capture_writes_streaming_sse(fixtures_dir):
    sse = (
        b'data: {"choices":[{"delta":{"content":"Dzie"}}]}\n\n'
        b'data: {"choices":[{"delta":{"content":"n dobry"}}]}\n\n'
        b"data: [DONE]\n\n"
    )

    async def handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(
            200, content=sse, headers={"content-type": "text/event-stream"}
        )

    upstream = httpx.AsyncClient(transport=httpx.MockTransport(handler))
    client = TestClient(create_app(_capture_settings(fixtures_dir), http_client=upstream))
    client.post("/__scenario", json={"id": "cap"})

    response = client.post(
        "/v1/chat/completions",
        json={
            "model": "app-chat",
            "messages": [{"role": "user", "content": "Opowiedz"}],
            "stream": True,
        },
    )
    assert response.status_code == 200
    assert response.content == sse

    root = fixtures_dir / "cap"
    manifest = json.loads((root / "manifest.json").read_text())
    call = manifest["calls"][0]
    assert call["stream"] is True
    assert call["response"].endswith(".sse")
    assert (root / call["response"]).read_bytes() == sse


def test_capture_requires_scenario(fixtures_dir):
    seen: dict[str, str] = {}
    client = _client(fixtures_dir, seen)
    response = _post_chat(client)
    assert response.status_code == 500
    assert response.json()["error"] == "no_scenario"


def test_capture_without_api_key_fails_loudly(fixtures_dir):
    settings = Settings(
        mode="capture",
        fixtures_dir=fixtures_dir,
        api_key="",
        upstream_base_url="https://upstream.test/v1",
    )
    client = TestClient(create_app(settings))
    client.post("/__scenario", json={"id": "cap"})

    response = _post_chat(client)
    assert response.status_code == 500
    assert response.json()["error"] == "missing_api_key"


def test_capture_and_replay_preserve_error_status(fixtures_dir):
    async def handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(
            429, json={"error": {"message": "rate limited"}}
        )

    upstream = httpx.AsyncClient(transport=httpx.MockTransport(handler))
    capture = TestClient(
        create_app(_capture_settings(fixtures_dir), http_client=upstream)
    )
    capture.post("/__scenario", json={"id": "err"})

    captured = _post_chat(capture)
    assert captured.status_code == 429
    manifest = json.loads((fixtures_dir / "err" / "manifest.json").read_text())
    assert manifest["calls"][0]["status_code"] == 429

    replay_settings = Settings(mode="replay", fixtures_dir=fixtures_dir, prompt_version="test")
    replay = TestClient(create_app(replay_settings))
    replay.post("/__scenario", json={"id": "err"})

    replayed = _post_chat(replay)
    assert replayed.status_code == 429
    assert replayed.json()["error"]["message"] == "rate limited"
