#!/usr/bin/env bash
set -euo pipefail

# Verify that every acceptance criterion on a ticket is ticked.
# Usage: ./scripts/check-acceptance-criteria.sh <issue-number>

usage() {
    cat >&2 <<'EOF'
Usage: scripts/check-acceptance-criteria.sh <issue-number>

Fails if the issue has no acceptance-criteria checkboxes or if any are unticked.
Requires the gh CLI, authenticated for this repository.
EOF
    exit 2
}

if [ "$#" -ne 1 ] || [ "$1" = "-h" ] || [ "$1" = "--help" ]; then
    usage
fi

issue="$1"

if ! [[ "$issue" =~ ^[0-9]+$ ]]; then
    echo "Error: issue number must be numeric, got '$issue'" >&2
    exit 2
fi

if ! command -v gh > /dev/null 2>&1; then
    echo "Error: the gh CLI is required." >&2
    exit 2
fi

if ! title="$(gh issue view "$issue" --json title --jq '.title' 2>/dev/null)"; then
    echo "Error: could not read issue #$issue. Check the number and gh auth." >&2
    exit 2
fi

if ! body="$(gh issue view "$issue" --json body --jq '.body' 2>/dev/null)"; then
    echo "Error: could not read the body of issue #$issue." >&2
    exit 2
fi

unchecked="$(printf '%s\n' "$body" | grep -nE '^[[:space:]]*[-*] \[ \]' || true)"
checked_count="$(printf '%s\n' "$body" | grep -cE '^[[:space:]]*[-*] \[[xX]\]' || true)"
checked_count="${checked_count:-0}"

if [ -z "$unchecked" ] && [ "$checked_count" -eq 0 ]; then
    echo "Ticket #$issue has no acceptance-criteria checkboxes." >&2
    echo "Add acceptance criteria before merging." >&2
    exit 1
fi

if [ -n "$unchecked" ]; then
    echo "Ticket #$issue: $title" >&2
    echo "Unticked acceptance criteria:" >&2
    printf '%s\n' "$unchecked" >&2
    exit 1
fi

echo "Ticket #$issue: $title - all $checked_count acceptance criteria are ticked."
