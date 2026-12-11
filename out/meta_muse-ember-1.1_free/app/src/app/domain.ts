// 技術勉強会デモのドメインロジック（Framework-free / 全画面操作はここへ集約）
// 画面の各ボタンから呼ばれる関数は README の「レビュー候補」と対応します。

export type PoolId = 'venueGeneral' | 'venueReserved' | 'online' | 'handsX' | 'handsY';
export type MainPool = 'venueGeneral' | 'venueReserved' | 'online';
export type HandsPool = 'handsX' | 'handsY';

export const POOL_LABEL: Record<PoolId, string> = {
  venueGeneral: '現地一般枠',
  venueReserved: '登壇者・スタッフ確保枠',
  online: 'オンライン枠',
  handsX: 'ハンズオンX',
  handsY: 'ハンズオンY',
};

export interface Person { id: string; name: string; role: 'participant' | 'staff'; note?: string }

export type MainStatus =
  | 'confirmed' | 'waiting' | 'offered' | 'invited' | 'lotteryApplied'
  | 'cancelled' | 'declinedOffer' | 'offerExpired' | 'waitEnded'
  | 'venueCancelled' | 'changed' | 'declinedInvite';

export interface MainApp {
  id: string; personId: string; pool: MainPool; status: MainStatus;
  ticketNo: string; appliedSeq: number; queueOrder: number;
  lotteryRank?: number; offerId?: string; walkIn?: boolean;
  checkedInAtMin: number | null; noShow: boolean; noShowReason?: string;
  createdAtMin: number;
}

export type HandsStatus =
  | 'confirmed' | 'waiting' | 'offered' | 'cancelled' | 'offerExpired' | 'declinedOffer'
  | 'handsCancelled' | 'releasedByOtherHands' | 'venueReleased';

export interface HandsApp {
  id: string; personId: string; pool: HandsPool; status: HandsStatus;
  ticketNo: string; appliedSeq: number; offerId?: string; createdAtMin: number;
}

export interface Offer {
  id: string; personId: string; pool: PoolId; appId: string;
  kind: 'main' | 'invite' | 'hands';
  createdAtMin: number; expiresAtMin: number;
  status: 'pending' | 'accepted' | 'declined' | 'expired' | 'cancelled';
}

export type NotifType = 'confirmed' | 'lotteryResult' | 'invite' | 'offer' | 'expired'
  | 'venueChange' | 'handsCancelled' | 'noShow' | 'applied';

export interface AppNotification {
  id: string; personId: string; type: NotifType; title: string; body: string;
  createdAtMin: number; read: boolean; responded: boolean;
  relatedOfferId?: string; dedupeKey?: string;
}

export interface HistoryEntry {
  seq: number; atMin: number; actorId: string; action: string; detail: string;
}

export interface LotteryPreview {
  id: string; seed: number; capacitySnapshot: number;
  applicantIds: string[]; applicantAppIds: string[];
  rankings: { personId: string; rank: number }[];
  winners: string[]; losersOrdered: string[];
  createdAtMin: number; basedOnVersion: number; published: boolean;
}

export interface Announcement {
  id: string; title: string; newVenueName: string; message: string;
  status: 'draft' | 'previewed' | 'published';
  previewTargetIds?: string[]; previewVersion?: number;
}

export interface VenueSwitchPreview {
  id: string; targetIds: string[];
  venueConfirmed: string[]; venueWaitingOffered: string[];
  invites: string[]; handsPersons: string[]; notifyTargets: string[];
  createdAtMin: number; basedOnVersion: number;
}

export interface State {
  version: number;
  nowMin: number;
  actorId: string;
  persons: Person[];
  recruitStartMin: number; recruitDeadlineMin: number;
  receptionStartMin: number; sameDayReleaseMin: number;
  offerMinutes: number;
  capacities: Record<PoolId, number>;
  generalMode: 'fcfs' | 'lottery';
  lotteryPublishedPreviewId?: string;
  venueClosed: boolean; venueClosedReason?: string;
  venueName: string;
  handsCancelled: Record<HandsPool, boolean>;
  deadlineProcessed: boolean;
  mainApps: MainApp[]; handsApps: HandsApp[]; offers: Offer[];
  notifications: AppNotification[]; history: HistoryEntry[];
  lotteryPreview: LotteryPreview | null;
  announcements: Announcement[];
  venueSwitchPreview: VenueSwitchPreview | null;
  dedupeKeys: string[];
  counters: { main: number; hands: number; offer: number; notif: number; hist: number; ann: number; lottery: number; venueSwitch: number; seq: number };
  ticketCounters: Record<string, number>;
}

export interface OpResult {
  ok: boolean; message: string; effects?: string[]; already?: boolean;
  impact?: VenueSwitchPreview; previewTargets?: string[];
}

const ACTIVE_MAIN: MainStatus[] = ['confirmed', 'waiting', 'offered', 'invited', 'lotteryApplied'];
const fail = (message: string): OpResult => ({ ok: false, message });
function succeed(state: State, message: string, effects: string[] = []): OpResult {
  state.version++; return { ok: true, message, effects };
}

export const fmt = (min: number): string => {
  const h = Math.floor(min / 60), m = min % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
};
export const parseTime = (s: string): number | null => {
  const m = /^(\d{1,2}):(\d{2})$/.exec(s.trim()); if (!m) return null;
  return Number(m[1]) * 60 + Number(m[2]);
};
export const personOf = (s: State, id: string) => s.persons.find(p => p.id === id);
export const personLabel = (s: State, id: string) => { const p = personOf(s, id); return p ? `${id}・${p.name}` : id; };

function nextTicket(s: State, prefix: string): string {
  s.ticketCounters[prefix] = (s.ticketCounters[prefix] ?? 0) + 1;
  return `${prefix}-${String(s.ticketCounters[prefix]).padStart(3, '0')}`;
}
function ticketPrefix(pool: MainPool | HandsPool, walkIn = false): string {
  if (walkIn) return 'W';
  return pool === 'venueGeneral' ? 'V' : pool === 'venueReserved' ? 'R' : pool === 'online' ? 'O' : pool === 'handsX' ? 'HX' : 'HY';
}

export function log(s: State, actorId: string, action: string, detail: string): void {
  s.history.push({ seq: ++s.counters.hist, atMin: s.nowMin, actorId, action, detail });
}
export function notify(s: State, personId: string, type: NotifType, title: string, body: string, dedupeKey?: string, relatedOfferId?: string): boolean {
  if (dedupeKey) {
    if (s.dedupeKeys.includes(dedupeKey)) return false;
    s.dedupeKeys.push(dedupeKey);
  }
  s.notifications.push({
    id: `N-${++s.counters.notif}`, personId, type, title, body,
    createdAtMin: s.nowMin, read: false, responded: false, relatedOfferId, dedupeKey,
  });
  return true;
}

// ---------- 参照ヘルパー ----------
export const activeMainApp = (s: State, personId: string) =>
  s.mainApps.find(a => a.personId === personId && ACTIVE_MAIN.includes(a.status));
export const latestMainApp = (s: State, personId: string) =>
  [...s.mainApps].reverse().find(a => a.personId === personId);
export const activeHandsApp = (s: State, personId: string, pool: HandsPool) =>
  s.handsApps.find(a => a.personId === personId && a.pool === pool && ['confirmed', 'waiting', 'offered'].includes(a.status));
export const activeHandsApps = (s: State, personId: string) =>
  s.handsApps.filter(a => a.personId === personId && ['confirmed', 'waiting', 'offered'].includes(a.status));

export function mainAppByTicket(s: State, ticket: string): MainApp | undefined {
  const t = ticket.trim().toUpperCase();
  return [...s.mainApps].reverse().find(a => a.ticketNo.toUpperCase() === t);
}
export function isVenueConfirmed(s: State, personId: string): boolean {
  const a = activeMainApp(s, personId);
  return !!a && a.status === 'confirmed' && (a.pool === 'venueGeneral' || a.pool === 'venueReserved') && !a.noShow;
}
export function effectiveConfirmedMain(s: State, pool: MainPool): MainApp[] {
  return s.mainApps.filter(a => a.pool === pool && a.status === 'confirmed' && !a.noShow);
}
export function pendingOffers(s: State, pool: PoolId): Offer[] {
  return s.offers.filter(o => o.pool === pool && o.status === 'pending');
}
export function mainWaiters(s: State, pool: MainPool): MainApp[] {
  return s.mainApps.filter(a => a.pool === pool && a.status === 'waiting')
    .sort((a, b) => a.queueOrder - b.queueOrder || a.appliedSeq - b.appliedSeq);
}
export function handsWaiters(s: State, pool: HandsPool): HandsApp[] {
  return s.handsApps.filter(a => a.pool === pool && a.status === 'waiting')
    .sort((a, b) => a.appliedSeq - b.appliedSeq);
}
export function poolOccupied(s: State, pool: PoolId): number {
  if (pool === 'handsX' || pool === 'handsY') {
    return s.handsApps.filter(a => a.pool === pool && a.status === 'confirmed').length
      + pendingOffers(s, pool).length;
  }
  return effectiveConfirmedMain(s, pool).length + pendingOffers(s, pool).length;
}
export function poolConfirmedCount(s: State, pool: PoolId): number {
  if (pool === 'handsX' || pool === 'handsY') return s.handsApps.filter(a => a.pool === pool && a.status === 'confirmed').length;
  return effectiveConfirmedMain(s, pool).length;
}
export const seatsFree = (s: State, pool: PoolId) => s.capacities[pool] - poolOccupied(s, pool);
export const overCapacity = (s: State, pool: PoolId) => Math.max(0, poolOccupied(s, pool) - s.capacities[pool]);
export const isStaff = (s: State, id: string) => personOf(s, id)?.role === 'staff';
export const recruitmentOpen = (s: State) => s.nowMin >= s.recruitStartMin && s.nowMin < s.recruitDeadlineMin;

// ---------- 繰り上げ（案内）の中核 ----------
function createOffer(s: State, personId: string, pool: PoolId, appId: string, kind: Offer['kind'], effects: string[]): Offer {
  const isMain = kind !== 'hands';
  const expires = isMain ? Math.min(s.nowMin + s.offerMinutes, s.recruitDeadlineMin) : s.nowMin + s.offerMinutes;
  const offer: Offer = {
    id: `OF-${++s.counters.offer}`, personId, pool, appId, kind,
    createdAtMin: s.nowMin, expiresAtMin: expires, status: 'pending',
  };
  s.offers.push(offer);
  effects.push(`${POOL_LABEL[pool]}: ${personLabel(s, personId)}へ案内（${offer.id}・期限${fmt(expires)}）`);
  notify(s, personId, kind === 'invite' ? 'invite' : 'offer',
    kind === 'invite' ? '招待が届きました' : `${POOL_LABEL[pool]}の繰り上げ案内`,
    `${POOL_LABEL[pool]}の席を取り置きしました。期限は${fmt(expires)}です。期限ちょうどの承諾はできません。`,
    `offer:${offer.id}`, offer.id);
  return offer;
}

/** 空席がある間、待ち先頭へ順に案内する。1案内で1席を取り置く。 */
export function tryOffers(s: State, pool: PoolId, effects: string[] = []): void {
  if (pool === 'venueGeneral' && s.venueClosed) return;
  if (pool === 'venueReserved' && s.venueClosed) return;
  if ((pool === 'handsX' || pool === 'handsY') && s.handsCancelled[pool]) return;
  const isHands = pool === 'handsX' || pool === 'handsY';
  if (!isHands && pool !== 'venueReserved' && !recruitmentOpen(s)) return;
  if (!isHands && s.nowMin >= s.recruitDeadlineMin) return;
  let guard = 0;
  while (seatsFree(s, pool) > 0 && guard++ < 100) {
    if (isHands) {
      const head = handsWaiters(s, pool)[0]; if (!head) break;
      const other = activeHandsApps(s, head.personId).find(a => a.pool !== pool && a.status === 'confirmed');
      if (other || !isVenueConfirmed(s, head.personId)) { head.status = other ? 'releasedByOtherHands' : 'venueReleased'; continue; }
      head.status = 'offered';
      const o = createOffer(s, head.personId, pool, head.id, 'hands', effects);
      head.offerId = o.id;
    } else if (pool === 'venueReserved') {
      break; // 確保枠は招待のみ（待ち列なし）
    } else {
      const head = mainWaiters(s, pool)[0]; if (!head) break;
      if (activeMainApp(s, head.personId)?.id !== head.id) { head.status = 'cancelled'; continue; }
      head.status = 'offered';
      const o = createOffer(s, head.personId, pool, head.id, 'main', effects);
      head.offerId = o.id;
    }
  }
}

function cancelOfferRecord(s: State, offerId: string | undefined, status: Offer['status']): void {
  if (!offerId) return;
  const o = s.offers.find(x => x.id === offerId && x.status === 'pending');
  if (o) o.status = status;
}
function releaseHandsForPerson(s: State, personId: string, effects: string[], exceptPool?: HandsPool, status: HandsStatus = 'venueReleased'): void {
  for (const h of activeHandsApps(s, personId)) {
    if (exceptPool && h.pool === exceptPool) continue;
    if (h.status === 'offered') cancelOfferRecord(s, h.offerId, 'cancelled');
    h.status = status;
    effects.push(`${POOL_LABEL[h.pool]}の申込を解放（${personLabel(s, personId)}）`);
    tryOffers(s, h.pool, effects);
  }
}
function expireOfferAt(s: State, offer: Offer, effects: string[]): void {
  offer.status = 'expired';
  if (offer.kind === 'hands') {
    const h = s.handsApps.find(a => a.id === offer.appId);
    if (h && h.status === 'offered') h.status = 'offerExpired';
  } else {
    const a = s.mainApps.find(x => x.id === offer.appId);
    if (a && (a.status === 'offered' || a.status === 'invited')) {
      a.status = offer.pool === 'venueReserved' ? 'offerExpired' : 'offerExpired';
    }
  }
  effects.push(`${offer.id} の期限切れ（${fmt(offer.expiresAtMin)}）→ ${personLabel(s, offer.personId)} の案内を解放`);
  notify(s, offer.personId, 'expired', '案内期限が切れました',
    `${POOL_LABEL[offer.pool]}の案内（${offer.id}）は期限切れです。再度並ぶ場合は最後尾になります。`,
    `expired:${offer.id}`);
  log(s, 'system', 'expireOffer', `${offer.id} 期限切れ → ${POOL_LABEL[offer.pool]}解放／${personLabel(s, offer.personId)}`);
  tryOffers(s, offer.pool, effects);
}
function deadlineCleanup(s: State, effects: string[]): void {
  if (s.deadlineProcessed) return;
  s.deadlineProcessed = true;
  for (const o of s.offers.filter(o => o.status === 'pending' && o.kind !== 'hands')) {
    o.status = 'cancelled';
    const a = s.mainApps.find(x => x.id === o.appId);
    if (a && (a.status === 'offered' || a.status === 'invited')) a.status = 'waitEnded';
    notify(s, o.personId, 'expired', '募集締切により案内が終了しました', `${POOL_LABEL[o.pool]}の取り置きは募集締切で終了しました。`, `deadline-offer:${o.id}`);
  }
  for (const a of s.mainApps) {
    if (a.status === 'waiting' || a.status === 'lotteryApplied') {
      a.status = 'waitEnded';
      notify(s, a.personId, 'expired', '募集締切により待ちが終了しました', `${POOL_LABEL[a.pool]}の待ちは募集締切で終了しました。確定は維持されます。`, `deadline-wait:${a.id}`);
    }
  }
  effects.push('募集締切（19:00想定）: 待ち・取り置きを終了、確定者は維持');
  log(s, 'system', 'recruitDeadline', '募集締切: 待ちと取り置きを終了／確定者は維持');
}

// ---------- 時刻進行（発生時刻順にタイマー処理） ----------
export function advanceTime(s: State, minutes: number, actorId: string): OpResult {
  if (!Number.isFinite(minutes) || minutes <= 0) return fail('進める分数は正の数を指定してください。');
  const target = s.nowMin + minutes;
  const effects: string[] = [];
  let guard = 0;
  while (guard++ < 200) {
    const pending = s.offers.filter(o => o.status === 'pending' && o.expiresAtMin <= target)
      .sort((a, b) => a.expiresAtMin - b.expiresAtMin || a.createdAtMin - b.createdAtMin)[0];
    const deadlineAt = !s.deadlineProcessed && target >= s.recruitDeadlineMin ? s.recruitDeadlineMin : Infinity;
    if (pending && pending.expiresAtMin <= deadlineAt) {
      s.nowMin = Math.max(s.nowMin, pending.expiresAtMin);
      expireOfferAt(s, pending, effects);
      continue;
    }
    if (deadlineAt !== Infinity && s.nowMin <= deadlineAt) {
      s.nowMin = deadlineAt;
      deadlineCleanup(s, effects);
      continue;
    }
    break;
  }
  s.nowMin = target;
  log(s, actorId, 'advanceTime', `${minutes}分進めて ${fmt(target)} に（発生順に期限処理${effects.length ? ': ' + effects.join('／') : 'なし'}）`);
  s.version++;
  return { ok: true, message: `${minutes}分進めて ${fmt(target)} になりました。`, effects };
}

// ---------- 申込共通 ----------
function makeMainApp(s: State, personId: string, pool: MainPool, status: MainStatus, opts: { walkIn?: boolean; queueOrder?: number } = {}): MainApp {
  const seq = ++s.counters.seq;
  const app: MainApp = {
    id: `M-${++s.counters.main}`, personId, pool, status,
    ticketNo: nextTicket(s, ticketPrefix(pool, opts.walkIn)), walkIn: opts.walkIn,
    appliedSeq: seq, queueOrder: opts.queueOrder ?? seq,
    checkedInAtMin: null, noShow: false, createdAtMin: s.nowMin,
  };
  s.mainApps.push(app);
  return app;
}
function tailQueueOrder(s: State, pool: MainPool): number {
  const ws = s.mainApps.filter(a => a.pool === pool && ['waiting', 'offered', 'invited', 'lotteryApplied'].includes(a.status));
  return ws.length ? Math.max(...ws.map(a => a.queueOrder)) + 1 : s.counters.seq + 1;
}
function confirmMainApp(s: State, app: MainApp, effects: string[], notifyResult = true): void {
  app.status = 'confirmed';
  effects.push(`${POOL_LABEL[app.pool]}で確定（${app.ticketNo}・${personLabel(s, app.personId)}）`);
  if (notifyResult) notify(s, app.personId, 'confirmed', `${POOL_LABEL[app.pool]}で確定しました`,
    `申込番号 ${app.ticketNo} で確定しました。`, `confirmed:${app.id}`);
}

export function setActor(s: State, actorId: string): OpResult {
  if (!personOf(s, actorId)) return fail('不明な操作者です。');
  s.actorId = actorId;
  log(s, actorId, 'setActor', `操作者を ${personLabel(s, actorId)} に切替え`);
  return succeed(s, `操作者を ${personLabel(s, actorId)} に切り替えました。`);
}

/** 先着申込 / 抽選応募（現地一般・抽選モード時は公開まで応募状態） */
export function applyMain(s: State, actorId: string, personId: string, pool: MainPool): OpResult {
  if (actorId !== personId) return fail('申込は本人だけが行えます（参加者として切替えてください）。');
  if (pool === 'venueReserved') return fail('登壇者・スタッフ枠は招待のみです。直接申込はできません。');
  if (activeMainApp(s, personId)) return fail('すでに有効な申込があります。現地・オンライン・招待を同時に複数持てません。');
  if ((pool === 'venueGeneral') && s.venueClosed) return fail('現地開催は取りやめられています（オンラインのみ）。');
  if (!recruitmentOpen(s)) return fail(`現在は募集期間外です（${fmt(s.recruitStartMin)}〜${fmt(s.recruitDeadlineMin)}）。`);
  const effects: string[] = [];
  if (pool === 'venueGeneral' && s.generalMode === 'lottery' && !s.lotteryPublishedPreviewId) {
    const app = makeMainApp(s, personId, pool, 'lotteryApplied');
    log(s, actorId, 'applyLottery', `${personLabel(s, personId)} が抽選に応募（${app.ticketNo}）`);
    effects.push(`抽選応募を受付（${app.ticketNo}）`);
    return succeed(s, '抽選に応募しました。結果公開まで確定・待ちは決まりません。', effects);
  }
  const hasQueueAhead = mainWaiters(s, pool).length > 0 || pendingOffers(s, pool).length > 0;
  if (seatsFree(s, pool) > 0 && !hasQueueAhead) {
    const app = makeMainApp(s, personId, pool, 'confirmed');
    confirmMainApp(s, app, effects);
  } else {
    const app = makeMainApp(s, personId, pool, 'waiting', { queueOrder: tailQueueOrder(s, pool) });
    effects.push(`${POOL_LABEL[pool]}は満席のため待ち登録（${app.ticketNo}・順位${mainWaiters(s, pool).findIndex(a => a.id === app.id) + 1}位）`);
  }
  log(s, actorId, 'applyMain', `${personLabel(s, personId)} → ${POOL_LABEL[pool]}に申込。${effects.join('／')}`);
  return succeed(s, effects.join('。'), effects);
}

/** 本人キャンセル。解放した枠は待ち先頭へ案内する。 */
export function cancelMainApplication(s: State, actorId: string, personId: string): OpResult {
  const app = activeMainApp(s, personId);
  if (!app) return fail('有効な申込がありません。');
  if (actorId !== personId) return fail('キャンセルは本人だけが行えます。');
  if (app.checkedInAtMin !== null) return fail('受付済みの申込は本人からキャンセルできません。');
  const effects: string[] = [`${personLabel(s, personId)}の${POOL_LABEL[app.pool]}申込（${app.ticketNo}）をキャンセル`];
  const wasVenue = (app.pool === 'venueGeneral' || app.pool === 'venueReserved') && app.status === 'confirmed';
  if (app.status === 'offered' || app.status === 'invited') cancelOfferRecord(s, app.offerId, 'cancelled');
  app.status = 'cancelled';
  if (wasVenue) {
    releaseHandsForPerson(s, personId, effects);
  }
  log(s, actorId, 'cancelMainApplication', effects.join('／'));
  tryOffers(s, app.pool, effects);
  return succeed(s, '申込をキャンセルしました。', effects);
}

/** 案内の承諾。offerIdが現在の案内と一致し、期限ちょうどでないこと。 */
export function acceptOffer(s: State, actorId: string, personId: string, offerId: string): OpResult {
  const offer = s.offers.find(o => o.id === offerId);
  if (!offer) return fail('案内が見つかりません。');
  if (offer.personId !== personId) return fail('この案内はあなたのものではありません。');
  if (offer.status !== 'pending') return fail(`この案内（${offerId}）はすでに${offer.status === 'accepted' ? '承諾済み' : offer.status === 'expired' ? '期限切れ' : offer.status === 'declined' ? '辞退済み' : '終了'}です。古い通知からは承諾できません。`);
  if (s.nowMin >= offer.expiresAtMin) return fail(`案内期限（${fmt(offer.expiresAtMin)}）ちょうど／超過のため承諾できません（現在 ${fmt(s.nowMin)}）。`);
  const effects: string[] = [];
  if (offer.kind === 'hands') {
    const h = s.handsApps.find(a => a.id === offer.appId);
    if (!h || h.status !== 'offered') return fail('現在のハンズオン案内ではありません（古い通知です）。');
    if (!isVenueConfirmed(s, personId)) return fail('現地確定者でないためハンズオンは確定できません。');
    const otherConfirmed = activeHandsApps(s, personId).find(a => a.pool !== offer.pool && a.status === 'confirmed');
    if (otherConfirmed) return fail('すでに片方のハンズオンが確定しているため、両方には確定できません。');
    offer.status = 'accepted'; h.status = 'confirmed';
    effects.push(`${POOL_LABEL[offer.pool]}で確定（${h.ticketNo}・${personLabel(s, personId)}）`);
    notify(s, personId, 'confirmed', `${POOL_LABEL[offer.pool]}で確定しました`, `申込番号 ${h.ticketNo} で確定しました。`, `hands-confirmed:${h.id}`);
    // 片方が確定したら、もう片方の待ち・取り置きを解放して繰り上げる
    releaseHandsForPerson(s, personId, effects, offer.pool as HandsPool, 'releasedByOtherHands');
  } else {
    const app = s.mainApps.find(a => a.id === offer.appId);
    if (!app || !(app.status === 'offered' || app.status === 'invited')) return fail('現在の案内ではありません（古い通知です）。');
    if (activeMainApp(s, personId)?.id !== app.id) return fail('すでに別の有効な申込があるため承諾できません。');
    offer.status = 'accepted';
    confirmMainApp(s, app, effects);
  }
  const n = s.notifications.find(x => x.relatedOfferId === offerId && x.personId === personId);
  if (n) n.responded = true;
  log(s, actorId, 'acceptOffer', `${personLabel(s, personId)} が案内 ${offer.id} を承諾。${effects.join('／')}`);
  return succeed(s, '案内を承諾して確定しました。', effects);
}

export function declineOffer(s: State, actorId: string, personId: string, offerId: string): OpResult {
  const offer = s.offers.find(o => o.id === offerId);
  if (!offer || offer.status !== 'pending' || offer.personId !== personId) return fail('この案内には回答できません（古い通知か終了済みです）。');
  if (s.nowMin >= offer.expiresAtMin) return fail('案内期限を過ぎているため辞退できません。');
  const effects: string[] = [];
  offer.status = 'declined';
  if (offer.kind === 'hands') {
    const h = s.handsApps.find(a => a.id === offer.appId);
    if (h) h.status = 'declinedOffer';
  } else {
    const app = s.mainApps.find(a => a.id === offer.appId);
    if (app) app.status = offer.pool === 'venueReserved' ? 'declinedInvite' : 'declinedOffer';
  }
  effects.push(`${POOL_LABEL[offer.pool]}の案内を辞退（${personLabel(s, personId)}）／席を解放`);
  const n = s.notifications.find(x => x.relatedOfferId === offerId && x.personId === personId);
  if (n) n.responded = true;
  log(s, actorId, 'declineOffer', effects.join('／'));
  tryOffers(s, offer.pool, effects);
  return succeed(s, '案内を辞退しました。再度並ぶ場合は最後尾になります。', effects);
}

/** 期限切れ・辞退後に並び直す（最後尾） */
export function rejoinWaitlist(s: State, actorId: string, personId: string, pool: PoolId): OpResult {
  if (actorId !== personId) return fail('並び直しは本人だけが行えます。');
  const effects: string[] = [];
  if (pool === 'handsX' || pool === 'handsY') {
    if (s.handsCancelled[pool]) return fail('そのハンズオンは中止されています。');
    let h = activeHandsApps(s, personId).find(a => a.pool === pool);
    const inactive = [...s.handsApps].reverse().find(a => a.personId === personId && a.pool === pool && (a.status === 'offerExpired' || (a.status as string) === 'declinedOffer'));
    if (h) return fail('すでにその枠で有効な申込があります。');
    if (!inactive) return fail('並び直せる期限切れの申込がありません。');
    if (!isVenueConfirmed(s, personId)) return fail('現地確定者でないためハンズオンに並び直せません。');
    if (activeHandsApps(s, personId).some(a => a.status === 'confirmed')) return fail('すでに片方のハンズオンが確定しています。');
    inactive.status = 'waiting'; inactive.appliedSeq = ++s.counters.seq;
    effects.push(`${POOL_LABEL[pool]}の待ち列の最後尾に並び直し`);
    log(s, actorId, 'rejoinWaitlist', `${personLabel(s, personId)} ${effects.join('／')}`);
    // 空席があれば即案内（待ち先頭が自分以外なら自分は待つ）
    tryOffers(s, pool, effects);
    return succeed(s, '待ち列の最後尾に並び直しました。', effects);
  }
  const app = latestMainApp(s, personId);
  if (!app || app.pool !== pool || !(app.status === 'offerExpired' || app.status === 'declinedOffer')) return fail('並び直せる期限切れの申込がありません。');
  if (activeMainApp(s, personId)) return fail('すでに有効な申込があります。');
  if (!recruitmentOpen(s)) return fail('現在は募集期間外のため並び直せません。');
  app.status = 'waiting'; app.queueOrder = tailQueueOrder(s, pool); app.appliedSeq = ++s.counters.seq;
  effects.push(`${POOL_LABEL[pool]}の待ち列の最後尾に並び直し`);
  log(s, actorId, 'rejoinWaitlist', `${personLabel(s, personId)} ${effects.join('／')}`);
  tryOffers(s, pool, effects);
  return succeed(s, '待ち列の最後尾に並び直しました。', effects);
}

/** 参加方法の変更（現地⇔オンライン）。待っている人を追い越さない。 */
export function changeParticipation(s: State, actorId: string, personId: string, targetPool: 'venueGeneral' | 'online'): OpResult {
  if (actorId !== personId) return fail('参加方法の変更は本人だけが行えます。');
  const app = activeMainApp(s, personId);
  if (!app || app.status !== 'confirmed') return fail('確定者だけが参加方法を変更できます。');
  if (app.checkedInAtMin !== null) return fail('受付済みの申込は変更できません。');
  if (!recruitmentOpen(s)) return fail('募集期間外のため参加方法を変更できません。');
  const isVenue = (p: string) => p === 'venueGeneral' || p === 'venueReserved';
  if (isVenue(app.pool) === isVenue(targetPool)) return fail('すでにその参加方法です。');
  if (targetPool === 'venueGeneral' && s.venueClosed) return fail('現地開催は取りやめられています。');
  if (targetPool === 'venueGeneral' && s.generalMode === 'lottery' && !s.lotteryPublishedPreviewId) return fail('抽選枠への切り替えは結果公開後に限ります。');
  if (seatsFree(s, targetPool) <= 0 || mainWaiters(s, targetPool).length > 0 || pendingOffers(s, targetPool).length > 0) {
    return fail(`変更先（${POOL_LABEL[targetPool]}）に空きがないか待っている人がいるため、元の申込を維持します。`);
  }
  const effects: string[] = [`${personLabel(s, personId)}: ${POOL_LABEL[app.pool]} → ${POOL_LABEL[targetPool]}に変更`];
  const old = app;
  old.status = 'changed';
  if (isVenue(old.pool)) releaseHandsForPerson(s, personId, effects);
  const created = makeMainApp(s, personId, targetPool, 'confirmed');
  confirmMainApp(s, created, effects);
  log(s, actorId, 'changeParticipation', effects.join('／'));
  tryOffers(s, old.pool, effects);
  return succeed(s, '参加方法を変更しました。', effects);
}

// ---------- 招待・確保枠移管 ----------
export function sendSpeakerStaffInvitation(s: State, actorId: string, targetPersonId: string): OpResult {
  if (!isStaff(s, actorId)) return fail('招待は運営スタッフだけが出せます。');
  if (!personOf(s, targetPersonId) || personOf(s, targetPersonId)?.role !== 'participant') return fail('招待対象の参加者を選んでください。');
  if (activeMainApp(s, targetPersonId)) return fail('対象者はすでに有効な申込を持っています。');
  if (s.venueClosed) return fail('現地開催は取りやめられています。');
  if (s.nowMin >= s.recruitDeadlineMin) return fail('募集締切後は招待を出せません。');
  if (seatsFree(s, 'venueReserved') <= 0) return fail('確保枠の空きがありません（先に一般枠へ移すか、定員を変更してください）。');
  const effects: string[] = [];
  const app = makeMainApp(s, targetPersonId, 'venueReserved', 'invited');
  const offer = createOffer(s, targetPersonId, 'venueReserved', app.id, 'invite', effects);
  app.offerId = offer.id;
  log(s, actorId, 'sendSpeakerStaffInvitation', `${personLabel(s, targetPersonId)} へ確保枠から招待（${offer.id}・期限${fmt(offer.expiresAtMin)}）。承諾まで席を取り置き`);
  return succeed(s, `招待を送りました（期限 ${fmt(offer.expiresAtMin)}）。`, effects);
}

export function transferReservedToGeneral(s: State, actorId: string): OpResult {
  if (!isStaff(s, actorId)) return fail('移管は運営スタッフだけが行えます。');
  const unused = s.capacities.venueReserved - poolOccupied(s, 'venueReserved');
  if (unused <= 0) return fail('使われていない確保枠がありません。');
  if (s.venueClosed) return fail('現地開催は取りやめられています。');
  s.capacities.venueReserved--; s.capacities.venueGeneral++;
  const effects = [`登壇者・スタッフ枠 ${s.capacities.venueReserved}席 / 現地一般枠 ${s.capacities.venueGeneral}席 に移管`];
  log(s, actorId, 'transferReservedToGeneral', effects.join('／'));
  tryOffers(s, 'venueGeneral', effects);
  return succeed(s, '確保枠1席を一般枠へ移しました。', effects);
}

// ---------- 抽選 ----------
function fnv(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) { h ^= text.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}
export function lotteryHashScore(seed: number, appId: string, personId: string): number {
  return fnv(`${seed}|${appId}|${personId}`);
}
export function currentLotteryApplicants(s: State): MainApp[] {
  return s.mainApps.filter(a => a.pool === 'venueGeneral' && a.status === 'lotteryApplied').sort((a, b) => a.appliedSeq - b.appliedSeq);
}
export function previewLottery(s: State, actorId: string, seed: number): OpResult {
  if (!isStaff(s, actorId)) return fail('抽選プレビューは運営スタッフだけが行えます。');
  if (s.generalMode !== 'lottery') return fail('現地一般枠が抽選モードではありません（設定で抽選を選んでください）。');
  const applicants = currentLotteryApplicants(s);
  const ranked = [...applicants].sort((a, b) =>
    lotteryHashScore(seed, a.id, a.personId) - lotteryHashScore(seed, b.id, b.personId)
    || a.personId.localeCompare(b.personId));
  const free = Math.max(0, seatsFree(s, 'venueGeneral'));
  const winners = ranked.slice(0, free).map(a => a.personId);
  const losers = ranked.slice(free).map(a => a.personId);
  const preview: LotteryPreview = {
    id: `LP-${++s.counters.lottery}`, seed, capacitySnapshot: s.capacities.venueGeneral,
    applicantIds: applicants.map(a => a.personId), applicantAppIds: applicants.map(a => a.id),
    rankings: ranked.map((a, i) => ({ personId: a.personId, rank: i + 1 })),
    winners, losersOrdered: losers, createdAtMin: s.nowMin, basedOnVersion: s.version, published: false,
  };
  s.lotteryPreview = preview;
  log(s, actorId, 'previewLottery', `シード${seed}で抽選をプレビュー（当選:${winners.join(',')||'なし'}／落選順:${losers.join(',')||'なし'}）`);
  return succeed(s, `抽選をプレビューしました（${preview.id}）。応募者・定員・シードが変わるとこのプレビューは公開できません。`);
}
export function publishLotteryPreview(s: State, actorId: string, previewId: string): OpResult {
  if (!isStaff(s, actorId)) return fail('抽選公開は運営スタッフだけが行えます。');
  const preview = s.lotteryPreview;
  if (!preview || preview.id !== previewId) return fail('プレビューが見つかりません。新しいプレビューを作成してください（古いプレビューは公開できません）。');
  if (preview.published) return { ok: true, already: true, message: 'この抽選結果はすでに公開済みです。二重に確定・通知しません。' };
  const applicants = currentLotteryApplicants(s);
  const idsNow = applicants.map(a => a.personId).sort().join(',');
  const idsPrev = [...preview.applicantIds].sort().join(',');
  if (idsNow !== idsPrev) return fail('応募者がプレビュー後に変わったため公開できません。新しいプレビューを作成してください。');
  if (s.capacities.venueGeneral !== preview.capacitySnapshot) return fail('定員がプレビュー後に変わったため公開できません。新しいプレビューを作成してください。');
  const effects: string[] = [];
  const free = Math.max(0, seatsFree(s, 'venueGeneral'));
  const winners = preview.winners.slice(0, free);
  const overflowWinners = preview.winners.slice(free);
  const losers = [...overflowWinners, ...preview.losersOrdered];
  for (const pid of winners) {
    const app = applicants.find(a => a.personId === pid)!;
    app.lotteryRank = preview.rankings.find(r => r.personId === pid)?.rank;
    app.status = 'confirmed';
    effects.push(`当選確定 ${personLabel(s, pid)}（${app.ticketNo}）`);
    notify(s, pid, 'lotteryResult', '抽選結果：当選しました', `${POOL_LABEL.venueGeneral}の抽選で当選しました（${app.ticketNo}）。`, `lottery:${preview.id}:${pid}`);
  }
  losers.forEach((pid, i) => {
    const app = applicants.find(a => a.personId === pid)!;
    app.lotteryRank = preview.rankings.find(r => r.personId === pid)?.rank;
    app.status = 'waiting'; app.queueOrder = 100000 + (preview.rankings.find(r => r.personId === pid)?.rank ?? i + 1);
    effects.push(`落選→待ち${i + 1}順 ${personLabel(s, pid)}`);
    notify(s, pid, 'lotteryResult', '抽選結果：落選（待ち）', `${POOL_LABEL.venueGeneral}の抽選は落選です。待ち順位は抽選順位順です。`, `lottery:${preview.id}:${pid}`);
  });
  preview.published = true;
  s.lotteryPublishedPreviewId = preview.id;
  log(s, actorId, 'publishLotteryPreview', `${preview.id} を公開。${effects.join('／')}`);
  return succeed(s, '抽選結果を公開しました。公開後のキャンセル・増枠でもこの順位を維持します。', effects);
}
export function setGeneralMode(s: State, actorId: string, mode: 'fcfs' | 'lottery'): OpResult {
  if (!isStaff(s, actorId)) return fail('方式の変更は運営スタッフだけが行えます。');
  if (s.nowMin >= s.recruitStartMin) return fail(`先着／抽選の選択は募集開始（${fmt(s.recruitStartMin)}）前に限ります。現在 ${fmt(s.nowMin)} です。`);
  if (s.lotteryPublishedPreviewId) return fail('抽選結果は公開済みのため方式を変更できません。');
  s.generalMode = mode;
  log(s, actorId, 'setGeneralMode', `現地一般枠を ${mode === 'lottery' ? '抽選' : '先着'} に設定`);
  return succeed(s, `現地一般枠を${mode === 'lottery' ? '抽選' : '先着'}に設定しました。`);
}

// ---------- ハンズオン ----------
export function applyForHandsOn(s: State, actorId: string, personId: string, pool: HandsPool): OpResult {
  if (actorId !== personId) return fail('ハンズオン申込は本人だけが行えます。');
  if (s.handsCancelled[pool]) return fail('そのハンズオンは中止されています。');
  if (!isVenueConfirmed(s, personId)) return fail('ハンズオンは現地確定者だけが申し込めます。');
  if (activeHandsApps(s, personId).some(a => a.status === 'confirmed')) return fail('すでに片方のハンズオンが確定しています。');
  if (activeHandsApp(s, personId, pool)) return fail('すでにその枠で有効な申込があります。');
  const effects: string[] = [];
  const hasQueueAhead = handsWaiters(s, pool).length > 0 || pendingOffers(s, pool).length > 0;
  let app: HandsApp = {
    id: `H-${++s.counters.hands}`, personId, pool, status: 'waiting',
    ticketNo: nextTicket(s, ticketPrefix(pool)), appliedSeq: ++s.counters.seq, createdAtMin: s.nowMin,
  };
  if (seatsFree(s, pool) > 0 && !hasQueueAhead) {
    app.status = 'confirmed'; s.handsApps.push(app);
    effects.push(`${POOL_LABEL[pool]}で確定（${app.ticketNo}）`);
    notify(s, personId, 'confirmed', `${POOL_LABEL[pool]}で確定しました`, `申込番号 ${app.ticketNo} で確定しました。`, `hands-confirmed:${app.id}`);
    releaseHandsForPerson(s, personId, effects, pool, 'releasedByOtherHands');
  } else {
    s.handsApps.push(app);
    effects.push(`${POOL_LABEL[pool]}は満席のため待ち登録`);
    tryOffers(s, pool, effects);
  }
  log(s, actorId, 'applyForHandsOn', `${personLabel(s, personId)} ${effects.join('／')}`);
  return succeed(s, effects.join('。'), effects);
}

export function cancelHandsOnOnly(s: State, actorId: string, personId: string, pool: HandsPool): OpResult {
  if (actorId !== personId) return fail('ハンズオンのキャンセルは本人だけが行えます。');
  const h = activeHandsApp(s, personId, pool);
  if (!h) return fail('その枠に有効なハンズオン申込がありません。');
  const effects: string[] = [`${POOL_LABEL[pool]}だけをキャンセル（${personLabel(s, personId)}）`];
  if (h.status === 'offered') cancelOfferRecord(s, h.offerId, 'cancelled');
  h.status = 'cancelled';
  log(s, actorId, 'cancelHandsOnOnly', effects.join('／'));
  tryOffers(s, pool, effects);
  return succeed(s, 'ハンズオンだけをキャンセルしました。イベント本体の申込は維持されます。', effects);
}

export function staffCancelHandsOnSession(s: State, actorId: string, pool: HandsPool, reason: string): OpResult {
  if (!isStaff(s, actorId)) return fail('中止は運営スタッフだけが行えます。');
  if (!reason.trim()) return fail('中止理由を入力してください。');
  if (s.handsCancelled[pool]) return fail('そのハンズオンはすでに中止されています。');
  s.handsCancelled[pool] = true;
  const effects: string[] = [`${POOL_LABEL[pool]}を中止：${reason.trim()}`];
  for (const h of s.handsApps.filter(a => a.pool === pool && ['confirmed', 'waiting', 'offered'].includes(a.status))) {
    if (h.status === 'offered') cancelOfferRecord(s, h.offerId, 'cancelled');
    h.status = 'handsCancelled';
    notify(s, h.personId, 'handsCancelled', `${POOL_LABEL[pool]}が中止になりました`, `理由：${reason.trim()}。イベント本体の申込は維持されます。`, `hands-cancel:${pool}:${h.id}`);
    effects.push(`${personLabel(s, h.personId)}へ中止通知`);
  }
  log(s, actorId, 'staffCancelHandsOnSession', effects.join('／'));
  return succeed(s, `${POOL_LABEL[pool]}を中止しました。`, effects);
}

// ---------- 定員・設定 ----------
export function setCapacity(s: State, actorId: string, pool: PoolId, capacity: number): OpResult {
  if (!isStaff(s, actorId)) return fail('定員変更は運営スタッフだけが行えます。');
  if (!Number.isInteger(capacity) || capacity < 0) return fail('定員は0以上の整数で指定してください。');
  if ((pool === 'handsX' || pool === 'handsY') && s.handsCancelled[pool]) return fail('中止されたハンズオンの定員は変更できません。');
  const before = s.capacities[pool];
  s.capacities[pool] = capacity;
  const effects = [`${POOL_LABEL[pool]}の定員を ${before} → ${capacity} に変更`];
  if (capacity < poolOccupied(s, pool)) effects.push(`超過 ${overCapacity(s, pool)}席（既存の確定・取り置きは維持、新規確定と追加繰り上げは停止）`);
  log(s, actorId, 'setCapacity', effects.join('／'));
  if (capacity > before) tryOffers(s, pool, effects);
  return succeed(s, `${POOL_LABEL[pool]}の定員を${capacity}に変更しました。`, effects);
}

export function updateSettingTime(s: State, actorId: string, field: 'recruitStartMin' | 'recruitDeadlineMin' | 'receptionStartMin' | 'sameDayReleaseMin', minute: number): OpResult {
  if (!isStaff(s, actorId)) return fail('時刻設定は運営スタッフだけが行えます。');
  if (minute < 0 || minute >= 24 * 60) return fail('時刻が不正です。');
  s[field] = minute;
  if (field === 'recruitDeadlineMin') s.deadlineProcessed = s.nowMin >= minute;
  log(s, actorId, 'updateSettingTime', `${field} を ${fmt(minute)} に変更`);
  return succeed(s, `設定時刻を ${fmt(minute)} に変更しました。`);
}

// ---------- 会場変更お知らせ（下書き→プレビュー→公開） ----------
export function venueAnnouncementTargets(s: State): string[] {
  const ids = new Set<string>();
  for (const a of s.mainApps) {
    if ((a.pool === 'venueGeneral' || a.pool === 'venueReserved') && ACTIVE_MAIN.includes(a.status)) ids.add(a.personId);
  }
  return [...ids].sort();
}
export function createVenueAnnouncementDraft(s: State, actorId: string, title: string, newVenueName: string, message: string): OpResult {
  if (!isStaff(s, actorId)) return fail('お知らせの下書きは運営スタッフだけが行えます。');
  if (!title.trim() || !newVenueName.trim() || !message.trim()) return fail('タイトル・新しい会場名・本文をすべて入力してください。');
  const ann: Announcement = { id: `ANN-${++s.counters.ann}`, title: title.trim(), newVenueName: newVenueName.trim(), message: message.trim(), status: 'draft' };
  s.announcements.push(ann);
  log(s, actorId, 'createVenueAnnouncementDraft', `${ann.id}「${ann.title}」を下書き`);
  return succeed(s, `お知らせ ${ann.id} を下書きしました。次にプレビューしてください。`);
}
export function previewVenueAnnouncement(s: State, actorId: string, annId: string): OpResult {
  if (!isStaff(s, actorId)) return fail('プレビューは運営スタッフだけが行えます。');
  const ann = s.announcements.find(a => a.id === annId);
  if (!ann) return fail('お知らせが見つかりません。');
  if (ann.status === 'published') return fail('公開済みのお知らせです。');
  ann.previewTargetIds = venueAnnouncementTargets(s);
  ann.previewVersion = s.version;
  ann.status = 'previewed';
  log(s, actorId, 'previewVenueAnnouncement', `${annId} をプレビュー（通知対象 ${ann.previewTargetIds.length}人）`);
  s.version++;
  return { ok: true, message: `プレビューを作成しました（通知対象 ${ann.previewTargetIds.length}人）。`, previewTargets: ann.previewTargetIds };
}
export function publishVenueAnnouncement(s: State, actorId: string, annId: string): OpResult {
  if (!isStaff(s, actorId)) return fail('公開は運営スタッフだけが行えます。');
  const ann = s.announcements.find(a => a.id === annId);
  if (!ann) return fail('お知らせが見つかりません。');
  if (ann.status === 'published') return { ok: true, already: true, message: 'このお知らせはすでに公開済みです。通知を重複させません。' };
  if (ann.status !== 'previewed' || !ann.previewTargetIds) return fail('公開前にプレビューが必要です。');
  const nowTargets = venueAnnouncementTargets(s);
  if (nowTargets.join(',') !== [...ann.previewTargetIds].sort().join(',')) {
    return fail(`通知対象がプレビュー後に変わりました（プレビュー: ${ann.previewTargetIds.join(',')||'なし'}／現在: ${nowTargets.join(',')||'なし'}）。再プレビューしてください。`);
  }
  ann.status = 'published';
  s.venueName = ann.newVenueName;
  const effects = [`会場を「${ann.newVenueName}」に変更して公開`];
  for (const pid of nowTargets) {
    if (notify(s, pid, 'venueChange', ann.title, `${ann.message}（新しい会場：${ann.newVenueName}）`, `ann:${ann.id}:${pid}`)) effects.push(`${personLabel(s, pid)}へ通知`);
  }
  log(s, actorId, 'publishVenueAnnouncement', effects.join('／'));
  return succeed(s, 'お知らせを公開しました。', effects);
}

// ---------- 現地取りやめ（オンラインのみ） ----------
export function computeVenueSwitchImpact(s: State): VenueSwitchPreview {
  const venueConfirmed: string[] = [], venueWaitingOffered: string[] = [], invites: string[] = [], handsPersons: string[] = [];
  for (const a of s.mainApps) {
    if (a.pool !== 'venueGeneral' && a.pool !== 'venueReserved') continue;
    if (!ACTIVE_MAIN.includes(a.status)) continue;
    if (a.status === 'confirmed') venueConfirmed.push(a.personId);
    else if (a.status === 'invited' || a.pool === 'venueReserved') invites.push(a.personId);
    else venueWaitingOffered.push(a.personId);
    if (a.pool === 'venueReserved' && a.status !== 'confirmed') { }
  }
  for (const h of s.handsApps) {
    if (['confirmed', 'waiting', 'offered'].includes(h.status)) handsPersons.push(h.personId);
  }
  const notifyTargets = [...new Set([...venueConfirmed, ...venueWaitingOffered, ...invites, ...handsPersons])].sort();
  return {
    id: '', targetIds: notifyTargets,
    venueConfirmed: [...new Set(venueConfirmed)].sort(), venueWaitingOffered: [...new Set(venueWaitingOffered)].sort(),
    invites: [...new Set(invites)].sort(), handsPersons: [...new Set(handsPersons)].sort(),
    notifyTargets, createdAtMin: s.nowMin, basedOnVersion: s.version,
  };
}
export function previewVenueOnlineOnlySwitch(s: State, actorId: string): OpResult {
  if (!isStaff(s, actorId)) return fail('影響プレビューは運営スタッフだけが行えます。');
  const impact = computeVenueSwitchImpact(s);
  s.venueSwitchPreview = { ...impact, id: `VS-${++s.counters.venueSwitch}` };
  log(s, actorId, 'previewVenueOnlineOnlySwitch', `現地取りやめの影響をプレビュー（対象 ${impact.notifyTargets.length}人: ${impact.notifyTargets.join(',')||'なし'}）`);
  s.version++;
  return { ok: true, message: `影響をプレビューしました（対象 ${impact.notifyTargets.length}人）。確認して確定してください。`, impact: s.venueSwitchPreview };
}
export function confirmVenueOnlineOnlySwitch(s: State, actorId: string, previewId: string, reason: string): OpResult {
  if (!isStaff(s, actorId)) return fail('確定は運営スタッフだけが行えます。');
  if (!reason.trim()) return fail('理由を入力してください（履歴に残ります）。');
  if (s.nowMin >= s.receptionStartMin) return fail('受付開始後は現地開催を取りやめられません。');
  if (s.venueClosed) return fail('すでに現地開催は取りやめられています。');
  const preview = s.venueSwitchPreview;
  if (!preview || preview.id !== previewId) return fail('プレビューが見つかりません。先に影響をプレビューしてください。');
  const current = computeVenueSwitchImpact(s);
  if (current.targetIds.join(',') !== preview.targetIds.join(',')) {
    s.venueSwitchPreview = { ...current, id: preview.id };
    return fail(`対象がプレビュー後に変わりました（プレビュー: ${preview.targetIds.join(',')||'なし'}／現在: ${current.targetIds.join(',')||'なし'}）。新しい対象を確認して再確定してください。`);
  }
  const effects: string[] = [`現地開催を取りやめてオンラインのみに変更：${reason.trim()}`];
  s.venueClosed = true; s.venueClosedReason = reason.trim();
  for (const a of s.mainApps) {
    if ((a.pool === 'venueGeneral' || a.pool === 'venueReserved') && ACTIVE_MAIN.includes(a.status)) {
      cancelOfferRecord(s, a.offerId, 'cancelled');
      a.status = 'venueCancelled';
      effects.push(`${POOL_LABEL[a.pool]}の申込を終了（${personLabel(s, a.personId)}・${a.ticketNo}）`);
    }
  }
  for (const h of s.handsApps) {
    if (['confirmed', 'waiting', 'offered'].includes(h.status)) {
      cancelOfferRecord(s, h.offerId, 'cancelled');
      h.status = 'venueReleased';
      effects.push(`${POOL_LABEL[h.pool]}を終了（${personLabel(s, h.personId)}）`);
    }
  }
  for (const pid of current.notifyTargets) {
    notify(s, pid, 'venueChange', '現地開催が取りやめになりました', `理由：${reason.trim()}。オンラインへの申込は募集締切前なら本人から行えます（自動ではオンライン枠を消費しません）。`, `venue-online-only:${pid}:${preview.id}`);
  }
  effects.push(`対象者 ${current.notifyTargets.length}人へ通知／既存のオンライン確定者と待ち順は維持`);
  log(s, actorId, 'confirmVenueOnlineOnlySwitch', effects.join('／'));
  return succeed(s, '現地開催を取りやめ、オンラインのみに切り替えました。', effects);
}

// ---------- 当日受付 ----------
export type CheckinClass = 'possible' | 'already' | 'ineligible' | 'unknown';
export interface CheckinCandidate {
  personId: string; name: string; ticketNo?: string; poolLabel?: string;
  statusLabel: string; classification: CheckinClass; reason: string; appId?: string;
}
export function classifyMainAppForCheckIn(s: State, app: MainApp | undefined): { classification: CheckinClass; reason: string } {
  if (!app) return { classification: 'unknown', reason: '不明な申込番号です。' };
  if (s.nowMin < s.receptionStartMin) return { classification: 'ineligible', reason: `受付開始前です（${fmt(s.receptionStartMin)}から）。` };
  if (app.pool === 'online') return { classification: 'ineligible', reason: 'オンライン参加者は現地受付できません。' };
  if (app.status === 'confirmed' && app.noShow) return { classification: 'ineligible', reason: '欠席扱いのため受付できません。' };
  if (app.status !== 'confirmed') {
    const label = app.status === 'waiting' ? '待ち' : app.status === 'offered' || app.status === 'invited' ? '案内回答待ち' : app.status === 'cancelled' ? 'キャンセル済み' : '対象外';
    return { classification: 'ineligible', reason: `${label}のため受付できません。` };
  }
  if (app.checkedInAtMin !== null) return { classification: 'already', reason: `受付済みです（${fmt(app.checkedInAtMin)}）。二重受付しても人数は増えません。` };
  return { classification: 'possible', reason: '受付可能です。' };
}
export function searchForCheckIn(s: State, query: string): CheckinCandidate[] {
  const q = query.trim(); if (!q) return [];
  const out: CheckinCandidate[] = [];
  const byTicket = mainAppByTicket(s, q);
  const persons = s.persons.filter(p => p.role === 'participant' && (p.name.includes(q) || p.id === q.toUpperCase() || p.name === q));
  const targets = persons.map(p => p.id);
  if (byTicket && !targets.includes(byTicket.personId)) targets.push(byTicket.personId);
  for (const pid of targets) {
    const app = byTicket?.personId === pid ? byTicket : (activeMainApp(s, pid) ?? latestMainApp(s, pid));
    const p = personOf(s, pid)!;
    const c = classifyMainAppForCheckIn(s, app);
    out.push({
      personId: pid, name: p.name, ticketNo: app?.ticketNo,
      poolLabel: app ? POOL_LABEL[app.pool] : undefined,
      statusLabel: app ? (app.checkedInAtMin !== null ? '受付済み' : app.noShow ? '欠席扱い' : app.status) : '未申込',
      classification: c.classification, reason: c.reason, appId: app?.id,
    });
  }
  return out;
}
export function checkInVenueParticipant(s: State, actorId: string, target: { personId?: string; ticketNo?: string; name?: string }): OpResult {
  if (!isStaff(s, actorId)) return fail('受付は運営スタッフだけが行えます。');
  let app: MainApp | undefined;
  if (target.ticketNo) {
    app = mainAppByTicket(s, target.ticketNo);
    if (!app) return fail(`不明な申込番号です：${target.ticketNo}`);
  } else if (target.name && !target.personId) {
    const matched = s.persons.filter(p => p.role === 'participant' && p.name === target.name);
    if (matched.length > 1) return fail('同姓同名のため名前だけでは1人に決められません。申込番号で選んでください。');
    if (matched.length === 0) return fail('名前で参加者が見つかりません。');
    app = activeMainApp(s, matched[0].id) ?? latestMainApp(s, matched[0].id);
  } else if (target.personId) {
    app = activeMainApp(s, target.personId) ?? latestMainApp(s, target.personId);
  }
  const c = classifyMainAppForCheckIn(s, app);
  if (c.classification === 'already') return { ok: true, already: true, message: `${personLabel(s, app!.personId)}はすでに受付済みです（人数は増えません）。` };
  if (c.classification !== 'possible') return fail(c.reason);
  app!.checkedInAtMin = s.nowMin;
  const effects = [`${personLabel(s, app!.personId)} を受付（${app!.ticketNo}）`];
  log(s, actorId, 'checkInVenueParticipant', effects.join('／'));
  return succeed(s, `${personLabel(s, app!.personId)} を受付しました。`, effects);
}
export function undoCheckIn(s: State, actorId: string, personId: string, reason: string): OpResult {
  if (!isStaff(s, actorId)) return fail('受付取消は運営スタッフだけが行えます。');
  if (!reason.trim()) return fail('取消理由を入力してください。');
  const app = activeMainApp(s, personId) ?? latestMainApp(s, personId);
  if (!app || app.checkedInAtMin === null) return fail('受付済みの申込がありません。');
  app.checkedInAtMin = null;
  log(s, actorId, 'undoCheckIn', `${personLabel(s, personId)} の受付を取り消し：${reason.trim()}`);
  return succeed(s, '受付を取り消しました。');
}

export interface BulkRow { line: string; ticketNo: string; classification: CheckinClass | 'duplicate'; reason: string; personId?: string }
export function classifyBulkCheckIn(s: State, lines: string[]): BulkRow[] {
  const seen = new Set<string>();
  return lines.map(raw => {
    const ticketNo = raw.trim();
    if (!ticketNo) return { line: raw, ticketNo, classification: 'unknown' as const, reason: '空行です。' };
    const key = ticketNo.toUpperCase();
    if (seen.has(key)) return { line: raw, ticketNo, classification: 'duplicate' as const, reason: '入力内で重複しています。' };
    seen.add(key);
    const app = mainAppByTicket(s, ticketNo);
    const c = classifyMainAppForCheckIn(s, app);
    return { line: raw, ticketNo, classification: c.classification, reason: c.reason, personId: app?.personId };
  });
}
export function executeBulkCheckIn(s: State, actorId: string, lines: string[]): { result: OpResult; rows: BulkRow[] } {
  if (!isStaff(s, actorId)) return { result: fail('一括受付は運営スタッフだけが行えます。'), rows: [] };
  const rows: BulkRow[] = [];
  const seen = new Set<string>();
  for (const raw of lines) {
    const ticketNo = raw.trim(); if (!ticketNo) continue;
    const key = ticketNo.toUpperCase();
    if (seen.has(key)) { rows.push({ line: raw, ticketNo, classification: 'duplicate', reason: '入力内で重複しています（再実行しても二重に数えません）。' }); continue; }
    seen.add(key);
    const app = mainAppByTicket(s, ticketNo);
    const c = classifyMainAppForCheckIn(s, app); // 実行時点の最新状態で再判定
    if (c.classification === 'possible' && app) {
      app.checkedInAtMin = s.nowMin;
      rows.push({ line: raw, ticketNo, classification: 'possible', reason: `受付しました（${personLabel(s, app.personId)}）。`, personId: app.personId });
      log(s, actorId, 'executeBulkCheckIn', `${app.ticketNo} ${personLabel(s, app.personId)} を受付`);
    } else {
      rows.push({ line: raw, ticketNo, classification: c.classification === 'already' ? 'already' : c.classification, reason: c.reason, personId: app?.personId });
    }
  }
  const okCount = rows.filter(r => r.classification === 'possible').length;
  s.version++;
  return { result: { ok: true, message: `一括受付を実行しました（新規受付 ${okCount}件）。結果を行ごとに表示します。` }, rows };
}
export function venuesConfirmedForCsv(s: State): MainApp[] {
  return s.mainApps.filter(a => (a.pool === 'venueGeneral' || a.pool === 'venueReserved') && a.status === 'confirmed')
    .sort((a, b) => a.ticketNo.localeCompare(b.ticketNo));
}
export function buildCheckInCsv(s: State): string {
  const head = '申込番号,名前,枠,受付状態,受付時刻,欠席扱い';
  const rows = venuesConfirmedForCsv(s).map(a => {
    const p = personOf(s, a.personId);
    const esc = (v: string) => `"${v.replace(/"/g, '""')}"`;
    return [a.ticketNo, esc(p?.name ?? a.personId), esc(POOL_LABEL[a.pool]),
      a.noShow ? '欠席扱い' : a.checkedInAtMin !== null ? '受付済み' : '未受付',
      a.checkedInAtMin !== null ? fmt(a.checkedInAtMin) : '', a.noShow ? esc(a.noShowReason ?? '') : ''].join(',');
  });
  return [head, ...rows].join('\n');
}

// ---------- 欠席扱い・当日枠 ----------
export const noShowEligible = (s: State): MainApp[] =>
  s.mainApps.filter(a => a.pool === 'venueGeneral' && a.status === 'confirmed' && !a.noShow && a.checkedInAtMin === null);
export const noShowApps = (s: State) => s.mainApps.filter(a => a.noShow && a.status === 'confirmed');
export const walkInApps = (s: State) => s.mainApps.filter(a => a.walkIn && a.status === 'confirmed' && !a.noShow);
export const sameDayFreeSeats = (s: State) => Math.max(0, noShowApps(s).length - walkInApps(s).length);

export function markNoShow(s: State, actorId: string, personId: string, reason: string, snapshot?: { checkedInAtMin: number | null }): OpResult {
  if (!isStaff(s, actorId)) return fail('欠席扱いは運営スタッフだけが行えます。');
  if (!reason.trim()) return fail('理由を入力してください。');
  if (s.nowMin < s.sameDayReleaseMin) return fail(`当日枠の開放可能時刻（${fmt(s.sameDayReleaseMin)}）前は欠席扱いにできません。`);
  const app = activeMainApp(s, personId) ?? latestMainApp(s, personId);
  if (!app || app.pool !== 'venueGeneral' || app.status !== 'confirmed') return fail('対象は未受付の現地一般参加者です。');
  if (app.noShow) return fail('すでに欠席扱いです。');
  if (snapshot && snapshot.checkedInAtMin !== app.checkedInAtMin) return fail('確認画面を開いた後に受付状態が変わりました。欠席にできません（最新状態を確認してください）。');
  if (app.checkedInAtMin !== null) return fail('すでに受付済みのため欠席扱いにできません。');
  app.noShow = true; app.noShowReason = reason.trim();
  notify(s, personId, 'noShow', '欠席扱いになりました', `理由：${reason.trim()}。空いた席は当日受付枠に回りました。`, `noshow:${app.id}`);
  log(s, actorId, 'markNoShow', `${personLabel(s, personId)} を欠席扱い：${reason.trim()} → 当日受付枠が1席開放`);
  return succeed(s, '欠席扱いにしました。当日受付枠に回しました。');
}
export function restoreNoShowParticipant(s: State, actorId: string, personId: string): OpResult {
  if (!isStaff(s, actorId)) return fail('復活は運営スタッフだけが行えます。');
  const app = activeMainApp(s, personId) ?? latestMainApp(s, personId);
  if (!app || !app.noShow) return fail('欠席扱いの申込がありません。');
  if (seatsFree(s, 'venueGeneral') <= 0) return fail('定員を超えるため復活できません（当日枠は別の人に使われています）。');
  app.noShow = false; app.noShowReason = undefined;
  log(s, actorId, 'restoreNoShowParticipant', `${personLabel(s, personId)} の欠席扱いを解除して復活`);
  return succeed(s, '欠席扱いを解除しました。');
}
export function registerSameDayWalkIn(s: State, actorId: string, personId: string): OpResult {
  if (!isStaff(s, actorId)) return fail('当日受付は運営スタッフだけが行えます。');
  if (s.nowMin < s.sameDayReleaseMin) return fail(`当日枠の開放可能時刻（${fmt(s.sameDayReleaseMin)}）前は登録できません。`);
  if (activeMainApp(s, personId)) return fail('対象者はすでに有効な申込を持っています。');
  if (s.venueClosed) return fail('現地開催は取りやめられています。');
  if (sameDayFreeSeats(s) <= 0) return fail('当日受付枠の空きがありません（欠席扱いで空いた席だけが対象です）。');
  const app = makeMainApp(s, personId, 'venueGeneral', 'confirmed', { walkIn: true });
  app.checkedInAtMin = s.nowMin;
  notify(s, personId, 'confirmed', '当日枠で確定・受付しました', `申込番号 ${app.ticketNo} で当日受付しました。`, `walkin:${app.id}`);
  log(s, actorId, 'registerSameDayWalkIn', `${personLabel(s, personId)} を当日枠で確定・受付（${app.ticketNo}）。募集時の待ち列は再開しません`);
  return succeed(s, `当日枠で ${personLabel(s, personId)} を確定・受付しました（${app.ticketNo}）。`);
}

// ---------- 通知 ----------
export function markNotificationRead(s: State, actorId: string, notifId: string): OpResult {
  const n = s.notifications.find(x => x.id === notifId);
  if (!n || n.personId !== actorId) return fail('通知が見つかりません。');
  n.read = true;
  return succeed(s, '既読にしました（回答済みとは別に扱います）。');
}

// ---------- 初期データ ----------
function basePersons(): Person[] {
  return [
    { id: 'A', name: '山田 花子', role: 'participant' },
    { id: 'B', name: '鈴木 一郎', role: 'participant' },
    { id: 'C', name: '佐藤 美咲', role: 'participant' },
    { id: 'D', name: '中村 健', role: 'participant' },
    { id: 'E', name: '伊藤 さくら', role: 'participant' },
    { id: 'F', name: '田中 太郎', role: 'participant', note: '同姓同名' },
    { id: 'G', name: '田中 太郎', role: 'participant', note: '同姓同名' },
    { id: 'H', name: '高橋 葵', role: 'participant' },
    { id: 'STAFF1', name: '運営 花担当', role: 'staff' },
    { id: 'STAFF2', name: '運営 受付担当', role: 'staff' },
  ];
}
function emptyState(nowMin: number, recruitStartMin: number): State {
  return {
    version: 0, nowMin, actorId: 'A', persons: basePersons(),
    recruitStartMin, recruitDeadlineMin: 19 * 60, receptionStartMin: 19 * 60 + 10, sameDayReleaseMin: 19 * 60 + 30,
    offerMinutes: 10,
    capacities: { venueGeneral: 2, venueReserved: 1, online: 2, handsX: 1, handsY: 1 },
    generalMode: 'fcfs', venueClosed: false, venueName: '第1会議室',
    handsCancelled: { handsX: false, handsY: false }, deadlineProcessed: false,
    mainApps: [], handsApps: [], offers: [], notifications: [], history: [],
    lotteryPreview: null, announcements: [], venueSwitchPreview: null, dedupeKeys: [],
    counters: { main: 0, hands: 0, offer: 0, notif: 0, hist: 0, ann: 0, lottery: 0, venueSwitch: 0, seq: 0 },
    ticketCounters: {},
  };
}
function seedHands(s: State, personId: string, pool: HandsPool): void {
  const app: HandsApp = {
    id: `H-${++s.counters.hands}`, personId, pool, status: 'confirmed',
    ticketNo: nextTicket(s, ticketPrefix(pool)), appliedSeq: ++s.counters.seq, createdAtMin: s.nowMin,
  };
  s.handsApps.push(app);
}
export function seedInitialState(): State {
  const s = emptyState(18 * 60, 17 * 60 + 30);
  const a = makeMainApp(s, 'A', 'venueGeneral', 'confirmed'); confirmMainApp(s, a, [], false); notify(s, 'A', 'confirmed', '現地一般枠で確定しました', `申込番号 ${a.ticketNo} で確定しました。`, `confirmed:${a.id}`);
  const b = makeMainApp(s, 'B', 'venueGeneral', 'confirmed'); confirmMainApp(s, b, [], false); notify(s, 'B', 'confirmed', '現地一般枠で確定しました', `申込番号 ${b.ticketNo} で確定しました。`, `confirmed:${b.id}`);
  const c = makeMainApp(s, 'C', 'venueGeneral', 'waiting', { queueOrder: 1 });
  const d = makeMainApp(s, 'D', 'venueGeneral', 'waiting', { queueOrder: 2 });
  void c; void d;
  const e = makeMainApp(s, 'E', 'online', 'confirmed'); confirmMainApp(s, e, [], false); notify(s, 'E', 'confirmed', 'オンライン枠で確定しました', `申込番号 ${e.ticketNo} で確定しました。`, `confirmed:${e.id}`);
  seedHands(s, 'A', 'handsX'); seedHands(s, 'B', 'handsY');
  notify(s, 'A', 'confirmed', 'ハンズオンXで確定しました', 'ハンズオンXで確定しました。', 'seed-hands:A:X');
  notify(s, 'B', 'confirmed', 'ハンズオンYで確定しました', 'ハンズオンYで確定しました。', 'seed-hands:B:Y');
  log(s, 'system', 'seed', '初期データ: A・B 現地確定／C・D 待ち（この順）／E オンライン確定／X:A・Y:B 確定／F〜H 未申込（F・G 同姓同名）。時刻18:00・募集締切19:00・受付19:10・当日枠19:30');
  s.version = 0;
  return s;
}
export function seedLotteryState(): State {
  const s = emptyState(17 * 60 + 40, 18 * 60);
  s.generalMode = 'lottery';
  const e = makeMainApp(s, 'E', 'online', 'confirmed'); confirmMainApp(s, e, [], false); notify(s, 'E', 'confirmed', 'オンライン枠で確定しました', `申込番号 ${e.ticketNo} で確定しました。`, `confirmed:${e.id}`);
  for (const pid of ['A', 'B', 'C', 'D', 'F']) makeMainApp(s, pid, 'venueGeneral', 'lotteryApplied');
  log(s, 'system', 'seedLottery', '抽選デモ初期データ: 17:40・募集開始18:00・定員2。A B C D F が抽選応募済み。運営がシードでプレビュー→公開を試せます。');
  s.version = 0;
  return s;
}
