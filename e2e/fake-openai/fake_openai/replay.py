"""Serve recorded calls back with their original status and content type."""

from __future__ import annotations

from fastapi.responses import JSONResponse, Response, StreamingResponse

from fake_openai.matching import canonical_text, request_diff
from fake_openai.records import ParsedRequest
from fake_openai.request_records import request_record
from fake_openai.scenarios import ReplaySession
from fake_openai.streaming import iter_sse_chunks


def replay_response(session: ReplaySession, incoming: ParsedRequest) -> Response:
    """Match the next expected call and replay it, or return a loud 4xx/5xx."""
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
                "actual": canonical_text(request_record(incoming)),
            },
            status_code=409,
        )

    actual = request_record(incoming)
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
            iter_sse_chunks(expected.response_bytes),
            status_code=expected.status_code,
            media_type=expected.response_content_type or "text/event-stream",
        )
    return Response(
        content=expected.response_bytes,
        status_code=expected.status_code,
        media_type=expected.response_content_type,
    )
