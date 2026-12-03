"""Static conformance checks that keep docs aligned with ADRs 0001-0009.

The checks read repository Markdown files, so they catch documentation drift
without touching product code. They assert the required claims are present and
that forbidden service-worker, offline-shell, and end-to-end claims stay out.
"""

import re
from pathlib import Path

import pytest

REPO_ROOT = Path(__file__).parents[2]
README = REPO_ROOT / "README.md"
SYSTEM_DESIGN = REPO_ROOT / "docs" / "system-design.md"
GLOSSARY = REPO_ROOT / "GLOSSARY.md"

FORBIDDEN_CLAIMS = [
    (
        "service-worker claim",
        r"serviceWorker|service[-\s]?worker",
    ),
    ("offline shell", r"offline (?:app )?shell"),
    (
        "offline caching",
        r"offline cach(?:e|ing)|cach(?:e|es|ing) .{0,40} for offline|"
        r"works? offline",
    ),
    (
        "end-to-end plaintext overclaim",
        r"never sees? (?:your |the )?plaintext|"
        r"plaintext (?:is )?never (?:seen|leaves|reaches)|"
        r"end-to-end encrypt|zero-knowledge",
    ),
]

REQUIRED_CLAIMS = {
    "manifest-only install": [r"manifest[-\s]only"],
    "next-load updates": [r"updates?", r"next[-\s]load"],
    "at-rest encryption": [r"at[-\s]rest", r"encrypt"],
    "fail-closed with Own-Words": [
        r"fail[-\s]closed",
        r"own[-\s]words",
        r"narrative_ungrounded",
    ],
    "creation-time source ordering": [
        r"created_at",
        r"(?:older|strictly (?:less|earlier))",
    ],
    "write-once Narrative attach": [
        r"/api/events/\{id\}/narrative",
        r"once|write[-\s]once",
    ],
    "generic update rejects Narrative fields": [
        r"generic (?:event )?update",
        r"summary",
        r"status",
        r"source_event_ids|provenance",
        r"does not accept|rejects?|no longer accepts",
    ],
}

README_CLAIMS = ("manifest-only install", "next-load updates", "at-rest encryption")

STALE_CLAIMS = [
    (r"currently writable by the client", "Narrative is write-once now"),
    (r"still returns the last attempt", "refusal replaces the last attempt"),
    (r"is single-pass", "Meta-story now uses Generator-Reviewer"),
    (r"not yet run the generator-reviewer", "Meta-story reviewer shipped"),
    (r"not persisted or read through the api", "provenance round-trips now"),
]

CLAUSE_BOUNDARY = re.compile(r"[.!?;\n]")
NEGATION_PATTERN = re.compile(
    r"\b(?:no|not|never|without|rejects?|rejected|exclude[sd]?|"
    r"out of scope|does not|doesn't|isn't|cannot)\b",
    re.IGNORECASE,
)
NEGATED_SUFFIX_PATTERN = re.compile(
    r"is not (?:supported|implemented|used|present)|"
    r"not supported|out of scope",
    re.IGNORECASE,
)


def read(path: Path) -> str:
    """Return a repository file as UTF-8 text."""
    return path.read_text(encoding="utf-8")


def _clause_prefix(text: str, index: int) -> str:
    """Return text from the previous clause boundary up to index."""
    start = 0
    for match in CLAUSE_BOUNDARY.finditer(text, 0, index):
        start = match.end()
    return text[start:index]


def _clause_suffix(text: str, index: int) -> str:
    """Return text from index up to the next clause boundary."""
    match = CLAUSE_BOUNDARY.search(text, index)
    return text[index : match.start() if match else len(text)]


def find_forbidden_claims(text: str) -> list[str]:
    """Return labels of affirmative forbidden claims found in text.

    A match inside a negated clause (``no service worker``, ``offline caching
    is not supported``) is a disclaimer, not a claim, so it is ignored.
    """
    violations: list[str] = []
    for label, pattern in FORBIDDEN_CLAIMS:
        for match in re.finditer(pattern, text, re.IGNORECASE):
            prefix = _clause_prefix(text, match.start())
            suffix = _clause_suffix(text, match.end())
            if NEGATION_PATTERN.search(prefix):
                continue
            if NEGATED_SUFFIX_PATTERN.search(suffix):
                continue
            violations.append(label)
            break
    return violations


def missing_required_claims(
    text: str, claims: dict[str, list[str]] | None = None
) -> list[str]:
    """Return the required claim labels whose patterns are not all present."""
    required = claims if claims is not None else REQUIRED_CLAIMS
    return [
        name
        for name, patterns in required.items()
        if not all(re.search(pattern, text, re.IGNORECASE) for pattern in patterns)
    ]


def find_stale_claims(text: str) -> list[str]:
    """Return reasons describing stale not-yet-implemented claims in text."""
    return [
        reason
        for pattern, reason in STALE_CLAIMS
        if re.search(pattern, text, re.IGNORECASE)
    ]


def glossary_entry(text: str, term: str) -> str:
    """Return the Markdown definition block for a glossary term, or ''."""
    pattern = re.compile(
        rf"^\*\*{re.escape(term)}\*\*:.*?(?=\n\n|\Z)",
        re.MULTILINE | re.DOTALL,
    )
    match = pattern.search(text)
    return match.group(0) if match else ""


@pytest.mark.parametrize(
    "path", [README, SYSTEM_DESIGN], ids=["README", "system-design"]
)
def test_docs_have_no_forbidden_claims(path: Path) -> None:
    assert find_forbidden_claims(read(path)) == []


def test_required_claims_present_across_docs() -> None:
    combined = read(README) + "\n" + read(SYSTEM_DESIGN)
    assert missing_required_claims(combined) == []


def test_system_design_retains_all_required_claims() -> None:
    assert missing_required_claims(read(SYSTEM_DESIGN)) == []


def test_readme_retains_its_essentials() -> None:
    essentials = {name: REQUIRED_CLAIMS[name] for name in README_CLAIMS}
    assert missing_required_claims(read(README), essentials) == []


def test_system_design_has_no_stale_unimplemented_claims() -> None:
    assert find_stale_claims(read(SYSTEM_DESIGN)) == []


def test_glossary_records_own_words_narrative() -> None:
    entry = glossary_entry(read(GLOSSARY), "Own-Words Narrative")
    assert entry
    assert re.search(r"grounded by construction", entry, re.IGNORECASE)


def test_glossary_broadens_complete() -> None:
    entry = glossary_entry(read(GLOSSARY), "Complete")
    assert re.search(r"own[-\s]words", entry, re.IGNORECASE)
    assert re.search(r"generated", entry, re.IGNORECASE)
    assert re.search(r"eligible for export", entry, re.IGNORECASE)
    assert re.search(r"source", entry, re.IGNORECASE)


def test_glossary_limits_draft_to_captured_stories() -> None:
    entry = glossary_entry(read(GLOSSARY), "Draft")
    assert re.search(r"only captured stories can be draft", entry, re.IGNORECASE)
    assert re.search(r"meta[-\s]story", entry, re.IGNORECASE)


def test_glossary_does_not_treat_dance_flow_as_domain_term() -> None:
    assert re.search(r"dance flow", read(GLOSSARY), re.IGNORECASE) is None


@pytest.mark.parametrize(
    "snippet",
    [
        "The app registers a service worker for faster loads.",
        "The app ships a service worker.",
        "The build bundles service-worker.js.",
        "An offline shell keeps the app usable without a network.",
        "We cache every response for offline use.",
        "The backend never sees plaintext.",
        "End-to-end encryption means the server cannot decrypt anything.",
    ],
)
def test_forbidden_detector_flags_claims(snippet: str) -> None:
    assert find_forbidden_claims(snippet)


@pytest.mark.parametrize(
    "snippet",
    [
        "There is no service worker and no offline cache.",
        "The app does not register a service worker.",
        "We reject a network-only service worker.",
        "The guarantee is at rest, not end-to-end encryption.",
        "Offline caching is not supported.",
    ],
)
def test_forbidden_detector_ignores_disclaimers(snippet: str) -> None:
    assert find_forbidden_claims(snippet) == []


def test_missing_required_claims_flags_absent_concepts() -> None:
    assert missing_required_claims("nothing relevant here") == list(
        REQUIRED_CLAIMS
    )


def test_missing_required_claims_accepts_present_concepts() -> None:
    text = (
        "manifest-only install, updates on next load, at rest encryption, "
        "fail-closed with Own-Words narrative_ungrounded, created_at older, "
        "POST /api/events/{id}/narrative attached once, generic update does "
        "not accept summary status source_event_ids"
    )
    assert missing_required_claims(text) == []


def test_stale_claim_detector_flags_regressions() -> None:
    assert find_stale_claims("the stored field is currently writable by the client")
    assert find_stale_claims("provenance is not persisted or read through the API")
