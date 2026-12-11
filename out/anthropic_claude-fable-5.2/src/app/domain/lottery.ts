import { Ctx, confirmEntry, effect, notify, ok, registrationBlock, reject } from './core';
import { AppState, LotteryToken, Result, findEntry, personTag } from './model';
import { seatUsage } from './seats';

// Seeded PRNG (xmur3 hash -> mulberry32). Math.random cannot be replayed, and the
// requirement is "same applicants + capacity + seed => same result".
function seededRandom(seed: string): () => number {
  let h = 1779033703 ^ seed.length;
  for (let i = 0; i < seed.length; i++) {
    h = Math.imul(h ^ seed.charCodeAt(i), 3432918353);
    h = (h << 13) | (h >>> 19);
  }
  let a = h >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Fisher-Yates over the ids in canonical (sorted) order, so input order is irrelevant. */
export function drawOrder(applicantIds: readonly string[], seed: string): string[] {
  const order = [...applicantIds].sort();
  const rnd = seededRandom(seed);
  for (let i = order.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [order[i], order[j]] = [order[j], order[i]];
  }
  return order;
}

export interface LotteryPreview {
  token: LotteryToken;
  /** Entry ids in drawn order: the first `winnerCount` win, the rest wait in this order. */
  order: string[];
}

/** What a publication would be decided from, read from the current state. */
export function lotteryInput(s: AppState): LotteryToken {
  return {
    seed: s.lottery.seed,
    winnerCount: seatUsage(s, 'general').free,
    applicantIds: s.entries
      .filter((e) => e.slot === 'general' && e.status === 'applied')
      .map((e) => e.id)
      .sort(),
  };
}

export function previewLottery(s: AppState): LotteryPreview {
  const token = lotteryInput(s);
  return { token, order: drawOrder(token.applicantIds, token.seed) };
}

export function lotteryBlock(s: AppState): string | null {
  if (s.generalMode !== 'lottery') return '現地一般枠は先着方式です';
  if (s.lottery.published) return '抽選結果は公開済みです';
  return registrationBlock(s);
}

/** Lists how the live lottery input differs from the one a preview was computed from. */
export function lotteryDiff(s: AppState, seen: LotteryToken): string[] {
  const cur = lotteryInput(s);
  const changes: string[] = [];
  const who = (id: string) => {
    const e = findEntry(s, id);
    return e ? `${personTag(s, e.personId)}(${id})` : id;
  };
  if (cur.seed !== seen.seed) changes.push(`シード: 「${seen.seed}」→「${cur.seed}」`);
  if (cur.winnerCount !== seen.winnerCount) {
    changes.push(`当選数(空席): ${seen.winnerCount} → ${cur.winnerCount}`);
  }
  const added = cur.applicantIds.filter((id) => !seen.applicantIds.includes(id));
  const removed = seen.applicantIds.filter((id) => !cur.applicantIds.includes(id));
  if (added.length) changes.push(`応募者に追加: ${added.map(who).join('、')}`);
  if (removed.length) changes.push(`応募者から外れた: ${removed.map(who).join('、')}`);
  return changes;
}

export function publishLottery(ctx: Ctx, preview: LotteryToken): Result {
  const s = ctx.s;
  if (s.lottery.published) {
    // Publishing twice must not draw or notify again.
    return ok('抽選結果はすでに公開済みです(結果・通知は変わりません)。', { noop: true });
  }
  const block = lotteryBlock(s);
  if (block) reject('not-allowed', block);

  const changes = lotteryDiff(s, preview);
  if (changes.length) {
    reject(
      'stale-preview',
      'プレビュー後に抽選の条件が変わりました。最新の内容でプレビューし直してください。',
      changes,
    );
  }

  const order = drawOrder(preview.applicantIds, preview.seed);
  order.forEach((id, i) => {
    const e = findEntry(s, id)!;
    e.lotteryRank = i + 1;
    if (i < preview.winnerCount) {
      confirmEntry(ctx, e, {
        kind: 'lotteryResult',
        title: '抽選結果: 当選(現地一般枠が確定)',
        body: `申込番号 ${e.id}。抽選順位 ${i + 1}。`,
      });
      return;
    }
    // Fresh, increasing seq values in rank order: later cancellations and capacity
    // increases then simply follow the normal queue order, and anyone who applies
    // after publication lands behind every lottery loser.
    s.counters.seq += 1;
    e.seq = s.counters.seq;
    e.status = 'waiting';
    const pos = i - preview.winnerCount + 1;
    effect(
      ctx,
      `現地一般枠: ${personTag(s, e.personId)} は落選 → 待ち${pos}番目`,
      'general',
      e.personId,
    );
    notify(
      ctx,
      e.personId,
      'lotteryResult',
      `抽選結果: 落選(キャンセル待ち${pos}番目)`,
      `申込番号 ${e.id}。抽選順位 ${i + 1}。空きが出たら順位順に案内します。`,
    );
  });
  s.lottery.published = { at: s.now, seed: preview.seed, order, winnerCount: preview.winnerCount };
  return ok(
    `抽選結果を公開しました(当選 ${Math.min(preview.winnerCount, order.length)}、待ち ${Math.max(0, order.length - preview.winnerCount)})。`,
  );
}
