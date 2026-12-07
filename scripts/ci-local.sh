#!/usr/bin/env bash
set -euo pipefail

# Local CI Script
# Replicates the backend, frontend, and E2E proxy checks from
# .github/workflows/ci.yml for local validation.
# Run this before pushing to catch issues early.
#
# Usage:
#   ./scripts/ci-local.sh                 # fast pre-push checks
#   ./scripts/ci-local.sh <ticket-number> # also verify the ticket's acceptance criteria

# Colors
RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
BLUE='\033[0;34m'
NC='\033[0m' # No Color

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ACCEPTANCE_TICKET="${1:-}"

# Track failures
AC_FAILED=0
BACKEND_FAILED=0
FRONTEND_FAILED=0
PROXY_FAILED=0

# ---------------------------------------------------------------------------
# Acceptance criteria (optional)
# ---------------------------------------------------------------------------
echo -e "${BLUE}==================================${NC}"
echo -e "${BLUE}  Acceptance Criteria${NC}"
echo -e "${BLUE}==================================${NC}"
echo ""

if [ -n "$ACCEPTANCE_TICKET" ]; then
    if "$SCRIPT_DIR/check-acceptance-criteria.sh" "$ACCEPTANCE_TICKET"; then
        echo -e "${GREEN}  OK: acceptance criteria ticked${NC}"
    else
        echo -e "${RED}  FAIL: acceptance criteria incomplete${NC}"
        AC_FAILED=1
    fi
else
    echo -e "${YELLOW}  No ticket supplied; skipping (run: $0 <ticket-number>)${NC}"
fi

echo ""

# ---------------------------------------------------------------------------
# Backend
# ---------------------------------------------------------------------------
echo -e "${BLUE}==================================${NC}"
echo -e "${BLUE}  Backend CI Checks${NC}"
echo -e "${BLUE}==================================${NC}"
echo ""

cd app

# 1. Sync dependencies
echo -e "${YELLOW}[1/4] Syncing dependencies...${NC}"
if uv sync > /dev/null 2>&1; then
    echo -e "${GREEN}  ✓ Dependencies synced${NC}"
else
    echo -e "${RED}  ✗ Dependency sync failed${NC}"
    BACKEND_FAILED=1
fi

# 2. Lint
echo -e "${YELLOW}[2/4] Running ruff lint...${NC}"
if uv run ruff check .; then
    echo -e "${GREEN}  ✓ Lint passed${NC}"
else
    echo -e "${RED}  ✗ Lint failed${NC}"
    BACKEND_FAILED=1
fi

# 3. Type check
echo -e "${YELLOW}[3/4] Running mypy type check...${NC}"
if uv run mypy main.py --ignore-missing-imports --no-error-summary; then
    echo -e "${GREEN}  ✓ Type check passed${NC}"
else
    echo -e "${RED}  ✗ Type check failed${NC}"
    BACKEND_FAILED=1
fi

# 4. Tests
echo -e "${YELLOW}[4/4] Running pytest...${NC}"
if uv run pytest -q; then
    echo -e "${GREEN}  ✓ Tests passed${NC}"
else
    echo -e "${RED}  ✗ Tests failed${NC}"
    BACKEND_FAILED=1
fi

cd ..

# ---------------------------------------------------------------------------
# Frontend
# ---------------------------------------------------------------------------
echo ""
echo -e "${BLUE}==================================${NC}"
echo -e "${BLUE}  Frontend CI Checks${NC}"
echo -e "${BLUE}==================================${NC}"
echo ""

# 1. Install dependencies
echo -e "${YELLOW}[1/5] Installing npm dependencies...${NC}"
if npm install > /dev/null 2>&1; then
    echo -e "${GREEN}  ✓ Dependencies installed${NC}"
else
    echo -e "${RED}  ✗ Dependency install failed${NC}"
    FRONTEND_FAILED=1
fi

# 2. Lint
echo -e "${YELLOW}[2/5] Running eslint...${NC}"
if npm run lint; then
    echo -e "${GREEN}  ✓ Lint passed${NC}"
else
    echo -e "${RED}  ✗ Lint failed${NC}"
    FRONTEND_FAILED=1
fi

# 3. Type check
echo -e "${YELLOW}[3/5] Running TypeScript type check...${NC}"
if npm run typecheck; then
    echo -e "${GREEN}  ✓ Type check passed${NC}"
else
    echo -e "${RED}  ✗ Type check failed${NC}"
    FRONTEND_FAILED=1
fi

# 4. Tests
echo -e "${YELLOW}[4/5] Running vitest...${NC}"
if npm run test:run; then
    echo -e "${GREEN}  ✓ Tests passed${NC}"
else
    echo -e "${RED}  ✗ Tests failed${NC}"
    FRONTEND_FAILED=1
fi

# 5. Build
echo -e "${YELLOW}[5/5] Running production build...${NC}"
if npm run build > /dev/null 2>&1; then
    echo -e "${GREEN}  ✓ Build succeeded${NC}"
else
    echo -e "${RED}  ✗ Build failed${NC}"
    FRONTEND_FAILED=1
fi

# ---------------------------------------------------------------------------
# E2E fake OpenAI proxy
# ---------------------------------------------------------------------------
echo ""
echo -e "${BLUE}==================================${NC}"
echo -e "${BLUE}  E2E Proxy CI Checks${NC}"
echo -e "${BLUE}==================================${NC}"
echo ""

cd e2e/fake-openai

echo -e "${YELLOW}[1/3] Syncing dependencies...${NC}"
if uv sync > /dev/null 2>&1; then
    echo -e "${GREEN}  ✓ Dependencies synced${NC}"
else
    echo -e "${RED}  ✗ Dependency sync failed${NC}"
    PROXY_FAILED=1
fi

echo -e "${YELLOW}[2/3] Running ruff...${NC}"
if uv run ruff check .; then
    echo -e "${GREEN}  ✓ Lint passed${NC}"
else
    echo -e "${RED}  ✗ Lint failed${NC}"
    PROXY_FAILED=1
fi

echo -e "${YELLOW}[3/3] Running pytest...${NC}"
if uv run pytest -q; then
    echo -e "${GREEN}  ✓ Tests passed${NC}"
else
    echo -e "${RED}  ✗ Tests failed${NC}"
    PROXY_FAILED=1
fi

cd ../..

# ---------------------------------------------------------------------------
# Summary
# ---------------------------------------------------------------------------
echo ""
echo -e "${BLUE}==================================${NC}"
echo -e "${BLUE}  CI Summary${NC}"
echo -e "${BLUE}==================================${NC}"
echo ""

if [ -n "$ACCEPTANCE_TICKET" ]; then
    if [ $AC_FAILED -eq 0 ]; then
        echo -e "${GREEN}Acceptance criteria: PASS${NC}"
    else
        echo -e "${RED}Acceptance criteria: FAIL${NC}"
    fi
fi

if [ $BACKEND_FAILED -eq 0 ]; then
    echo -e "${GREEN}Backend: PASS ✅${NC}"
else
    echo -e "${RED}Backend: FAIL ❌${NC}"
fi

if [ $FRONTEND_FAILED -eq 0 ]; then
    echo -e "${GREEN}Frontend: PASS ✅${NC}"
else
    echo -e "${RED}Frontend: FAIL ❌${NC}"
fi

if [ $PROXY_FAILED -eq 0 ]; then
    echo -e "${GREEN}E2E proxy: PASS ✅${NC}"
else
    echo -e "${RED}E2E proxy: FAIL ❌${NC}"
fi

echo ""

if [ $AC_FAILED -eq 0 ] && [ $BACKEND_FAILED -eq 0 ] \
    && [ $FRONTEND_FAILED -eq 0 ] && [ $PROXY_FAILED -eq 0 ]; then
    echo -e "${GREEN}All checks passed! Ready to push.${NC}"
    exit 0
else
    echo -e "${RED}Some checks failed. Fix issues before pushing.${NC}"
    exit 1
fi
