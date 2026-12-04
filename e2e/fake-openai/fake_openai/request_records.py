"""Parse incoming requests into the neutral, persistable record shape."""

from __future__ import annotations

from fastapi import Request

from fake_openai.matching import sha256_hex
from fake_openai.records import FixtureFile, ParsedFile, ParsedRequest, RequestRecord

JSON_CONTENT_TYPE = "application/json"
MULTIPART_CONTENT_TYPE = "multipart/form-data"


async def parse_incoming(request: Request, endpoint: str) -> ParsedRequest:
    """Parse an incoming request into a neutral record with raw file bytes."""
    content_type = request.headers.get("content-type", "")
    if content_type.startswith(MULTIPART_CONTENT_TYPE):
        return await _parse_multipart(request, endpoint)
    return {
        "endpoint": endpoint,
        "content_type": JSON_CONTENT_TYPE,
        "body": await request.json(),
    }


async def _parse_multipart(request: Request, endpoint: str) -> ParsedRequest:
    form = await request.form()
    fields: dict[str, str] = {}
    files: list[ParsedFile] = []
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


def request_record(incoming: ParsedRequest) -> RequestRecord:
    """Convert a parsed request into the persisted/matched request record."""
    if "body" in incoming:
        return {
            "endpoint": incoming["endpoint"],
            "content_type": incoming["content_type"],
            "body": incoming["body"],
        }

    files: dict[str, list[FixtureFile]] = {}
    for part in incoming.get("files", []):
        files.setdefault(part["field"], []).append(
            {
                "filename": part["filename"],
                "content_type": part["content_type"],
                "sha256": sha256_hex(part["data"]),
            }
        )
    return {
        "endpoint": incoming["endpoint"],
        "content_type": incoming["content_type"],
        "fields": incoming.get("fields", {}),
        "files": files,
    }
