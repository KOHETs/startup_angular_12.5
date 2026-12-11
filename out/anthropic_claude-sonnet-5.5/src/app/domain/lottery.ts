/**
 * 現地一般枠の抽選。
 * 結果は (応募者の集合, 定員, シード) だけで決まる。応募順や操作順には依存しない。
 * プレビューにはその3つから作った fingerprint が付き、公開時に現在値と一致しなければ拒否する。
 */
import { activeBody, begin, done, freeSeats, nextRank, note, notify, phaseOf, reject, requireStaff, waitingQueue } from './core';
import { personLabel } from './people';
import { seededShuffle } from './rng';
import { ActorId, EventState, PersonId, Result } from './types';

export interface LotteryComputation {
  fingerprint: string;
  applicants: PersonId[];
  capacity: number;
  seed: string;
  /** 抽選順位（先頭から定員までが当選、以降が待ち順） */
  order: PersonId[];
  winners: PersonId[];
  waitlist: PersonId[];
}

export function computeLottery(s: EventState): LotteryComputation {
  const applicants = s.entries
    .filter((e) => e.slot === 'onsite' && e.status === 'lottery')
    .map((e) => e.personId)
    .sort();
  const capacity = Math.max(0, freeSeats(s, 'onsite'));
  const seed = s.config.seed;
  const order = seededShuffle(applicants, seed);
  return {
    fingerprint: `L1|${seed}|${capacity}|${applicants.join('')}`,
    applicants,
    capacity,
    seed,
    order,
    winners: order.slice(0, capacity),
    waitlist: order.slice(capacity),
  };
}

/** 古い fingerprint と現在値を比べ、何が変わったかを文章にする。 */
export function describeLotteryDiff(oldFingerprint: string | undefined, cur: LotteryComputation): string[] {
  if (!oldFingerprint) return ['プレビューがありません'];
  const [, seed, cap, apps = ''] = oldFingerprint.split('|');
  const out: string[] = [];
  if (seed !== cur.seed) out.push(`シード ${seed} → ${cur.seed}`);
  if (Number(cap) !== cur.capacity) out.push(`定員 ${cap} → ${cur.capacity}`);
  const before = apps.split('').filter(Boolean);
  const added = cur.applicants.filter((x) => !before.includes(x));
  const removed = before.filter((x) => !cur.applicants.includes(x as PersonId));
  if (added.length) out.push(`応募者が増えた: ${added.join(',')}`);
  if (removed.length) out.push(`応募者が減った: ${removed.join(',')}`);
  return out;
}

export function setSeed(s: EventState, a: { actor: ActorId; seed: string }): Result<void> {
  const denied = requireStaff(s, a.actor);
  if (denied) return denied;
  if (s.lottery.published) return reject(s, 'published', '抽選結果の公開後はシードを変更できません');
  const seed = a.seed.trim();
  if (!seed) return reject(s, 'invalid', 'シードを入力してください');
  if (seed === s.config.seed) return reject(s, 'no-change', 'シードは変わっていません');
  const op = begin(s, a.actor, `抽選シードを ${s.config.seed} → ${seed} に変更`, 'lottery.ts › setSeed');
  s.config.seed = seed;
  note(op, '既存のプレビューは無効（公開前にプレビューを作り直す必要あり）');
  return done(op, undefined);
}

/** 募集開始前にだけ、現地一般枠を先着か抽選かに設定できる。 */
export function setOnsiteMode(s: EventState, a: { actor: ActorId; mode: 'fcfs' | 'lottery' }): Result<void> {
  const denied = requireStaff(s, a.actor);
  if (denied) return denied;
  if (phaseOf(s) !== 'before-open') return reject(s, 'already-open', '現地一般枠の方式は募集開始前にしか変更できません');
  if (a.mode === s.config.onsiteMode) return reject(s, 'no-change', '方式は変わっていません');
  const op = begin(s, a.actor, `現地一般枠を${a.mode === 'lottery' ? '抽選' : '先着'}に設定`, 'lottery.ts › setOnsiteMode');
  s.config.onsiteMode = a.mode;
  return done(op, undefined);
}

export function generateLotteryPreview(s: EventState, a: { actor: ActorId }): Result<LotteryComputation> {
  const denied = requireStaff(s, a.actor);
  if (denied) return denied;
  if (s.config.onsiteMode !== 'lottery') return reject(s, 'not-lottery', '現地一般枠は先着方式です');
  if (s.lottery.published) return reject(s, 'published', '抽選結果は公開済みです');
  const cur = computeLottery(s);
  const op = begin(s, a.actor, '抽選プレビューを作成', 'lottery.ts › generateLotteryPreview');
  s.lottery.preview = { fingerprint: cur.fingerprint, generatedAt: s.now, order: cur.order };
  note(op, `応募 ${cur.applicants.length} 名・定員 ${cur.capacity}・シード ${cur.seed} → 当選 ${cur.winners.join(',') || 'なし'} / 待ち ${cur.waitlist.join(',') || 'なし'}`);
  return done(op, cur);
}

/**
 * 抽選結果の公開。
 *  - すでに公開済みなら何もせず成功を返す（結果も通知も増えない）
 *  - 画面が見せたプレビュー(fingerprint)が現在の応募者・定員・シードと違えば拒否
 *  - 落選者は抽選順位のまま待ち順(rank)になる。以後のキャンセル・増枠でもこの順位で繰り上がる
 */
export function publishLottery(s: EventState, a: { actor: ActorId; fingerprint?: string }): Result<{ alreadyPublished: boolean }> {
  const denied = requireStaff(s, a.actor);
  if (denied) return denied;
  if (s.config.onsiteMode !== 'lottery') return reject(s, 'not-lottery', '現地一般枠は先着方式です');
  if (s.lottery.published) return { ok: true, data: { alreadyPublished: true }, rev: s.rev };
  if (phaseOf(s) !== 'open') return reject(s, 'not-open', '募集中のみ公開できます');
  const cur = computeLottery(s);
  const stored = s.lottery.preview;
  if (!stored) return reject(s, 'no-preview', '先にプレビューを作成してください');
  const shown = a.fingerprint ?? stored.fingerprint;
  if (shown !== cur.fingerprint || stored.fingerprint !== cur.fingerprint) {
    return reject(s, 'stale-preview', 'プレビュー後に応募者・定員・シードが変わったため公開できません。プレビューを作り直してください', {
      data: { changes: describeLotteryDiff(shown !== cur.fingerprint ? shown : stored.fingerprint, cur) },
    });
  }
  const op = begin(s, a.actor, '抽選結果を公開', 'lottery.ts › publishLottery');
  cur.order.forEach((personId, i) => {
    const e = activeBody(s, personId)!;
    if (i < cur.capacity) {
      e.status = 'confirmed';
      notify(op, personId, 'lottery-won', '抽選に当選しました', `現地一般枠に確定（${e.appNo}）`, { key: `lottery:${personId}` });
    } else {
      e.status = 'waiting';
      e.rank = nextRank(s);
      notify(op, personId, 'lottery-waiting', '抽選結果: キャンセル待ちです', `抽選順位 ${i + 1 - cur.capacity} 番目の待ちです（${e.appNo}）`, {
        key: `lottery:${personId}`,
      });
    }
  });
  s.lottery.published = true;
  s.lottery.publishedAt = s.now;
  note(op, `当選 ${cur.winners.map(personLabel).join('、') || 'なし'}`);
  note(op, `待ち（抽選順位順）${waitingQueue(s, 'onsite').map((e) => e.personId).join(' → ') || 'なし'}`);
  return done(op, { alreadyPublished: false });
}
