#!/usr/bin/env bash
# Boot the full Life Story Agent E2E stack and run Playwright.
#
# Postgres, the fake OpenAI proxy, the Firebase Auth emulator, and uvicorn are
# owned here. Playwright owns Vite through its webServer setting.
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$REPO_ROOT"

COMPOSE_FILE="deploy/backend/docker-compose.e2e.yml"
COMPOSE_PROJECT="life-story-agent-e2e"
STACK_LOG_DIR="/tmp/life-story-agent-e2e-logs"
DATABASE_URL="postgresql://app:devpassword@localhost:5432/life_story_agent_e2e"
AUDIO_STORAGE_PATH="/tmp/life-story-agent-e2e-audio"

STACK_ONLY=0
PLAYWRIGHT_ARGS=()

usage() {
  cat <<'EOF'
Usage: scripts/e2e.sh [--stack-only] [--help] [playwright args...]

Starts Postgres, the fake OpenAI proxy, the Firebase Auth emulator, and the
FastAPI backend, then runs Playwright (which starts Vite itself).

Options:
  --stack-only   Boot the stack and wait until Ctrl+C; do not run Playwright
  -h, --help     Show this help
  --             Everything after this is passed to `playwright test`

Examples:
  npm run e2e                       # run the whole E2E suite
  npm run e2e:ui                    # open Playwright UI mode
  ./scripts/e2e.sh specs/smoke.spec.ts
  ./scripts/e2e.sh --stack-only     # keep the stack up for manual poking

Prerequisites: Docker, Node 20+, uv, and `npx playwright install chromium`.
EOF
}

for arg in "$@"; do
  case "$arg" in
    -h|--help)
      usage
      exit 0
      ;;
    --stack-only)
      STACK_ONLY=1
      ;;
    *)
      PLAYWRIGHT_ARGS+=("$arg")
      ;;
  esac
done

PIDS=()
STACK_STARTED=0

cleanup() {
  local code=$?
  trap - EXIT INT TERM
  for pid in "${PIDS[@]:-}"; do
    [ -n "$pid" ] || continue
    kill -TERM -- "-$pid" 2>/dev/null || kill -TERM "$pid" 2>/dev/null || true
  done
  wait 2>/dev/null || true
  if [ "$STACK_STARTED" -eq 1 ]; then
    docker compose -f "$COMPOSE_FILE" -p "$COMPOSE_PROJECT" down -v --remove-orphans \
      >/dev/null 2>&1 || true
  fi
  exit "$code"
}
trap cleanup EXIT INT TERM

start_process() {
  local log="$1"
  shift
  if command -v setsid >/dev/null 2>&1; then
    setsid "$@" >"$log" 2>&1 &
  else
    "$@" >"$log" 2>&1 &
  fi
  PIDS+=("$!")
}

wait_for_http() {
  local url="$1" name="$2" log="$3" attempts="${4:-120}"
  for ((i = 1; i <= attempts; i++)); do
    if curl -fsS -o /dev/null "$url" 2>/dev/null; then
      printf '  %s ready\n' "$name"
      return 0
    fi
    sleep 1
  done
  printf 'Timed out waiting for %s at %s\n' "$name" "$url" >&2
  [ -f "$log" ] && tail -20 "$log" >&2
  return 1
}

wait_for_postgres() {
  for ((i = 1; i <= 60; i++)); do
    if docker compose -f "$COMPOSE_FILE" -p "$COMPOSE_PROJECT" exec -T postgres \
      pg_isready -U app -d life_story_agent_e2e >/dev/null 2>&1; then
      return 0
    fi
    sleep 1
  done
  return 1
}

command -v docker >/dev/null 2>&1 || {
  echo "Docker is required for the E2E stack." >&2
  exit 1
}
command -v uv >/dev/null 2>&1 || {
  echo "uv is required for the E2E stack." >&2
  exit 1
}
command -v npx >/dev/null 2>&1 || {
  echo "Node 20+ (npx) is required for the E2E stack." >&2
  exit 1
}
docker info >/dev/null 2>&1 || {
  echo "The Docker daemon is not running. Start Docker and retry." >&2
  exit 1
}

mkdir -p "$STACK_LOG_DIR"
rm -rf "$AUDIO_STORAGE_PATH"

echo "Resetting the E2E database (once per run)..."
docker compose -f "$COMPOSE_FILE" -p "$COMPOSE_PROJECT" down -v --remove-orphans \
  >/dev/null 2>&1 || true
STACK_STARTED=1
docker compose -f "$COMPOSE_FILE" -p "$COMPOSE_PROJECT" up -d
wait_for_postgres || {
  echo "Postgres did not become ready." >&2
  docker compose -f "$COMPOSE_FILE" -p "$COMPOSE_PROJECT" logs postgres >&2 || true
  exit 1
}
echo "  Postgres ready"

echo "Starting the fake OpenAI proxy..."
# Replay is the E2E gate. FAKE_OPENAI_MODE=capture is the seam ticket #128 uses.
start_process "$STACK_LOG_DIR/fake-openai.log" \
  env FAKE_OPENAI_MODE="${FAKE_OPENAI_MODE:-replay}" FAKE_OPENAI_PORT=4010 \
  uv run --project e2e/fake-openai python -m fake_openai

echo "Starting the Firebase Auth emulator..."
start_process "$STACK_LOG_DIR/firebase-auth.log" \
  npx --yes firebase-tools emulators:start --only auth \
  --config "$REPO_ROOT/e2e/firebase.json" --project demo-life-story

echo "Starting the backend..."
start_process "$STACK_LOG_DIR/backend.log" \
  env -C "$REPO_ROOT/app" \
  DATABASE_URL="$DATABASE_URL" \
  AUDIO_STORAGE_PATH="$AUDIO_STORAGE_PATH" \
  OPENAI_API_KEY=dummy \
  OPENAI_BASE_URL=http://localhost:4010/v1 \
  FIREBASE_AUTH_EMULATOR_HOST=127.0.0.1:9099 \
  FIREBASE_PROJECT_ID=demo-life-story \
  FIREBASE_CREDENTIALS= \
  ENVIRONMENT=e2e \
  CORS_ORIGINS=http://localhost:5173 \
  SENTRY_DSN= \
  LANGFUSE_PUBLIC_KEY= \
  LANGFUSE_SECRET_KEY= \
  EVAL_ENABLED=false \
  uv run uvicorn main:app --host 127.0.0.1 --port 8000

wait_for_http "http://localhost:4010/__health" "fake OpenAI proxy" \
  "$STACK_LOG_DIR/fake-openai.log"
wait_for_http "http://127.0.0.1:9099/" "Firebase Auth emulator" \
  "$STACK_LOG_DIR/firebase-auth.log"
wait_for_http "http://localhost:8000/health" "backend" \
  "$STACK_LOG_DIR/backend.log"

export VITE_FIREBASE_API_KEY=demo
export VITE_FIREBASE_AUTH_DOMAIN=demo-life-story.firebaseapp.com
export VITE_FIREBASE_PROJECT_ID=demo-life-story
export VITE_FIREBASE_APP_ID=demo
export VITE_AUTH_EMULATOR_HOST=127.0.0.1:9099

if [ "$STACK_ONLY" -eq 1 ]; then
  echo "Stack is up. Backend: http://localhost:8000  Auth: http://127.0.0.1:9099"
  echo "Proxy: http://localhost:4010  Logs: $STACK_LOG_DIR"
  echo "Press Ctrl+C to stop."
  wait
fi

echo "Running Playwright..."
npx playwright test --config e2e/playwright.config.ts \
  ${PLAYWRIGHT_ARGS[@]+"${PLAYWRIGHT_ARGS[@]}"}
