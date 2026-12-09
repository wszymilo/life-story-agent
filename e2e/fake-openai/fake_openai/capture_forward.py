"""Forward captured requests upstream and persist their responses."""

from __future__ import annotations

import json

import httpx
import structlog
from fastapi.responses import JSONResponse, Response, StreamingResponse

from fake_openai.capture import CaptureSession
from fake_openai.matching import model_for
from fake_openai.records import ParsedRequest
from fake_openai.request_records import request_record
from fake_openai.settings import Settings
from fake_openai.streaming import iter_sse_chunks

TRANSCRIPTIONS_ENDPOINT = "/v1/audio/transcriptions"
CHAT_ENDPOINT = "/v1/chat/completions"
GROUNDING_SCHEMA_NAME = "GroundingValidation"
REFUSAL_REASON = "forced_refusal_for_fixture_capture"

logger = structlog.get_logger()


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

    if session.force_refusal and _is_reviewer_request(incoming):
        return _record_forced_refusal(
            session, index, endpoint, request_path, transcription_index
        )

    model = model_for(session.models, endpoint)
    try:
        upstream = await _forward(client, settings, endpoint, incoming, model)
    except httpx.TimeoutException as exc:
        logger.warning(
            "upstream_timeout",
            endpoint=endpoint,
            request=request_path,
            timeout_seconds=settings.upstream_timeout_seconds,
            error=str(exc),
        )
        return _upstream_timeout(endpoint, request_path)
    return _record_and_build_response(
        session,
        index,
        endpoint,
        request_path,
        transcription_index,
        upstream.content,
        upstream.headers.get("content-type", "application/octet-stream"),
        upstream.status_code,
    )


def _record_forced_refusal(
    session: CaptureSession,
    index: int,
    endpoint: str,
    request_path: str,
    transcription_index: int | None,
) -> Response:
    """Record a locally forged ungrounded reviewer verdict instead of forwarding."""
    return _record_and_build_response(
        session,
        index,
        endpoint,
        request_path,
        transcription_index,
        _forced_refusal_content(session),
        "application/json",
        200,
    )


def _is_reviewer_request(incoming: ParsedRequest) -> bool:
    """A grounding reviewer call is the GroundingValidation structured call.

    Match the schema name the OpenAI SDK derives from the Pydantic model, or
    fall back to a schema that requires the is_grounded verdict field.
    """
    if incoming["endpoint"] != CHAT_ENDPOINT:
        return False
    body = incoming.get("body")
    if not isinstance(body, dict):
        return False
    response_format = body.get("response_format")
    if not isinstance(response_format, dict):
        return False
    json_schema = response_format.get("json_schema")
    if not isinstance(json_schema, dict):
        return False
    if json_schema.get("name") == GROUNDING_SCHEMA_NAME:
        return True
    schema = json_schema.get("schema")
    required = schema.get("required") if isinstance(schema, dict) else None
    return isinstance(required, list) and "is_grounded" in required


def _forced_refusal_content(session: CaptureSession) -> bytes:
    """Build a valid chat completion whose verdict is ungrounded with a fixed reason."""
    verdict = json.dumps({"is_grounded": False, "reason": REFUSAL_REASON})
    envelope = {
        "id": "chatcmpl-forced-refusal",
        "object": "chat.completion",
        "created": 0,
        "model": model_for(session.models, CHAT_ENDPOINT),
        "choices": [
            {
                "index": 0,
                "message": {"role": "assistant", "content": verdict},
                "finish_reason": "stop",
            }
        ],
    }
    return json.dumps(envelope).encode("utf-8")


def _capture_error(code: str, message: str) -> JSONResponse:
    """Return a capture-mode error response for a missing precondition."""
    return JSONResponse({"error": code, "message": message}, status_code=500)


def _upstream_timeout(endpoint: str, request_path: str) -> JSONResponse:
    """Return a diagnosable 504 naming the endpoint and recorded request."""
    return JSONResponse(
        {
            "error": "upstream_timeout",
            "endpoint": endpoint,
            "request": request_path,
            "message": f"Upstream timed out forwarding {endpoint}; request at {request_path}",
        },
        status_code=504,
    )


def _record_and_build_response(
    session: CaptureSession,
    index: int,
    endpoint: str,
    request_path: str,
    transcription_index: int | None,
    content: bytes,
    content_type: str,
    status_code: int,
) -> Response:
    """Persist the response, manifest call, and replay its body."""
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
        status_code,
    )

    if stream:
        return StreamingResponse(
            iter_sse_chunks(content),
            status_code=status_code,
            media_type=content_type,
        )
    return Response(
        content=content,
        status_code=status_code,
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
