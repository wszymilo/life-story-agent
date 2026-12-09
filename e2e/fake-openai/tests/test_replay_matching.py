"""Replay matching: model-insensitivity, field drift, multipart hashing, audio."""

from __future__ import annotations

import hashlib
import json

from fastapi.testclient import TestClient

from fake_openai.app import create_app

CHAT = {
    "model": "gpt-4o-mini",
    "messages": [{"role": "user", "content": "Opowiedz mi o Warszawie"}],
    "temperature": 0.7,
}
CHAT_RESPONSE = {
    "id": "chatcmpl-1",
    "choices": [{"index": 0, "message": {"role": "assistant", "content": "Warszawa"}}],
}
AUDIO_BYTES = b"fake-webm-audio-bytes"


def test_model_difference_still_matches(replay_settings, make_scenario):
    make_scenario(
        "demo",
        [{"endpoint": "/v1/chat/completions", "request": CHAT, "response": CHAT_RESPONSE}],
    )
    client = TestClient(create_app(replay_settings))
    client.post("/__scenario", json={"id": "demo"})

    drifted_model = {**CHAT, "model": "gpt-4o-mini-2024-07-18"}
    response = client.post("/v1/chat/completions", json=drifted_model)
    assert response.status_code == 200
    assert response.json()["id"] == "chatcmpl-1"


def test_other_field_drift_fails_with_readable_diff(replay_settings, make_scenario):
    make_scenario(
        "demo",
        [{"endpoint": "/v1/chat/completions", "request": CHAT, "response": CHAT_RESPONSE}],
    )
    client = TestClient(create_app(replay_settings))
    client.post("/__scenario", json={"id": "demo"})

    drifted = {**CHAT, "temperature": 0.1}
    response = client.post("/v1/chat/completions", json=drifted)
    assert response.status_code == 409
    payload = response.json()
    assert payload["error"] == "replay_mismatch"
    assert "expected" in payload and "actual" in payload
    assert "temperature" in payload["diff"]
    assert "0.7" in payload["diff"] and "0.1" in payload["diff"]


def test_mismatch_never_falls_back_and_does_not_advance(replay_settings, make_scenario):
    make_scenario(
        "demo",
        [{"endpoint": "/v1/chat/completions", "request": CHAT, "response": CHAT_RESPONSE}],
    )
    client = TestClient(create_app(replay_settings))
    client.post("/__scenario", json={"id": "demo"})

    wrong = {**CHAT, "messages": [{"role": "user", "content": "something else"}]}
    mismatch = client.post("/v1/chat/completions", json=wrong)
    assert mismatch.status_code == 409
    assert "id" not in mismatch.json()

    recovered = client.post("/v1/chat/completions", json=CHAT)
    assert recovered.status_code == 200
    assert recovered.json()["id"] == "chatcmpl-1"


def test_endpoint_drift_fails(replay_settings, make_scenario):
    make_scenario(
        "demo",
        [{"endpoint": "/v1/chat/completions", "request": CHAT, "response": CHAT_RESPONSE}],
    )
    client = TestClient(create_app(replay_settings))
    client.post("/__scenario", json={"id": "demo"})

    response = client.post(
        "/v1/audio/speech",
        json={"model": "gpt-4o-mini-tts", "voice": "nova", "input": "x"},
    )
    assert response.status_code == 409
    assert response.json()["error"] == "replay_mismatch"
    assert "expected endpoint" in response.json()["message"]


def test_multipart_matches_with_different_model_and_same_file(replay_settings, make_scenario):
    expected = {
        "endpoint": "/v1/audio/transcriptions",
        "content_type": "multipart/form-data",
        "fields": {"language": "pl", "response_format": "text", "model": "whisper-1"},
        "files": {
            "file": [
                {
                    "filename": "recording.webm",
                    "content_type": "audio/webm",
                    "sha256": hashlib.sha256(AUDIO_BYTES).hexdigest(),
                }
            ]
        },
    }
    make_scenario(
        "demo",
        [
            {
                "endpoint": "/v1/audio/transcriptions",
                "request": expected,
                "response": "Dzień dobry, opowiem o moim życiu.",
                "ext": "txt",
            }
        ],
    )
    client = TestClient(create_app(replay_settings))
    client.post("/__scenario", json={"id": "demo"})

    response = client.post(
        "/v1/audio/transcriptions",
        data={"language": "pl", "response_format": "text", "model": "whisper-other"},
        files={"file": ("recording.webm", AUDIO_BYTES, "audio/webm")},
    )
    assert response.status_code == 200
    assert "Dzień dobry" in response.text


def test_multipart_rejects_different_file_bytes(replay_settings, make_scenario):
    expected = {
        "endpoint": "/v1/audio/transcriptions",
        "content_type": "multipart/form-data",
        "fields": {"language": "pl", "response_format": "text", "model": "whisper-1"},
        "files": {
            "file": [
                {
                    "filename": "recording.webm",
                    "content_type": "audio/webm",
                    "sha256": hashlib.sha256(AUDIO_BYTES).hexdigest(),
                }
            ]
        },
    }
    make_scenario(
        "demo",
        [
            {
                "endpoint": "/v1/audio/transcriptions",
                "request": expected,
                "response": "transcript",
                "ext": "txt",
            }
        ],
    )
    client = TestClient(create_app(replay_settings))
    client.post("/__scenario", json={"id": "demo"})

    response = client.post(
        "/v1/audio/transcriptions",
        data={"language": "pl", "response_format": "text", "model": "whisper-1"},
        files={"file": ("recording.webm", b"different-bytes", "audio/webm")},
    )
    assert response.status_code == 409
    assert "sha256" in response.json()["diff"]


def test_speech_replays_audio_bytes(replay_settings, make_scenario):
    request = {
        "model": "gpt-4o-mini-tts",
        "voice": "nova",
        "input": "Dzień dobry",
        "response_format": "mp3",
    }
    make_scenario(
        "demo",
        [
            {
                "endpoint": "/v1/audio/speech",
                "request": request,
                "response": b"ID3-fake-mp3",
                "ext": "mp3",
            }
        ],
    )
    client = TestClient(create_app(replay_settings))
    client.post("/__scenario", json={"id": "demo"})

    response = client.post("/v1/audio/speech", json={**request, "model": "other-tts"})
    assert response.status_code == 200
    assert response.content == b"ID3-fake-mp3"
    assert response.headers["content-type"].startswith("audio/mpeg")


def test_replay_preserves_recorded_error_status(replay_settings, make_scenario):
    make_scenario(
        "demo",
        [
            {
                "endpoint": "/v1/chat/completions",
                "request": CHAT,
                "response": {"error": {"message": "rate limited"}},
                "status_code": 429,
            }
        ],
    )
    client = TestClient(create_app(replay_settings))
    client.post("/__scenario", json={"id": "demo"})

    response = client.post("/v1/chat/completions", json=CHAT)
    assert response.status_code == 429
    assert response.json()["error"]["message"] == "rate limited"


def test_older_fixture_without_status_defaults_to_200(replay_settings, make_scenario):
    root = make_scenario(
        "demo",
        [{"endpoint": "/v1/chat/completions", "request": CHAT, "response": CHAT_RESPONSE}],
    )
    manifest_path = root / "manifest.json"
    manifest = json.loads(manifest_path.read_text())
    manifest["calls"][0].pop("status_code", None)
    manifest_path.write_text(json.dumps(manifest))

    client = TestClient(create_app(replay_settings))
    client.post("/__scenario", json={"id": "demo"})
    response = client.post("/v1/chat/completions", json=CHAT)

    assert response.status_code == 200
    assert response.json()["id"] == "chatcmpl-1"
