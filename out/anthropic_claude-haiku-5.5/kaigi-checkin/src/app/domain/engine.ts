// 受付管理の状態遷移エンジン（純粋関数）。
// 1操作 = transact() で1トランザクション。失敗時は状態を変えず、履歴に「拒否」だけ残す。
// 時刻を進める advance() は、期限切れ・締切を実際の発生時刻順に処理する。
import { fmt, MIN } from './time';
import {
  ACTIVE_STATUSES,
  BulkLine,
  BulkVerdict,
  Entry,
  LotteryPreview,
  LotteryRank,
  Notification,
  NoticeKind,
  Outcome,
  SEAT_STATUSES,
  SlotId,
  SLOT_LABEL,
  State,
} from './types';

export const OFFER_MS = 10 * MIN; // 案内の回答期限（案内から10分）
const BODY_SLOTS: SlotId[] = ['onsite', 'online'];
const HANDSON_SLOTS: SlotId[] = ['hx', 'hy'];

class Reject extends Error {}
function reject(message: string): never {
  throw new Reject(message);
}

type Mutator = (d: State, fx: string[]) => { message: string; details?: string[] };

/** 1操作のトランザクション。成功時のみ version を進め、履歴に効果を残す */
function transact(state: State, actor: string, action: string, mutate: Mutator): Outcome {
  const d = structuredClone(state);
  const fx: string[] = [];
  try {
    const r = mutate(d, fx);
    d.version += 1;
    d.history.push({
      no: d.history.length + 1,
      at: d.clock,
      actor,
      action,
      outcome: 'ok',
      effects: fx,
      version: d.version,
    });
    return { ok: true, message: r.message, state: d, details: r.details };
  } catch (e) {
    if (!(e instanceof Reject)) throw e;
    const rejected = structuredClone(state);
    rejected.history.push({
      no: rejected.history.length + 1,
      at: rejected.clock,
      actor,
      action: `${action}（拒否）`,
      outcome: 'rejected',
      effects: [e.message],
      version: rejected.version,
    });
    return { ok: false, message: e.message, state: rejected };
  }
}

// ---------- 参照ヘルパ ----------

const occupies = (e: Entry): boolean => SEAT_STATUSES.includes(e.status);
const isActive = (e: Entry): boolean => ACTIVE_STATUSES.includes(e.status);

export function isClosed(d: State): boolean {
  return d.clock >= d.settings.closeAt;
}

function findEntry(d: State, id: string): Entry {
  const e = d.entries.find((x) => x.id === id);
  if (!e) reject(`申込番号 ${id} は見つかりません`);
  return e;
}

function nameOf(d: State, personId: string): string {
  return d.persons.find((p) => p.id === personId)?.name ?? personId;
}

function occupiedCount(d: State, slot: SlotId): number {
  return d.entries.filter((e) => e.slot === slot && occupies(e)).length;
}

/** 空席 = 定員 - (確定 + 取り置き)。超過時は負になる */
export function freeSeats(d: State, slot: SlotId): number {
  return d.slots[slot].capacity - occupiedCount(d, slot);
}

export function overflow(d: State, slot: SlotId): number {
  return Math.max(0, occupiedCount(d, slot) - d.slots[slot].capacity);
}

/** 待ち列（queueKey 昇順） */
export function waitQueue(d: State, slot: SlotId): Entry[] {
  return d.entries
    .filter((e) => e.slot === slot && e.status === 'waiting')
    .sort((a, b) => (a.queueKey ?? 0) - (b.queueKey ?? 0));
}

function activeBody(d: State, personId: string): Entry[] {
  return d.entries.filter((e) => e.personId === personId && BODY_SLOTS.includes(e.slot) && isActive(e));
}

function activeHandson(d: State, personId: string): Entry[] {
  return d.entries.filter((e) => e.personId === personId && HANDSON_SLOTS.includes(e.slot) && isActive(e));
}

/** 新規の申込。待ちで入る場合は申込順（seq）をそのまま待ち順にする */
function newEntry(d: State, personId: string, slot: SlotId, status: Entry['status']): Entry {
  d.seq += 1;
  const e: Entry = {
    id: `R-${String(d.seq).padStart(3, '0')}`,
    personId,
    slot,
    status,
    seq: d.seq,
    queueKey: status === 'waiting' ? d.seq : undefined,
    version: 1,
  };
  d.entries.push(e);
  return e;
}

function notify(d: State, personId: string, kind: NoticeKind, text: string, offerId?: string, entryId?: string): void {
  d.seq += 1;
  const n: Notification = {
    id: `N-${d.seq}`,
    personId,
    kind,
    text,
    at: d.clock,
    read: false,
    answered: false,
    closed: false,
    offerId,
    entryId,
  };
  d.notifications.push(n);
}

/** 案内に紐づく通知を「終了」にする（回答済みフラグは呼び出し側で決める） */
function closeOfferNotices(d: State, offerId: string, answered: boolean): void {
  for (const n of d.notifications) {
    if (n.offerId === offerId) {
      n.closed = true;
      if (answered) n.answered = true;
    }
  }
}

// ---------- 枠の更新（案内・繰り上げ） ----------

/** 空席がある間、待ち順の先頭に案内（1件 = 1席の取り置き）。締切後・中止枠では行わない */
function fill(d: State, fx: string[], slot: SlotId): void {
  if (isClosed(d) || d.slots[slot].suspended) return;
  while (freeSeats(d, slot) > 0) {
    const next = waitQueue(d, slot)[0];
    if (!next) break;
    offer(d, fx, next);
  }
}

function offer(d: State, fx: string[], e: Entry): void {
  e.status = 'offered';
  e.queueKey = undefined;
  d.seq += 1;
  e.offerId = `OFR-${d.seq}`;
  e.offerDeadline = Math.min(d.clock + OFFER_MS, d.settings.closeAt);
  e.version += 1;
  const dl = fmt(e.offerDeadline);
  notify(d, e.personId, 'offer', `${SLOT_LABEL[e.slot]}に空きが出ました。${dl}までに承諾してください（${e.offerId}）`, e.offerId, e.id);
  fx.push(`${nameOf(d, e.personId)}(${e.id}) へ案内 ${e.offerId}（期限 ${dl}）`);
}

/** 申込を終了状態にし、席を持っていた場合は同じ枠で繰り上げ */
function release(d: State, fx: string[], e: Entry, status: Entry['status'], label: string): void {
  const hadSeat = occupies(e);
  const oldOffer = e.offerId;
  e.status = status;
  e.offerId = undefined;
  e.offerDeadline = undefined;
  e.version += 1;
  if (oldOffer) closeOfferNotices(d, oldOffer, false);
  if (hadSeat) {
    fx.push(`${SLOT_LABEL[e.slot]}の席を解放（${label}）`);
    fill(d, fx, e.slot);
  }
}

function releaseHandsonOf(d: State, fx: string[], personId: string, reason: string): void {
  for (const h of activeHandson(d, personId)) {
    const wasSeated = occupies(h);
    fx.push(`${SLOT_LABEL[h.slot]}(${h.id}) を解放（${reason}）`);
    release(d, fx, h, 'cancelled', reason);
    if (wasSeated) notify(d, personId, 'handson', `${SLOT_LABEL[h.slot]}の申込（${h.id}）を解放しました（${reason}）`);
  }
}

// ---------- 操作：申込 ----------

/** 現地・オンラインへの申込。現地が抽選方式で未公開なら抽選応募 */
export function joinBody(state: State, personId: string, slot: 'onsite' | 'online'): Outcome {
  return transact(state, nameOf(state, personId), `${personId} が${SLOT_LABEL[slot]}に申込`, (d, fx) => {
    if (d.clock < d.settings.openAt) reject('募集開始前のため申込できません');
    if (isClosed(d)) reject('募集締切（19:00相当）後のため新規申込はできません');
    const have = activeBody(d, personId);
    if (have.length) reject(`有効な申込 ${have[0].id}（${SLOT_LABEL[have[0].slot]}）があるため、別ルートは申込できません`);

    if (slot === 'onsite' && d.settings.onsiteMode === 'lottery' && !d.settings.lotteryPublished) {
      const e = newEntry(d, personId, slot, 'lottery');
      fx.push(`${e.id} 抽選に応募`);
      return { message: `抽選に応募しました（${e.id}）。結果は公開後に通知されます` };
    }
    if (freeSeats(d, slot) > 0 && waitQueue(d, slot).length === 0) {
      const e = newEntry(d, personId, slot, 'confirmed');
      fx.push(`${e.id} 確定（空席あり）`);
      return { message: `${SLOT_LABEL[slot]}に確定しました（${e.id}）` };
    }
    const e = newEntry(d, personId, slot, 'waiting');
    const pos = waitQueue(d, slot).findIndex((x) => x.id === e.id) + 1;
    fx.push(`${e.id} 待ちに入る（待ち ${pos} 番目）`);
    return { message: `満席のため待ちに入りました（${pos}番目）` };
  });
}

/** 申込の取り消し。確定・案内中の席は解放して次の人へ繰り上げる */
export function cancelEntry(state: State, entryId: string, actor: string): Outcome {
  return transact(state, actor, `${entryId} をキャンセル`, (d, fx) => {
    const e = findEntry(d, entryId);
    if (!isActive(e)) reject(`${entryId} は有効な申込ではありません（${e.status}）`);
    if (e.checkedInAt !== undefined) reject('受付済みの人は本人からキャンセルできません（運営が受付取消してください）');
    fx.push(`${e.id}（${nameOf(d, e.personId)}）キャンセル`);
    if (e.slot === 'onsite') releaseHandsonOf(d, fx, e.personId, '現地を離れたため');
    release(d, fx, e, 'cancelled', 'キャンセル');
    return { message: `${e.id} をキャンセルしました` };
  });
}

/** 現地 ⇔ オンラインの切り替え。変更先に空きがあり待ち列を追い越さない場合のみ */
export function switchRoute(state: State, personId: string, to: 'onsite' | 'online'): Outcome {
  return transact(state, nameOf(state, personId), `${personId} が参加方法を${SLOT_LABEL[to]}へ変更`, (d, fx) => {
    if (isClosed(d)) reject('募集締切後のため変更できません');
    const e = activeBody(d, personId)[0];
    if (!e) reject('変更できる確定申込がありません');
    if (e.status !== 'confirmed') reject(`${e.id} は確定していないため変更できません（${e.status}）`);
    if (e.slot === to) reject('すでにその枠です');
    if (to === 'onsite' && d.settings.onsiteMode === 'lottery' && !d.settings.lotteryPublished) {
      reject('現地が抽選枠のため、抽選結果の公開後に切り替えできます');
    }
    if (freeSeats(d, to) <= 0 || waitQueue(d, to).length > 0) {
      reject(`${SLOT_LABEL[to]}に空きがない（または待ちの人がいる）ため、元の枠を維持しました`);
    }
    const from = e.slot;
    if (from === 'onsite') releaseHandsonOf(d, fx, personId, '現地を離れたため');
    e.slot = to;
    e.version += 1;
    fx.push(`${e.id} ${SLOT_LABEL[from]} → ${SLOT_LABEL[to]}`);
    fill(d, fx, from);
    return { message: `${SLOT_LABEL[to]}に切り替えました` };
  });
}

// ---------- 操作：案内への回答 ----------

function assertCurrentOffer(d: State, e: Entry, offerId: string): void {
  if (e.offerId !== offerId || e.status !== 'offered') {
    reject(`この案内（${offerId}）は無効です。期限切れ・辞退・締切で終了したか、新しい案内に差し替え済みです`);
  }
  if (d.clock >= (e.offerDeadline ?? 0)) {
    reject(`期限（${fmt(e.offerDeadline ?? 0)}）ちょうど、または過ぎているため回答できません`);
  }
}

/** 承諾。期限ちょうどと古い案内は拒否。承諾時は席の有無を問わず確定させる */
export function acceptOffer(state: State, entryId: string, offerId: string): Outcome {
  return transact(state, nameOf(state, findEntryPerson(state, entryId)), `${entryId} の案内 ${offerId} を承諾`, (d, fx) => {
    const e = findEntry(d, entryId);
    assertCurrentOffer(d, e, offerId);
    e.status = 'confirmed';
    e.offerId = undefined;
    e.offerDeadline = undefined;
    e.version += 1;
    closeOfferNotices(d, offerId, true);
    fx.push(`${e.id} 承諾 → ${SLOT_LABEL[e.slot]} 確定`);
    notify(d, e.personId, 'confirmed', `${SLOT_LABEL[e.slot]}を確定しました（${e.id}）`);
    if (HANDSON_SLOTS.includes(e.slot)) releaseOtherHandson(d, fx, e);
    return { message: `${SLOT_LABEL[e.slot]}に確定しました` };
  });
}

/** ハンズオンは確定できるのは1枠だけ。もう一方の待ち・案内を解放して次の人へ */
function releaseOtherHandson(d: State, fx: string[], confirmed: Entry): void {
  for (const other of activeHandson(d, confirmed.personId)) {
    if (other.id === confirmed.id) continue;
    fx.push(`${SLOT_LABEL[other.slot]}(${other.id}) を解放（${SLOT_LABEL[confirmed.slot]}が確定）`);
    release(d, fx, other, 'cancelled', 'もう一方のハンズオンが確定');
  }
}

export function declineOffer(state: State, entryId: string, offerId: string): Outcome {
  return transact(state, nameOf(state, findEntryPerson(state, entryId)), `${entryId} の案内 ${offerId} を辞退`, (d, fx) => {
    const e = findEntry(d, entryId);
    assertCurrentOffer(d, e, offerId);
    closeOfferNotices(d, offerId, true);
    fx.push(`${e.id} 辞退`);
    release(d, fx, e, 'expired', '辞退');
    return { message: '辞退しました。次の人へ案内します' };
  });
}

/** 期限切れ・辞退後に最後尾へ並び直す */
export function requeue(state: State, entryId: string): Outcome {
  return transact(state, nameOf(state, findEntryPerson(state, entryId)), `${entryId} を最後尾で待ちに戻す`, (d, fx) => {
    if (isClosed(d)) reject('募集締切後は待ちに戻せません');
    const e = findEntry(d, entryId);
    if (e.status !== 'expired') reject(`${e.id} は期限切れ・辞退の状態ではありません`);
    const others = activeBody(d, e.personId).concat(activeHandson(d, e.personId).filter((h) => h.slot === e.slot));
    if (others.length) reject('別の有効な申込があるため並び直せません');
    d.seq += 1;
    e.status = 'waiting';
    e.queueKey = d.seq;
    e.version += 1;
    fx.push(`${e.id} を最後尾（待ち ${waitQueue(d, e.slot).findIndex((x) => x.id === e.id) + 1} 番目）に`);
    fill(d, fx, e.slot);
    return { message: '最後尾で待ちに戻しました' };
  });
}

// ---------- 操作：ハンズオン ----------

export function joinHandson(state: State, personId: string, slot: 'hx' | 'hy'): Outcome {
  return transact(state, nameOf(state, personId), `${personId} が${SLOT_LABEL[slot]}に申込`, (d, fx) => {
    if (isClosed(d)) reject('募集締切後は申込できません');
    if (d.slots[slot].suspended) reject(`${SLOT_LABEL[slot]}は運営により中止されています`);
    const onsite = d.entries.find((e) => e.personId === personId && e.slot === 'onsite' && e.status === 'confirmed');
    if (!onsite) reject('現地の確定者のみハンズオンに申込できます');
    const mine = activeHandson(d, personId);
    if (mine.some((h) => h.slot === slot)) reject(`${SLOT_LABEL[slot]}にはすでに申込があります`);
    if (mine.some((h) => h.status === 'confirmed')) reject('ハンズオンは1枠のみ確定できるため、追加の申込はできません');

    if (freeSeats(d, slot) > 0 && waitQueue(d, slot).length === 0) {
      const e = newEntry(d, personId, slot, 'confirmed');
      fx.push(`${e.id} 確定`);
      releaseOtherHandson(d, fx, e);
      return { message: `${SLOT_LABEL[slot]}に確定しました` };
    }
    const e = newEntry(d, personId, slot, 'waiting');
    fx.push(`${e.id} 待ちに入る`);
    return { message: `${SLOT_LABEL[slot]}の待ちに入りました` };
  });
}

/** 運営によるハンズオン中止。その枠の申込を終了し、関係者に通知する */
export function suspendHandson(state: State, slot: 'hx' | 'hy', actor: string): Outcome {
  return transact(state, actor, `${SLOT_LABEL[slot]}を中止`, (d, fx) => {
    if (d.slots[slot].suspended) reject('すでに中止済みです');
    d.slots[slot].suspended = true;
    let n = 0;
    for (const e of d.entries.filter((x) => x.slot === slot && isActive(x))) {
      const hadSeat = occupies(e);
      if (e.offerId) closeOfferNotices(d, e.offerId, false);
      e.status = 'cancelled';
      e.offerId = undefined;
      e.offerDeadline = undefined;
      e.version += 1;
      notify(d, e.personId, 'handson', `${SLOT_LABEL[slot]}は中止になりました`);
      n += hadSeat ? 1 : 0;
      fx.push(`${e.id} 終了・通知`);
    }
    fx.push(`${SLOT_LABEL[slot]}を中止（席を持っていた ${n} 件）。イベント本体の申込は維持`);
    return { message: `${SLOT_LABEL[slot]}を中止しました` };
  });
}

// ---------- 操作：定員 ----------

/** 定員変更。減員で超過しても確定・取り置きは残す。空席がない間は繰り上げ・新規確定を止める */
export function setCapacity(state: State, slot: SlotId, capacity: number, actor: string): Outcome {
  return transact(state, actor, `${SLOT_LABEL[slot]}の定員を ${capacity} に変更`, (d, fx) => {
    if (!Number.isInteger(capacity) || capacity < 0) reject('定員は0以上の整数で指定してください');
    const before = d.slots[slot].capacity;
    d.slots[slot].capacity = capacity;
    fx.push(`定員 ${before} → ${capacity}`);
    const over = overflow(d, slot);
    if (over > 0) fx.push(`超過 ${over} 名（確定・有効な取り置きは維持）。空席ができるまで新規確定を停止`);
    fill(d, fx, slot);
    return { message: over > 0 ? `定員を変更しました（超過 ${over} 名）` : '定員を変更しました' };
  });
}

// ---------- 操作：抽選 ----------

function fnv1a(input: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

/** 抽選プレビュー（純粋関数）。同じ応募者・定員・シードなら同じ結果になる */
export function previewLottery(d: State): LotteryPreview {
  const cap = d.slots.onsite.capacity;
  const seed = d.settings.lotterySeed;
  const apps = d.entries
    .filter((e) => e.slot === 'onsite' && e.status === 'lottery')
    .sort((a, b) => a.seq - b.seq);
  const scored = apps
    .map((e) => ({ e, score: fnv1a(`${seed}|${e.id}`) }))
    .sort((a, b) => a.score - b.score || a.e.id.localeCompare(b.e.id));
  const ranking: LotteryRank[] = scored.map((x, i) => ({
    rank: i + 1,
    entryId: x.e.id,
    personId: x.e.personId,
    name: nameOf(d, x.e.personId),
    winner: i < cap,
  }));
  const fingerprint = fnv1a(`${seed}|${cap}|${apps.map((e) => e.id).sort().join(',')}`).toString(16);
  return { fingerprint, seed, capacity: cap, applicants: apps.length, ranking };
}

/** 抽選の公開。プレビューの fingerprint が現在と違えば拒否（古いプレビューを公開させない） */
export function publishLottery(state: State, preview: LotteryPreview, actor: string): Outcome {
  return transact(state, actor, '抽選結果を公開', (d, fx) => {
    if (d.settings.onsiteMode !== 'lottery') reject('現地は抽選方式ではありません');
    if (d.settings.lotteryPublished) reject('抽選結果はすでに公開済みです（通知は再送されません）');
    if (isClosed(d)) reject('募集締切後は公開できません');
    const current = previewLottery(d);
    if (preview.fingerprint !== current.fingerprint) {
      reject('抽選プレビューが古くなっています（応募者・定員・シードが変わりました）。再プレビューしてください');
    }
    for (const r of current.ranking) {
      const e = findEntry(d, r.entryId);
      if (r.winner) {
        e.status = 'confirmed';
        e.version += 1;
        notify(d, e.personId, 'lottery', `抽選に当選しました（${r.rank}番目）。${SLOT_LABEL.onsite}を確定しました`);
        fx.push(`${e.id} 当選 → 確定`);
      } else {
        d.seq += 1;
        e.status = 'waiting';
        e.queueKey = d.seq;
        e.version += 1;
        notify(d, e.personId, 'lottery', `抽選は落選しました。抽選順位 ${r.rank} 番目の待ちに入りました`);
        fx.push(`${e.id} 落選 → 抽選順位 ${r.rank} で待ちへ`);
      }
    }
    d.settings.lotteryPublished = true;
    return { message: `抽選を公開しました（当選 ${current.ranking.filter((r) => r.winner).length} 名）` };
  });
}

// ---------- 操作：受付 ----------

/** 受付できない理由（null なら受付可能） */
export function checkInReason(d: State, e: Entry): string | null {
  if (e.checkedInAt !== undefined) return '受付済み';
  if (e.slot !== 'onsite') return 'オンライン参加のため現地受付の対象外です';
  switch (e.status) {
    case 'confirmed':
      return d.clock < d.settings.checkinOpenAt ? `受付開始（${fmt(d.settings.checkinOpenAt)}）前です` : null;
    case 'waiting':
      return '待ち中のため受付できません';
    case 'offered':
      return '回答待ちのため受付できません（承諾後に受付できます）';
    case 'lottery':
      return '抽選応募中のため受付できません';
    case 'cancelled':
      return 'キャンセル済みです';
    case 'expired':
      return '案内が期限切れ・辞退のため受付できません';
    case 'ended':
      return '募集締切により終了した申込です';
    case 'absent':
      return '欠席扱い済みのため受付できません';
  }
}

export function checkIn(state: State, entryId: string, actor: string): Outcome {
  return transact(state, actor, `${entryId} を受付`, (d, fx) => {
    const e = findEntry(d, entryId);
    const reason = checkInReason(d, e);
    if (reason === '受付済み') reject(`${e.id} は受付済みです（人数は増えません）`);
    if (reason) reject(`${e.id}：${reason}`);
    e.checkedInAt = d.clock;
    e.version += 1;
    fx.push(`${e.id}（${nameOf(d, e.personId)}）受付`);
    return { message: `${nameOf(d, e.personId)}（${e.id}）を受付しました` };
  });
}

export function revokeCheckIn(state: State, entryId: string, reason: string, actor: string): Outcome {
  return transact(state, actor, `${entryId} の受付を取消`, (d, fx) => {
    const e = findEntry(d, entryId);
    if (e.checkedInAt === undefined) reject(`${e.id} は受付済みではありません`);
    if (!reason.trim()) reject('取消理由を入力してください');
    e.checkedInAt = undefined;
    e.version += 1;
    fx.push(`${e.id} 受付取消（理由: ${reason.trim()}）`);
    return { message: '受付を取り消しました' };
  });
}

function judge(d: State, entryId: string): { verdict: BulkVerdict; reason: string; entry?: Entry } {
  const e = d.entries.find((x) => x.id === entryId);
  if (!e) return { verdict: 'unknown', reason: '申込番号が存在しません' };
  const r = checkInReason(d, e);
  if (r === null) return { verdict: 'ok', reason: '受付可能', entry: e };
  if (r === '受付済み') return { verdict: 'already', reason: '受付済み', entry: e };
  return { verdict: 'excluded', reason: r, entry: e };
}

export function parseBulkIds(text: string): string[] {
  return text
    .split(/[\s,、]+/)
    .map((s) => s.trim().toUpperCase())
    .filter((s) => s.length > 0);
}

/** 一括受付のプレビュー（純粋関数）。入力内の重複は2回目以降を「入力内で重複」とする */
export function previewBulk(state: State, text: string): BulkLine[] {
  const seen = new Set<string>();
  return parseBulkIds(text).map((id, i) => {
    if (seen.has(id)) return { line: i + 1, input: id, id, verdict: 'duplicate', reason: '入力内で重複' };
    seen.add(id);
    const j = judge(state, id);
    return { line: i + 1, input: id, id, verdict: j.verdict, reason: j.reason };
  });
}

/** 一括受付の実行。プレビューの結果は使わず、実行時点の状態で再判定する */
export function checkInBulk(state: State, text: string, actor: string): Outcome {
  return transact(state, actor, '一括受付', (d, fx) => {
    if (d.clock < d.settings.checkinOpenAt) reject(`受付開始（${fmt(d.settings.checkinOpenAt)}）前です`);
    const lines = previewBulk(d, text);
    if (lines.length === 0) reject('申込番号を入力してください');
    const details: string[] = [];
    let ok = 0;
    for (const l of lines) {
      if (l.verdict === 'duplicate') {
        details.push(`${l.line}行目 ${l.id}：入力内で重複（スキップ）`);
        continue;
      }
      const j = judge(d, l.id);
      if (j.verdict === 'ok' && j.entry) {
        j.entry.checkedInAt = d.clock;
        j.entry.version += 1;
        ok += 1;
        details.push(`${l.line}行目 ${l.id}：受付しました`);
        fx.push(`${l.id} 受付`);
      } else {
        details.push(`${l.line}行目 ${l.id}：${j.reason}（スキップ）`);
      }
    }
    return { message: `一括受付：${ok} 件受付 / ${lines.length} 行中`, details };
  });
}

/** 名前または申込番号で検索。同姓同名は申込番号で選ぶ */
export function searchEntries(d: State, query: string): Array<{ entry: Entry; name: string }> {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  return d.entries
    .map((entry) => ({ entry, name: nameOf(d, entry.personId) }))
    .filter(({ entry, name }) => entry.id.toLowerCase().includes(q) || name.toLowerCase().includes(q));
}

/** 欠席扱い。確認画面を開いた時点の version と違えば拒否（受付との競合を防ぐ） */
export function markAbsent(
  state: State,
  entryId: string,
  reason: string,
  expectedVersion: number,
  actor: string,
): Outcome {
  return transact(state, actor, `${entryId} を欠席扱い`, (d, fx) => {
    if (d.clock < d.settings.sameDayAt) reject(`当日枠の開放（${fmt(d.settings.sameDayAt)}）前のため欠席扱いにできません`);
    const e = findEntry(d, entryId);
    if (e.version !== expectedVersion) {
      const now = e.checkedInAt !== undefined ? '受付済み' : e.status;
      reject(`確認後に状態が変わったため欠席にできません（現在: ${now}、v${expectedVersion} → v${e.version}）`);
    }
    if (e.checkedInAt !== undefined) reject('受付済みのため欠席扱いにできません');
    if (e.status !== 'confirmed' || e.slot !== 'onsite') reject(`${e.id} は現地の確定者ではありません（${e.status}）`);
    if (!reason.trim()) reject('欠席扱いの理由を入力してください');
    e.status = 'absent';
    e.absentReason = reason.trim();
    e.version += 1;
    notify(d, e.personId, 'absent', '当日の受付がないため欠席扱いになりました');
    fx.push(`${e.id} 欠席扱い（理由: ${reason.trim()}）`);
    // 募集時の待ち列は再開しない。空いた席は「当日受付枠」として残る
    fx.push(`現地の当日受付枠 +1（残り ${freeSeats(d, 'onsite')} 席）`);
    return { message: `${e.id} を欠席扱いにしました` };
  });
}

/** 当日受付枠の空席に、その場の未申込者を確定・受付する */
export function walkIn(state: State, name: string, actor: string): Outcome {
  return transact(state, actor, `当日受付枠に「${name}」を確定・受付`, (d, fx) => {
    if (d.clock < d.settings.sameDayAt) reject('当日受付枠は開放前です');
    if (!name.trim()) reject('氏名を入力してください');
    if (freeSeats(d, 'onsite') <= 0) reject('当日受付枠に空席がありません');
    d.seq += 1;
    const pid = `W${d.seq}`;
    d.persons.push({ id: pid, name: name.trim(), role: 'walk-in' });
    const e = newEntry(d, pid, 'onsite', 'confirmed');
    e.walkIn = true;
    e.checkedInAt = d.clock;
    fx.push(`${e.id} 当日確定・受付（${name.trim()}）`);
    return { message: `${name.trim()}を当日枠で確定・受付しました（${e.id}）` };
  });
}

export function setLotterySeed(state: State, seed: string, actor: string): Outcome {
  return transact(state, actor, '抽選シードを変更', (d, fx) => {
    if (d.settings.onsiteMode !== 'lottery') reject('現地は抽選方式ではありません');
    if (d.settings.lotteryPublished) reject('公開後はシードを変更できません');
    d.settings.lotterySeed = seed.trim() || 'seed';
    fx.push(`シード → ${d.settings.lotterySeed}（以前のプレビューは無効）`);
    return { message: 'シードを変更しました' };
  });
}

// ---------- 時刻の進行 ----------

/**
 * 時刻を進める。期限切れ・締切を実際の発生時刻順に処理する。
 * 同時刻では「締切」を先に処理する（締切後に案内が出ないようにする）。
 */
export function advance(state: State, minutes: number, actor: string): Outcome {
  return transact(state, actor, `時刻を${minutes}分進める`, (d, fx) => {
    const target = d.clock + minutes * MIN;
    for (;;) {
      const close = d.settings.closeAt;
      const expiring = d.entries
        .filter((e) => e.status === 'offered' && (e.offerDeadline ?? Infinity) <= target)
        .sort((a, b) => (a.offerDeadline ?? 0) - (b.offerDeadline ?? 0) || a.seq - b.seq)[0];
      const closeDue = d.clock < close && close <= target;
      if (closeDue && (!expiring || close <= (expiring.offerDeadline ?? 0))) {
        d.clock = close;
        closeRecruitment(d, fx);
        continue;
      }
      if (!expiring) break;
      d.clock = expiring.offerDeadline ?? d.clock;
      const id = expiring.offerId;
      fx.push(`${expiring.id}（${nameOf(d, expiring.personId)}）の案内 ${id} 期限切れ`);
      notify(d, expiring.personId, 'expired', `案内（${id}）の期限が過ぎました。この案内は承諾できません`);
      release(d, fx, expiring, 'expired', '期限切れ');
    }
    d.clock = target;
    return { message: `${fmt(target)} まで進めました` };
  });
}

function closeRecruitment(d: State, fx: string[]): void {
  let ended = 0;
  let expired = 0;
  for (const e of d.entries) {
    if (e.status === 'offered') {
      const id = e.offerId;
      e.status = 'expired';
      e.offerId = undefined;
      e.offerDeadline = undefined;
      e.version += 1;
      if (id) closeOfferNotices(d, id, false);
      notify(d, e.personId, 'closed', '募集締切のため、未回答の案内は無効になりました');
      expired += 1;
    } else if (e.status === 'waiting' || e.status === 'lottery') {
      e.status = 'ended';
      e.version += 1;
      notify(d, e.personId, 'closed', '募集締切のため、待ち・応募は終了しました。確定は維持されます');
      ended += 1;
    }
  }
  const confirmed = d.entries.filter((e) => e.status === 'confirmed').length;
  fx.push(`募集締切 ${fmt(d.settings.closeAt)}：確定 ${confirmed} 件は維持 / 待ち・応募 ${ended} 件・未回答の案内 ${expired} 件を終了`);
}

// ---------- 通知（既読） ----------

export function markRead(state: State, notificationId: string): State {
  const d = structuredClone(state);
  const n = d.notifications.find((x) => x.id === notificationId);
  if (n) n.read = true;
  return d;
}

/** 通知の本文から、関係する申込が今どの状態か（画面表示用） */
export function findEntryPerson(state: State, entryId: string): string {
  return state.entries.find((e) => e.id === entryId)?.personId ?? '';
}

/** 運営画面用：空席・超過・待ちの一覧 */
export function slotSummary(d: State, slot: SlotId) {
  return {
    capacity: d.slots[slot].capacity,
    confirmed: d.entries.filter((e) => e.slot === slot && e.status === 'confirmed').length,
    offered: d.entries.filter((e) => e.slot === slot && e.status === 'offered').length,
    waiting: waitQueue(d, slot).length,
    free: freeSeats(d, slot),
    over: overflow(d, slot),
    suspended: d.slots[slot].suspended,
  };
}
