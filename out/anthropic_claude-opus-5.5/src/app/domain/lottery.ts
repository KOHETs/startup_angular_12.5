import { DomainError, execute, freeSeats, hhmm, isRecruiting, who } from './core';
import { EventState, LotteryRankItem } from './types';

const FILE = 'src/app/domain/lottery.ts';

/** FNV-1a → mulberry32. Same seed string ⇒ same sequence on every browser. */
function rng(seed: string): () => number {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  let a = h >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export interface LotteryPreview {
  seed: string;
  seats: number;
  applicantIds: string[];
  /** Everything the result depends on. Publishing re-derives it and must get the same string. */
  fingerprint: string;
  ranking: LotteryRankItem[];
}

export function previewLottery(s: EventState, seed: string): LotteryPreview {
  const applicants = s.entries
    .filter((e) => e.slot === 'general' && e.status === 'applied')
    .sort((a, b) => a.id.localeCompare(b.id, 'en', { numeric: true }));
  const seats = freeSeats(s, 'general');
  const order = applicants.slice();
  const rand = rng(seed);
  for (let i = order.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [order[i], order[j]] = [order[j], order[i]];
  }
  const applicantIds = applicants.map((a) => a.id);
  return {
    seed,
    seats,
    applicantIds,
    fingerprint: `seed=${seed}|seats=${seats}|applicants=${applicantIds.join(',')}`,
    ranking: order.map((e, i) => ({ entryId: e.id, personId: e.personId, rank: i + 1, won: i < seats })),
  };
}

function describeDiff(old: LotteryPreview, now: LotteryPreview): string[] {
  const out: string[] = [];
  if (old.seed !== now.seed) out.push(`シード: ${old.seed} → ${now.seed}`);
  if (old.seats !== now.seats) out.push(`当選枠: ${old.seats} → ${now.seats}`);
  const added = now.applicantIds.filter((id) => !old.applicantIds.includes(id));
  const removed = old.applicantIds.filter((id) => !now.applicantIds.includes(id));
  if (added.length) out.push(`応募者が増えた: ${added.join(', ')}`);
  if (removed.length) out.push(`応募者が減った: ${removed.join(', ')}`);
  return out;
}

/**
 * プレビューした内容のまま公開する。公開済みなら同じプレビューでも何もしない（通知の二重送信なし）。
 */
export function publishLottery(state: EventState, staffId: string, preview: LotteryPreview) {
  return execute(state, who(state, staffId), `抽選結果を公開（シード ${preview.seed}）`, `${FILE} › publishLottery`, (tx) => {
    const s = tx.s;
    if (s.generalMode !== 'lottery') throw new DomainError('現地一般枠は先着です');
    if (s.lottery) {
      if (s.lottery.fingerprint === preview.fingerprint) {
        tx.effect('公開済みのため変更なし（通知は再送しない）');
        return `${hhmm(s.lottery.at)} に公開済みです。結果と通知は変わりません`;
      }
      throw new DomainError(`抽選結果は ${hhmm(s.lottery.at)} に公開済みです（シード ${s.lottery.seed}）`);
    }
    const current = previewLottery(s, preview.seed);
    if (current.fingerprint !== preview.fingerprint) {
      throw new DomainError('プレビュー後に応募者・定員・シードが変わったため公開できません。もう一度プレビューしてください', describeDiff(preview, current));
    }
    const open = isRecruiting(s);
    for (const r of current.ranking) {
      const e = s.entries.find((x) => x.id === r.entryId)!;
      e.lotteryRank = r.rank;
      if (r.won) {
        e.status = 'confirmed';
        tx.effect(`現地一般枠: ${who(s, e.personId)}（${e.id}）当選・確定（${r.rank}位）`);
        tx.notify(e.personId, 'lottery', '抽選に当選しました', `現地参加が確定しました（申込番号 ${e.id}）。`);
      } else if (open) {
        e.status = 'waiting';
        e.queueKey = r.rank;
        tx.effect(`現地一般枠: ${who(s, e.personId)}（${e.id}）落選・待ち順位 ${r.rank - current.seats}`);
        tx.notify(e.personId, 'lottery', '抽選結果: 落選（キャンセル待ち）', `抽選順位 ${r.rank} 位（待ち ${r.rank - current.seats} 番目）。空きが出たら順位順に案内します。`);
      } else {
        e.status = 'ended';
        e.note = '募集締切後の公開のため待ちなし';
        tx.effect(`現地一般枠: ${who(s, e.personId)}（${e.id}）落選`);
        tx.notify(e.personId, 'lottery', '抽選結果: 落選', '募集締切後のため、キャンセル待ちはありません。');
      }
    }
    s.lottery = { seed: current.seed, fingerprint: current.fingerprint, at: s.now, ranking: current.ranking };
    return `抽選結果を公開しました（当選 ${current.ranking.filter((r) => r.won).length} 人）`;
  });
}
