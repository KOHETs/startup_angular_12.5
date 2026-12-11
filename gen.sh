#!/usr/bin/env bash
# Runs the same one-shot prompt against every model in models.txt, each in a fresh container.
# Usage: read -s OPENROUTER_API_KEY && export OPENROUTER_API_KEY && ./gen.sh
#        PARALLEL=4 ./gen.sh   # how many models run at once (default 4)
set -euo pipefail
cd "$(dirname "$0")"
: "${OPENROUTER_API_KEY:?set OPENROUTER_API_KEY (use a dedicated key with a credit limit)}"

# Default 4: Docker has 8 GB here and an Angular build+test can take 1-2 GB, so more risks OOM kills
# that would fail a model for reasons unrelated to its output.
PARALLEL="${PARALLEL:-4}"
export IMAGE=ai-hinpyo
export TIMEOUT="${TIMEOUT:-120m}"

docker build -q -t "$IMAGE" . >/dev/null

run_one() {
  local m="$1" name dir start status
  name="${m//[\/:]/_}"
  dir="out/$name"
  if [ -d "$dir" ] && [ -n "$(ls -A "$dir")" ]; then
    echo "SKIP (already generated): $m"; return 0
  fi
  mkdir -p "$dir"
  echo "RUN: $m"
  start=$(date +%s)
  if docker run --rm \
      --cap-drop ALL --security-opt no-new-privileges \
      --memory 4g --cpus 2 \
      -e OPENROUTER_API_KEY \
      -v "$PWD/$dir:/work" \
      "$IMAGE" \
      timeout "$TIMEOUT" opencode run -m "openrouter/$m" "$(cat prompt.md)" \
      < /dev/null > "out/$name.log" 2>&1; then
    status=OK
  else
    status=FAILED
  fi
  echo "$status: $m ($(( $(date +%s) - start ))s)" | tee -a out/summary.txt
}
export -f run_one

grep -v '^\s*#' "${MODELS_FILE:-models.txt}" | grep -v '^\s*$' \
  | xargs -P "$PARALLEL" -I{} bash -c 'run_one "$1"' _ {}
