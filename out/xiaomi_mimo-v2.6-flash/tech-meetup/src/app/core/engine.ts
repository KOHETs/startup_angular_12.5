import {
  Admission,
  AdmissionState,
  AppState,
  CONFIRMED_STATES,
  HOLD_STATES,
  HistoryEntry,
  NotificationType,
  Offer,
  OfferStatus,
  Person,
  Settings,
  Slot,
  SlotId,
  STATE_LABELS,
  VenuePreview,
  fmtAppNo,
  fmtTime,
  isActiveState,
} from './model';
import { lotteryInputHash, lotteryOrder, previewIdOf } from './lottery';

export type ActionResult =
  | { ok: true; message: string; id?: string }
  | { ok: false; reason: string; details: string[] };

export interface ActionOpts {
  /** 操作パネルを開いた時点の状態バージョン。異なる場合は古い画面として拒否する。 */
  expectedVersion?: number;
}

export const ok = (message: string, id?: string): ActionResult =>
  id === undefined ? { ok: true, message } : { ok: true, message, id };

export const fail = (reason: string, details: string[] = []): ActionResult => ({
  ok: false,
  reason,
  details,
});

const EVENT_BODY_SLOTS: SlotId[] = ['onsite', 'online', 'speaker', 'dayof'];
const ONSITE_LIKE_SLOTS: SlotId[] = ['onsite', 'speaker', 'dayof'];
const HANDSON_SLOTS: SlotId[] = ['handson-x', 'handson-y'];

// ---------------------------------------------------------------------------
// 基本ヘルパ
// ---------------------------------------------------------------------------

export function getSlot(state: AppState, id: SlotId): Slot {
  const slot = state.slots.find((s) => s.id === id);
  if (!slot) throw new Error(`unknown slot: ${id}`);
  return slot;
}

export function getPerson(state: AppState, id: string): Person {
  const person = state.persons.find((p) => p.id === id);
  if (!person) throw new Error(`unknown person: ${id}`);
  return person;
}

export function personName(state: AppState, id: string): string {
  return state.persons.find((p) => p.id === id)?.name ?? id;
}

export function slotLabel(state: AppState, id: SlotId): string {
  return getSlot(state, id).label;
}

function nextId(state: AppState, key: keyof AppState['counters']): string {
  state.counters[key] += 1;
  return `${key}-${state.counters[key]}`;
}

function nextAdmissionSeq(state: AppState, slotId: SlotId): number {
  const inSlot = state.admissions.filter((a) => a.slotId === slotId);
  return inSlot.length === 0 ? 1 : Math.max(...inSlot.map((a) => a.seq)) + 1;
}

export function log(
  state: AppState,
  actorId: string,
  opId: string,
  text: string,
  meta: { slotId?: SlotId; personId?: string } = {},
): void {
  const entry: HistoryEntry = {
    id: nextId(state, 'history'),
    opId,
    ver: state.version,
    at: state.now,
    actorId,
    text,
    slotId: meta.slotId ?? null,
    personId: meta.personId ?? null,
  };
  state.history.push(entry);
}

export function notify(
  state: AppState,
  personId: string,
  type: NotificationType,
  title: string,
  body: string,
  dedupeKey: string | null = null,
): void {
  if (dedupeKey && state.notifications.some((n) => n.personId === personId && n.dedupeKey === dedupeKey)) {
    return;
  }
  state.notifications.push({
    id: nextId(state, 'notif'),
    personId,
    type,
    title,
    body,
    at: state.now,
    read: false,
    responded: false,
    dedupeKey,
  });
}

export function changesSince(state: AppState, version: number): string[] {
  return state.history
    .filter((h) => h.ver > version)
    .slice(-8)
    .map((h) => `[v${h.ver}] ${h.text}`)
    .reverse();
}

function checkVersion(state: AppState, opts?: ActionOpts): ActionResult | null {
  if (opts?.expectedVersion === undefined || opts.expectedVersion === state.version) return null;
  return fail(
    `操作を確定する前に状態が変わりました（パネル開幕時 v${opts.expectedVersion} / 最新 v${state.version}）`,
    changesSince(state, opts.expectedVersion),
  );
}

export function admissionsIn(state: AppState, slotId: SlotId): Admission[] {
  return state.admissions.filter((a) => a.slotId === slotId);
}

export function activeAdmissionsOf(state: AppState, personId: string): Admission[] {
  return state.admissions.filter((a) => a.personId === personId && isActiveState(a.state));
}

/** 現地・オンライン・招待・当日枠をまたぐ「イベント本体の有効な申込」は1件だけ。 */
export function activeEventAdmission(state: AppState, personId: string): Admission | null {
  return (
    state.admissions.find(
      (a) => a.personId === personId && EVENT_BODY_SLOTS.includes(a.slotId) && isActiveState(a.state),
    ) ?? null
  );
}

export function activeHandsonAdmissions(state: AppState, personId: string): Admission[] {
  return state.admissions.filter(
    (a) => a.personId === personId && HANDSON_SLOTS.includes(a.slotId) && isActiveState(a.state),
  );
}

export interface SlotCounts {
  capacity: number;
  confirmed: number;
  holds: number;
  waiting: number;
  applied: number;
  free: number;
  over: number;
}

export function slotCounts(state: AppState, slotId: SlotId): SlotCounts {
  const slot = getSlot(state, slotId);
  const list = admissionsIn(state, slotId);
  const confirmed = list.filter((a) => CONFIRMED_STATES.includes(a.state)).length;
  const holds = list.filter((a) => HOLD_STATES.includes(a.state)).length;
  const waiting = list.filter((a) => a.state === 'waiting').length;
  const applied = list.filter((a) => a.state === 'applied').length;
  const free = slot.capacity - confirmed - holds;
  return {
    capacity: slot.capacity,
    confirmed,
    holds,
    waiting,
    applied,
    free,
    over: Math.max(0, confirmed + holds - slot.capacity),
  };
}

/** 繰り上げ順。抽選公開済みなら抽選順位、そうでなければ申込順。 */
export function waitingList(state: AppState, slotId: SlotId): Admission[] {
  return admissionsIn(state, slotId)
    .filter((a) => a.state === 'waiting')
    .sort((a, b) => {
      const ra = a.lotteryRank ?? Number.MAX_SAFE_INTEGER;
      const rb = b.lotteryRank ?? Number.MAX_SAFE_INTEGER;
      if (ra !== rb) return ra - rb;
      return a.seq - b.seq;
    });
}

export function applicantList(state: AppState, slotId: SlotId): Admission[] {
  return admissionsIn(state, slotId)
    .filter((a) => a.state === 'applied')
    .sort((a, b) => a.seq - b.seq);
}

function closeOfferOf(state: AppState, admission: Admission, status: OfferStatus): void {
  if (!admission.offerId) return;
  const offer = state.offers.find((o) => o.id === admission.offerId);
  if (offer && offer.status === 'pending') offer.status = status;
  admission.offerId = null;
}

function createAdmission(
  state: AppState,
  personId: string,
  slotId: SlotId,
  withAppNo: boolean,
  state0: AdmissionState,
): Admission {
  const admission: Admission = {
    id: nextId(state, 'admission'),
    personId,
    slotId,
    appNo: withAppNo ? ++state.counters.appNo : null,
    state: state0,
    seq: nextAdmissionSeq(state, slotId),
    lotteryRank: null,
    offerId: null,
    createdAt: state.now,
    checkedInAt: null,
    reason: null,
  };
  state.admissions.push(admission);
  return admission;
}

// ---------------------------------------------------------------------------
// 案内（取り置き）と繰り上げ
// ---------------------------------------------------------------------------

function issueOffer(state: AppState, admission: Admission, actorId: string, opId: string): Offer {
  const slot = getSlot(state, admission.slotId);
  const deadline = Math.min(state.now + 10, state.settings.recruitmentEnd);
  const offer: Offer = {
    id: nextId(state, 'offer'),
    personId: admission.personId,
    slotId: admission.slotId,
    admissionId: admission.id,
    kind: 'waitlist',
    createdAt: state.now,
    deadline,
    status: 'pending',
  };
  state.offers.push(offer);
  admission.state = 'offered';
  admission.offerId = offer.id;
  const name = personName(state, admission.personId);
  log(state, actorId, opId, `${name}に${slot.label}の繰り上げ案内（回答期限 ${fmtTime(deadline)}）`, {
    slotId: slot.id,
    personId: admission.personId,
  });
  notify(
    state,
    admission.personId,
    'promoted',
    `${slot.label}から繰り上げ案内があります`,
    `空席が生じました。${fmtTime(deadline)} までに回答してください（期限ちょうどの回答は受け付けません）。`,
    `offer:${offer.id}`,
  );
  return offer;
}

/**
 * 空席があれば待ち先頭へ案内を出す（1案内=1席の取り置き）。
 * 満席・超過・締切・抽選公開前・中止済みの枠では行わない。
 */
export function promote(state: AppState, slotId: SlotId, actorId: string, opId: string): void {
  const slot = getSlot(state, slotId);
  if (slot.closed || slot.cancelled) return;
  if (state.now >= state.settings.recruitmentEnd) return;
  if (slot.mode === 'lottery' && !slot.lotteryPublished) return;
  if (slot.kind === 'dayof') return; // 募集時の待ち列は再開しない
  let guard = 0;
  while (guard++ < 50) {
    const counts = slotCounts(state, slotId);
    if (counts.free <= 0) break;
    const next = waitingList(state, slotId)[0];
    if (!next) break;
    if (slot.kind === 'handson') {
      const event = activeEventAdmission(state, next.personId);
      const onsiteOk =
        event !== null && CONFIRMED_STATES.includes(event.state) && ONSITE_LIKE_SLOTS.includes(event.slotId);
      if (!onsiteOk) {
        closeOfferOf(state, next, 'cancelled');
        next.state = 'released';
        next.reason = '現地確定の要件を満たさないため解放';
        log(state, actorId, opId, `${personName(state, next.personId)}の${slot.label}待ちを解放（現地確定なし）`, {
          slotId,
          personId: next.personId,
        });
        continue;
      }
    }
    issueOffer(state, next, actorId, opId);
  }
}

function expireOffer(state: AppState, offer: Offer, actorId: string, opId: string): void {
  if (offer.status !== 'pending') return;
  offer.status = 'expired';
  const admission = state.admissions.find((a) => a.id === offer.admissionId);
  const name = personName(state, offer.personId);
  if (admission && admission.offerId === offer.id && HOLD_STATES.includes(admission.state)) {
    admission.state = 'expired';
    admission.offerId = null;
    admission.reason = '案内の期限切れ';
    log(state, actorId, opId, `${name}の案内が期限切れ（期限 ${fmtTime(offer.deadline)}）`, {
      slotId: offer.slotId,
      personId: offer.personId,
    });
    notify(
      state,
      offer.personId,
      'expired',
      '回答期限が過ぎました',
      `${slotLabel(state, offer.slotId)}への案内は期限切れになりました。`,
      `expired:${offer.id}`,
    );
  }
  promote(state, offer.slotId, actorId, opId);
}

function releaseHandsonOf(state: AppState, personId: string, actorId: string, opId: string, reason: string): void {
  for (const admission of activeHandsonAdmissions(state, personId)) {
    closeOfferOf(state, admission, 'cancelled');
    admission.state = 'released';
    admission.reason = reason;
    log(state, actorId, opId, `${personName(state, personId)}の${slotLabel(state, admission.slotId)}を解放（${reason}）`, {
      slotId: admission.slotId,
      personId,
    });
    promote(state, admission.slotId, actorId, opId);
  }
}

// ---------------------------------------------------------------------------
// 参加者アクション
// ---------------------------------------------------------------------------

export function applyToSlot(
  state: AppState,
  actorId: string,
  personId: string,
  slotId: SlotId,
): ActionResult {
  const opId = nextId(state, 'op');
  const slot = getSlot(state, slotId);
  if (slot.kind !== 'event') return fail('この枠には申込できません');
  if (slot.closed) {
    return fail(`${slot.label}は受付を停止しています${slot.closedReason ? `（${slot.closedReason}）` : ''}`);
  }
  if (activeEventAdmission(state, personId)) {
    return fail('現地・オンライン・招待のいずれかで、有効な申込をすでに持っています');
  }
  if (state.now < state.settings.recruitmentStart) {
    return fail(`募集開始前です（募集開始 ${fmtTime(state.settings.recruitmentStart)}）`);
  }
  if (state.now >= state.settings.recruitmentEnd) return fail('募集締切済みのため新規申込できません');

  const person = getPerson(state, personId);
  const counts = slotCounts(state, slotId);
  const admission = createAdmission(state, personId, slotId, true, 'waiting');

  if (slot.mode === 'lottery' && !slot.lotteryPublished) {
    admission.state = 'applied';
    log(state, actorId, opId, `${person.name}が${slot.label}に抽選応募`, { slotId, personId });
    notify(
      state,
      personId,
      'system',
      '抽選応募を受け付けました',
      `${slot.label}は抽選です。結果の公開後にお知らせします。`,
      `applied:${admission.id}`,
    );
    return ok('抽選に応募しました');
  }

  if (counts.free > 0) {
    admission.state = 'confirmed';
    log(state, actorId, opId, `${person.name}が${slot.label}を確定（先着・空席あり）`, { slotId, personId });
    notify(
      state,
      personId,
      'confirmed',
      `${slot.label}が確定しました`,
      `申込番号 ${admission.appNo === null ? '-' : `#${String(admission.appNo).padStart(4, '0')}`} で確定しました。`,
      `confirmed:${admission.id}`,
    );
    return ok(`${slot.label}が確定しました`);
  }

  admission.state = 'waiting';
  log(state, actorId, opId, `${person.name}が${slot.label}に待ち登録（満席）`, { slotId, personId });
  notify(
    state,
    personId,
    'system',
    `${slot.label}は満席のため待ち登録しました`,
    '空席が生じると繰り上げ案内（10分以内に回答）をお送りします。',
    `waiting:${admission.id}`,
  );
  return ok('満席のため待ち登録しました');
}

export function cancelEventBody(state: AppState, actorId: string, personId: string): ActionResult {
  const opId = nextId(state, 'op');
  const admission = activeEventAdmission(state, personId);
  if (!admission) return fail('有効な申込がありません');
  if (admission.state === 'checkedin') {
    return fail('受付済みのため本人キャンセルできません（運営による受付取り消しを利用してください）');
  }
  const slot = getSlot(state, admission.slotId);
  const person = getPerson(state, personId);

  releaseHandsonOf(state, personId, actorId, opId, '現地からの離脱');
  closeOfferOf(state, admission, 'cancelled');
  admission.state = 'cancelled';
  admission.offerId = null;
  admission.reason = '本人キャンセル';

  log(state, actorId, opId, `${person.name}が${slot.label}をキャンセル`, {
    slotId: slot.id,
    personId,
  });
  const counts = slotCounts(state, slot.id);
  log(
    state,
    actorId,
    opId,
    `${slot.label}の確定・取り置きを解放（確定 ${counts.confirmed} / 定員 ${counts.capacity}、空席 ${Math.max(0, counts.free)}）`,
    { slotId: slot.id, personId },
  );
  notify(
    state,
    personId,
    'cancelled',
    `${slot.label}のキャンセルを受け付けました`,
    '申込はキャンセルされました。',
    `cancel:${admission.id}`,
  );
  promote(state, slot.id, actorId, opId);
  return ok('キャンセルしました');
}

export function respondOffer(
  state: AppState,
  actorId: string,
  personId: string,
  offerId: string,
  accept: boolean,
  opts?: ActionOpts,
): ActionResult {
  const versionError = checkVersion(state, opts);
  if (versionError) return versionError;
  const opId = nextId(state, 'op');
  const offer = state.offers.find((o) => o.id === offerId);
  if (!offer || offer.personId !== personId) return fail('対象の案内が見つかりません');
  const admission = state.admissions.find((a) => a.id === offer.admissionId);
  const name = personName(state, personId);
  const label = slotLabel(state, offer.slotId);

  if (offer.status !== 'pending') {
    const detail =
      offer.status === 'expired'
        ? '回答期限を過ぎたため無効です'
        : offer.status === 'accepted'
          ? 'すでに回答済みです'
          : offer.status === 'declined'
            ? 'すでに辞退済みです'
            : 'この案内は取り消されています';
    return fail(`この案内は有効ではありません（${detail}）`, [
      `案内ID ${offer.id} の状態: ${offer.status}`,
      '最新の通知からもう一度回答してください。',
    ]);
  }
  if (!admission || admission.offerId !== offer.id || !HOLD_STATES.includes(admission.state)) {
    return fail('新しい案内が発行されているため、古い通知からは回答できません', [
      `${name}の現在の取り置き: ${admission ? STATE_LABELS[admission.state] : 'なし'}`,
      '古い通知の内容は最新状態と一致しません。',
    ]);
  }
  if (state.now >= offer.deadline) {
    return fail(
      `回答期限（${fmtTime(offer.deadline)}）ちょうどのため受け付けできません`,
      [`現在時刻 ${fmtTime(state.now)}`, '期限ちょうどの承諾・辞退は受け付けません。'],
    );
  }

  if (!accept) {
    closeOfferOf(state, admission, 'declined');
    admission.state = 'declined';
    admission.reason = '本人による辞退';
    markResponded(state, personId, `offer:${offer.id}`);
    log(state, actorId, opId, `${name}が${label}の案内を辞退`, { slotId: offer.slotId, personId });
    promote(state, offer.slotId, actorId, opId);
    return ok('辞退しました。空席は次の人に案内します');
  }

  closeOfferOf(state, admission, 'accepted');
  admission.state = 'confirmed';
  admission.reason = null;
  markResponded(state, personId, `offer:${offer.id}`);
  log(state, actorId, opId, `${name}が${label}の案内を承諾して確定`, { slotId: offer.slotId, personId });
  notify(
    state,
    personId,
    'confirmed',
    `${label}が確定しました`,
    '繰り上げ案内に承諾して確定しました。',
    `confirmed:${admission.id}`,
  );

  if (getSlot(state, offer.slotId).kind === 'handson') {
    for (const other of activeHandsonAdmissions(state, personId).filter((a) => a.slotId !== offer.slotId)) {
      closeOfferOf(state, other, 'cancelled');
      other.state = 'released';
      other.reason = '片方のハンズオンが確定したため解放';
      log(state, actorId, opId, `${name}の${slotLabel(state, other.slotId)}を解放（片方の確定）`, {
        slotId: other.slotId,
        personId,
      });
      promote(state, other.slotId, actorId, opId);
    }
  }
  return ok(`${label}が確定しました`);
}

function markResponded(state: AppState, personId: string, dedupeKey: string): void {
  const target = state.notifications.find((n) => n.personId === personId && n.dedupeKey === dedupeKey);
  if (target) {
    target.responded = true;
    target.read = true;
  }
}

export function changeMethod(
  state: AppState,
  actorId: string,
  personId: string,
  targetSlotId: SlotId,
): ActionResult {
  const opId = nextId(state, 'op');
  const admission = activeEventAdmission(state, personId);
  if (!admission) return fail('有効な申込がありません');
  if (admission.slotId === targetSlotId) return fail('すでにこの枠です');
  if (admission.state === 'checkedin') return fail('受付済みのため参加方法を変更できません');

  const source = getSlot(state, admission.slotId);
  const target = getSlot(state, targetSlotId);
  if (target.kind !== 'event') return fail('現地・オンラインの枠のみ切り替え対象です');
  if (target.closed) {
    return fail(`${target.label}は受付を停止しています${target.closedReason ? `（${target.closedReason}）` : ''}`);
  }
  if (state.now < state.settings.recruitmentStart) return fail('募集開始前のため変更できません');
  if (state.now >= state.settings.recruitmentEnd) return fail('募集締切後のため変更できません');
  if (target.mode === 'lottery' && !target.lotteryPublished) {
    return fail('抽選枠への切り替えは結果公開後に限ります');
  }

  // ここから先はすべて検証。空席を確保できない場合は元の申込を維持する。
  const counts = slotCounts(state, targetSlotId);
  if (counts.free <= 0) {
    return fail(`${target.label}は満席のため変更できず、元の申込（${source.label}）を維持します`);
  }
  if (waitingList(state, targetSlotId).length > 0) {
    return fail(
      `${target.label}に待ちがあるため待っている人を追い越せません。元の申込（${source.label}）を維持します`,
    );
  }

  const person = getPerson(state, personId);
  const sourceId = admission.slotId;
  releaseHandsonOf(state, personId, actorId, opId, '現地からの離脱');
  closeOfferOf(state, admission, 'cancelled');
  admission.state = 'released';
  admission.offerId = null;
  admission.reason = `参加方法の変更（${source.label} → ${target.label}）`;

  const created = createAdmission(state, personId, targetSlotId, true, 'confirmed');
  log(state, actorId, opId, `${person.name}の参加方法を ${source.label} → ${target.label} に変更`, {
    slotId: targetSlotId,
    personId,
  });
  log(state, actorId, opId, `${target.label}の空席を確保（申込番号 #${String(created.appNo).padStart(4, '0')}）`, {
    slotId: targetSlotId,
    personId,
  });
  notify(
    state,
    personId,
    'confirmed',
    `参加方法を${target.label}に変更しました`,
    `${source.label}を離脱し、${target.label}が確定しました。`,
    `change:${created.id}`,
  );
  if (ONSITE_LIKE_SLOTS.includes(sourceId) && sourceId !== targetSlotId) {
    promote(state, sourceId, actorId, opId);
  }
  return ok(`${target.label}に変更し、確定しました`);
}

// ---------------------------------------------------------------------------
// ハンズオン
// ---------------------------------------------------------------------------

export function applyHandson(state: AppState, actorId: string, personId: string, slotId: SlotId): ActionResult {
  const opId = nextId(state, 'op');
  const slot = getSlot(state, slotId);
  if (slot.kind !== 'handson') return fail('ハンズオン枠ではありません');
  if (slot.cancelled) return fail(`${slot.label}は中止されています`);
  if (state.now >= state.settings.recruitmentEnd) return fail('募集締切後のため申込できません');

  const event = activeEventAdmission(state, personId);
  const onsiteOk =
    event !== null && CONFIRMED_STATES.includes(event.state) && ONSITE_LIKE_SLOTS.includes(event.slotId);
  if (!onsiteOk) return fail('現地確定者だけがハンズオンに申し込めます');

  const existing = activeHandsonAdmissions(state, personId);
  if (existing.some((a) => a.slotId === slotId)) return fail('すでにこのハンズオンに申込しています');
  if (existing.some((a) => CONFIRMED_STATES.includes(a.state))) {
    return fail('片方のハンズオンが確定済みのため、もう片方には申し込めません');
  }

  const person = getPerson(state, personId);
  const counts = slotCounts(state, slotId);
  const admission = createAdmission(state, personId, slotId, false, 'waiting');
  if (counts.free > 0) {
    admission.state = 'confirmed';
    log(state, actorId, opId, `${person.name}が${slot.label}を確定（空席あり）`, { slotId, personId });
    notify(state, personId, 'handson', `${slot.label}が確定しました`, 'ハンズオンが確定しました。', `ho:${admission.id}`);
    // 片方確定 → もう片方の待ち・取り置きを解放
    for (const other of activeHandsonAdmissions(state, personId).filter((a) => a.slotId !== slotId)) {
      closeOfferOf(state, other, 'cancelled');
      other.state = 'released';
      other.reason = '片方のハンズオンが確定したため解放';
      log(state, actorId, opId, `${person.name}の${slotLabel(state, other.slotId)}を解放（片方の確定）`, {
        slotId: other.slotId,
        personId,
      });
      promote(state, other.slotId, actorId, opId);
    }
    return ok(`${slot.label}が確定しました`);
  }
  admission.state = 'waiting';
  log(state, actorId, opId, `${person.name}が${slot.label}に待ち登録（満席）`, { slotId, personId });
  notify(state, personId, 'handson', `${slot.label}は満席のため待ち登録しました`, '空席ができたら案内します。', `how:${admission.id}`);
  return ok('満席のため待ち登録しました');
}

export function cancelHandson(state: AppState, actorId: string, personId: string, slotId: SlotId): ActionResult {
  const opId = nextId(state, 'op');
  const admission = activeHandsonAdmissions(state, personId).find((a) => a.slotId === slotId);
  if (!admission) return fail('このハンズオンに有効な申込がありません');
  const slot = getSlot(state, slotId);
  const person = getPerson(state, personId);
  closeOfferOf(state, admission, 'cancelled');
  admission.state = 'cancelled';
  admission.offerId = null;
  admission.reason = 'ハンズオンのみキャンセル';
  log(state, actorId, opId, `${person.name}が${slot.label}をキャンセル（イベント本体の申込は維持）`, {
    slotId,
    personId,
  });
  promote(state, slotId, actorId, opId);
  return ok('ハンズオンをキャンセルしました（イベント本体の申込は維持されます）');
}

export function cancelHandsonSlot(state: AppState, actorId: string, slotId: SlotId, reason: string): ActionResult {
  const opId = nextId(state, 'op');
  const slot = getSlot(state, slotId);
  if (slot.kind !== 'handson') return fail('ハンズオン枠ではありません');
  if (slot.cancelled) return fail('すでに中止されています');
  if (!reason.trim()) return fail('中止理由を入力してください');

  slot.cancelled = true;
  const affected = admissionsIn(state, slotId).filter((a) => isActiveState(a.state));
  for (const admission of affected) {
    closeOfferOf(state, admission, 'cancelled');
    const wasConfirmed = CONFIRMED_STATES.includes(admission.state);
    admission.state = 'released';
    admission.offerId = null;
    admission.reason = `ハンズオン中止: ${reason}`;
    notify(
      state,
      admission.personId,
      'handson',
      `${slot.label}が中止されました`,
      `理由: ${reason}。イベント本体の申込は変更されません。`,
      `hocancel:${slotId}:${admission.id}`,
    );
    log(
      state,
      actorId,
      opId,
      `${personName(state, admission.personId)}の${slot.label}を終了（${wasConfirmed ? '確定' : '待機中'}・中止）`,
      { slotId, personId: admission.personId },
    );
  }
  log(state, actorId, opId, `${slot.label}を中止（理由: ${reason}）。この枠への操作を終了しました`, { slotId });
  return ok(`${slot.label}を中止しました`);
}

// ---------------------------------------------------------------------------
// 募集設定・抽選・確保枠
// ---------------------------------------------------------------------------

export function setSettings(state: AppState, actorId: string, partial: Partial<Settings>): ActionResult {
  const opId = nextId(state, 'op');
  const next: Settings = { ...state.settings, ...partial };
  const keys: Array<keyof Settings> = ['recruitmentStart', 'recruitmentEnd', 'checkinStart', 'dayofOpen'];
  for (const key of keys) {
    const value = next[key];
    if (!Number.isFinite(value) || value < 0 || value > 1439) {
      return fail('時刻は 0:00〜23:59 の範囲で指定してください');
    }
  }
  if (!(next.recruitmentStart < next.recruitmentEnd)) return fail('募集開始は募集締切より前にしてください');
  if (!(next.recruitmentEnd <= next.checkinStart)) return fail('受付開始は募集締切以降にしてください');
  if (!(next.checkinStart <= next.dayofOpen)) return fail('当日枠の開放は受付開始以降にしてください');

  const before = { ...state.settings };
  state.settings = next;
  log(
    state,
    actorId,
    opId,
    `時刻設定を変更（募集開始 ${fmtTime(before.recruitmentStart)}→${fmtTime(next.recruitmentStart)}、締切 ${fmtTime(before.recruitmentEnd)}→${fmtTime(next.recruitmentEnd)}、受付 ${fmtTime(before.checkinStart)}→${fmtTime(next.checkinStart)}、当日枠 ${fmtTime(before.dayofOpen)}→${fmtTime(next.dayofOpen)}）`,
  );
  if (state.now >= state.settings.recruitmentEnd) {
    closeRecruitment(state, actorId);
  }
  return ok('時刻設定を保存しました');
}

export function setOnsiteMode(state: AppState, actorId: string, mode: 'first-come' | 'lottery'): ActionResult {
  const opId = nextId(state, 'op');
  const slot = getSlot(state, 'onsite');
  if (state.now >= state.settings.recruitmentStart) {
    return fail(`募集開始（${fmtTime(state.settings.recruitmentStart)}）前のため先着／抽選を変更できません`);
  }
  if (slot.mode === mode) return ok('変更ありません');
  slot.mode = mode;
  slot.lotteryPublished = false;
  slot.publishedHash = null;
  log(state, actorId, opId, `現地一般枠の募集方式を「${mode === 'lottery' ? '抽選' : '先着'}」に変更`, {
    slotId: 'onsite',
  });
  return ok(`募集方式を「${mode === 'lottery' ? '抽選' : '先着'}」にしました`);
}

export function setLotterySeed(state: AppState, actorId: string, seed: string): ActionResult {
  const opId = nextId(state, 'op');
  const trimmed = seed.trim();
  if (!trimmed) return fail('シードを空にはできません');
  const slot = getSlot(state, 'onsite');
  if (slot.seed === trimmed) return ok('変更ありません');
  slot.seed = trimmed;
  log(state, actorId, opId, `抽選シードを「${trimmed}」に変更（既存のプレビューは無効になります）`, { slotId: 'onsite' });
  return ok('抽選シードを変更しました');
}

export function setCapacity(state: AppState, actorId: string, slotId: SlotId, capacity: number): ActionResult {
  const opId = nextId(state, 'op');
  const slot = getSlot(state, slotId);
  if (!Number.isInteger(capacity) || capacity < 0 || capacity > 50) {
    return fail('定員は0〜50の整数で指定してください');
  }
  if (slot.capacity === capacity) return ok('変更ありません');
  const before = slot.capacity;
  slot.capacity = capacity;
  const counts = slotCounts(state, slotId);
  log(
    state,
    actorId,
    opId,
    `${slot.label}の定員を ${before} → ${capacity} に変更${counts.over > 0 ? `（超過 ${counts.over} 人: 確定・取り置きは維持）` : ''}`,
    { slotId },
  );
  if (counts.over <= 0) {
    promote(state, slotId, actorId, opId);
  } else {
    log(state, actorId, opId, `${slot.label}は超過 ${counts.over} 人のため新規確定・繰り上げを停止`, { slotId });
  }
  return ok(
    counts.over > 0
      ? `定員を${capacity}に変更しました（超過 ${counts.over} 人は維持、空席ができるまで繰り上げ停止）`
      : `定員を${capacity}に変更しました`,
  );
}

export function buildLotteryPreview(state: AppState, slotId: SlotId): {
  participants: string[];
  order: string[];
  winners: string[];
  drawCount: number;
  inputHash: string;
} {
  const slot = getSlot(state, slotId);
  const participants = [
    ...admissionsIn(state, slotId).filter((a) => a.state === 'applied' || a.state === 'waiting'),
  ]
    .map((a) => a.personId)
    .sort();
  const counts = slotCounts(state, slotId);
  const drawCount = Math.max(0, counts.free);
  const order = lotteryOrder(participants, slot.seed);
  const { winners } = previewIdOf(order, drawCount);
  const inputHash = lotteryInputHash({ applicants: participants, capacity: slot.capacity, seed: slot.seed });
  return { participants, order, winners, drawCount, inputHash };
}

export function previewLottery(state: AppState, actorId: string, slotId: SlotId): ActionResult {
  const opId = nextId(state, 'op');
  const slot = getSlot(state, slotId);
  if (slot.kind !== 'event') return fail('抽選はイベント本体の枠でのみ利用できます');
  if (slot.closed) return fail('この枠は受付を停止しています');
  const built = buildLotteryPreview(state, slotId);
  const id = nextId(state, 'lotteryPreview');
  state.lotteryPreviews.push({
    id,
    slotId,
    seed: slot.seed,
    capacity: slot.capacity,
    participants: built.participants,
    order: built.order,
    winners: built.winners,
    inputHash: built.inputHash,
    createdAt: state.now,
  });
  log(
    state,
    actorId,
    opId,
    `抽選プレビューを作成（応募 ${built.participants.length} 名 / 空席 ${built.drawCount} / シード ${slot.seed}）`,
    { slotId },
  );
  return ok(
    `プレビューを作成しました（応募 ${built.participants.length} 名、当選 ${built.winners.length} 名）`,
    id,
  );
}

export function publishLottery(state: AppState, actorId: string, slotId: SlotId, previewId: string): ActionResult {
  const opId = nextId(state, 'op');
  const slot = getSlot(state, slotId);
  if (slot.mode !== 'lottery') return fail('現地一般枠が抽選モードではありません（先着のため公開できません）');
  if (slot.closed) return fail('この枠は受付を停止しています');
  if (state.now >= state.settings.recruitmentEnd) return fail('募集締切後のため抽選結果を公開できません');

  const preview = state.lotteryPreviews.find((p) => p.id === previewId && p.slotId === slotId);
  if (!preview) return fail('指定の抽選プレビューが見つかりません');

  const current = buildLotteryPreview(state, slotId);
  if (preview.inputHash !== current.inputHash) {
    const changed: string[] = [];
    const added = current.participants.filter((p) => !preview.participants.includes(p));
    const removed = preview.participants.filter((p) => !current.participants.includes(p));
    if (added.length) changed.push(`応募者が追加: ${added.map((p) => personName(state, p)).join('、')}`);
    if (removed.length) changed.push(`応募者が減少: ${removed.map((p) => personName(state, p)).join('、')}`);
    if (preview.capacity !== slot.capacity) changed.push(`定員: ${preview.capacity} → ${slot.capacity}`);
    if (preview.seed !== slot.seed) changed.push(`シード: ${preview.seed} → ${slot.seed}`);
    return fail('応募者・定員・シードが変わっているため、古いプレビューは公開できません', changed);
  }

  if (slot.lotteryPublished && slot.publishedHash === current.inputHash) {
    return ok('同じ内容をすでに公開しています（結果・通知の重複はありません）');
  }

  const drawCount = current.drawCount;
  const winners = new Set(current.winners);
  let rank = 0;
  for (const personId of current.order) {
    rank += 1;
    const admission = admissionsIn(state, slotId).find(
      (a) => a.personId === personId && (a.state === 'applied' || a.state === 'waiting'),
    );
    if (!admission) continue;
    admission.lotteryRank = rank;
    const name = personName(state, personId);
    if (winners.has(personId)) {
      admission.state = 'confirmed';
      log(state, actorId, opId, `${name}が${slot.label}で当選（抽選 ${rank} 位）`, { slotId, personId });
      notify(
        state,
        personId,
        'lottery',
        '抽選結果: 当選しました',
        `${slot.label}で当選しました（抽選 ${rank} 位）。`,
        `lottery:${slotId}:${current.inputHash}:${personId}`,
      );
    } else {
      admission.state = 'waiting';
      log(state, actorId, opId, `${name}は${slot.label}で落選（抽選 ${rank} 位・待ちへ）`, { slotId, personId });
      notify(
        state,
        personId,
        'lottery',
        '抽選結果: 落選（待ち順位）',
        `${slot.label}は落選しましたが、抽選 ${rank} 位の待ち順位を維持します。`,
        `lottery:${slotId}:${current.inputHash}:${personId}`,
      );
    }
  }
  slot.lotteryPublished = true;
  slot.publishedHash = current.inputHash;
  log(
    state,
    actorId,
    opId,
    `${slot.label}の抽選結果を公開（当選 ${current.winners.length} 名 / 落選 ${current.order.length - current.winners.length} 名）`,
    { slotId },
  );
  return ok(`抽選結果を公開しました（当選 ${current.winners.length} 名）`);
}

export function issueInvite(state: AppState, actorId: string, personId: string, minutes: number): ActionResult {
  const opId = nextId(state, 'op');
  const slot = getSlot(state, 'speaker');
  if (slot.closed) return fail('確保枠は受付を停止しています');
  if (state.now >= state.settings.recruitmentEnd) return fail('募集締切後のため招待を出せません');
  if (activeEventAdmission(state, personId)) {
    return fail('すでに有効な申込があるため招待できません');
  }
  if (!Number.isFinite(minutes) || minutes <= 0) return fail('招待の有効期限は正の分数で指定してください');
  const counts = slotCounts(state, 'speaker');
  if (counts.free <= 0) return fail('確保枠に空きがありません（未使用の確保枠のみ招待できます）');

  const person = getPerson(state, personId);
  const deadline = Math.min(state.now + Math.floor(minutes), state.settings.recruitmentEnd);
  const admission = createAdmission(state, personId, 'speaker', true, 'invited');
  const offer: Offer = {
    id: nextId(state, 'offer'),
    personId,
    slotId: 'speaker',
    admissionId: admission.id,
    kind: 'invite',
    createdAt: state.now,
    deadline,
    status: 'pending',
  };
  state.offers.push(offer);
  admission.offerId = offer.id;
  log(state, actorId, opId, `${person.name}に${slot.label}の招待を発行（期限 ${fmtTime(deadline)}）`, {
    slotId: 'speaker',
    personId,
  });
  notify(
    state,
    personId,
    'invitation',
    '登壇者・スタッフ枠からの招待があります',
    `期限 ${fmtTime(deadline)} までに承諾してください。承諾まで席を取り置きします。`,
    `invite:${offer.id}`,
  );
  return ok(`${person.name}に招待を発行しました（期限 ${fmtTime(deadline)}）`, offer.id);
}

export function revokeInvite(state: AppState, actorId: string, personId: string): ActionResult {
  const opId = nextId(state, 'op');
  const admission = activeAdmissionsOf(state, personId).find(
    (a) => a.slotId === 'speaker' && a.state === 'invited',
  );
  if (!admission) return fail('招待中の人ではありません');
  const person = getPerson(state, personId);
  closeOfferOf(state, admission, 'cancelled');
  admission.state = 'cancelled';
  admission.reason = '招待を取り消し';
  log(state, actorId, opId, `${person.name}の招待を取り消し、確保枠を解放`, { slotId: 'speaker', personId });
  notify(state, personId, 'cancelled', '招待を取り消しました', '確保枠の招待は取り消されました。', `invrev:${admission.id}`);
  return ok('招待を取り消しました');
}

export function transferReserved(state: AppState, actorId: string, count: number): ActionResult {
  const opId = nextId(state, 'op');
  const reserved = getSlot(state, 'speaker');
  const general = getSlot(state, 'onsite');
  const counts = slotCounts(state, 'speaker');
  const unused = counts.capacity - counts.confirmed - counts.holds;
  if (!Number.isInteger(count) || count <= 0) return fail('移管数は1以上の整数で指定してください');
  if (unused < count) {
    return fail(`未使用の確保枠が足りません（未使用 ${unused} / 移管希望 ${count}）`);
  }
  reserved.capacity -= count;
  general.capacity += count;
  log(
    state,
    actorId,
    opId,
    `未使用の確保枠 ${count} を現地一般枠へ移管（確保枠 ${reserved.capacity + count}→${reserved.capacity}、一般枠 ${general.capacity - count}→${general.capacity}）`,
    { slotId: 'onsite' },
  );
  promote(state, 'onsite', actorId, opId);
  return ok(`確保枠 ${count} を一般枠へ移管し、待ちへ案内しました`);
}

export function moveWaitingToEnd(state: AppState, actorId: string, slotId: SlotId, personId: string): ActionResult {
  const opId = nextId(state, 'op');
  const slot = getSlot(state, slotId);
  const admission = admissionsIn(state, slotId).find((a) => a.personId === personId && a.state === 'waiting');
  if (!admission) return fail('待ち中の申込が見つかりません');
  const inSlot = admissionsIn(state, slotId);
  admission.seq = Math.max(...inSlot.map((a) => a.seq)) + 1;
  if (slot.lotteryPublished) {
    const ranks = inSlot.map((a) => a.lotteryRank ?? 0);
    admission.lotteryRank = Math.max(...ranks) + 1;
  }
  log(state, actorId, opId, `${personName(state, personId)}を${slot.label}の待ち最後尾へ移動`, { slotId, personId });
  return ok('待ちの最後尾へ移動しました');
}

// ---------------------------------------------------------------------------
// 当日受付
// ---------------------------------------------------------------------------

export interface RosterEntry {
  personId: string;
  name: string;
  code: string;
  appNo: number | null;
  slotId: SlotId | null;
  state: AdmissionState | null;
  verdict: 'checkable' | 'checked' | 'blocked';
  reason: string;
}

function eventAdmissionOf(state: AppState, personId: string): Admission | null {
  return (
    state.admissions.find((a) => a.personId === personId && EVENT_BODY_SLOTS.includes(a.slotId)) ?? null
  );
}

export function rosterEntry(state: AppState, personId: string): RosterEntry {
  const person = state.persons.find((p) => p.id === personId);
  const admission = eventAdmissionOf(state, personId);
  const base: RosterEntry = {
    personId,
    name: person?.name ?? personId,
    code: person?.code ?? '-',
    appNo: admission?.appNo ?? null,
    slotId: admission?.slotId ?? null,
    state: admission?.state ?? null,
    verdict: 'blocked',
    reason: '',
  };
  if (!person) return { ...base, reason: '対象者が見つかりません' };
  if (state.now < state.settings.checkinStart) {
    return { ...base, reason: `受付開始前です（受付開始 ${fmtTime(state.settings.checkinStart)}）` };
  }
  if (!admission) {
    return { ...base, reason: '現地の申込がありません' };
  }
  if (admission.slotId === 'online') {
    return { ...base, reason: 'オンラインの申込のため対象外です' };
  }
  if (admission.state === 'checkedin') {
    return { ...base, verdict: 'checked', reason: 'すでに受付済みです（人数は増えません）' };
  }
  if (admission.state === 'confirmed') {
    return { ...base, verdict: 'checkable', reason: '受付できます' };
  }
  if (admission.state === 'waiting' || admission.state === 'applied') {
    return { ...base, reason: '待ち・抽選応募中のため対象外です' };
  }
  if (admission.state === 'offered' || admission.state === 'invited') {
    return { ...base, reason: '回答待ちのため対象外です' };
  }
  if (admission.state === 'absent') {
    return { ...base, reason: 'すでに欠席扱いです' };
  }
  return { ...base, reason: `現在の状態（${STATE_LABELS[admission.state]}）は対象外です` };
}

export function searchRoster(state: AppState, query: string): RosterEntry[] {
  const q = query.trim();
  if (!q) return [];
  const normalized = q.replace(/^#/, '').replace(/^0+(?=\d)/, '');
  const byAppNo = /^\d+$/.test(normalized);
  return state.persons
    .filter((person) => {
      if (byAppNo) {
        const admission = eventAdmissionOf(state, person.id);
        return admission?.appNo !== null && admission?.appNo !== undefined && String(admission.appNo) === normalized;
      }
      return person.name.includes(q) || person.code.toLowerCase() === q.toLowerCase();
    })
    .map((person) => rosterEntry(state, person.id));
}

export function checkin(state: AppState, actorId: string, personId: string, opts?: ActionOpts): ActionResult {
  const versionError = checkVersion(state, opts);
  if (versionError) return versionError;
  const opId = nextId(state, 'op');
  const entry = rosterEntry(state, personId);
  if (entry.verdict === 'checked') return ok('すでに受付済みです（人数は増えません）');
  if (entry.verdict !== 'checkable') return fail(entry.reason);

  const admission = eventAdmissionOf(state, personId)!;
  admission.state = 'checkedin';
  admission.checkedInAt = state.now;
  log(state, actorId, opId, `${entry.name}（${fmtAppNo(admission.appNo)}）をチェックイン`, {
    slotId: admission.slotId,
    personId,
  });
  return ok(`${entry.name}をチェックインしました`);
}

export function undoCheckin(state: AppState, actorId: string, personId: string, reason: string): ActionResult {
  const opId = nextId(state, 'op');
  if (!reason.trim()) return fail('取り消し理由を入力してください');
  const admission = eventAdmissionOf(state, personId);
  if (!admission || admission.state !== 'checkedin') return fail('受付済みの申込が見つかりません');
  admission.state = 'confirmed';
  admission.checkedInAt = null;
  admission.reason = `受付取消: ${reason}`;
  log(state, actorId, opId, `${personName(state, personId)}の受付を取り消した（理由: ${reason}）`, {
    slotId: admission.slotId,
    personId,
  });
  return ok('受付を取り消しました');
}

export type BulkStatus = 'ok' | 'checked' | 'out' | 'unknown' | 'dup';

export interface BulkRow {
  line: string;
  appNo: string;
  personId: string | null;
  name: string;
  status: BulkStatus;
  message: string;
}

export const BULK_STATUS_LABELS: Record<BulkStatus, string> = {
  ok: '受付可能',
  checked: '受付済み',
  out: '対象外',
  unknown: '不明',
  dup: '入力内で重複',
};

function parseBulkLines(text: string): string[] {
  return text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0);
}

function evaluateBulk(state: AppState, lines: string[]): BulkRow[] {
  const counts = new Map<string, number>();
  for (const line of lines) {
    const key = line.replace(/^#/, '').replace(/^0+(?=\d)/, '');
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return lines.map((line) => {
    const key = line.replace(/^#/, '').replace(/^0+(?=\d)/, '');
    const row: BulkRow = {
      line,
      appNo: line,
      personId: null,
      name: '',
      status: 'unknown',
      message: '',
    };
    if ((counts.get(key) ?? 0) > 1) {
      row.status = 'dup';
      row.message = '入力内で重複しているため除外します';
      return row;
    }
    if (!/^\d+$/.test(key)) {
      row.status = 'unknown';
      row.message = '申込番号として認識できません';
      return row;
    }
    const target = state.persons.find((p) => {
      const adm = eventAdmissionOf(state, p.id);
      return adm?.appNo !== null && adm?.appNo !== undefined && String(adm.appNo) === key;
    });
    if (!target) {
      row.status = 'unknown';
      row.message = `申込番号 ${line} が見つかりません`;
      return row;
    }
    const entry = rosterEntry(state, target.id);
    row.personId = target.id;
    row.name = entry.name;
    if (entry.verdict === 'checkable') {
      row.status = 'ok';
      row.message = '受付できます';
    } else if (entry.verdict === 'checked') {
      row.status = 'checked';
      row.message = entry.reason;
    } else {
      row.status = 'out';
      row.message = entry.reason;
    }
    return row;
  });
}

export function bulkCheckinPreview(state: AppState, text: string): BulkRow[] {
  return evaluateBulk(state, parseBulkLines(text));
}

export function bulkCheckinExecute(state: AppState, actorId: string, text: string): ActionResult {
  const opId = nextId(state, 'op');
  const lines = parseBulkLines(text);
  if (lines.length === 0) return fail('貼り付けた申込番号がありません');
  // 実行時に最新状態で再判定する
  const rows = evaluateBulk(state, lines);
  const applied: string[] = [];
  for (const row of rows) {
    if (row.status !== 'ok' || !row.personId) continue;
    const admission = eventAdmissionOf(state, row.personId);
    if (!admission || admission.state !== 'confirmed') continue;
    admission.state = 'checkedin';
    admission.checkedInAt = state.now;
    applied.push(row.name);
    row.status = 'checked';
    row.message = '受付しました';
  }
  const okCount = rows.filter((r) => r.status === 'checked' && r.message === '受付しました').length;
  log(
    state,
    actorId,
    opId,
    `一括受付を実行（入力 ${rows.length} 行 / 反映 ${okCount} 行: ${applied.join('、') || 'なし'}）`,
  );
  return ok(`一括受付を実行しました（${rows.length} 行中 ${okCount} 行を反映）`);
}

export interface RosterRow {
  appNo: string;
  name: string;
  code: string;
  slotLabel: string;
  status: string;
}

/** CSV出力対象。画面の検索条件には依存しない。 */
export function exportRoster(state: AppState): RosterRow[] {
  return state.admissions
    .filter((a) => ONSITE_LIKE_SLOTS.includes(a.slotId) && CONFIRMED_STATES.includes(a.state))
    .sort((a, b) => (a.appNo ?? 0) - (b.appNo ?? 0))
    .map((a) => {
      const person = state.persons.find((p) => p.id === a.personId);
      return {
        appNo: fmtAppNo(a.appNo),
        name: person?.name ?? a.personId,
        code: person?.code ?? '-',
        slotLabel: slotLabel(state, a.slotId),
        status: a.state === 'checkedin' ? '受付済み' : '未受付',
      };
    });
}

// ---------------------------------------------------------------------------
// 欠席扱い・当日受付枠
// ---------------------------------------------------------------------------

export function markAbsent(
  state: AppState,
  actorId: string,
  personId: string,
  reason: string,
  opts?: ActionOpts,
): ActionResult {
  const versionError = checkVersion(state, opts);
  if (versionError) return versionError;
  const opId = nextId(state, 'op');
  if (!reason.trim()) return fail('理由を入力してください');
  if (state.now < state.settings.dayofOpen) {
    return fail(`当日枠の開放時刻（${fmtTime(state.settings.dayofOpen)}）前のため実行できません`);
  }
  const person = state.persons.find((p) => p.id === personId);
  if (!person) return fail('対象者が見つかりません');
  if (person.role === 'staff') return fail('登壇者・スタッフは欠席扱いの対象外です');

  const anyAdmission = state.admissions.find(
    (a) => a.personId === personId && EVENT_BODY_SLOTS.includes(a.slotId),
  );
  if (anyAdmission?.state === 'absent') return fail('すでに欠席扱いです');

  const admission = activeEventAdmission(state, personId);
  if (!admission) return fail('現地の有効な申込がありません');
  if (!ONSITE_LIKE_SLOTS.includes(admission.slotId)) return fail('現地の申込のみ対象です');
  if (admission.state === 'checkedin') return fail('受付済みのため対象外です');
  if (admission.state !== 'confirmed') {
    return fail(`現在の状態（${STATE_LABELS[admission.state]}）は欠席扱いの対象外です`);
  }

  releaseHandsonOf(state, personId, actorId, opId, '現地からの離脱（欠席扱い）');
  admission.state = 'absent';
  admission.offerId = null;
  admission.reason = `欠席扱い: ${reason}`;
  const dayof = getSlot(state, 'dayof');
  const before = dayof.capacity;
  dayof.capacity += 1;
  const counts = slotCounts(state, 'dayof');

  log(state, actorId, opId, `${person.name}（${fmtAppNo(admission.appNo)}）を欠席扱い（理由: ${reason}）`, {
    slotId: 'onsite',
    personId,
  });
  log(
    state,
    actorId,
    opId,
    `現地一般枠を解放し、当日受付枠の定員を ${before} → ${dayof.capacity} に追加（空席 ${Math.max(0, counts.free)}）`,
    { slotId: 'dayof', personId },
  );
  notify(
    state,
    personId,
    'system',
    '欠席扱いにしました',
    `理由: ${reason}。当日受付枠へ空席が回ります。`,
    `absent:${admission.id}`,
  );
  return ok(`${person.name}を欠席扱いにし、当日受付枠へ空席を回しました`);
}

export function confirmWalkin(state: AppState, actorId: string, personId: string): ActionResult {
  const opId = nextId(state, 'op');
  const dayof = getSlot(state, 'dayof');
  const counts = slotCounts(state, 'dayof');
  if (dayof.capacity <= 0) {
    return fail('当日受付枠の空席がありません（欠席扱いによる開放が必要です）');
  }
  if (activeEventAdmission(state, personId)) {
    return fail('すでに有効な申込があるため当日受付枠へ入れません');
  }
  if (counts.free <= 0) {
    return fail(
      `当日受付枠が定員超過のため確定できません（定員 ${dayof.capacity} / 確定・取り置き ${counts.confirmed + counts.holds}）。定員を超えて復活させません`,
    );
  }
  const person = getPerson(state, personId);
  const admission = createAdmission(state, personId, 'dayof', true, 'confirmed');
  admission.state = 'checkedin';
  admission.checkedInAt = state.now;
  log(state, actorId, opId, `${person.name}を当日受付枠で確定・受付（申込番号 ${fmtAppNo(admission.appNo)}）`, {
    slotId: 'dayof',
    personId,
  });
  notify(
    state,
    personId,
    'confirmed',
    '当日受付枠で確定しました',
    '当日受付枠で確定・受付されました。',
    `walkin:${admission.id}`,
  );
  return ok(`${person.name}を当日受付枠で確定・受付しました`);
}

// ---------------------------------------------------------------------------
// 開催変更（お知らせ・現地取りやめ）
// ---------------------------------------------------------------------------

export function announcementTargets(state: AppState): string[] {
  const ids = new Set<string>();
  for (const admission of state.admissions) {
    if (EVENT_BODY_SLOTS.includes(admission.slotId) && isActiveState(admission.state)) {
      ids.add(admission.personId);
    }
  }
  return [...ids].sort();
}

export function createAnnouncement(state: AppState, actorId: string, content: string): ActionResult {
  const opId = nextId(state, 'op');
  const trimmed = content.trim();
  if (!trimmed) return fail('お知らせの本文を入力してください');
  const id = nextId(state, 'announcement');
  state.announcements.push({ id, content: trimmed, createdAt: state.now, publishedAt: null });
  log(state, actorId, opId, '会場変更のお知らせを下書き');
  return ok('お知らせを下書きしました', id);
}

export function publishAnnouncement(state: AppState, actorId: string, announcementId: string): ActionResult {
  const opId = nextId(state, 'op');
  const draft = state.announcements.find((a) => a.id === announcementId);
  if (!draft) return fail('お知らせの下書きが見つかりません');
  if (draft.publishedAt !== null) {
    return ok('同じ下書きはすでに公開済みです（通知の重複はありません）');
  }
  draft.publishedAt = state.now;
  const targets = announcementTargets(state);
  for (const personId of targets) {
    notify(
      state,
      personId,
      'venue',
      '会場変更のお知らせ',
      draft.content,
      `announce:${draft.id}`,
    );
  }
  log(state, actorId, opId, `会場変更のお知らせを公開（通知 ${targets.length} 件）`);
  return ok(`お知らせを公開しました（通知 ${targets.length} 件）`);
}

export function venueSwitchTargets(state: AppState): {
  targets: string[];
  groups: VenuePreview['groups'];
} {
  const onsiteConfirmed: string[] = [];
  const onsiteWaiting: string[] = [];
  const invitations: string[] = [];
  const handson: string[] = [];
  for (const admission of state.admissions) {
    if (!isActiveState(admission.state)) continue;
    if (admission.slotId === 'onsite' || admission.slotId === 'dayof') {
      if (CONFIRMED_STATES.includes(admission.state)) onsiteConfirmed.push(admission.personId);
      else onsiteWaiting.push(admission.personId);
    } else if (admission.slotId === 'speaker') {
      if (admission.state === 'invited') invitations.push(admission.personId);
      else onsiteConfirmed.push(admission.personId);
    } else if (HANDSON_SLOTS.includes(admission.slotId)) {
      handson.push(admission.personId);
    }
  }
  const uniq = (ids: string[]) => [...new Set(ids)].sort();
  const groups: VenuePreview['groups'] = {
    onsiteConfirmed: uniq(onsiteConfirmed),
    onsiteWaiting: uniq(onsiteWaiting),
    invitations: uniq(invitations),
    handson: uniq(handson),
  };
  const targets = uniq([
    ...groups.onsiteConfirmed,
    ...groups.onsiteWaiting,
    ...groups.invitations,
    ...groups.handson,
  ]);
  return { targets, groups };
}

function venueSwitchHash(targets: string[]): string {
  return targets.join(',');
}

export function previewVenueSwitch(state: AppState, actorId: string): ActionResult {
  const opId = nextId(state, 'op');
  if (state.now >= state.settings.checkinStart) {
    return fail(`受付開始（${fmtTime(state.settings.checkinStart)}）前のみ実行できます`);
  }
  const { targets, groups } = venueSwitchTargets(state);
  const id = nextId(state, 'venuePreview');
  state.venuePreviews.push({
    id,
    targets,
    groups,
    hash: venueSwitchHash(targets),
    createdAt: state.now,
  });
  log(
    state,
    actorId,
    opId,
    `現地開催取りやめのプレビューを作成（対象 ${targets.length} 名: 現地確定 ${groups.onsiteConfirmed.length} / 待ち・回答待ち ${groups.onsiteWaiting.length} / 招待 ${groups.invitations.length} / ハンズオン ${groups.handson.length}）`,
  );
  return ok(`プレビューを作成しました（対象 ${targets.length} 名）`, id);
}

export function confirmVenueSwitch(
  state: AppState,
  actorId: string,
  previewId: string,
  opts?: ActionOpts,
): ActionResult {
  const versionError = checkVersion(state, opts);
  if (versionError) return versionError;
  const opId = nextId(state, 'op');
  const preview = state.venuePreviews.find((p) => p.id === previewId);
  if (!preview) return fail('開催変更のプレビューが見つかりません');
  if (state.now >= state.settings.checkinStart) {
    return fail(`受付開始（${fmtTime(state.settings.checkinStart)}）後のため実行できません`);
  }

  const current = venueSwitchTargets(state);
  if (venueSwitchHash(current.targets) !== preview.hash) {
    const detail = [
      `プレビュー時の対象 ${preview.targets.length} 名 → 最新の対象 ${current.targets.length} 名`,
      `最新の対象者: ${current.targets.map((p) => personName(state, p)).join('、') || 'なし'}`,
      '対象者の人数が同じでも入れ替わっていれば再確認が必要です。',
    ];
    return fail('対象が変わりました。新しい対象を確認して再確認してください', detail);
  }

  const reason = '現地開催を取りやめ（オンラインのみ）';
  for (const personId of current.targets) {
    const admissions = state.admissions.filter(
      (a) => a.personId === personId && isActiveState(a.state) && a.slotId !== 'online' && a.slotId !== 'dayof',
    );
    for (const admission of admissions) {
      closeOfferOf(state, admission, 'cancelled');
      const label = slotLabel(state, admission.slotId);
      admission.state = 'released';
      admission.offerId = null;
      admission.reason = reason;
      log(state, actorId, opId, `${personName(state, personId)}の${label}を終了（${reason}）`, {
        slotId: admission.slotId,
        personId,
      });
      notify(
        state,
        personId,
        'venue',
        '現地開催の中止について',
        '現地開催を取りやめ、オンラインのみとなります。募集締切前であればご本人からオンライン枠へ申し込めます（自動では消費しません）。',
        `venueswitch:${preview.hash}:${admission.id}`,
      );
    }
  }
  for (const slotId of ['onsite', 'speaker', 'handson-x', 'handson-y'] as SlotId[]) {
    const slot = getSlot(state, slotId);
    slot.closed = true;
    slot.closedReason = reason;
  }
  log(
    state,
    actorId,
    opId,
    `現地開催を取りやめオンラインのみに変更（対象 ${current.targets.length} 名、現地・確保・ハンズオン枠を終了。オンラインの確定と待ち順は維持）`,
  );
  return ok(`現地開催を取りやめました（対象 ${current.targets.length} 名）`);
}

// ---------------------------------------------------------------------------
// 通知
// ---------------------------------------------------------------------------

export function markNotificationRead(state: AppState, personId: string, notificationId: string): ActionResult {
  const target = state.notifications.find((n) => n.id === notificationId && n.personId === personId);
  if (!target) return fail('通知が見つかりません');
  target.read = true;
  return ok('既読にしました');
}

// ---------------------------------------------------------------------------
// デモ時刻の進める（期限処理を発生時刻順に反映する）
// ---------------------------------------------------------------------------

type TimedEvent =
  | { type: 'deadline'; time: number; priority: number; offerId: string }
  | { type: 'recruitment-end'; time: number; priority: number }
  | { type: 'milestone'; time: number; priority: number; label: string };

function collectEvents(state: AppState, target: number): TimedEvent[] {
  const events: TimedEvent[] = [];
  for (const offer of state.offers) {
    if (offer.status !== 'pending') continue;
    if (offer.deadline <= target) {
      events.push({
        type: 'deadline',
        time: Math.max(offer.deadline, state.now),
        priority: 0,
        offerId: offer.id,
      });
    }
  }
  const end = state.settings.recruitmentEnd;
  if (state.now < end && end <= target) {
    events.push({ type: 'recruitment-end', time: end, priority: 1 });
  }
  const milestones: Array<{ t: number; label: string }> = [
    { t: state.settings.recruitmentStart, label: '募集開始' },
    { t: state.settings.checkinStart, label: '受付開始' },
    { t: state.settings.dayofOpen, label: '当日受付枠の開放' },
  ];
  for (const m of milestones) {
    if (state.now < m.t && m.t <= target) {
      events.push({ type: 'milestone', time: m.t, priority: 2, label: m.label });
    }
  }
  events.sort((a, b) => (a.time !== b.time ? a.time - b.time : a.priority - b.priority));
  return events;
}

export function advanceTime(state: AppState, actorId: string, deltaMinutes: number): ActionResult {
  if (!Number.isFinite(deltaMinutes) || deltaMinutes <= 0) {
    return fail('進める分数は正の数で指定してください');
  }
  const before = state.now;
  const target = state.now + Math.floor(deltaMinutes);
  const opId = nextId(state, 'op');
  log(state, actorId, opId, `デモ時刻を ${fmtTime(before)} → ${fmtTime(target)} に進める`);

  let guard = 0;
  while (guard++ < 1000) {
    const events = collectEvents(state, target);
    if (events.length === 0) break;
    const event = events[0];
    if (event.time > target) break;
    state.now = event.time;
    if (event.type === 'deadline') {
      const offer = state.offers.find((o) => o.id === event.offerId);
      const chainOp = nextId(state, 'op');
      if (offer) expireOffer(state, offer, actorId, chainOp);
    } else if (event.type === 'recruitment-end') {
      closeRecruitment(state, actorId);
    } else {
      const chainOp = nextId(state, 'op');
      log(state, actorId, chainOp, `時刻が ${fmtTime(event.time)} に到達: ${event.label}`);
    }
  }
  state.now = target;
  return ok(`時刻を ${fmtTime(target)} に進めました`);
}

function closeRecruitment(state: AppState, actorId: string): void {
  const opId = nextId(state, 'op');
  log(
    state,
    actorId,
    opId,
    `募集締切（${fmtTime(state.settings.recruitmentEnd)}）: 新規申込・参加方法変更・新しい繰り上げ・未回答の案内への承諾を終了`,
  );
  for (const admission of [...state.admissions]) {
    if (admission.state === 'confirmed' || admission.state === 'checkedin') continue;
    if (admission.state === 'waiting' || admission.state === 'applied') {
      admission.state = 'closed';
      admission.reason = '募集締切';
      notify(
        state,
        admission.personId,
        'system',
        '募集が締切になりました',
        '待ち登録・抽選応募は終了しました（確定者の申込は維持されます）。',
        `closed:${admission.id}`,
      );
      log(state, actorId, opId, `${personName(state, admission.personId)}の待ちを締切で終了`, {
        slotId: admission.slotId,
        personId: admission.personId,
      });
    } else if ((admission.state === 'offered' || admission.state === 'invited') && admission.offerId) {
      const offer = state.offers.find((o) => o.id === admission.offerId);
      if (offer && offer.status === 'pending') {
        expireOffer(state, offer, actorId, opId);
      }
    }
  }
}
