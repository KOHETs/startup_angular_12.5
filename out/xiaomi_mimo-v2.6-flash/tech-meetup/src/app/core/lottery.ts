/**
 * 抽選の決定的並び順。
 * 同じ応募者・定員・シードなら必ず同じ結果になるよう、
 * 応募者IDとシードからハッシュ値を計算して並べ替える。
 */
function fnv1a(input: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

export function lotteryOrder(applicants: readonly string[], seed: string): string[] {
  return [...applicants].sort((a, b) => {
    const ha = fnv1a(`${a}|${seed}`);
    const hb = fnv1a(`${b}|${seed}`);
    if (ha !== hb) return ha - hb;
    return a < b ? -1 : a > b ? 1 : 0;
  });
}

export function lotteryInputHash(input: {
  applicants: readonly string[];
  capacity: number;
  seed: string;
}): string {
  const sorted = [...input.applicants].sort();
  return fnv1a(`${sorted.join(',')}#${input.capacity}#${input.seed}`).toString(16);
}

export function previewIdOf(order: readonly string[], capacity: number): { winners: string[]; losers: string[] } {
  const winners = order.slice(0, Math.max(0, capacity));
  const losers = order.slice(Math.max(0, capacity));
  return { winners, losers };
}
