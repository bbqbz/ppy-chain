#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
mkdir -p .dev apps/web/public deployments

if [[ -f .env ]]; then
  set -a
  source .env
  set +a
fi

if [[ ! -d node_modules ]]; then
  npm install
fi

kill_tree() {
  local pid="$1"
  pkill -P "$pid" 2>/dev/null || true
  kill "$pid" 2>/dev/null || true
}

if [[ -f .dev/pids ]]; then
  while read -r pid; do
    kill_tree "$pid"
  done < .dev/pids
  rm -f .dev/pids
fi
: > .dev/pids

cleanup() {
  if [[ -f .dev/pids ]]; then
    while read -r pid; do
      kill_tree "$pid"
    done < .dev/pids
  fi
}
trap cleanup EXIT INT TERM

start() {
  local name="$1"
  shift
  "$@" > ".dev/${name}.log" 2>&1 &
  echo $! >> .dev/pids
}

wait_rpc() {
  local url="$1"
  for _ in $(seq 1 50); do
    if curl -sf -X POST -H 'content-type: application/json' \
      --data '{"jsonrpc":"2.0","id":1,"method":"eth_chainId","params":[]}' "$url" >/dev/null; then
      return 0
    fi
    sleep 0.2
  done
  echo "RPC 未就绪: $url" >&2
  exit 1
}

GENESIS=$(($(date +%s) - 172800))
start ppy npx tsx chain/src/index.ts --mode mldsa --port 8545 --chain-id 1888 --block-ms 2000 --genesis-time "$GENESIS"
start bsc npx tsx chain/src/index.ts --mode secp --port 8546 --chain-id 97 --block-ms 2000
wait_rpc http://127.0.0.1:8545
wait_rpc http://127.0.0.1:8546
npx tsx scripts/deploy.ts
rm -f bridge-api/erc20-deploy.json bridge-api/data/mapped-tokens.json bridge-api/data/state.json
node bridge-api/deploy-bsc.mjs > .dev/deploy-bsc.log 2>&1 || true
start relayer npx tsx relayer/src/index.ts
start bridge-api node bridge-api/bridge-api.mjs
start battle env DATA_DIR=.dev/battle-data PORT=8787 HOST=127.0.0.1 VIDEO_X_ACCEL="" VIDEO_POSTER_X_ACCEL="" python3 official-backend/battle-server.py
start web npx vite --config apps/web/vite.config.ts --host 127.0.0.1 --port 5173
echo "PPY 已启动: http://127.0.0.1:5173"
tail -n +1 -F .dev/ppy.log .dev/bsc.log .dev/relayer.log .dev/bridge-api.log .dev/battle.log .dev/web.log
