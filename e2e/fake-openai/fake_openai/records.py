"""Typed shapes for parsed requests and persisted request records."""

from __future__ import annotations

from typing import Any, NotRequired, TypedDict


class ParsedFile(TypedDict):
    """One uploaded multipart file with its raw bytes in memory."""

    field: str
    filename: str
    content_type: str
    data: bytes


class ParsedRequest(TypedDict):
    """An incoming request parsed into a JSON body or multipart form parts."""

    endpoint: str
    content_type: str
    body: NotRequired[Any]
    fields: NotRequired[dict[str, str]]
    files: NotRequired[list[ParsedFile]]


class FixtureFile(TypedDict):
    """A persisted file part: metadata plus a content hash, never raw bytes."""

    filename: str
    content_type: str
    sha256: str


class RequestRecord(TypedDict):
    """The persisted and matched request shape stored next to a fixture."""

    endpoint: str
    content_type: str
    body: NotRequired[Any]
    fields: NotRequired[dict[str, str]]
    files: NotRequired[dict[str, list[FixtureFile]]]
