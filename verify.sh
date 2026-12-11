#!/usr/bin/env bash
# Checks each generated app the way the prompt demands: frozen install, build, test.
# Works on a copy inside a fresh container, so the outputs under out/ are never modified.
# Usage: ./verify.sh [dir ...]   (default: every dir under out/)
set -uo pipefail
cd "$(dirname "$0")"
IMAGE=ai-hinpyo
RESULT=out/verify.tsv
mkdir -p out/verify-logs
[ -f "$RESULT" ] || printf 'name\tproject\tinstall\tbuild\ttest\ttests\treadme\n' > "$RESULT"

dirs=("$@")
[ ${#dirs[@]} -eq 0 ] && dirs=(out/*/)

for d in "${dirs[@]}"; do
  d="${d%/}"; name="$(basename "$d")"
  [ "$name" = verify-logs ] && continue
  # Some models put the project one level down (e.g. app/, kaigi-checkin/).
  proj=""
  if [ -f "$d/package.json" ]; then proj="$d"
  else proj="$(find "$d" -mindepth 2 -maxdepth 2 -name package.json -not -path '*/node_modules/*' | head -1 | xargs -r dirname)"; fi
  if [ -z "$proj" ]; then
    printf '%s\t-\tNO_PROJECT\t-\t-\t-\t-\n' "$name" | tee -a "$RESULT"; continue
  fi
  log="out/verify-logs/$name.log"
  docker run --rm -v "$PWD/$proj:/src:ro" "$IMAGE" bash -c '
    mkdir -p /tmp/app && tar -C /src --exclude=node_modules --exclude=.angular --exclude=dist --exclude=.pnpm-store -cf - . | tar -C /tmp/app -xf -
    cd /tmp/app
    s() { echo "@@ $1 $2"; }
    pnpm install --frozen-lockfile && s install OK || { s install FAIL; exit 0; }
    pnpm build && s build OK || s build FAIL
    CI=1 timeout 600 pnpm test < /dev/null && s test OK || s test FAIL
  ' > "$log" 2>&1
  st() { grep -o "^@@ $1 [A-Z]*" "$log" | awk '{print $3}' | tail -1; }
  tests="$(perl -pe 's/\e\[[0-9;]*m//g' "$log" | grep -Eo 'Tests +[0-9]+ (passed|failed).*' | tail -1 | tr -s ' ')"
  readme="$(head -1 "$proj/README.md" 2>/dev/null | cut -c1-40)"
  printf '%s\t%s\t%s\t%s\t%s\t%s\t%s\n' "$name" "${proj#out/}" "$(st install)" "$(st build)" "$(st test)" "${tests:--}" "${readme:--}" | tee -a "$RESULT"
done
