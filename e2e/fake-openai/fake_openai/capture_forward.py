"""Forward captured requests upstream and persist their responses."""

from __future__ import annotations

import httpx
from fastapi.responses import JSONResponse, Response, StreamingResponse

from fake_openai.capture import CaptureSession
from fake_openai.matching import ENDPOINT_MODEL_KEYS
from fake_openai.records import ParsedRequest
from fake_openai.request_records import request_record
from fake_openai.settings import Settings
from fake_openai.streaming import iter_sse_chunks

TRANSCRIPTIONS_ENDPOINT = "/v1/audio/transcriptions"


async def capture_response(
    session: CaptureSession | None,
    incoming: ParsedRequest,
    settings: Settings,
    client: httpx.AsyncClient,
) -> Response:
    """Record the request, forward it upstream, and record and replay the result."""
    if session is None:
        return _capture_error("no_scenario", "POST /__scenario before capturing requests")
    if not settings.api_key:
        return _capture_error(
            "missing_api_key", "OPENAI_API_KEY is required in capture mode"
        )

    endpoint = incoming["endpoint"]
    index, request_path = session.record_request(endpoint, request_record(incoming))
    transcription_index = _record_input_audio(session, endpoint, incoming)
    model = session.models[ENDPOINT_MODEL_KEYS[endpoint]]
    upstream = await _forward(client, settings, endpoint, incoming, model)
    return _record_and_build_response(
        session, index, endpoint, request_path, transcription_index, upstream
    )


def _capture_error(code: str, message: str) -> JSONResponse:
    """Return a capture-mode error response for a missing precondition."""
    return JSONResponse({"error": code, "message": message}, status_code=500)


def _record_and_build_response(
    session: CaptureSession,
    index: int,
    endpoint: str,
    request_path: str,
    transcription_index: int | None,
    upstream: httpx.Response,
) -> Response:
    """Persist the upstream response, manifest call, and replay its body."""
    content = upstream.content
    content_type = upstream.headers.get("content-type", "application/octet-stream")
    response_path = session.record_response(index, endpoint, content, content_type)
    _record_transcript(session, transcription_index, content, content_type)
    stream = content_type.startswith("text/event-stream")
    session.add_call(
        index,
        endpoint,
        request_path,
        response_path,
        content_type,
        stream,
        upstream.status_code,
    )

    if stream:
        return StreamingResponse(
            iter_sse_chunks(content),
            status_code=upstream.status_code,
            media_type=content_type,
        )
    return Response(
        content=content,
        status_code=upstream.status_code,
        media_type=content_type,
    )


def _record_input_audio(
    session: CaptureSession, endpoint: str, incoming: ParsedRequest
) -> int | None:
    files = incoming.get("files", [])
    if endpoint != TRANSCRIPTIONS_ENDPOINT or not files:
        return None
    part = files[0]
    return session.record_input_audio(part["data"], part["filename"])


def _record_transcript(
    session: CaptureSession,
    transcription_index: int | None,
    content: bytes,
    content_type: str,
) -> None:
    if transcription_index is None or not content_type.startswith("text/"):
        return
    session.record_transcript(
        transcription_index, content.decode("utf-8", errors="replace")
    )


async def _forward(
    client: httpx.AsyncClient,
    settings: Settings,
    endpoint: str,
    incoming: ParsedRequest,
    model: str,
) -> httpx.Response:
    headers = {"Authorization": f"Bearer {settings.api_key}"}
    url = _upstream_url(settings.upstream_base_url, endpoint)

    if "body" in incoming:
        body = dict(incoming["body"])
        body["model"] = model
        return await client.post(url, json=body, headers=headers)

    fields = dict(incoming.get("fields", {}))
    fields["model"] = model
    files = [
        (part["field"], (part["filename"], part["data"], part["content_type"]))
        for part in incoming.get("files", [])
    ]
    return await client.post(url, data=fields, files=files, headers=headers)


def _upstream_url(base_url: str, endpoint: str) -> str:
    path = endpoint[len("/v1") :] if endpoint.startswith("/v1") else endpoint
    return base_url.rstrip("/") + "/" + path.lstrip("/")
