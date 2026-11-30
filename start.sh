#!/usr/bin/env bash
set -euo pipefail

export PATH="$HOME/.local/bin:/opt/homebrew/bin:/usr/local/bin:$PATH"

PROJECT_DIR="$(cd "$(dirname "$0")" && pwd)"
PORT="${PORT:-3851}"
URL="http://127.0.0.1:${PORT}"

if lsof -iTCP:"${PORT}" -sTCP:LISTEN >/dev/null 2>&1; then
  echo "服务已在运行：${URL}"
  open "${URL}"
  exit 0
fi

mkdir -p "${PROJECT_DIR}/data"
LOG_FILE="${PROJECT_DIR}/data/server.log"

cd "${PROJECT_DIR}"
nohup node src/server.js >"${LOG_FILE}" 2>&1 &
SERVER_PID=$!

for _ in $(seq 1 25); do
  if lsof -iTCP:"${PORT}" -sTCP:LISTEN >/dev/null 2>&1; then
    echo "落地把关 v2.1 已启动（PID ${SERVER_PID}）：${URL}"
    open "${URL}"
    exit 0
  fi
  sleep 0.2
done

echo "启动超时，请查看日志：${LOG_FILE}"
exit 1
