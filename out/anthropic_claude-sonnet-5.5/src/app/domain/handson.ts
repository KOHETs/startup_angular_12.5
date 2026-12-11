/** 同時刻の現地ハンズオン X / Y。現地確定者だけが申し込め、確定できるのは片方だけ。 */
import {
  activeBody,
  activeHandsOn,
  begin,
  confirmEntry,
  done,
  endEntry,
  freeSeats,
  isActive,
  newEntry,
  nextRank,
  note,
  notify,
  phaseOf,
  promote,
  reject,
  releaseHandsOn,
  requireStaff,
  SLOT_LABEL,
  slotClosedReason,
  STATUS_LABEL,
  waitingQueue,
} from './core';
import { personLabel } from './people';
import { fmt } from './time';
import { ActorId, EntryStatus, EventState, HandsOnSlot, PersonId, Result } from './types';

export function applyHandsOn(s: EventState, a: { personId: PersonId; slot: HandsOnSlot }): Result<{ status: EntryStatus }> {
  if (phaseOf(s) !== 'open') return reject(s, 'not-open', '募集中のみハンズオンに申し込めます');
  const closedReason = slotClosedReason(s, a.slot);
  if (closedReason) return reject(s, 'slot-closed', closedReason);
  const body = activeBody(s, a.personId);
  if (!body || body.status !== 'confirmed' || (body.slot !== 'onsite' && body.slot !== 'staff')) {
    return reject(s, 'not-onsite-confirmed', 'ハンズオンに申し込めるのは現地の確定者だけです');
  }
  const mine = activeHandsOn(s, a.personId);
  if (mine.some((e) => e.slot === a.slot)) return reject(s, 'duplicate-application', `${SLOT_LABEL[a.slot]}にはすでに申込があります`);
  const confirmedOther = mine.find((e) => e.status === 'confirmed');
  if (confirmedOther) {
    return reject(s, 'already-confirmed-other', `すでに${SLOT_LABEL[confirmedOther.slot]}に確定しているため、同時刻のもう一方には申し込めません`);
  }
  const op = begin(s, a.personId, `${SLOT_LABEL[a.slot]}に申込`, 'handson.ts › applyHandsOn', [a.personId]);
  const immediate = freeSeats(s, a.slot) > 0 && waitingQueue(s, a.slot).length === 0;
  const e = newEntry(s, a.personId, a.slot, 'waiting', { rank: nextRank(s) });
  if (immediate) {
    confirmEntry(op, e);
    // 片方が確定したら、もう片方の待ち・取り置きを解放して次の人へ案内する
    releaseHandsOn(op, a.personId, 'もう一方のハンズオンが確定したため', a.slot);
  } else {
    const position = waitingQueue(s, a.slot).findIndex((x) => x.id === e.id) + 1;
    notify(op, a.personId, 'waiting', `${SLOT_LABEL[a.slot]}のキャンセル待ちに登録しました`, `待ち ${position} 番目`, { key: `waiting:${e.id}` });
    note(op, `${SLOT_LABEL[a.slot]}は満席のため ${personLabel(a.personId)} を待ち ${position} 番目に登録`);
  }
  return done(op, { status: e.status });
}

/** ハンズオンだけのキャンセル。イベント本体の申込は維持する。 */
export function cancelHandsOnEntry(s: EventState, a: { personId: PersonId; slot: HandsOnSlot }): Result<void> {
  const e = s.entries.find((x) => x.personId === a.personId && x.slot === a.slot && isActive(x));
  if (!e) return reject(s, 'no-application', `${SLOT_LABEL[a.slot]}に有効な申込がありません`);
  const op = begin(s, a.personId, `${SLOT_LABEL[a.slot]}のみキャンセル`, 'handson.ts › cancelHandsOnEntry', [a.personId]);
  const held = e.status === 'confirmed' || e.status === 'offered';
  note(op, `${personLabel(a.personId)}が${SLOT_LABEL[a.slot]}（${STATUS_LABEL[e.status]}）をキャンセル。イベント本体の申込は維持`);
  endEntry(op, e, 'cancelled', '本人キャンセル');
  if (held) promote(op, a.slot);
  return done(op, undefined);
}

/** 運営によるハンズオン中止。確定・待ち・回答待ちの人へ通知し、その枠への操作を終了する。 */
export function cancelHandsOnSlot(s: EventState, a: { actor: ActorId; slot: HandsOnSlot; reason: string }): Result<{ notified: PersonId[] }> {
  const denied = requireStaff(s, a.actor);
  if (denied) return denied;
  if (s.handsOnCancelled[a.slot]) return reject(s, 'already-cancelled', `${SLOT_LABEL[a.slot]}はすでに中止済みです`);
  if (!a.reason.trim()) return reject(s, 'reason-required', '中止の理由を入力してください');
  const op = begin(s, a.actor, `${SLOT_LABEL[a.slot]}を中止（${a.reason.trim()}）`, 'handson.ts › cancelHandsOnSlot');
  const targets = s.entries.filter((e) => e.slot === a.slot && isActive(e));
  const notified: PersonId[] = [];
  for (const e of targets) {
    const was = e.status;
    endEntry(op, e, 'released', `${SLOT_LABEL[a.slot]}中止`);
    notify(op, e.personId, 'handson-cancelled', `${SLOT_LABEL[a.slot]}は中止になりました`, `理由: ${a.reason.trim()}。イベント本体の申込は維持されます`, {
      key: `handson-cancelled:${a.slot}:${e.personId}`,
    });
    notified.push(e.personId);
    note(op, `${personLabel(e.personId)}（${STATUS_LABEL[was]}）へ通知し申込を終了`, e.personId);
  }
  s.handsOnCancelled[a.slot] = { at: s.now, by: a.actor, reason: a.reason.trim() };
  note(op, `${SLOT_LABEL[a.slot]}への新規申込・案内・承諾を終了（${fmt(s.now)}）`);
  return done(op, { notified });
}
