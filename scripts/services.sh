#!/usr/bin/env bash
# Local services for Call Lab: livekit-server (127.0.0.1:7890), whisper-server (:8891), the agent.
#   scripts/services.sh init     write .env.local with a fresh LiveKit key pair (once)
#   scripts/services.sh start    start what is not running
#   scripts/services.sh stop     stop what this script started
#   scripts/services.sh caller   start the eval caller's model: small Gemma on this Mac (:8893)
#   scripts/services.sh status   what is up, plus the LLM server at LLM_URL
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
LOCAL="$ROOT/.local"; LOGS="$LOCAL/logs"; mkdir -p "$LOGS"
WHISPER_MODEL="${WHISPER_MODEL:-$HOME/whisper.cpp/models/ggml-large-v3-turbo.bin}"

up() { curl -s -m 2 -o /dev/null -w '%{http_code}' "$1" 2>/dev/null | grep -qE '^[1-4]'; }

load_env() {
  [ -f "$ROOT/.env.local" ] || { echo "no .env.local: run scripts/services.sh init"; exit 1; }
  set -a; . "$ROOT/.env.local"; set +a
}

case "${1:-status}" in
  init)
    [ -f "$ROOT/.env.local" ] && { echo ".env.local exists, keeping it"; exit 0; }
    key="calllab_$(python3 -c 'import secrets;print(secrets.token_hex(4))')"
    secret="$(python3 -c 'import secrets;print(secrets.token_hex(32))')"
    sed -e "s/^LIVEKIT_API_KEY=.*/LIVEKIT_API_KEY=$key/" -e "s/^LIVEKIT_API_SECRET=.*/LIVEKIT_API_SECRET=$secret/" \
      "$ROOT/.env.example" > "$ROOT/.env.local"
    chmod 600 "$ROOT/.env.local"; echo "wrote .env.local (key $key)";;
  start)
    load_env
    if ! up http://127.0.0.1:7890; then
      printf 'port: 7890\nrtc:\n  tcp_port: 7891\n  udp_port: 7892\n  use_external_ip: false\nkeys:\n  %s: %s\n' \
        "$LIVEKIT_API_KEY" "$LIVEKIT_API_SECRET" > "$LOCAL/livekit.yaml"; chmod 600 "$LOCAL/livekit.yaml"
      nohup livekit-server --config "$LOCAL/livekit.yaml" --bind 127.0.0.1 --node-ip 127.0.0.1 \
        > "$LOGS/livekit.log" 2>&1 < /dev/null & echo $! > "$LOCAL/livekit.pid"; echo "livekit-server started"
    fi
    if ! up http://127.0.0.1:8891/; then
      nohup whisper-server -m "$WHISPER_MODEL" --host 127.0.0.1 --port 8891 \
        --inference-path /v1/audio/transcriptions -l en > "$LOGS/whisper.log" 2>&1 < /dev/null &
      echo $! > "$LOCAL/whisper.pid"; echo "whisper-server started"
    fi
    if ! { [ -f "$LOCAL/agent.pid" ] && kill -0 "$(cat "$LOCAL/agent.pid")" 2>/dev/null; }; then
      (cd "$ROOT/agent" && nohup uv run main.py start > "$LOGS/agent.log" 2>&1 < /dev/null & echo $! > "$LOCAL/agent.pid")
      echo "agent started (log .local/logs/agent.log)"
    fi;;
  caller)
    if ! up http://127.0.0.1:8893/health; then
      nohup llama-server -m "${CALLER_MODEL:-$HOME/models/gemma-4-E4B/gemma-4-E4B-it-Q8_0.gguf}" \
        --host 127.0.0.1 --port 8893 -c 8192 -ngl 99 --jinja > "$LOGS/caller-llm.log" 2>&1 < /dev/null &
      echo $! > "$LOCAL/caller-llm.pid"; echo "caller model starting on :8893 (log .local/logs/caller-llm.log)"
    fi;;
  stop)
    for s in agent whisper livekit caller-llm; do
      if [ -f "$LOCAL/$s.pid" ]; then kill "$(cat "$LOCAL/$s.pid")" 2>/dev/null && echo "stopped $s"; rm -f "$LOCAL/$s.pid"; fi
    done;;
  status)
    up http://127.0.0.1:7890 && echo "livekit-server  up   127.0.0.1:7890" || echo "livekit-server  down"
    up http://127.0.0.1:8891/ && echo "whisper-server  up   127.0.0.1:8891" || echo "whisper-server  down"
    { [ -f "$LOCAL/agent.pid" ] && kill -0 "$(cat "$LOCAL/agent.pid")" 2>/dev/null; } && echo "agent           up   pid $(cat "$LOCAL/agent.pid")" || echo "agent           down"
    up http://127.0.0.1:8893/health && echo "caller model    up   127.0.0.1:8893" || echo "caller model    down (needed for evals: scripts/services.sh caller)"
    llm="${LLM_URL:-$(sed -n 's/^LLM_URL=//p' "$ROOT/.env.local" 2>/dev/null)}"; llm="${llm%/v1}"
    curl -s -m 3 "$llm/health" | grep -q ok && echo "LLM server      up   ${llm#http://}" || echo "LLM server      down at ${llm:-LLM_URL unset} (the agent cannot think)";;
  *) echo "usage: $0 init|start|stop|status"; exit 2;;
esac
