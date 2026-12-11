import { bulkCheckIn, checkIn, markNoShow, restoreNoShow, undoCheckIn, walkIn } from './checkin';
import { Ctx, Rejection, effect, endEntry, newOperation, notify, ok, reject, settle } from './core';
import { SLOT_LABEL, hhmm } from './labels';
import { publishLottery } from './lottery';
import {
  Actor,
  AppState,
  Command,
  CommandBody,
  MIN,
  Offer,
  PARTICIPANT_COMMANDS,
  Result,
  findEntry,
  personTag,
} from './model';
import {
  applyHandson,
  applyMain,
  cancelEntry,
  markRead,
  respondOffer,
  switchParticipation,
} from './registration';
import {
  cancelHandson,
  confirmOnlineOnly,
  invite,
  publishNotice,
  saveNoticeDraft,
  setCapacity,
  setGeneralMode,
  setLotterySeed,
  setSchedule,
  transferReserved,
} from './staff';

const TITLE: Record<Command['type'], string> = {
  applyMain: 'イベント本体へ申込',
  applyHandson: 'ハンズオンへ申込',
  cancelEntry: '申込をキャンセル',
  respondOffer: '案内へ回答',
  switchParticipation: '参加方法を変更',
  markRead: '通知を既読',
  setSchedule: '日程を変更',
  setGeneralMode: '現地一般枠の方式を変更',
  setLotterySeed: '抽選シードを変更',
  publishLottery: '抽選結果を公開',
  setCapacity: '定員を変更',
  invite: '登壇者・スタッフを招待',
  transferReserved: '確保枠を一般枠へ移管',
  cancelHandson: 'ハンズオンを中止',
  saveNoticeDraft: '会場変更の下書きを保存',
  publishNotice: '会場変更を公開',
  confirmOnlineOnly: 'オンラインのみに切り替え',
  checkIn: '受付',
  undoCheckIn: '受付を取消',
  bulkCheckIn: '一括受付',
  markNoShow: '欠席扱い',
  restoreNoShow: '欠席扱いを取消',
  walkIn: '当日受付枠で確定・受付',
  advanceTime: 'デモ時刻を進める',
};

function title(cmd: Command): string {
  switch (cmd.type) {
    case 'applyMain':
    case 'applyHandson':
      return `${SLOT_LABEL[cmd.slot]}へ申込`;
    case 'respondOffer':
      return `案内 ${cmd.offerId} を${cmd.accept ? '承諾' : '辞退'}`;
    case 'switchParticipation':
      return `${SLOT_LABEL[cmd.to]}へ参加方法を変更`;
    case 'cancelEntry':
      return `申込 ${cmd.entryId} をキャンセル`;
    case 'checkIn':
    case 'undoCheckIn':
    case 'restoreNoShow':
      return `${TITLE[cmd.type]}(${cmd.entryId})`;
    case 'cancelHandson':
      return `${SLOT_LABEL[cmd.slot]}を中止`;
    case 'setCapacity':
      return `${SLOT_LABEL[cmd.slot]}の定員を変更`;
    default:
      return TITLE[cmd.type];
  }
}

/** Attaches who is acting. Commands are built as bodies and signed where they are sent. */
export function command(actor: Actor, body: CommandBody): Command {
  return { ...body, actor } as Command;
}

function participantId(actor: Actor): string {
  if (actor.kind !== 'participant') reject('forbidden', 'この操作は参加者本人だけが行えます');
  return actor.id;
}

function run(ctx: Ctx, cmd: Command): Result {
  if (
    cmd.type !== 'advanceTime' &&
    !PARTICIPANT_COMMANDS.includes(cmd.type) &&
    cmd.actor.kind !== 'staff'
  ) {
    reject('forbidden', 'この操作は運営スタッフだけが行えます');
  }
  switch (cmd.type) {
    case 'applyMain':
      return applyMain(ctx, cmd, participantId(cmd.actor));
    case 'applyHandson':
      return applyHandson(ctx, cmd, participantId(cmd.actor));
    case 'cancelEntry':
      return cancelEntry(ctx, cmd, participantId(cmd.actor));
    case 'respondOffer':
      return respondOffer(ctx, cmd, participantId(cmd.actor));
    case 'switchParticipation':
      return switchParticipation(ctx, cmd, participantId(cmd.actor));
    case 'markRead':
      return markRead(ctx, cmd, participantId(cmd.actor));
    case 'setSchedule':
      return setSchedule(ctx, cmd);
    case 'setGeneralMode':
      return setGeneralMode(ctx, cmd);
    case 'setLotterySeed':
      return setLotterySeed(ctx, cmd);
    case 'publishLottery':
      return publishLottery(ctx, cmd.preview);
    case 'setCapacity':
      return setCapacity(ctx, cmd);
    case 'invite':
      return invite(ctx, cmd);
    case 'transferReserved':
      return transferReserved(ctx, cmd);
    case 'cancelHandson':
      return cancelHandson(ctx, cmd);
    case 'saveNoticeDraft':
      return saveNoticeDraft(ctx, cmd);
    case 'publishNotice':
      return publishNotice(ctx, cmd);
    case 'confirmOnlineOnly':
      return confirmOnlineOnly(ctx, cmd);
    case 'checkIn':
      return checkIn(ctx, cmd);
    case 'undoCheckIn':
      return undoCheckIn(ctx, cmd);
    case 'bulkCheckIn':
      return bulkCheckIn(ctx, cmd);
    case 'markNoShow':
      return markNoShow(ctx, cmd);
    case 'restoreNoShow':
      return restoreNoShow(ctx, cmd);
    case 'walkIn':
      return walkIn(ctx, cmd);
    case 'advanceTime':
      return advanceTime(ctx, cmd.minutes);
  }
}

/**
 * The only entry point that changes state.
 *
 * Every command runs against a private copy and is validated against *that* state, not
 * against whatever the caller's screen showed. A rejection throws the copy away, so a
 * command is all-or-nothing (e.g. a failed switch keeps the original registration).
 * The caller's `state` is never mutated.
 */
export function execute(state: AppState, cmd: Command): { state: AppState; result: Result } {
  const draft = structuredClone(state);
  const ctx: Ctx = {
    s: draft,
    actor: cmd.actor,
    op: newOperation(draft, cmd.actor, cmd.type, title(cmd)),
  };
  try {
    const result = run(ctx, cmd);
    settle(ctx);
    // Reading a notification is not worth a history row.
    if (cmd.type !== 'markRead') {
      ctx.op.message = result.message;
      draft.history.push(ctx.op);
    }
    draft.rev += 1;
    return { state: draft, result };
  } catch (err) {
    if (!(err instanceof Rejection)) throw err;
    const rejected = structuredClone(state);
    const op = newOperation(rejected, cmd.actor, cmd.type, title(cmd));
    op.outcome = 'rejected';
    op.message = err.result.message;
    op.effects = (err.result.changes ?? []).map((text) => ({ text }));
    rejected.history.push(op);
    rejected.rev += 1;
    return { state: rejected, result: err.result };
  }
}

// ------------------------------------------------------------------ clock

type ClockEvent = { at: number; kind: 'close' } | { at: number; kind: 'expire'; offer: Offer };

/** Earliest thing the clock has to do at or before `until`. */
function nextClockEvent(s: AppState, until: number): ClockEvent | null {
  let next: ClockEvent | null = null;
  // Checked first and replaced only by a strictly earlier expiry: an offer capped at
  // the deadline ends as "募集締切", not as an expiry that would look re-offerable.
  if (!s.closeProcessed && s.schedule.closeAt <= until) {
    next = { at: s.schedule.closeAt, kind: 'close' };
  }
  for (const offer of s.offers) {
    if (offer.status !== 'pending' || offer.expiresAt > until) continue;
    if (!next || offer.expiresAt < next.at) next = { at: offer.expiresAt, kind: 'expire', offer };
  }
  return next;
}

/**
 * Moves the demo clock by replaying everything that falls inside the jump at its own
 * time. Jumping straight to the target and expiring "whatever is overdue" would stamp
 * every expiry with the target time and could never produce the second offer that only
 * exists because the first one expired ten minutes into a thirty-minute jump.
 */
function advanceTime(ctx: Ctx, minutes: number): Result {
  const s = ctx.s;
  if (!Number.isFinite(minutes) || minutes <= 0) reject('invalid', '進める分数が不正です');
  const from = s.now;
  const target = s.now + minutes * MIN;
  let fired = 0;

  for (let ev = nextClockEvent(s, target); ev; ev = nextClockEvent(s, target)) {
    s.now = Math.max(s.now, ev.at);
    const system: Actor = { kind: 'system' };
    const op = newOperation(
      s,
      system,
      ev.kind === 'close' ? 'closeRegistration' : 'expireOffer',
      '',
    );
    const sub: Ctx = { s, actor: system, op };
    if (ev.kind === 'close') closeRegistration(sub);
    else expireOffer(sub, ev.offer);
    // Offers issued here get their own deadline and are picked up by the next loop
    // turn if that deadline is still inside the jump.
    settle(sub);
    s.history.push(op);
    fired += 1;
  }

  s.now = target;
  ctx.op.at = target;
  effect(ctx, `デモ時刻: ${hhmm(from)} → ${hhmm(target)}(途中で発生した処理 ${fired}件)`);
  return ok(`時刻を${minutes}分進めました(${hhmm(target)})。`);
}

function expireOffer(ctx: Ctx, offer: Offer): void {
  const s = ctx.s;
  const label = SLOT_LABEL[offer.slot];
  ctx.op.title = `案内 ${offer.id} が期限切れ`;
  ctx.op.message = `${personTag(s, offer.personId)} の${label}の案内が ${hhmm(offer.expiresAt)} に期限切れになりました。`;
  const entry = findEntry(s, offer.entryId)!;
  endEntry(ctx, entry, 'expired', 'expired');
  notify(
    ctx,
    offer.personId,
    'expired',
    `${label}の案内は期限切れになりました`,
    offer.kind === 'invite'
      ? `案内 ${offer.id} の席は解放されました。`
      : `案内 ${offer.id} の席は次の方に回りました。もう一度申し込むと最後尾に並びます。`,
  );
}

function closeRegistration(ctx: Ctx): void {
  const s = ctx.s;
  s.closeProcessed = true;
  ctx.op.title = '募集締切';
  ctx.op.message = `${hhmm(s.schedule.closeAt)} に募集を締め切りました。確定者は維持し、待ち・取り置きを終了しました。`;
  effect(ctx, '新規申込・参加方法変更・繰り上げ・未回答の案内への承諾を終了');
  const open = s.entries.filter(
    (e) => e.status === 'applied' || e.status === 'waiting' || e.status === 'offered',
  );
  for (const e of open) {
    endEntry(ctx, e, 'closed');
    notify(
      ctx,
      e.personId,
      'closed',
      `募集締切: ${SLOT_LABEL[e.slot]}の申込は終了しました`,
      `申込 ${e.id} は確定に至らず終了しました。`,
    );
  }
}
