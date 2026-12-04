"""Loading recorded scenarios and tracking the replay cursor."""

from __future__ import annotations

import json
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from fake_openai.matching import content_type_for_extension


class ScenarioNotFoundError(Exception):
    """Raised when a scenario folder or manifest is missing."""


@dataclass
class ReplayCall:
    index: int
    endpoint: str
    request_record: dict[str, Any]
    response_bytes: bytes
    response_content_type: str
    stream: bool
    status_code: int = 200


def load_fixture(scenario_dir: Path) -> tuple[list[ReplayCall], dict[str, Any]]:
    """Load a scenario's calls and manifest from disk.

    Older fixtures without a recorded status replay as 200. Raises
    ``ScenarioNotFoundError`` when the folder or manifest is missing.
    """
    manifest_path = scenario_dir / "manifest.json"
    if not scenario_dir.is_dir() or not manifest_path.is_file():
        raise ScenarioNotFoundError(str(scenario_dir))

    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    calls: list[ReplayCall] = []
    for entry in manifest.get("calls", []):
        endpoint = entry["endpoint"]
        request_path = scenario_dir / entry["request"]
        response_path = scenario_dir / entry["response"]

        request_record = json.loads(request_path.read_text(encoding="utf-8"))
        request_record.setdefault("endpoint", endpoint)

        response_bytes = response_path.read_bytes()
        response_content_type = entry.get("response_content_type") or content_type_for_extension(
            response_path.suffix
        )
        stream = bool(entry.get("stream", response_path.suffix == ".sse"))
        calls.append(
            ReplayCall(
                index=int(entry.get("index", len(calls))),
                endpoint=endpoint,
                request_record=request_record,
                response_bytes=response_bytes,
                response_content_type=response_content_type,
                stream=stream,
                status_code=int(entry.get("status_code", 200)),
            )
        )
    return calls, manifest


@dataclass
class ReplaySession:
    """The active replay scenario and how many calls have been served."""

    scenario_id: str | None = None
    calls: list[ReplayCall] | None = None
    manifest: dict[str, Any] | None = None
    cursor: int = 0

    def select(self, scenario_id: str, calls: list[ReplayCall], manifest: dict[str, Any]) -> None:
        self.scenario_id = scenario_id
        self.calls = calls
        self.manifest = manifest
        self.cursor = 0

    def next_call(self) -> ReplayCall | None:
        if not self.calls or self.cursor >= len(self.calls):
            return None
        return self.calls[self.cursor]

    def advance(self) -> None:
        self.cursor += 1
