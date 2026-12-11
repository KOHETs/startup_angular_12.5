/**
 * 本体の申込（現地一般 / オンライン / 招待）に関するコマンド。
 * どのコマンドも「検証 → 変更」の順で、検証に落ちたら状態を一切変えない。
 */
import {
  activeBody,
  begin,
  confirmEntry,
  done,
  endEntry,
  entryById,
  freeSeats,
  makeOffer,
  newEntry,
  nextAppNo,
  nextRank,
  note,
  notify,
  overflow,
  phaseOf,
  promote,
  reject,
  releaseHandsOn,
  requireStaff,
  SLOT_LABEL,
  slotClosedReason,
  STATUS_LABEL,
  used,
  waitingQueue,
} from './core';
import { personLabel } from './people';
import { fmt } from './time';
import { ActorId, EntryStatus, EventState, PersonId, Result, SlotId } from './types';

const notOpenMessage = (s: EventState): string =>
  phaseOf(s) === 'before-open' ? `募集開始（${fmt(s.config.openAt)}）前です` : `募集は ${fmt(s.config.closeAt)} に締め切りました`;

export interface ApplyData {
  appNo: string;
  slot: SlotId;
  status: EntryStatus;
  position?: number;
}

/** 現地一般 / オンラインへの申込。先着は「空席あり かつ 待ちなし」で確定、それ以外は待ち。 */
export function applyBody(s: EventState, a: { personId: PersonId; route: 'onsite' | 'online' }): Result<ApplyData> {
  if (phaseOf(s) !== 'open') return reject(s, 'not-open', notOpenMessage(s));
  const slot: SlotId = a.route;
  const closedReason = slotClosedReason(s, slot);
  if (closedReason) return reject(s, 'slot-closed', closedReason);
  const existing = activeBody(s, a.personId);
  if (existing) {
    return reject(
      s,
      'duplicate-application',
      `すでに ${SLOT_LABEL[existing.slot]} に有効な申込（${STATUS_LABEL[existing.status]}・${existing.appNo}）があります。複数ルートの同時申込はできません`,
    );
  }
  const op = begin(s, a.personId, `${SLOT_LABEL[slot]}に申込`, 'registration.ts › applyBody', [a.personId]);
  let status: EntryStatus;
  if (slot === 'onsite' && s.config.onsiteMode === 'lottery' && !s.lottery.published) status = 'lottery';
  else if (freeSeats(s, slot) > 0 && waitingQueue(s, slot).length === 0) status = 'confirmed';
  else status = 'waiting';
  const e = newEntry(s, a.personId, slot, status, {
    appNo: nextAppNo(s),
    rank: status === 'waiting' ? nextRank(s) : 0,
  });
  op.subjects.add(e.appNo!);
  if (status === 'confirmed') {
    confirmEntry(op, e);
    note(op, `${SLOT_LABEL[slot]} 残席 ${freeSeats(s, slot)}/${s.caps[slot]}`);
  } else if (status === 'lottery') {
    notify(op, a.personId, 'lottery-applied', '抽選に応募しました', `申込番号 ${e.appNo}。結果は運営の公開後に通知します`, { key: `lottery-applied:${e.id}` });
    note(op, `${personLabel(a.personId)}を現地一般枠の抽選応募に登録（${e.appNo}）`);
  } else {
    const position = waitingQueue(s, slot).findIndex((x) => x.id === e.id) + 1;
    notify(op, a.personId, 'waiting', `${SLOT_LABEL[slot]}のキャンセル待ちに登録しました`, `申込番号 ${e.appNo}・待ち ${position} 番目`, { key: `waiting:${e.id}` });
    note(op, `${SLOT_LABEL[slot]}は満席のため ${personLabel(a.personId)} を待ち ${position} 番目に登録（${e.appNo}）`);
  }
  return done(op, { appNo: e.appNo!, slot, status });
}

/** 本人によるキャンセル。受付済みは本人から取り消せない（運営が理由付きで取り消す）。 */
export function cancelBody(s: EventState, a: { personId: PersonId; seenRev?: number }): Result<{ freedSlot?: SlotId }> {
  const e = activeBody(s, a.personId);
  if (!e) return reject(s, 'no-application', '有効な申込がありません', { seenRev: a.seenRev, subjects: [a.personId] });
  if (e.checkedInAt !== undefined) {
    return reject(s, 'checked-in', '受付済みのため本人からはキャンセルできません。運営に取り消しを依頼してください', { subjects: [a.personId] });
  }
  const op = begin(s, a.personId, `${SLOT_LABEL[e.slot]}の申込をキャンセル`, 'registration.ts › cancelBody', [a.personId, e.appNo!]);
  const heldSeat = e.status === 'confirmed' || e.status === 'offered';
  note(op, `${personLabel(a.personId)}が${SLOT_LABEL[e.slot]}（${STATUS_LABEL[e.status]}・${e.appNo}）をキャンセル`);
  endEntry(op, e, 'cancelled', '本人キャンセル');
  if (heldSeat) {
    note(op, `${SLOT_LABEL[e.slot]}の席を解放（残席 ${freeSeats(s, e.slot)}/${s.caps[e.slot]}）`);
    promote(op, e.slot);
  }
  if (e.slot === 'onsite' || e.slot === 'staff') releaseHandsOn(op, a.personId, '現地参加のキャンセル');
  return done(op, { freedSlot: heldSeat ? e.slot : undefined });
}

/**
 * 現地 ⇄ オンラインの変更。変更先を確保できる場合だけ実行し、確保できなければ元の申込を一切触らない。
 * 確保条件: 募集中 / 変更先に空席 / 待ち行列が空（待っている人を追い越さない）/ 抽選枠は公開後のみ。
 */
export function switchRoute(s: EventState, a: { personId: PersonId; to: 'onsite' | 'online' }): Result<{ appNo: string }> {
  if (phaseOf(s) !== 'open') return reject(s, 'not-open', notOpenMessage(s));
  const cur = activeBody(s, a.personId);
  if (!cur) return reject(s, 'no-application', '有効な申込がありません');
  if (cur.slot === 'staff') return reject(s, 'not-switchable', '登壇者・スタッフ枠は参加方法を変更できません');
  if (cur.status !== 'confirmed') return reject(s, 'not-confirmed', `確定している申込だけ変更できます（現在: ${STATUS_LABEL[cur.status]}）`);
  if (cur.slot === a.to) return reject(s, 'same-route', `すでに${SLOT_LABEL[a.to]}です`);
  if (cur.checkedInAt !== undefined) return reject(s, 'checked-in', '受付済みのため変更できません');
  const to: SlotId = a.to;
  const closedReason = slotClosedReason(s, to);
  if (closedReason) return reject(s, 'slot-closed', `${closedReason}。元の申込を維持します`);
  if (to === 'onsite' && s.config.onsiteMode === 'lottery' && !s.lottery.published) {
    return reject(s, 'lottery-not-published', '抽選枠への切り替えは抽選結果の公開後に限ります。元の申込を維持します');
  }
  if (freeSeats(s, to) <= 0) return reject(s, 'target-full', `${SLOT_LABEL[to]}に空きがないため変更できません。元の申込を維持します`);
  if (waitingQueue(s, to).length > 0) {
    return reject(s, 'would-overtake', `${SLOT_LABEL[to]}には待っている人がいます。追い越しになるため変更できません。元の申込を維持します`);
  }
  const op = begin(s, a.personId, `${SLOT_LABEL[cur.slot]} → ${SLOT_LABEL[to]} に変更`, 'registration.ts › switchRoute', [a.personId, cur.appNo!]);
  const from = cur.slot;
  const fresh = newEntry(s, a.personId, to, 'confirmed', { appNo: cur.appNo });
  endEntry(op, cur, 'released', `参加方法を${SLOT_LABEL[to]}へ変更`);
  note(op, `${SLOT_LABEL[from]}の席を解放、${SLOT_LABEL[to]}で確定（${fresh.appNo}・申込番号は引き継ぎ）`);
  notify(op, a.personId, 'confirmed', `${SLOT_LABEL[to]}へ変更しました`, `申込番号 ${fresh.appNo}`, { key: `confirmed:${fresh.id}` });
  promote(op, from);
  if (from === 'onsite') releaseHandsOn(op, a.personId, '現地を離れたため');
  return done(op, { appNo: fresh.appNo! });
}

// ---------------------------------------------------------------- 案内への回答

function resolveOffer(s: EventState, personId: PersonId, offerId: string, seenRev?: number) {
  const rec = s.offers[offerId];
  const subjects = [personId, offerId];
  if (!rec || rec.personId !== personId) {
    return reject(s, 'unknown-offer', `案内 ${offerId} はこの申込者宛てには存在しません`, { seenRev, subjects });
  }
  if (rec.status !== 'open') {
    const current = s.entries.find((e) => e.personId === personId && e.slot === rec.slot && e.status === 'offered' && e.offerId);
    const currentHint = current?.offerId ? ` 現在有効な案内は ${current.offerId}（期限 ${fmt(s.offers[current.offerId].expiresAt)}）です。` : '';
    const why: Record<string, string> = {
      accepted: 'すでに承諾済みです',
      declined: 'すでに辞退済みです',
      expired: `${fmt(rec.endedAt ?? rec.expiresAt)} に期限切れになりました`,
      closed: '募集締切により終了しました',
      voided: `無効になりました（${rec.note ?? '状況の変化'}）`,
    };
    return reject(s, `offer-${rec.status}`, `案内 ${offerId} は${why[rec.status]}。${currentHint}`.trim(), { seenRev, subjects });
  }
  const entry = entryById(s, rec.entryId);
  if (!entry || entry.status !== 'offered' || entry.offerId !== offerId) {
    return reject(s, 'offer-stale', `案内 ${offerId} はすでに有効ではありません`, { seenRev, subjects });
  }
  return { rec, entry } as const;
}

/**
 * 案内の承諾。期限ちょうど（now >= expiresAt）は受け付けない。
 * 通知は offerId で案内を指すため、同じ人が新しい案内を受けても古い通知では承諾できない。
 * 減員で定員超過でも、有効な取り置きの承諾は可能（席はすでに確保済みのため）。
 */
export function acceptOffer(s: EventState, a: { personId: PersonId; offerId: string; seenRev?: number }): Result<{ slot: SlotId }> {
  const r = resolveOffer(s, a.personId, a.offerId, a.seenRev);
  if ('ok' in r) return r;
  const { rec, entry } = r;
  if (phaseOf(s) !== 'open') return reject(s, 'closed', '募集は締め切りました。未回答の案内は承諾できません', { seenRev: a.seenRev, subjects: [a.personId, a.offerId] });
  if (s.now >= rec.expiresAt) {
    return reject(s, 'offer-expired', `案内 ${rec.id} の期限（${fmt(rec.expiresAt)}）を過ぎています。期限ちょうどの承諾は受け付けません`, {
      seenRev: a.seenRev,
      subjects: [a.personId, a.offerId],
    });
  }
  const op = begin(s, a.personId, `案内 ${rec.id} を承諾`, 'registration.ts › acceptOffer', [a.personId, rec.id]);
  confirmEntry(op, entry);
  if (entry.slot === 'hx' || entry.slot === 'hy') {
    // 確定できるのは片方だけ: もう一方の待ち・取り置きを解放して次の人へ
    releaseHandsOn(op, a.personId, 'もう一方のハンズオンが確定したため', entry.slot);
  }
  return done(op, { slot: entry.slot });
}

export function declineOffer(s: EventState, a: { personId: PersonId; offerId: string; seenRev?: number }): Result<{ slot: SlotId }> {
  const r = resolveOffer(s, a.personId, a.offerId, a.seenRev);
  if ('ok' in r) return r;
  const { rec, entry } = r;
  if (s.now >= rec.expiresAt) {
    return reject(s, 'offer-expired', `案内 ${rec.id} はすでに期限（${fmt(rec.expiresAt)}）を過ぎています`, { seenRev: a.seenRev, subjects: [a.personId, a.offerId] });
  }
  const op = begin(s, a.personId, `案内 ${rec.id} を辞退`, 'registration.ts › declineOffer', [a.personId, rec.id]);
  endEntry(op, entry, 'declined', '案内を辞退');
  note(op, `${personLabel(a.personId)}が辞退、${SLOT_LABEL[entry.slot]}の取り置きを解放`);
  promote(op, entry.slot);
  return done(op, { slot: entry.slot });
}

// ---------------------------------------------------------------- 招待・定員

/** 登壇者・スタッフ向けの期限付き招待。承諾まで確保枠の席を取り置く。 */
export function inviteStaff(s: EventState, a: { actor: ActorId; personId: PersonId }): Result<{ offerId: string }> {
  const denied = requireStaff(s, a.actor);
  if (denied) return denied;
  if (phaseOf(s) === 'closed') return reject(s, 'closed', '募集締切後は招待できません');
  const closedReason = slotClosedReason(s, 'staff');
  if (closedReason) return reject(s, 'slot-closed', closedReason);
  if (freeSeats(s, 'staff') <= 0) return reject(s, 'no-seat', '登壇者・スタッフ枠に空きがありません');
  const existing = activeBody(s, a.personId);
  if (existing) {
    return reject(s, 'duplicate-application', `${personLabel(a.personId)}は すでに ${SLOT_LABEL[existing.slot]} に有効な申込（${STATUS_LABEL[existing.status]}）があるため招待できません`);
  }
  const op = begin(s, a.actor, `${personLabel(a.personId)}を登壇者・スタッフ枠へ招待`, 'registration.ts › inviteStaff', [a.personId]);
  const e = newEntry(s, a.personId, 'staff', 'waiting', { appNo: nextAppNo(s) });
  op.subjects.add(e.appNo!);
  const offer = makeOffer(op, e, 'invite');
  return done(op, { offerId: offer.id });
}

/** 使われていない確保枠（未確定・未取り置き）を一般枠へ移し、空いた一般席を待ち順に案内する。 */
export function transferStaffToGeneral(s: EventState, a: { actor: ActorId; count: number }): Result<{ moved: number }> {
  const denied = requireStaff(s, a.actor);
  if (denied) return denied;
  const unused = s.caps.staff - used(s, 'staff');
  if (!Number.isInteger(a.count) || a.count < 1) return reject(s, 'invalid', '移す席数は1以上の整数で指定してください');
  if (a.count > unused) return reject(s, 'not-enough-unused', `使われていない確保枠は ${Math.max(0, unused)} 席です（確定・取り置きの席は移せません）`);
  const op = begin(s, a.actor, `登壇者・スタッフ枠の未使用 ${a.count} 席を一般枠へ移管`, 'registration.ts › transferStaffToGeneral');
  s.caps.staff -= a.count;
  s.caps.onsite += a.count;
  note(op, `確保枠 ${s.caps.staff + a.count}→${s.caps.staff}、現地一般枠 ${s.caps.onsite - a.count}→${s.caps.onsite}`);
  promote(op, 'onsite');
  return done(op, { moved: a.count });
}

/** 枠ごとの定員変更。減員で超過しても既存の確定・取り置きは残し、空席ができるまで繰り上げを止める。 */
export function setCapacity(s: EventState, a: { actor: ActorId; slot: SlotId; cap: number }): Result<{ overflow: number }> {
  const denied = requireStaff(s, a.actor);
  if (denied) return denied;
  if (!Number.isInteger(a.cap) || a.cap < 0 || a.cap > 999) return reject(s, 'invalid', '定員は0以上の整数で指定してください');
  if (a.cap === s.caps[a.slot]) return reject(s, 'no-change', '定員は変わっていません');
  const op = begin(s, a.actor, `${SLOT_LABEL[a.slot]}の定員を ${s.caps[a.slot]} → ${a.cap} に変更`, 'registration.ts › setCapacity');
  const before = s.caps[a.slot];
  s.caps[a.slot] = a.cap;
  if (a.cap > before) {
    promote(op, a.slot);
  } else if (overflow(s, a.slot) > 0) {
    note(op, `${SLOT_LABEL[a.slot]}は定員超過 ${overflow(s, a.slot)}（既存の確定・取り置きは維持。空席ができるまで新規確定と繰り上げを停止）`);
  }
  return done(op, { overflow: overflow(s, a.slot) });
}
