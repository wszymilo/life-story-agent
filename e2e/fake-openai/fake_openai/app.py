"""FastAPI application for the fake OpenAI capture-and-replay proxy."""

from __future__ import annotations

from typing import Any

import httpx
from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse, Response

from fake_openai.capture import CaptureSession
from fake_openai.capture_forward import capture_response
from fake_openai.replay import replay_response
from fake_openai.request_records import parse_incoming
from fake_openai.scenarios import ReplaySession, ScenarioNotFoundError, load_fixture
from fake_openai.settings import Settings


def build_upstream_client(
    settings: Settings,
    transport: httpx.AsyncBaseTransport | None = None,
) -> httpx.AsyncClient:
    """Build the capture-mode upstream client with an explicit, generous timeout.

    httpx's default is 5s of read inactivity, far too short for non-streaming
    chat completions that ask for up to 1000 tokens. The bound stays finite so
    a stalled upstream still fails diagnosably instead of hanging forever.
    """
    timeout = httpx.Timeout(settings.upstream_timeout_seconds, connect=10.0)
    return httpx.AsyncClient(timeout=timeout, transport=transport)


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
        requested = payload.get("models")
        if requested is not None and not isinstance(requested, dict):
            return JSONResponse(
                {"error": "invalid_models", "message": "models must be an object"},
                status_code=400,
            )
        effective = settings.models_for(requested)

        if settings.mode == "replay":
            return _select_replay_scenario(app, settings, scenario_id, effective)

        force_refusal = payload.get("force_refusal", False)
        if not isinstance(force_refusal, bool):
            return JSONResponse(
                {"error": "invalid_force_refusal", "message": "force_refusal must be a boolean"},
                status_code=400,
            )
        return _select_capture_scenario(app, settings, scenario_id, effective, force_refusal)

    async def handle(request: Request, endpoint: str) -> Response:
        incoming = await parse_incoming(request, endpoint)
        if settings.mode == "replay":
            return replay_response(app.state.replay, incoming)

        client = app.state.http_client
        if client is None:
            client = build_upstream_client(settings)
            app.state.http_client = client
        return await capture_response(app.state.capture, incoming, settings, client)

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


def _select_replay_scenario(
    app: FastAPI, settings: Settings, scenario_id: str, models: dict[str, str]
) -> JSONResponse:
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
            "models": models,
            "calls": len(calls),
        }
    )


def _select_capture_scenario(
    app: FastAPI,
    settings: Settings,
    scenario_id: str,
    models: dict[str, str],
    force_refusal: bool,
) -> JSONResponse:
    app.state.capture = CaptureSession(
        settings.fixtures_dir,
        scenario_id,
        models,
        settings.prompt_version,
        force_refusal=force_refusal,
    )
    return JSONResponse(
        {
            "scenario": scenario_id,
            "mode": "capture",
            "models": models,
            "calls": 0,
            "force_refusal": force_refusal,
        }
    )


app = create_app()
