#!/usr/bin/env bash
# Lists the newest models from major vendors on OpenRouter (public endpoint, no key needed).
# Usage: ./list-models.sh [N per vendor, default 3]
#        ./list-models.sh check   # show price of each id in models.txt, flag unknown ids
set -euo pipefail
cd "$(dirname "$0")"
MODE="${1:-3}"
IDS=""
[ "$MODE" = check ] && IDS="$(grep -v '^\s*#' models.txt | grep -v '^\s*$' | tr '\n' ' ')"
curl -s https://openrouter.ai/api/v1/models | node -e '
const [mode, ids] = process.argv.slice(1);
const vendors = ["anthropic","openai","google","x-ai","deepseek","qwen","z-ai","moonshotai","mistralai","meta-llama"];
const fmt = m => {
  const date = new Date(m.created * 1000).toISOString().slice(0, 10);
  const inP = (Number(m.pricing.prompt) * 1e6).toFixed(2);
  const outP = (Number(m.pricing.completion) * 1e6).toFixed(2);
  return `${m.id.padEnd(45)} ${date}  in $${inP}/M  out $${outP}/M  ctx ${m.context_length}`;
};
let s = ""; process.stdin.on("data", d => s += d).on("end", () => {
  const all = JSON.parse(s).data;
  if (mode === "check") {
    for (const id of ids.trim().split(/\s+/)) {
      const m = all.find(x => x.id === id);
      console.log(m ? fmt(m) : `${id.padEnd(45)} NOT FOUND on OpenRouter`);
    }
    return;
  }
  const data = all.filter(m => !m.id.endsWith(":free"));
  for (const v of vendors) {
    const ms = data.filter(m => m.id.startsWith(v + "/")).sort((a, b) => b.created - a.created).slice(0, Number(mode));
    if (!ms.length) continue;
    console.log(`\n## ${v}`);
    for (const m of ms) console.log(fmt(m));
  }
});' "$MODE" "$IDS"
