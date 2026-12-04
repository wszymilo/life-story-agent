"""Chunking helpers for replayed server-sent event streams."""

from __future__ import annotations

from collections.abc import Iterator


def iter_sse_chunks(data: bytes) -> Iterator[bytes]:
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
