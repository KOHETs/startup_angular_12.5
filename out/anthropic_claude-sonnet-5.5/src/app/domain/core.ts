/**
 * 全コマンドが共有する土台:
 *  - 残席の計算（used / freeSeats）
 *  - 操作ログ（Op: begin → note → done）
 *  - 案内の発行・終了、繰り上げ（promote）、ハンズオン解放（releaseHandsOn）
 *
 * ひとつの操作が複数の枠へ波及する処理はすべて promote / releaseHandsOn / endEntry を
 * 通るので、「どの枠が空いたら誰に案内するか」の規則はここ一か所にある。
 */
import { actorLabel, isStaff, personLabel } from './people';
import { fmt } from './time';
import {
  ActorId,
  Entry,
  EntryStatus,
  EventState,
  HandsOnSlot,
  NotificationKind,
  OfferRecord,
  OfferStatus,
  PersonId,
  Phase,
  Result,
  SlotId,
} from './types';

export const ACTIVE_STATUSES: EntryStatus[] = ['confirmed', 'waiting', 'offered', 'lottery'];
export const BODY_SLOTS: SlotId[] = ['onsite', 'staff', 'online'];
export const HANDSON_SLOTS: HandsOnSlot[] = ['hx', 'hy'];

export const SLOT_LABEL: Record<SlotId, string> = {
  onsite: '現地一般枠',
  staff: '現地 登壇者・スタッフ枠',
  online: 'オンライン枠',
  hx: 'ハンズオンX',
  hy: 'ハンズオンY',
};

export const STATUS_LABEL: Record<EntryStatus, string> = {
  confirmed: '確定',
  waiting: '待ち',
  offered: '案内中(取り置き)',
  lottery: '抽選応募中',
  absent: '欠席扱い',
  cancelled: 'キャンセル済み',
  declined: '辞退',
  expired: '期限切れ',
  closed: '募集締切で終了',
  released: '解放',
};

export const isActive = (e: Entry): boolean => ACTIVE_STATUSES.includes(e.status);
export const isBodySlot = (slot: SlotId): boolean => BODY_SLOTS.includes(slot);
export const isHandsOn = (slot: SlotId): slot is HandsOnSlot => slot === 'hx' || slot === 'hy';

// ---------------------------------------------------------------- 時刻・フェーズ

export function phaseOf(s: EventState): Phase {
  if (s.now < s.config.openAt) return 'before-open';
  if (s.now < s.config.closeAt) return 'open';
  return 'closed';
}
export const checkinStarted = (s: EventState): boolean => s.now >= s.config.checkinAt;
export const walkinStarted = (s: EventState): boolean => s.now >= s.config.walkinAt;

// ---------------------------------------------------------------- 残席の計算

/** 席を占有しているのは「確定」と「取り置き(案内中)」。待ち・抽選応募・欠席扱いは占有しない。 */
export function used(s: EventState, slot: SlotId): number {
  return s.entries.filter((e) => e.slot === slot && (e.status === 'confirmed' || e.status === 'offered')).length;
}
/** 負の値は定員超過（減員後）。0 以下の間は新規確定も繰り上げもしない。 */
export function freeSeats(s: EventState, slot: SlotId): number {
  return s.caps[slot] - used(s, slot);
}
export function overflow(s: EventState, slot: SlotId): number {
  return Math.max(0, -freeSeats(s, slot));
}
export function waitingQueue(s: EventState, slot: SlotId): Entry[] {
  return s.entries.filter((e) => e.slot === slot && e.status === 'waiting').sort((a, b) => a.rank - b.rank);
}
export function slotClosedReason(s: EventState, slot: SlotId): string | null {
  if (s.onlineOnly && slot !== 'online') return '現地開催は取りやめになりました（オンラインのみ）';
  if (isHandsOn(slot) && s.handsOnCancelled[slot]) return `${SLOT_LABEL[slot]}は中止されました`;
  return null;
}

// ---------------------------------------------------------------- 参照

export const entryById = (s: EventState, id: string): Entry | undefined => s.entries.find((e) => e.id === id);
export const activeBody = (s: EventState, personId: PersonId): Entry | undefined =>
  s.entries.find((e) => e.personId === personId && isBodySlot(e.slot) && isActive(e));
export const bodyEntryByAppNo = (s: EventState, appNo: string): Entry | undefined =>
  s.entries.find((e) => e.appNo === appNo && isBodySlot(e.slot));
export const activeHandsOn = (s: EventState, personId: PersonId): Entry[] =>
  s.entries.filter((e) => e.personId === personId && isHandsOn(e.slot) && isActive(e));

export function newEntry(s: EventState, personId: PersonId, slot: SlotId, status: EntryStatus, extra: Partial<Entry> = {}): Entry {
  const e: Entry = { id: `N-${++s.counters.entry}`, personId, slot, status, rank: 0, createdAt: s.now, ...extra };
  s.entries.push(e);
  return e;
}
export const nextAppNo = (s: EventState): string => `T-${String(++s.counters.app).padStart(3, '0')}`;
export const nextRank = (s: EventState): number => ++s.counters.rank;

// ---------------------------------------------------------------- 操作ログ

export interface Op {
  s: EventState;
  actor: ActorId;
  action: string;
  code: string;
  steps: string[];
  subjects: Set<string>;
}

export function begin(s: EventState, actor: ActorId, action: string, code: string, subjects: string[] = []): Op {
  return { s, actor, action, code, steps: [], subjects: new Set(subjects) };
}
export function note(op: Op, text: string, ...subjects: string[]): void {
  op.steps.push(text);
  subjects.forEach((x) => op.subjects.add(x));
}
/** 履歴に積んで rev を進める。状態を変えた操作だけがここを通る。 */
export function done<T>(op: Op, data: T): Result<T> {
  const s = op.s;
  s.rev++;
  s.history.push({
    id: ++s.counters.hist,
    at: s.now,
    rev: s.rev,
    actor: op.actor,
    action: op.action,
    steps: op.steps,
    subjects: [...op.subjects],
    code: op.code,
  });
  return { ok: true, data, rev: s.rev };
}

/** 古い画面からの操作が拒否されたとき、「画面を開いた後に何が変わったか」を履歴から引く。 */
export function changesSince(s: EventState, seenRev: number | undefined, subjects: string[]): string[] {
  if (seenRev === undefined) return [];
  const want = new Set(subjects);
  return s.history
    .filter((h) => h.rev > seenRev && h.subjects.some((x) => x === '*' || want.has(x)))
    .map((h) => `${fmt(h.at)} ${actorLabel(h.actor)}: ${h.action}${h.steps.length ? ' → ' + h.steps.join(' → ') : ''}`);
}

export function reject(
  s: EventState,
  code: string,
  message: string,
  opts: { seenRev?: number; subjects?: string[]; data?: unknown } = {},
): Result<never> {
  return { ok: false, code, message, changes: changesSince(s, opts.seenRev, opts.subjects ?? []), data: opts.data };
}

export function requireStaff(s: EventState, actor: ActorId): Result<never> | null {
  return isStaff(actor) ? null : reject(s, 'forbidden', '運営スタッフのみ実行できる操作です');
}

// ---------------------------------------------------------------- 通知

export function notify(
  op: Op,
  personId: PersonId,
  kind: NotificationKind,
  title: string,
  body: string,
  opts: { offerId?: string; key?: string } = {},
): boolean {
  const s = op.s;
  const key = opts.key ?? `${kind}:${personId}:${s.counters.notif + 1}`;
  if (s.notifications.some((n) => n.key === key)) return false; // 二重通知の防止
  s.notifications.push({
    id: `M-${++s.counters.notif}`,
    key,
    personId,
    at: s.now,
    kind,
    title,
    body,
    read: false,
    offerId: opts.offerId,
    answer: null,
  });
  return true;
}

// ---------------------------------------------------------------- 案内（取り置き）

const OFFER_STATUS_FOR: Partial<Record<EntryStatus, Exclude<OfferStatus, 'open'>>> = {
  declined: 'declined',
  expired: 'expired',
  closed: 'closed',
  cancelled: 'voided',
  released: 'voided',
  absent: 'voided',
};

export function closeOffer(s: EventState, offerId: string | undefined, status: Exclude<OfferStatus, 'open'>, reason: string): void {
  if (!offerId) return;
  const rec = s.offers[offerId];
  if (!rec || rec.status !== 'open') return;
  rec.status = status;
  rec.endedAt = s.now;
  rec.note = reason;
  s.notifications.filter((n) => n.offerId === offerId && n.answer === null).forEach((n) => (n.answer = status));
}

/** 申込をいずれかの終了状態にする。取り置き中なら案内も同時に閉じる（古い通知はここで無効になる）。 */
export function endEntry(op: Op, e: Entry, status: Exclude<EntryStatus, 'confirmed' | 'waiting' | 'offered' | 'lottery'>, reason: string): void {
  e.status = status;
  e.endedAt = op.s.now;
  e.endReason = reason;
  closeOffer(op.s, e.offerId, OFFER_STATUS_FOR[status] ?? 'voided', reason);
}

export function makeOffer(op: Op, e: Entry, kind: OfferRecord['kind']): OfferRecord {
  const s = op.s;
  const minutes = kind === 'invite' ? s.config.inviteMinutes : s.config.offerMinutes;
  // 期限は「案内から N 分後」と「募集締切」の早い方
  const expiresAt = Math.min(s.now + minutes, s.config.closeAt);
  const id = `O-${++s.counters.offer}`;
  const rec: OfferRecord = {
    id,
    entryId: e.id,
    personId: e.personId,
    slot: e.slot,
    kind,
    offeredAt: s.now,
    expiresAt,
    status: 'open',
  };
  s.offers[id] = rec;
  e.status = 'offered';
  e.offerId = id;
  notify(
    op,
    e.personId,
    kind === 'invite' ? 'invite' : 'offer',
    kind === 'invite' ? `${SLOT_LABEL[e.slot]}へのご招待` : `${SLOT_LABEL[e.slot]}に空きが出ました（繰り上げのご案内）`,
    `${fmt(expiresAt)} までに承諾してください（案内 ${id}）。期限ちょうどの承諾は受け付けられません。`,
    { offerId: id, key: `offer:${id}` },
  );
  note(
    op,
    `${personLabel(e.personId)}へ${kind === 'invite' ? '招待' : '繰り上げ案内'} ${id}（${SLOT_LABEL[e.slot]}・期限 ${fmt(expiresAt)}）を通知し1席を取り置き`,
    e.personId,
    id,
  );
  return rec;
}

/** 空席がある間、待ち順の先頭から1件ずつ案内する。募集中のみ。 */
export function promote(op: Op, slot: SlotId): number {
  const s = op.s;
  let n = 0;
  while (phaseOf(s) === 'open' && !slotClosedReason(s, slot) && freeSeats(s, slot) > 0) {
    if (slot === 'onsite' && s.config.onsiteMode === 'lottery' && !s.lottery.published) break;
    const next = waitingQueue(s, slot)[0];
    if (!next) break;
    makeOffer(op, next, 'promotion');
    n++;
  }
  if (n === 0 && phaseOf(s) !== 'open' && waitingQueue(s, slot).length > 0) {
    note(op, `${SLOT_LABEL[slot]}は募集中でないため繰り上げなし`);
  } else if (n === 0 && freeSeats(s, slot) < 0) {
    note(op, `${SLOT_LABEL[slot]}は定員超過（${overflow(s, slot)}）のため繰り上げ停止`);
  }
  return n;
}

export function confirmEntry(op: Op, e: Entry): void {
  const s = op.s;
  if (e.offerId && s.offers[e.offerId]?.status === 'open') {
    const rec = s.offers[e.offerId];
    rec.status = 'accepted';
    rec.endedAt = s.now;
    s.notifications.filter((n) => n.offerId === rec.id && n.answer === null).forEach((n) => (n.answer = 'accepted'));
  }
  e.status = 'confirmed';
  notify(op, e.personId, 'confirmed', `${SLOT_LABEL[e.slot]}が確定しました`, e.appNo ? `申込番号 ${e.appNo}` : '', {
    key: `confirmed:${e.id}`,
  });
  note(op, `${personLabel(e.personId)}が${SLOT_LABEL[e.slot]}に確定`, e.personId, ...(e.appNo ? [e.appNo] : []));
}

/**
 * 人のハンズオン申込（確定・待ち・取り置き）を解放し、空いた各枠で繰り上げる。
 * 現地を離れたとき（キャンセル・オンライン切替・現地取りやめ）と、
 * 片方のハンズオンが確定したとき（except に確定側を渡す）に呼ぶ。
 */
export function releaseHandsOn(op: Op, personId: PersonId, reason: string, except?: HandsOnSlot): HandsOnSlot[] {
  const s = op.s;
  const slots: HandsOnSlot[] = [];
  for (const e of activeHandsOn(s, personId)) {
    if (e.slot === except) continue;
    const was = e.status;
    endEntry(op, e, 'released', reason);
    slots.push(e.slot as HandsOnSlot);
    note(op, `${personLabel(personId)}の${SLOT_LABEL[e.slot]}（${STATUS_LABEL[was]}）を解放：${reason}`, personId);
    notify(op, personId, 'released', `${SLOT_LABEL[e.slot]}の申込を解放しました`, reason, { key: `released:${e.id}` });
  }
  for (const slot of slots) promote(op, slot);
  return slots;
}
