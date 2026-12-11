/**
 * シード付き抽選。
 * 同じ応募者・定員・シードなら常に同じ結果になる。
 */
import { LotteryRow } from './models';

/** FNV-1a (32bit) を hex 文字列化した簡易フィンガープリント */
export function fingerprint(input: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, '0');
}

/** mulberry32: シードから決定論的な乱数列を作る */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function seedToNumber(seed: string): number {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/**
 * 応募者IDを昇順ソートしてからシャッフルする(同順を避けるため)。
 * 先頭 capacity が当選、残りは抽選順位(rank)を持つ落選者。
 */
export function drawLottery(applicantIds: string[], capacity: number, seed: string): LotteryRow[] {
  const sorted = [...applicantIds].sort();
  const rand = mulberry32(seedToNumber(seed));
  const arr = [...sorted];
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr.map((personId, i) => ({
    personId,
    status: i < capacity ? ('winner' as const) : ('loser' as const),
    rank: i + 1,
  }));
}

/** プレビューの鮮度チェックに使う fingerprint の素になる文字列 */
export function lotteryFingerprintSource(applicantIds: string[], capacity: number, seed: string): string {
  return `seed=${seed};cap=${capacity};app=${[...applicantIds].sort().join(',')}`;
}
