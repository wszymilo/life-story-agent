"""Canonical request shapes, model-insensitive matching, and readable diffs."""

from __future__ import annotations

import difflib
import hashlib
import json
from typing import Any

from fake_openai.records import FixtureFile, RequestRecord

ENDPOINT_LABELS = {
    "/v1/audio/transcriptions": "transcription",
    "/v1/chat/completions": "chat",
    "/v1/audio/speech": "speech",
}

ENDPOINT_MODEL_KEYS = {
    "/v1/audio/transcriptions": "transcription",
    "/v1/chat/completions": "chat",
    "/v1/audio/speech": "tts",
}

CONTENT_TYPE_BY_EXTENSION = {
    "json": "application/json",
    "sse": "text/event-stream",
    "txt": "text/plain",
    "mp3": "audio/mpeg",
    "wav": "audio/wav",
    "opus": "audio/opus",
    "aac": "audio/aac",
    "flac": "audio/flac",
    "pcm": "audio/pcm",
    "webm": "audio/webm",
    "ogg": "audio/ogg",
    "bin": "application/octet-stream",
}

EXTENSION_BY_CONTENT_TYPE = {value: key for key, value in CONTENT_TYPE_BY_EXTENSION.items()}
EXTENSION_BY_CONTENT_TYPE.update(
    {
        "text/event-stream; charset=utf-8": "sse",
        "application/json; charset=utf-8": "json",
        "text/plain; charset=utf-8": "txt",
        "audio/mp3": "mp3",
        "audio/x-wav": "wav",
    }
)


def endpoint_label(endpoint: str) -> str:
    """Return a short, filename-safe label for an OpenAI endpoint."""
    return ENDPOINT_LABELS.get(endpoint, endpoint.strip("/").replace("/", "-"))


def model_for(models: dict[str, str], endpoint: str) -> str:
    """Return the effective model for an OpenAI endpoint."""
    return models[ENDPOINT_MODEL_KEYS[endpoint]]


def extension_for(content_type: str | None, default: str = "bin") -> str:
    """Map an HTTP content type to the fixture file extension."""
    base = (content_type or "").split(";")[0].strip().lower()
    return EXTENSION_BY_CONTENT_TYPE.get(base, default)


def content_type_for_extension(extension: str) -> str:
    """Map a fixture file extension back to its HTTP content type."""
    return CONTENT_TYPE_BY_EXTENSION.get(extension.lstrip(".").lower(), "application/octet-stream")


def sha256_hex(data: bytes) -> str:
    """Return the lowercase hex SHA-256 digest of raw bytes."""
    return hashlib.sha256(data).hexdigest()


def _strip_model(record: RequestRecord) -> RequestRecord:
    """Return a copy of a request record with the top-level model field removed."""
    if isinstance(record.get("body"), dict):
        body = dict(record["body"])
        body.pop("model", None)
        return {**record, "body": body}
    if isinstance(record.get("fields"), dict):
        fields = dict(record["fields"])
        fields.pop("model", None)
        return {**record, "fields": fields}
    return record


def _canonical_files(files: dict[str, list[FixtureFile]]) -> list[dict[str, str]]:
    parts = [
        {"field": field, "sha256": entry["sha256"]}
        for field, entries in files.items()
        for entry in entries
    ]
    return sorted(parts, key=lambda part: (part["field"], part["sha256"]))


def canonical_request(record: RequestRecord) -> dict[str, Any]:
    """Reduce a request record to the fields replay matches on.

    The top-level ``model`` field is ignored. JSON bodies compare as parsed
    values; multipart requests compare form fields plus each file part's hash.
    """
    record = _strip_model(record)
    if "body" in record:
        return {"kind": "json", "body": record["body"]}
    return {
        "kind": "multipart",
        "fields": record.get("fields", {}),
        "files": _canonical_files(record.get("files", {})),
    }


def canonical_text(record: RequestRecord) -> str:
    """Render a request record as stable, human-readable JSON for diffs."""
    return json.dumps(canonical_request(record), indent=2, sort_keys=True, ensure_ascii=False)


def request_diff(expected: RequestRecord, actual: RequestRecord) -> str | None:
    """Return a unified diff of two request records, or None when they match."""
    expected_text = canonical_text(expected)
    actual_text = canonical_text(actual)
    if expected_text == actual_text:
        return None
    return "\n".join(
        difflib.unified_diff(
            expected_text.splitlines(),
            actual_text.splitlines(),
            fromfile="expected",
            tofile="actual",
            lineterm="",
        )
    )
