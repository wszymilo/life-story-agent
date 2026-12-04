"""FastAPI application for the fake OpenAI capture-and-replay proxy."""

from __future__ import annotations

from typing import Any

import httpx
from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse, Response, StreamingResponse

from fake_openai.capture import CaptureSession
from fake_openai.matching import (
    ENDPOINT_MODEL_KEYS,
    canonical_text,
    request_diff,
    sha256_hex,
)
from fake_openai.scenarios import ReplaySession, ScenarioNotFoundError, load_fixture
from fake_openai.settings import Settings

JSON_CONTENT_TYPE = "application/json"
MULTIPART_CONTENT_TYPE = "multipart/form-data"


def _iter_sse_chunks(data: bytes):
    """Yield raw SSE event blocks so replayed streams arrive as chunks."""
    text = data.decode("utf-8")
    buffer = ""
    for line in text.splitlines(keepends=True):
        buffer += line
        if line.strip() == "":
            if buffer:
                yield buffer.encode("utf-8")
                buffer = ""
    if buffer:
        yield buffer.encode("utf-8")


def _upstream_url(base_url: str, endpoint: str) -> str:
    path = endpoint[len("/v1") :] if endpoint.startswith("/v1") else endpoint
    return base_url.rstrip("/") + "/" + path.lstrip("/")


async def _parse_incoming(request: Request, endpoint: str) -> dict[str, Any]:
    """Parse an incoming request into a neutral record with raw file bytes."""
    content_type = request.headers.get("content-type", "")
    if content_type.startswith(MULTIPART_CONTENT_TYPE):
        form = await request.form()
        fields: dict[str, str] = {}
        files: list[dict[str, Any]] = []
        for key, value in form.multi_items():
            if getattr(value, "filename", None) is not None and hasattr(value, "read"):
                files.append(
                    {
                        "field": key,
                        "filename": value.filename or "",
                        "content_type": value.content_type or "",
                        "data": await value.read(),
                    }
                )
            else:
                fields[key] = value

        return {
            "endpoint": endpoint,
            "content_type": MULTIPART_CONTENT_TYPE,
            "fields": fields,
            "files": files,
        }

    return {
        "endpoint": endpoint,
        "content_type": JSON_CONTENT_TYPE,
        "body": await request.json(),
    }


def _request_record(incoming: dict[str, Any]) -> dict[str, Any]:
    """Convert a parsed request into the persisted/matched record shape."""
    record: dict[str, Any] = {
        "endpoint": incoming["endpoint"],
        "content_type": incoming["content_type"],
    }
    if "body" in incoming:
        record["body"] = incoming["body"]
        return record

    files: dict[str, list[dict[str, str]]] = {}
    for part in incoming["files"]:
        files.setdefault(part["field"], []).append(
            {
                "filename": part["filename"],
                "content_type": part["content_type"],
                "sha256": sha256_hex(part["data"]),
            }
        )
    record["fields"] = incoming["fields"]
    record["files"] = files
    return record


def create_app(
    settings: Settings | None = None,
    http_client: httpx.AsyncClient | None = None,
) -> FastAPI:
    """Build the proxy application. Tests inject settings and an upstream client."""
    settings = settings or Settings.from_env()
    if settings.mode not in {"replay", "capture"}:
        raise ValueError(f"Unsupported FAKE_OPENAI_MODE: {settings.mode!r}")

    app = FastAPI(title="fake-openai", version="0.1.0")
    app.state.settings = settings
    app.state.http_client = http_client
    app.state.replay = ReplaySession()
    app.state.capture = None

    def active_scenario() -> str | None:
        if settings.mode == "replay":
            return app.state.replay.scenario_id
        capture: CaptureSession | None = app.state.capture
        return capture.scenario if capture else None

    @app.get("/__health")
    async def health() -> dict[str, Any]:
        return {
            "status": "ok",
            "mode": settings.mode,
            "scenario": active_scenario(),
        }

    @app.post("/__scenario")
    async def select_scenario(request: Request) -> JSONResponse:
        payload = await request.json()
        scenario_id = payload.get("id") if isinstance(payload, dict) else None
        if not isinstance(scenario_id, str) or not scenario_id.strip():
            return JSONResponse(
                {"error": "invalid_scenario", "message": "id is required"},
                status_code=400,
            )
        scenario_id = scenario_id.strip()
        requested = payload.get("models") if isinstance(payload, dict) else None
        if requested is not None and not isinstance(requested, dict):
            return JSONResponse(
                {"error": "invalid_models", "message": "models must be an object"},
                status_code=400,
            )
        effective = settings.models_for(requested)

        if settings.mode == "replay":
            try:
                calls, manifest = load_fixture(settings.fixtures_dir / scenario_id)
            except ScenarioNotFoundError:
                return JSONResponse(
                    {"error": "scenario_not_found", "scenario": scenario_id},
                    status_code=404,
                )
            app.state.replay.select(scenario_id, calls, manifest)
            return JSONResponse(
                {
                    "scenario": scenario_id,
                    "mode": "replay",
                    "models": effective,
                    "calls": len(calls),
                }
            )

        app.state.capture = CaptureSession(
            settings.fixtures_dir, scenario_id, effective, settings.prompt_version
        )
        return JSONResponse(
            {
                "scenario": scenario_id,
                "mode": "capture",
                "models": effective,
                "calls": 0,
            }
        )

    def replay_response(incoming: dict[str, Any]) -> Response:
        session: ReplaySession = app.state.replay
        if session.scenario_id is None:
            return JSONResponse(
                {
                    "error": "no_scenario",
                    "message": "POST /__scenario before replaying requests",
                },
                status_code=500,
            )

        expected = session.next_call()
        index = session.cursor
        if expected is None:
            return JSONResponse(
                {
                    "error": "unexpected_call",
                    "message": f"No expected call at index {index} in {session.scenario_id!r}",
                    "endpoint": incoming["endpoint"],
                },
                status_code=409,
            )

        if expected.endpoint != incoming["endpoint"]:
            return JSONResponse(
                {
                    "error": "replay_mismatch",
                    "message": (
                        f"Call {index}: expected endpoint {expected.endpoint!r} "
                        f"but got {incoming['endpoint']!r}"
                    ),
                    "expected": canonical_text(expected.request_record),
                    "actual": canonical_text(_request_record(incoming)),
                },
                status_code=409,
            )

        actual = _request_record(incoming)
        diff = request_diff(expected.request_record, actual)
        if diff is not None:
            return JSONResponse(
                {
                    "error": "replay_mismatch",
                    "message": (
                        f"Call {index} ({incoming['endpoint']}) did not match "
                        f"scenario {session.scenario_id!r}"
                    ),
                    "diff": diff,
                    "expected": canonical_text(expected.request_record),
                    "actual": canonical_text(actual),
                },
                status_code=409,
            )

        session.advance()
        if expected.stream:
            return StreamingResponse(
                _iter_sse_chunks(expected.response_bytes),
                media_type=expected.response_content_type or "text/event-stream",
            )
        return Response(
            content=expected.response_bytes,
            media_type=expected.response_content_type,
        )

    async def capture_response(request: Request, incoming: dict[str, Any]) -> Response:
        session: CaptureSession | None = app.state.capture
        if session is None:
            return JSONResponse(
                {
                    "error": "no_scenario",
                    "message": "POST /__scenario before capturing requests",
                },
                status_code=500,
            )

        endpoint = incoming["endpoint"]
        index, request_path = session.record_request(endpoint, _request_record(incoming))

        if not settings.api_key:
            return JSONResponse(
                {
                    "error": "missing_api_key",
                    "message": "OPENAI_API_KEY is required in capture mode",
                },
                status_code=500,
            )

        transcription_index = None
        if endpoint == "/v1/audio/transcriptions" and incoming["files"]:
            part = incoming["files"][0]
            transcription_index = session.record_input_audio(part["data"], part["filename"])

        model_key = ENDPOINT_MODEL_KEYS[endpoint]
        model = session.models[model_key]

        client = app.state.http_client
        if client is None:
            client = httpx.AsyncClient()
            app.state.http_client = client

        headers = {"Authorization": f"Bearer {settings.api_key}"}
        url = _upstream_url(settings.upstream_base_url, endpoint)

        if "body" in incoming:
            body = dict(incoming["body"])
            body["model"] = model
            upstream = await client.post(url, json=body, headers=headers)
        else:
            fields = dict(incoming["fields"])
            fields["model"] = model
            files = [
                (part["field"], (part["filename"], part["data"], part["content_type"]))
                for part in incoming["files"]
            ]
            upstream = await client.post(url, data=fields, files=files, headers=headers)

        content = upstream.content
        content_type = upstream.headers.get("content-type", "application/octet-stream")
        response_path = session.record_response(index, endpoint, content, content_type)

        if (
            endpoint == "/v1/audio/transcriptions"
            and transcription_index is not None
            and content_type.startswith("text/")
        ):
            session.record_transcript(
                transcription_index, content.decode("utf-8", errors="replace")
            )

        stream = content_type.startswith("text/event-stream")
        session.add_call(index, endpoint, request_path, response_path, content_type, stream)

        if stream:
            return StreamingResponse(
                _iter_sse_chunks(content),
                status_code=upstream.status_code,
                media_type=content_type,
            )
        return Response(
            content=content,
            status_code=upstream.status_code,
            media_type=content_type,
        )

    async def handle(request: Request, endpoint: str) -> Response:
        incoming = await _parse_incoming(request, endpoint)
        if settings.mode == "replay":
            return replay_response(incoming)
        return await capture_response(request, incoming)

    @app.post("/v1/audio/transcriptions")
    async def transcriptions(request: Request) -> Response:
        return await handle(request, "/v1/audio/transcriptions")

    @app.post("/v1/chat/completions")
    async def chat_completions(request: Request) -> Response:
        return await handle(request, "/v1/chat/completions")

    @app.post("/v1/audio/speech")
    async def audio_speech(request: Request) -> Response:
        return await handle(request, "/v1/audio/speech")

    return app


app = create_app()
