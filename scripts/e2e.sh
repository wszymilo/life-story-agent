#!/usr/bin/env bash
# Boot the full Life Story Agent E2E stack and run Playwright.
#
# Postgres, the fake OpenAI proxy, the Firebase Auth emulator, and uvicorn are
# owned here. Playwright owns Vite through its webServer setting.
#
# In replay mode this is the deterministic gate. In capture mode the proxy
# forwards to real OpenAI and records the scenario fixtures; the operator drives
# a headed browser. Capture needs a real OPENAI_API_KEY from the environment.
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$REPO_ROOT"

COMPOSE_FILE="deploy/backend/docker-compose.e2e.yml"
COMPOSE_PROJECT="life-story-agent-e2e"
DATABASE_URL="postgresql://app:devpassword@localhost:5432/life_story_agent_e2e"
AUDIO_STORAGE_PATH="/tmp/life-story-agent-e2e-audio"
FIXTURES_ROOT="$REPO_ROOT/e2e/fixtures/openai"
DEFAULT_UPSTREAM_BASE_URL="https://api.openai.com/v1"

DEFAULT_CHAT_MODEL="gpt-4o-mini"
DEFAULT_TTS_MODEL="gpt-4o-mini-tts"
DEFAULT_TRANSCRIPTION_MODEL="whisper-1"

CAPTURE=0
DRY_RUN=0
STACK_ONLY=0
FORCE_REFUSAL=0
POPUP=0
SCENARIO=""
CHAT_MODEL=""
TTS_MODEL=""
TRANSCRIPTION_MODEL=""
PLAYWRIGHT_ARGS=()

usage() {
  cat <<'EOF'
Usage: scripts/e2e.sh [options] [playwright args...]

Starts Postgres, the fake OpenAI proxy, the Firebase Auth emulator, and the
FastAPI backend, then runs Playwright (which starts Vite itself).

Options:
  --capture                     Record OpenAI interactions into scenario fixtures
                                and open a headed browser for the operator
  --scenario <id>               Scenario id to capture (required with --capture)
  --chat-model <id>             Capture chat model (default: gpt-4o-mini)
  --tts-model <id>              Capture TTS model (default: gpt-4o-mini-tts)
  --transcription-model <id>    Capture transcription model (default: whisper-1)
  --force-refusal               Force the grounding reviewer to answer ungrounded,
                                driving the retry loop to a refusal for
                                `captured-refusal` capture (capture mode only)
  --dry-run                     Print the planned capture config and exit
                                (operator/debug only; no stack, no network)
  --stack-only                  Boot the stack and wait until Ctrl+C; do not run Playwright
  --ui                          Run Playwright in UI mode
  --popup                       Run only the non-gating Google popup smoke test
                                (needs network; never part of `npm run e2e`)
  -h, --help                    Show this help
  --                            Everything after this is passed to `playwright test`

Capture reads OPENAI_API_KEY from the environment only. It is never read from a
committed file and never written to fixtures or logs.

Examples:
  npm run e2e                       # run the whole E2E suite in replay mode
  npm run e2e:ui                    # open Playwright UI mode
  npm run e2e:popup                 # non-gating real Google popup smoke test
  ./scripts/e2e.sh specs/smoke.spec.ts
  ./scripts/e2e.sh --stack-only     # keep the stack up for manual poking
  npm run e2e:capture -- --scenario captured-grounded
  npm run e2e:capture -- --scenario captured-grounded --chat-model gpt-4o-mini
  ./scripts/e2e.sh --capture --scenario captured-grounded --dry-run
  ./scripts/e2e.sh --capture --scenario captured-refusal --force-refusal

Prerequisites: Docker, Node 20+, uv, and `npx playwright install chromium`.
EOF
}

require_value() {
  local flag="$1"
  local value="${2:-}"
  if [ "$#" -lt 2 ] || [ -z "$value" ] || [ "${value#--}" != "$value" ]; then
    echo "Missing value for $flag" >&2
    exit 2
  fi
}

validate_scenario() {
  case "$1" in
    '' | .* | *[!A-Za-z0-9._-]*)
      return 1
      ;;
  esac
  return 0
}

validate_model() {
  case "$1" in
    '' | *[!A-Za-z0-9._:/-]*)
      return 1
      ;;
  esac
  return 0
}

while [ "$#" -gt 0 ]; do
  case "$1" in
    -h | --help)
      usage
      exit 0
      ;;
    --capture)
      CAPTURE=1
      shift
      ;;
    --dry-run)
      DRY_RUN=1
      shift
      ;;
    --stack-only)
      STACK_ONLY=1
      shift
      ;;
    --force-refusal)
      FORCE_REFUSAL=1
      shift
      ;;
    --ui)
      PLAYWRIGHT_ARGS+=("--ui")
      shift
      ;;
    --popup)
      POPUP=1
      shift
      ;;
    --scenario)
      require_value "$1" "${2:-}"
      SCENARIO="$2"
      shift 2
      ;;
    --chat-model)
      require_value "$1" "${2:-}"
      CHAT_MODEL="$2"
      shift 2
      ;;
    --tts-model)
      require_value "$1" "${2:-}"
      TTS_MODEL="$2"
      shift 2
      ;;
    --transcription-model)
      require_value "$1" "${2:-}"
      TRANSCRIPTION_MODEL="$2"
      shift 2
      ;;
    --)
      shift
      PLAYWRIGHT_ARGS+=("$@")
      break
      ;;
    -*)
      echo "Unknown option: $1" >&2
      usage >&2
      exit 2
      ;;
    *)
      PLAYWRIGHT_ARGS+=("$1")
      shift
      ;;
  esac
done

EFFECTIVE_CHAT_MODEL="${CHAT_MODEL:-$DEFAULT_CHAT_MODEL}"
EFFECTIVE_TTS_MODEL="${TTS_MODEL:-$DEFAULT_TTS_MODEL}"
EFFECTIVE_TRANSCRIPTION_MODEL="${TRANSCRIPTION_MODEL:-$DEFAULT_TRANSCRIPTION_MODEL}"
UPSTREAM_BASE_URL="${OPENAI_UPSTREAM_BASE_URL:-$DEFAULT_UPSTREAM_BASE_URL}"

if [ "$CAPTURE" -eq 1 ] && [ "$POPUP" -eq 1 ]; then
  echo "--capture and --popup cannot be combined." >&2
  exit 2
fi

if [ "$CAPTURE" -eq 1 ]; then
  if [ -z "$SCENARIO" ]; then
    echo "--capture requires --scenario <id>." >&2
    exit 2
  fi
  if ! validate_scenario "$SCENARIO"; then
    echo "Invalid scenario id: $SCENARIO" >&2
    exit 2
  fi
  for model in "$EFFECTIVE_CHAT_MODEL" "$EFFECTIVE_TTS_MODEL" \
    "$EFFECTIVE_TRANSCRIPTION_MODEL"; do
    if ! validate_model "$model"; then
      echo "Invalid model id: $model" >&2
      exit 2
    fi
  done
fi

MODELS_JSON=$(printf '{"chat":"%s","tts":"%s","transcription":"%s"}' \
  "$EFFECTIVE_CHAT_MODEL" "$EFFECTIVE_TTS_MODEL" "$EFFECTIVE_TRANSCRIPTION_MODEL")
SCENARIO_PAYLOAD=$(printf '{"id":"%s","models":%s' "$SCENARIO" "$MODELS_JSON")
if [ "$FORCE_REFUSAL" -eq 1 ]; then
  SCENARIO_PAYLOAD+=",\"force_refusal\":true"
fi
SCENARIO_PAYLOAD+="}"
SCENARIO_DIR="$FIXTURES_ROOT/$SCENARIO"

if [ "$CAPTURE" -eq 1 ] && [ "$DRY_RUN" -eq 1 ]; then
  echo "Capture dry run (no stack started, no network calls)"
  echo "  Scenario:            $SCENARIO"
  echo "  Chat model:          $EFFECTIVE_CHAT_MODEL"
  echo "  TTS model:           $EFFECTIVE_TTS_MODEL"
  echo "  Transcription model: $EFFECTIVE_TRANSCRIPTION_MODEL"
  if [ "$FORCE_REFUSAL" -eq 1 ]; then
    echo "  Force refusal:       enabled (reviewer answered ungrounded)"
  else
    echo "  Force refusal:       disabled"
  fi
  echo "  Proxy mode:          capture"
  echo "  Upstream:            $UPSTREAM_BASE_URL"
  if [ -n "${OPENAI_API_KEY:-}" ]; then
    echo "  OPENAI_API_KEY:      set (value hidden, required to run)"
  else
    echo "  OPENAI_API_KEY:      not set (required for a real capture, not for --dry-run)"
  fi
  echo "  Fixtures:            $SCENARIO_DIR"
  echo "  Scenario POST:       POST http://localhost:4010/__scenario $SCENARIO_PAYLOAD"
  exit 0
fi

if [ "$CAPTURE" -eq 1 ]; then
  if [ -z "${OPENAI_API_KEY:-}" ]; then
    echo "--capture requires OPENAI_API_KEY in the environment." >&2
    echo "Export it in your shell. Never put it in a committed file." >&2
    exit 1
  fi
  # Inherited by the proxy process. The backend still gets a dummy key.
  export OPENAI_API_KEY
fi

STACK_LOG_DIR="/tmp/life-story-agent-e2e-logs"
if [ "$CAPTURE" -eq 1 ]; then
  STACK_LOG_DIR="$REPO_ROOT/e2e/capture-logs"
fi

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
  if [ "$CAPTURE" -eq 1 ] && [ -n "$SCENARIO" ]; then
    printf '\nCapture finished. Scenario fixtures: %s\n' "$SCENARIO_DIR" >&2
    printf 'Review and sanitize before committing: API keys, emails, names, tokens, ' >&2
    printf 'and any real Storyteller content. Synthetic stories only.\n' >&2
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

PROXY_MODE="replay"
if [ "$CAPTURE" -eq 1 ]; then
  PROXY_MODE="capture"
fi

echo "Starting the fake OpenAI proxy (mode: $PROXY_MODE)..."
start_process "$STACK_LOG_DIR/fake-openai.log" \
  env FAKE_OPENAI_MODE="$PROXY_MODE" FAKE_OPENAI_PORT=4010 \
  OPENAI_UPSTREAM_BASE_URL="$UPSTREAM_BASE_URL" \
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

if [ "$CAPTURE" -eq 1 ]; then
  echo "Selecting capture scenario '$SCENARIO'..."
  echo "  chat=$EFFECTIVE_CHAT_MODEL tts=$EFFECTIVE_TTS_MODEL transcription=$EFFECTIVE_TRANSCRIPTION_MODEL"
  curl -fsS -X POST "http://localhost:4010/__scenario" \
    -H 'content-type: application/json' \
    -d "$SCENARIO_PAYLOAD" >/dev/null
  echo "  Scenario ready. Fixtures: $SCENARIO_DIR"
fi

export VITE_FIREBASE_API_KEY=demo
export VITE_FIREBASE_AUTH_DOMAIN=demo-life-story.firebaseapp.com
export VITE_FIREBASE_PROJECT_ID=demo-life-story
export VITE_FIREBASE_APP_ID=demo
export VITE_AUTH_EMULATOR_HOST=127.0.0.1:9099

if [ "$POPUP" -eq 1 ]; then
  export E2E_POPUP=1
fi

# The replay gate proves it only touches local hosts: the Playwright offline
# guard (E2E_OFFLINE=1) aborts any request to a non-local host. Capture and the
# popup test need real network, so they leave the guard off.
if [ "$CAPTURE" -eq 0 ] && [ "$POPUP" -eq 0 ]; then
  export E2E_OFFLINE=1
fi

if [ "$STACK_ONLY" -eq 1 ]; then
  echo "Stack is up. Backend: http://localhost:8000  Auth: http://127.0.0.1:9099"
  echo "Proxy: http://localhost:4010  Logs: $STACK_LOG_DIR"
  echo "Press Ctrl+C to stop."
  wait
fi

if [ "$CAPTURE" -eq 1 ]; then
  echo "Opening the headed capture browser for the operator..."
  E2E_CAPTURE=1 E2E_CAPTURE_SCENARIO="$SCENARIO" \
    npx playwright test --config e2e/playwright.config.ts --project capture \
    ${PLAYWRIGHT_ARGS[@]+"${PLAYWRIGHT_ARGS[@]}"}
elif [ "$POPUP" -eq 1 ]; then
  echo "Running the non-gating Google popup test (needs network)..."
  npx playwright test --config e2e/playwright.config.ts --project popup \
    ${PLAYWRIGHT_ARGS[@]+"${PLAYWRIGHT_ARGS[@]}"}
else
  echo "Running Playwright..."
  npx playwright test --config e2e/playwright.config.ts \
    ${PLAYWRIGHT_ARGS[@]+"${PLAYWRIGHT_ARGS[@]}"}
fi
