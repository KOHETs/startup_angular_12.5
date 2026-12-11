// デモ時刻は JST 固定。表示も JST で行う（実行環境のタイムゾーンに依存しない）。
export const MIN = 60_000;
const JST_OFFSET = 9 * 60 * 60_000;

/** 2026-12-11 の JST h:m を epoch ms にする */
export function at(h: number, m: number): number {
  return Date.UTC(2026, 11, 11, h - 9, m);
}

export function fmt(t: number): string {
  const d = new Date(t + JST_OFFSET);
  const hh = String(d.getUTCHours()).padStart(2, '0');
  const mm = String(d.getUTCMinutes()).padStart(2, '0');
  return `${hh}:${mm}`;
}
