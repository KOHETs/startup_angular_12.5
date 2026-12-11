import {
  ActionResult,
  AffectedPerson,
  AppState,
  BulkRowResult,
  DayOfRegistration,
  EVENT_BODY_ROUTES,
  EndReason,
  HANDS_ON_ROUTES,
  HistoryEntry,
  LotteryPreview,
  Notification,
  NotificationType,
  Offer,
  Registration,
  RouteId,
  ScenarioId,
  User,
  VENUE_ROUTES,
  VenueNotice,
  VenueOnlinePreview,
  isActive,
  routePrefix,
  statusLabel,
} from './models';
import { createScenarioState, findUser, formatMinute } from './seed';

const OFFER_TTL_MINUTES = 10;
const INVITE_TTL_MINUTES = 20;

function hashString(input: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < input.length; i++) {
    const code = input.charCodeAt(i);
    h1 ^= code;
    h1 = Math.imul(h1, 0x01000193) >>> 0;
    h2 ^= code + i;
    h2 = Math.imul(h2, 0x85ebca6b) >>> 0;
  }
  return `${h1.toString(16).padStart(8, '0')}${h2.toString(16).padStart(8, '0')}`;
}

function normalizeName(name: string): string {
  return name.replace(/[\s　]/g, '').toLowerCase();
}

function csvEscape(value: string): string {
  if (/[",\r\n]/.test(value)) {
    return `"${value.replace(/"/g, '""')}"`;
  }
  return value;
}

export class EventEngine {
  s: AppState;

  constructor(state?: AppState) {
    this.s = state ?? createScenarioState('demo');
  }

  // ---------------------------------------------------------------------------
  // Basic queries
  // ---------------------------------------------------------------------------

  user(id: string): User {
    const found = findUser(this.s, id);
    if (!found) {
      throw new Error(`unknown user: ${id}`);
    }
    return found;
  }

  route(routeId: RouteId) {
    return this.s.routes[routeId];
  }

  participants(): User[] {
    return this.s.users.filter((u) => u.role === 'participant');
  }

  staff(): User[] {
    return this.s.users.filter((u) => u.role === 'staff');
  }

  registrationsForUser(userId: string): Registration[] {
    return this.s.registrations
      .filter((r) => r.userId === userId)
      .sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id));
  }

  activeRegistrationsForUser(userId: string): Registration[] {
    return this.registrationsForUser(userId).filter((r) => isActive(r));
  }

  activeEventRegistrations(userId: string): Registration[] {
    return this.activeRegistrationsForUser(userId).filter((r) =>
      EVENT_BODY_ROUTES.includes(r.routeId),
    );
  }

  activeHandsOnRegistrations(userId: string): Registration[] {
    return this.activeRegistrationsForUser(userId).filter((r) =>
      HANDS_ON_ROUTES.includes(r.routeId),
    );
  }

  registrationById(id: string): Registration | undefined {
    return this.s.registrations.find((r) => r.id.toLowerCase() === id.trim().toLowerCase());
  }

  registrationsForRoute(routeId: RouteId, statuses?: Registration['status'][]): Registration[] {
    return this.s.registrations.filter(
      (r) => r.routeId === routeId && (!statuses || statuses.includes(r.status)),
    );
  }

  confirmedRegistrations(routeId: RouteId): Registration[] {
    return this.registrationsForRoute(routeId, ['confirmed']).sort((a, b) =>
      a.id.localeCompare(b.id),
    );
  }

  waitingRegistrations(routeId: RouteId): Registration[] {
    return this.registrationsForRoute(routeId, ['waiting']).sort(
      (a, b) =>
        (a.waitRank ?? Number.MAX_SAFE_INTEGER) - (b.waitRank ?? Number.MAX_SAFE_INTEGER) ||
        a.createdAt - b.createdAt ||
        a.id.localeCompare(b.id),
    );
  }

  offeredRegistrations(routeId: RouteId): Registration[] {
    return this.registrationsForRoute(routeId, ['offered']).sort((a, b) =>
      a.id.localeCompare(b.id),
    );
  }

  occupied(routeId: RouteId): number {
    return (
      this.registrationsForRoute(routeId, ['confirmed']).length +
      this.registrationsForRoute(routeId, ['offered']).length
    );
  }

  overage(routeId: RouteId): number {
    return Math.max(0, this.occupied(routeId) - this.route(routeId).capacity);
  }

  available(routeId: RouteId): number {
    return Math.max(0, this.route(routeId).capacity - this.occupied(routeId));
  }

  waitlistPosition(reg: Registration): number | undefined {
    if (reg.status !== 'waiting') {
      return undefined;
    }
    return this.waitingRegistrations(reg.routeId).findIndex((r) => r.id === reg.id) + 1;
  }

  activeEventBodyUserIds(): string[] {
    const ids = new Set<string>();
    for (const reg of this.s.registrations) {
      if (isActive(reg) && EVENT_BODY_ROUTES.includes(reg.routeId)) {
        ids.add(reg.userId);
      }
    }
    return [...ids].sort();
  }

  notificationsForUser(userId: string): Notification[] {
    return this.s.notifications
      .filter((n) => n.userId === userId)
      .sort((a, b) => b.createdAt - a.createdAt || b.id.localeCompare(a.id));
  }

  unreadNotificationCount(userId: string): number {
    return this.s.notifications.filter((n) => n.userId === userId && !n.readAt).length;
  }

  // ---------------------------------------------------------------------------
  // Low-level helpers
  // ---------------------------------------------------------------------------

  private nextRegId(routeId: RouteId): string {
    this.s.counters.reg += 1;
    return `${routePrefix(routeId)}-${this.s.counters.reg}`;
  }

  private nextNotificationId(): string {
    this.s.counters.notification += 1;
    return `N-${this.s.counters.notification}`;
  }

  private nextHistoryId(): string {
    this.s.counters.history += 1;
    return `H-${this.s.counters.history}`;
  }

  private nextToken(): string {
    this.s.counters.token += 1;
    return `T-${this.s.counters.token}-${Math.floor(this.s.now)}`;
  }

  private notify(
    userId: string,
    type: NotificationType,
    title: string,
    body: string,
    extra: Partial<Notification> = {},
  ): Notification | undefined {
    if (
      extra.dedupeKey &&
      this.s.notifications.some((n) => n.dedupeKey === extra.dedupeKey)
    ) {
      return undefined;
    }
    const notification: Notification = {
      id: this.nextNotificationId(),
      userId,
      type,
      title,
      body,
      createdAt: this.s.now,
      ...extra,
    };
    this.s.notifications.push(notification);
    return notification;
  }

  private log(
    actorId: string,
    action: string,
    summary: string,
    changes: string[],
    relatedUserIds: string[] = [],
    at = this.s.now,
  ): HistoryEntry {
    const actor = findUser(this.s, actorId);
    const entry: HistoryEntry = {
      id: this.nextHistoryId(),
      at,
      actorId,
      actorName: actor?.name ?? (actorId === 'system' ? 'システム' : actorId),
      action,
      summary,
      changes,
      relatedUserIds: [...new Set(relatedUserIds)],
    };
    this.s.history.push(entry);
    this.s.history.sort((a, b) => b.at - a.at || b.id.localeCompare(a.id));
    return entry;
  }

  private supersedeOfferNotifications(userId: string, routeId: RouteId): void {
    for (const n of this.s.notifications) {
      if (
        n.userId === userId &&
        n.routeId === routeId &&
        n.offerToken &&
        !n.answeredAt &&
        !n.resolution
      ) {
        n.resolution = 'superseded';
      }
    }
  }

  private markOfferAnswered(token: string, action: 'accepted' | 'declined'): void {
    for (const n of this.s.notifications) {
      if (n.offerToken === token && !n.answeredAt) {
        n.answeredAt = this.s.now;
        n.action = action;
      }
    }
  }

  private routeOperational(routeId: RouteId): boolean {
    const route = this.route(routeId);
    if (route.canceled) {
      return false;
    }
    if (this.s.event.venueOnlineOnly && route.kind !== 'online') {
      return false;
    }
    return true;
  }

  private recruiting(): boolean {
    return (
      this.s.now >= this.s.event.recruitmentStart &&
      this.s.now < this.s.event.recruitmentClose &&
      !this.s.event.closedAt
    );
  }

  private hasOtherActiveEventBody(userId: string, exceptRegistrationId?: string): boolean {
    return this.s.registrations.some(
      (r) =>
        r.userId === userId &&
        r.id !== exceptRegistrationId &&
        isActive(r) &&
        EVENT_BODY_ROUTES.includes(r.routeId),
    );
  }

  private venueConfirmedFor(userId: string): Registration | undefined {
    return this.s.registrations.find(
      (r) => r.userId === userId && isActive(r) && r.status === 'confirmed' && VENUE_ROUTES.includes(r.routeId),
    );
  }

  private confirmedHandsOnFor(userId: string): Registration | undefined {
    return this.s.registrations.find(
      (r) =>
        r.userId === userId &&
        isActive(r) &&
        r.status === 'confirmed' &&
        HANDS_ON_ROUTES.includes(r.routeId),
    );
  }

  // ---------------------------------------------------------------------------
  // Waitlist promotion
  // ---------------------------------------------------------------------------

  /**
   * Offers every currently assignable seat to the head of the wait queue.
   * Returns human readable change descriptions for the audit log.
   */
  private fillOffers(routeId: RouteId, at: number): string[] {
    const changes: string[] = [];
    const route = this.route(routeId);
    if (!this.routeOperational(routeId)) {
      return changes;
    }
    if (at >= this.s.event.recruitmentClose) {
      return changes;
    }
    let guard = 0;
    while (this.available(routeId) > 0) {
      const waiting = this.waitingRegistrations(routeId);
      if (!waiting.length) {
        break;
      }
      const next = waiting[0];
      if (!this.canReceiveOffer(next)) {
        next.status = 'ended';
        next.endedAt = at;
        next.endReason = 'ineligible';
        changes.push(
          `${this.user(next.userId).name}の待ち登録を対象外として終了（${next.id}）`,
        );
        continue;
      }
      const token = this.nextToken();
      const expiresAt = Math.min(at + OFFER_TTL_MINUTES, this.s.event.recruitmentClose);
      const offer: Offer = {
        token,
        offeredAt: at,
        expiresAt,
        source: 'promotion',
        ttlMinutes: OFFER_TTL_MINUTES,
      };
      next.status = 'offered';
      next.offer = offer;
      this.supersedeOfferNotifications(next.userId, routeId);
      const label =
        route.kind === 'hands_on' ? `${route.shortLabel}のご案内` : `${route.shortLabel}の繰り上げ案内`;
      this.notify(
        next.userId,
        'promotion',
        label,
        `${route.label}に空席ができました。${formatMinute(expiresAt)} までに承諾してください。期限を過ぎると次の人へ案内します。`,
        {
          routeId,
          registrationId: next.id,
          offerToken: token,
        },
      );
      changes.push(
        `${this.user(next.userId).name}へ${route.shortLabel}の案内（${formatMinute(expiresAt)}まで、${next.id}）`,
      );
      guard += 1;
      if (guard > 200) {
        break;
      }
    }
    return changes;
  }

  private canReceiveOffer(reg: Registration): boolean {
    const route = this.route(reg.routeId);
    if (route.canceled) {
      return false;
    }
    if (route.kind === 'hands_on') {
      if (!this.venueConfirmedFor(reg.userId)) {
        return false;
      }
      const other = this.confirmedHandsOnFor(reg.userId);
      if (other && other.routeId !== reg.routeId) {
        return false;
      }
      return true;
    }
    return !this.hasOtherActiveEventBody(reg.userId, reg.id);
  }

  private endRegistration(
    reg: Registration,
    reason: EndReason,
    at: number,
    note?: string,
  ): void {
    reg.status = 'ended';
    reg.endedAt = at;
    reg.endReason = reason;
    if (note) {
      reg.endNote = note;
    }
    if (reg.offer) {
      for (const n of this.s.notifications) {
        if (n.offerToken === reg.offer.token && !n.answeredAt && !n.resolution) {
          n.resolution = 'closed';
        }
      }
    }
  }

  // ---------------------------------------------------------------------------
  // Participant: apply / cancel / change method / hands-on
  // ---------------------------------------------------------------------------

  applyToRoute(userId: string, routeId: RouteId, actorId: string): ActionResult {
    const user = this.user(userId);
    if (routeId === 'venue_invite') {
      return { ok: false, message: '登壇者・スタッフ枠は運営からの招待でのみ申し込めます。' };
    }
    if (!EVENT_BODY_ROUTES.includes(routeId)) {
      return { ok: false, message: 'イベント本体の枠ではありません。' };
    }
    if (this.s.now < this.s.event.recruitmentStart) {
      return { ok: false, message: '募集開始前です。' };
    }
    if (this.s.now >= this.s.event.recruitmentClose || this.s.event.closedAt) {
      return { ok: false, message: '募集は締め切られています。' };
    }
    if (this.s.event.venueOnlineOnly && routeId !== 'online') {
      return { ok: false, message: '現地開催は中止され、オンラインのみになっています。' };
    }
    if (!this.routeOperational(routeId)) {
      return { ok: false, message: 'この枠は現在受付していません。' };
    }
    const other = this.activeEventRegistrations(userId);
    if (other.length > 0) {
      return {
        ok: false,
        message: `既に${this.route(other[0].routeId).label}に有効な申込があります（${other[0].id}）。`,
      };
    }

    const route = this.route(routeId);
    if (routeId === 'venue_general' && route.mode === 'lottery') {
      if (route.resultsPublished) {
        return { ok: false, message: '抽選結果は公開済みです。新規応募はできません。' };
      }
      const reg: Registration = {
        id: this.nextRegId(routeId),
        userId,
        routeId,
        status: 'applied',
        createdAt: this.s.now,
        checkedIn: false,
        noShow: false,
      };
      this.s.registrations.push(reg);
      this.notify(
        userId,
        'lottery',
        '抽選応募を受け付けました',
        `${route.label}の抽選結果は運営が公開するまでお待ちください。`,
        { routeId, registrationId: reg.id },
      );
      this.log(
        actorId,
        'lottery_apply',
        `${user.name}が${route.label}の抽選に応募`,
        [`${route.label}: 抽選応募を追加（${reg.id}）`],
        [userId],
      );
      return { ok: true, message: `抽選に応募しました（${reg.id}）。`, data: reg };
    }

    this.fillOffers(routeId, this.s.now);
    const hasWaiting = this.waitingRegistrations(routeId).length > 0;
    if (!hasWaiting && this.available(routeId) > 0) {
      const reg: Registration = {
        id: this.nextRegId(routeId),
        userId,
        routeId,
        status: 'confirmed',
        createdAt: this.s.now,
        checkedIn: false,
        noShow: false,
      };
      this.s.registrations.push(reg);
      this.notify(
        userId,
        'confirmed',
        `${route.label}の参加が確定しました`,
        `${reg.id} / ${route.label}`,
        { routeId, registrationId: reg.id },
      );
      this.log(
        actorId,
        'apply',
        `${user.name}が${route.label}に申込`,
        [`${route.label}: 空席あり → 確定（${reg.id}）`, `${user.name}へ確定通知を送信`],
        [userId],
      );
      return { ok: true, message: `${route.label}の参加が確定しました（${reg.id}）。`, data: reg };
    }

    const reg: Registration = {
      id: this.nextRegId(routeId),
      userId,
      routeId,
      status: 'waiting',
      createdAt: this.s.now,
      waitRank: route.nextWaitRank,
      checkedIn: false,
      noShow: false,
    };
    route.nextWaitRank += 1;
    this.s.registrations.push(reg);
    const position = this.waitlistPosition(reg) ?? 1;
    this.notify(
      userId,
      'waitlist',
      'キャンセル待ちに登録しました',
      `${route.label}の待ち順は ${position} 番目です。空席が出ると案内します。`,
      { routeId, registrationId: reg.id },
    );
    this.log(
      actorId,
      'waitlist',
      `${user.name}が${route.label}のキャンセル待ちに登録`,
      [`${route.label}: キャンセル待ち ${position} 番目（${reg.id}）`],
      [userId],
    );
    return { ok: true, message: `${route.label}のキャンセル待ち ${position} 番目に登録しました。`, data: reg };
  }

  cancelEventRegistration(userId: string, registrationId: string, actorId: string): ActionResult {
    const reg = this.registrationById(registrationId);
    if (!reg || reg.userId !== userId) {
      return { ok: false, message: '対象の申込が見つかりません。' };
    }
    if (!EVENT_BODY_ROUTES.includes(reg.routeId)) {
      return { ok: false, message: 'イベント本体の申込ではありません。' };
    }
    if (!isActive(reg)) {
      return { ok: false, message: 'すでに終了しています。' };
    }
    if (reg.checkedIn) {
      return { ok: false, message: '受付済みのため、本人からはキャンセルできません。運営にご連絡ください。' };
    }
    if (this.s.now >= this.s.event.recruitmentClose || this.s.event.closedAt) {
      return { ok: false, message: '募集締切後はキャンセルできません。' };
    }
    const user = this.user(userId);
    const route = this.route(reg.routeId);
    const changes: string[] = [`${route.label}: ${statusLabel(reg.status)} → 終了（${reg.id}）`];
    this.endRegistration(reg, 'cancelled', this.s.now, '本人キャンセル');

    if (VENUE_ROUTES.includes(reg.routeId)) {
      changes.push(...this.releaseHandsOnForVenueExit(userId, 'venue_left'));
    }
    changes.push(...this.fillOffers(reg.routeId, this.s.now));
    this.log(actorId, 'cancel', `${user.name}が${route.label}をキャンセル`, changes, [userId]);
    return { ok: true, message: `${route.label}をキャンセルしました。` };
  }

  private releaseHandsOnForVenueExit(userId: string, reason: EndReason): string[] {
    const changes: string[] = [];
    const regs = this.activeHandsOnRegistrations(userId);
    for (const reg of regs) {
      const route = this.route(reg.routeId);
      changes.push(`${route.label}: ${statusLabel(reg.status)} → 終了（${reg.id}）`);
      this.endRegistration(reg, reason, this.s.now);
      changes.push(...this.fillOffers(reg.routeId, this.s.now));
    }
    return changes;
  }

  changeMethod(userId: string, targetRouteId: RouteId, actorId: string): ActionResult {
    if (targetRouteId !== 'venue_general' && targetRouteId !== 'online') {
      return { ok: false, message: '変更できるのは現地一般枠とオンライン枠の間だけです。' };
    }
    if (!this.recruiting()) {
      return { ok: false, message: '募集中のみ参加方法を変更できます。' };
    }
    if (this.s.event.venueOnlineOnly && targetRouteId === 'venue_general') {
      return { ok: false, message: '現地開催は中止されています。' };
    }
    const source = this.activityEventRegistration(userId);
    if (!source || source.status !== 'confirmed') {
      return { ok: false, message: '確定済みのイベント本体申込がありません。' };
    }
    if (source.routeId === targetRouteId) {
      return { ok: false, message: 'すでにその参加方法です。' };
    }
    const target = this.route(targetRouteId);
    if (!this.routeOperational(targetRouteId)) {
      return { ok: false, message: '変更先の枠は受付していません。' };
    }
    if (targetRouteId === 'venue_general' && target.mode === 'lottery' && !target.resultsPublished) {
      return { ok: false, message: '抽選枠への変更は結果公開後に限ります。' };
    }
    if (this.waitingRegistrations(targetRouteId).length > 0) {
      return { ok: false, message: '変更先にキャンセル待ちがいるため、追い越して変更できません。' };
    }
    if (this.available(targetRouteId) <= 0) {
      return { ok: false, message: '変更先に空席がないため、元の申込を維持します。' };
    }

    const changes: string[] = [];
    const sourceRoute = this.route(source.routeId);
    changes.push(`${sourceRoute.label}: 確定 → 終了（${source.id}）`);
    this.endRegistration(source, 'cancelled', this.s.now, '参加方法変更');
    if (VENUE_ROUTES.includes(source.routeId)) {
      changes.push(...this.releaseHandsOnForVenueExit(userId, 'venue_left'));
    }
    changes.push(...this.fillOffers(source.routeId, this.s.now));

    const reg: Registration = {
      id: this.nextRegId(targetRouteId),
      userId,
      routeId: targetRouteId,
      status: 'confirmed',
      createdAt: this.s.now,
      checkedIn: false,
      noShow: false,
    };
    this.s.registrations.push(reg);
    this.notify(
      userId,
      'confirmed',
      `${target.label}への変更が確定しました`,
      `${reg.id} / ${target.label}`,
      { routeId: targetRouteId, registrationId: reg.id },
    );
    changes.push(`${target.label}: 新規確定（${reg.id}）`, `${this.user(userId).name}へ確定通知を送信`);
    this.log(
      actorId,
      'change_method',
      `${this.user(userId).name}が${sourceRoute.label}から${target.label}へ変更`,
      changes,
      [userId],
    );
    return { ok: true, message: `${target.label}へ変更しました（${reg.id}）。`, data: reg };
  }

  private activityEventRegistration(userId: string): Registration | undefined {
    return this.activeEventRegistrations(userId)[0];
  }

  applyHandsOn(userId: string, routeId: RouteId, actorId: string): ActionResult {
    if (!HANDS_ON_ROUTES.includes(routeId)) {
      return { ok: false, message: 'ハンズオン枠ではありません。' };
    }
    if (!this.recruiting()) {
      return { ok: false, message: '募集中のみハンズオンに申し込めます。' };
    }
    if (this.s.event.venueOnlineOnly) {
      return { ok: false, message: '現地開催は中止されています。' };
    }
    const route = this.route(routeId);
    if (route.canceled) {
      return { ok: false, message: 'このハンズオンは中止されています。' };
    }
    if (!this.venueConfirmedFor(userId)) {
      return { ok: false, message: '現地参加が確定している人だけがハンズオンに申し込めます。' };
    }
    const otherConfirmed = this.confirmedHandsOnFor(userId);
    if (otherConfirmed) {
      return {
        ok: false,
        message: `すでに${this.route(otherConfirmed.routeId).label}で確定しています。ハンズオンは片方のみ確定できます。`,
      };
    }
    const existing = this.activeHandsOnRegistrations(userId).find((r) => r.routeId === routeId);
    if (existing) {
      return { ok: false, message: `すでに${route.label}に${statusLabel(existing.status)}で登録されています。` };
    }

    this.fillOffers(routeId, this.s.now);
    const hasWaiting = this.waitingRegistrations(routeId).length > 0;
    const user = this.user(userId);
    if (!hasWaiting && this.available(routeId) > 0) {
      const reg: Registration = {
        id: this.nextRegId(routeId),
        userId,
        routeId,
        status: 'confirmed',
        createdAt: this.s.now,
        checkedIn: false,
        noShow: false,
      };
      this.s.registrations.push(reg);
      const changes = [`${route.label}: 空席あり → 確定（${reg.id}）`];
      changes.push(...this.releaseOtherHandsOn(userId, routeId));
      this.notify(
        userId,
        'confirmed',
        `${route.label}の参加が確定しました`,
        `${reg.id} / ${route.label}`,
        { routeId, registrationId: reg.id },
      );
      changes.push(`${user.name}へ確定通知を送信`);
      this.log(actorId, 'hands_on_apply', `${user.name}が${route.label}に申込`, changes, [userId]);
      return { ok: true, message: `${route.label}の参加が確定しました（${reg.id}）。`, data: reg };
    }

    const reg: Registration = {
      id: this.nextRegId(routeId),
      userId,
      routeId,
      status: 'waiting',
      createdAt: this.s.now,
      waitRank: route.nextWaitRank,
      checkedIn: false,
      noShow: false,
    };
    route.nextWaitRank += 1;
    this.s.registrations.push(reg);
    const position = this.waitlistPosition(reg) ?? 1;
    this.notify(
      userId,
      'waitlist',
      `${route.label}のキャンセル待ちに登録しました`,
      `待ち順は ${position} 番目です。空席が出ると案内します。`,
      { routeId, registrationId: reg.id },
    );
    this.log(
      actorId,
      'hands_on_waitlist',
      `${user.name}が${route.label}のキャンセル待ちに登録`,
      [`${route.label}: キャンセル待ち ${position} 番目（${reg.id}）`],
      [userId],
    );
    return { ok: true, message: `${route.label}のキャンセル待ち ${position} 番目に登録しました。`, data: reg };
  }

  private releaseOtherHandsOn(userId: string, keepRouteId: RouteId): string[] {
    const changes: string[] = [];
    for (const reg of this.activeHandsOnRegistrations(userId)) {
      if (reg.routeId === keepRouteId) {
        continue;
      }
      const route = this.route(reg.routeId);
      changes.push(`${route.label}: ${statusLabel(reg.status)} → 終了（${reg.id}）`);
      this.endRegistration(reg, 'other_hands_on_confirmed', this.s.now);
      changes.push(...this.fillOffers(reg.routeId, this.s.now));
    }
    return changes;
  }

  cancelHandsOn(userId: string, registrationId: string, actorId: string): ActionResult {
    const reg = this.registrationById(registrationId);
    if (!reg || reg.userId !== userId) {
      return { ok: false, message: '対象のハンズオン申込が見つかりません。' };
    }
    if (!HANDS_ON_ROUTES.includes(reg.routeId)) {
      return { ok: false, message: 'ハンズオン枠ではありません。' };
    }
    if (!isActive(reg)) {
      return { ok: false, message: 'すでに終了しています。' };
    }
    if (reg.checkedIn) {
      return { ok: false, message: '受付済みのため、本人からはキャンセルできません。' };
    }
    if (this.s.now >= this.s.event.recruitmentClose || this.s.event.closedAt) {
      return { ok: false, message: '募集締切後はキャンセルできません。' };
    }
    const route = this.route(reg.routeId);
    const user = this.user(userId);
    const changes = [`${route.label}: ${statusLabel(reg.status)} → 終了（${reg.id}）`];
    this.endRegistration(reg, 'cancelled', this.s.now, '本人キャンセル');
    changes.push(...this.fillOffers(reg.routeId, this.s.now));
    this.log(actorId, 'hands_on_cancel', `${user.name}が${route.label}をキャンセル`, changes, [userId]);
    return { ok: true, message: `${route.label}をキャンセルしました。` };
  }

  // ---------------------------------------------------------------------------
  // Offers / invitations
  // ---------------------------------------------------------------------------

  acceptOffer(userId: string, token: string, actorId: string): ActionResult {
    const reg = this.s.registrations.find((r) => r.offer?.token === token);
    if (!reg) {
      return {
        ok: false,
        message: 'この通知の案内は最新ではありません。現在有効な案内を確認してください。',
      };
    }
    if (reg.userId !== userId) {
      return { ok: false, message: 'この案内はあなた宛てではありません。' };
    }
    if (reg.status !== 'offered' || !reg.offer) {
      if (reg.offer && this.s.now >= reg.offer.expiresAt) {
        return {
          ok: false,
          message: `期限（${formatMinute(reg.offer.expiresAt)}）を過ぎているため承諾できません。`,
        };
      }
      if (reg.endReason === 'closed') {
        return { ok: false, message: '募集締切のため、この案内は承諾できません。' };
      }
      return { ok: false, message: 'この案内はすでに終了しています。' };
    }
    if (this.s.now >= reg.offer.expiresAt) {
      const routeId = reg.routeId;
      this.endRegistration(reg, 'expired', reg.offer.expiresAt, '期限切れ');
      for (const n of this.s.notifications) {
        if (n.offerToken === token && !n.answeredAt && !n.resolution) {
          n.resolution = 'expired';
        }
      }
      this.notify(
        userId,
        'expired',
        '案内の期限が切れました',
        `${this.route(routeId).label}の案内は ${formatMinute(reg.offer.expiresAt)} で期限切れとなりました。`,
        { routeId, registrationId: reg.id },
      );
      const changes = this.fillOffers(routeId, this.s.now);
      this.log(
        actorId,
        'offer_expired',
        `${this.user(userId).name}の案内が期限切れ`,
        [`${this.route(routeId).label}: 取り置きを解放（${reg.id}）`, ...changes],
        [userId],
      );
      return {
        ok: false,
        message: `期限（${formatMinute(reg.offer.expiresAt)}）を過ぎているため承諾できません。`,
      };
    }
    if (this.s.now >= this.s.event.recruitmentClose || this.s.event.closedAt) {
      return { ok: false, message: '募集締切のため承諾できません。' };
    }
    const route = this.route(reg.routeId);
    const changes: string[] = [];
    if (route.kind === 'hands_on') {
      if (!this.venueConfirmedFor(userId)) {
        this.endRegistration(reg, 'ineligible', this.s.now, '現地確定がありません');
        changes.push(...this.fillOffers(reg.routeId, this.s.now));
        this.log(actorId, 'offer_ineligible', `${this.user(userId).name}の案内を終了`, changes, [userId]);
        return { ok: false, message: '現地参加が確定していないため承諾できません。' };
      }
      const other = this.confirmedHandsOnFor(userId);
      if (other && other.routeId !== reg.routeId) {
        return { ok: false, message: '別のハンズオンで確定済みのため承諾できません。' };
      }
    } else if (this.hasOtherActiveEventBody(userId, reg.id)) {
      return { ok: false, message: '他の参加枠に有効な申込があるため承諾できません。' };
    }

    const offer = reg.offer;
    reg.status = 'confirmed';
    reg.offer = undefined;
    changes.push(`${route.label}: 取り置き → 確定（${reg.id}）`);
    if (route.kind === 'hands_on') {
      changes.push(...this.releaseOtherHandsOn(userId, reg.routeId));
    }
    this.markOfferAnswered(token, 'accepted');
    this.notify(
      userId,
      'confirmed',
      `${route.label}の参加が確定しました`,
      `${reg.id} / ${route.label}`,
      { routeId: reg.routeId, registrationId: reg.id, dedupeKey: `accept:${reg.id}:${offer.token}` },
    );
    changes.push(`${this.user(userId).name}へ確定通知を送信`);
    this.log(actorId, 'accept_offer', `${this.user(userId).name}が${route.label}の案内を承諾`, changes, [userId]);
    return { ok: true, message: `${route.label}の参加が確定しました（${reg.id}）。`, data: reg };
  }

  declineOffer(userId: string, token: string, actorId: string): ActionResult {
    const reg = this.s.registrations.find((r) => r.offer?.token === token);
    if (!reg) {
      return { ok: false, message: 'この通知の案内は最新ではありません。' };
    }
    if (reg.userId !== userId) {
      return { ok: false, message: 'この案内はあなた宛てではありません。' };
    }
    if (reg.status !== 'offered' || !reg.offer) {
      return { ok: false, message: 'この案内はすでに終了しています。' };
    }
    if (this.s.now >= reg.offer.expiresAt) {
      return { ok: false, message: '案内の期限が切れています。' };
    }
    const route = this.route(reg.routeId);
    const changes = [`${route.label}: 取り置き → 辞退（${reg.id}）`];
    this.endRegistration(reg, 'declined', this.s.now, '本人辞退');
    changes.push(...this.fillOffers(reg.routeId, this.s.now));
    this.markOfferAnswered(token, 'declined');
    this.log(actorId, 'decline_offer', `${this.user(userId).name}が${route.label}の案内を辞退`, changes, [userId]);
    return { ok: true, message: `${route.label}の案内を辞退しました。` };
  }

  inviteSpeaker(userId: string, ttlMinutes: number, actorId: string): ActionResult {
    const user = this.user(userId);
    const route = this.route('venue_invite');
    if (!this.recruiting()) {
      return { ok: false, message: '募集中のみ招待を発行できます。' };
    }
    if (this.s.event.venueOnlineOnly) {
      return { ok: false, message: '現地開催は中止されています。' };
    }
    if (route.canceled) {
      return { ok: false, message: 'この枠は中止されています。' };
    }
    if (this.hasOtherActiveEventBody(userId)) {
      return { ok: false, message: `${user.name}には既に有効なイベント本体の申込があります。` };
    }
    if (this.available('venue_invite') <= 0) {
      return { ok: false, message: '登壇者・スタッフ枠に空きがありません。' };
    }
    const ttl = Math.max(1, Math.min(ttlMinutes || INVITE_TTL_MINUTES, 180));
    const token = this.nextToken();
    const expiresAt = Math.min(this.s.now + ttl, this.s.event.recruitmentClose);
    const reg: Registration = {
      id: this.nextRegId('venue_invite'),
      userId,
      routeId: 'venue_invite',
      status: 'offered',
      createdAt: this.s.now,
      checkedIn: false,
      noShow: false,
      offer: {
        token,
        offeredAt: this.s.now,
        expiresAt,
        source: 'invitation',
        ttlMinutes: ttl,
      },
    };
    this.s.registrations.push(reg);
    this.supersedeOfferNotifications(userId, 'venue_invite');
    this.notify(
      userId,
      'invitation',
      '登壇者・スタッフ枠への招待',
      `${user.name}さん、${route.label}にご招待します。${formatMinute(expiresAt)} までに承諾してください。`,
      { routeId: 'venue_invite', registrationId: reg.id, offerToken: token },
    );
    this.log(
      actorId,
      'invite',
      `運営が${user.name}を${route.label}へ招待`,
      [`${route.label}: 席を取り置き（${reg.id}、${formatMinute(expiresAt)}まで）`, `${user.name}へ招待通知を送信`],
      [userId],
    );
    return { ok: true, message: `${user.name}へ招待を送りました（${reg.id}）。`, data: reg };
  }

  transferInviteSeat(actorId: string): ActionResult {
    const route = this.route('venue_invite');
    if (route.capacity <= 0) {
      return { ok: false, message: '移管できる確保枠がありません。' };
    }
    if (
      this.registrationsForRoute('venue_invite', ['confirmed', 'offered']).length > 0
    ) {
      return { ok: false, message: '使用中または取り置き中の確保枠は一般枠へ移せません。' };
    }
    route.capacity -= 1;
    const general = this.route('venue_general');
    general.capacity += 1;
    const changes = [
      `${route.label}: 定員 ${route.capacity + 1} → ${route.capacity}`,
      `${general.label}: 定員 ${general.capacity - 1} → ${general.capacity}`,
    ];
    changes.push(...this.fillOffers('venue_general', this.s.now));
    this.log(actorId, 'transfer_seat', '運営が未使用の確保枠を一般枠へ移管', changes);
    return { ok: true, message: '未使用の確保枠を現地一般枠へ移しました。' };
  }

  // ---------------------------------------------------------------------------
  // Lottery
  // ---------------------------------------------------------------------------

  setVenueMode(mode: 'first_come' | 'lottery', actorId: string): ActionResult {
    const route = this.route('venue_general');
    if (this.s.now >= this.s.event.recruitmentStart) {
      return { ok: false, message: '先着/抽選の切り替えは募集開始前のみ可能です。' };
    }
    if (route.mode === mode) {
      return { ok: false, message: 'すでにその方式です。' };
    }
    route.mode = mode;
    route.resultsPublished = false;
    route.publishedKey = undefined;
    this.s.lotteryPreview = undefined;
    this.log(
      actorId,
      'set_venue_mode',
      `運営が現地一般枠を${mode === 'lottery' ? '抽選' : '先着'}に設定`,
      [`現地一般枠: 方式 → ${mode === 'lottery' ? '抽選' : '先着'}`],
    );
    return { ok: true, message: `現地一般枠を${mode === 'lottery' ? '抽選' : '先着'}に設定しました。` };
  }

  private lotteryApplicants(): Registration[] {
    return this.registrationsForRoute('venue_general', ['applied']).sort(
      (a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id),
    );
  }

  private lotteryKey(seed: string, capacity: number, applicantIds: string[]): string {
    return hashString(
      JSON.stringify({
        route: 'venue_general',
        seed,
        capacity,
        applicants: [...applicantIds].sort(),
      }),
    );
  }

  private rankApplicants(applicantIds: string[], seed: string): string[] {
    return [...applicantIds].sort((a, b) => {
      const ha = hashString(`${seed}::${a}`);
      const hb = hashString(`${seed}::${b}`);
      return ha.localeCompare(hb) || a.localeCompare(b);
    });
  }

  previewLottery(seed: string, capacity: number, actorId: string): ActionResult<LotteryPreview> {
    const route = this.route('venue_general');
    if (route.mode !== 'lottery') {
      return { ok: false, message: '現地一般枠が抽選方式ではありません。' };
    }
    if (this.s.now >= this.s.event.recruitmentClose || this.s.event.closedAt) {
      return { ok: false, message: '募集締切後は抽選プレビューできません。' };
    }
    if (route.resultsPublished) {
      return { ok: false, message: '抽選結果は公開済みです。' };
    }
    const applicants = this.lotteryApplicants();
    if (!applicants.length) {
      return { ok: false, message: '抽選応募者がいません。' };
    }
    const cap = Math.max(0, Math.floor(Number(capacity)));
    if (!Number.isFinite(cap)) {
      return { ok: false, message: '定員を正しく入力してください。' };
    }
    const applicantIds = applicants.map((r) => r.userId);
    const ranking = this.rankApplicants(applicantIds, seed);
    const winners = ranking.slice(0, cap);
    const waitlist = ranking.slice(cap);
    const preview: LotteryPreview = {
      key: this.lotteryKey(seed, cap, applicantIds),
      routeId: 'venue_general',
      seed,
      capacity: cap,
      applicantIds,
      ranking,
      winners,
      waitlist,
      createdAt: this.s.now,
    };
    this.s.lotteryPreview = preview;
    this.log(
      actorId,
      'lottery_preview',
      `運営が抽選プレビューを作成（シード「${seed}」・定員${cap}）`,
      [
        `当選: ${winners.map((id) => this.user(id).name).join('、') || 'なし'}`,
        `待ち: ${waitlist.map((id, i) => `${this.user(id).name}(${i + 1})`).join('、') || 'なし'}`,
      ],
      [...applicantIds],
    );
    return { ok: true, message: '抽選プレビューを作成しました。', data: preview };
  }

  publishLottery(expectedKey: string, actorId: string): ActionResult {
    const route = this.route('venue_general');
    const preview = this.s.lotteryPreview;
    if (!preview || preview.key !== expectedKey) {
      return { ok: false, message: 'このプレビューは最新ではありません。プレビューを作り直してください。' };
    }
    if (route.publishedKey === expectedKey) {
      return { ok: true, message: 'この抽選結果は公開済みです（通知は再送されません）。' };
    }
    if (route.mode !== 'lottery') {
      return { ok: false, message: '抽選方式ではありません。' };
    }
    if (this.s.now >= this.s.event.recruitmentClose || this.s.event.closedAt) {
      return { ok: false, message: '募集締切後は抽選を公開できません。' };
    }
    if (route.capacity !== preview.capacity) {
      return {
        ok: false,
        message: 'プレビュー後に定員が変わったため、このプレビューは公開できません。最新の内容で再確認してください。',
      };
    }
    const applicants = this.lotteryApplicants();
    const currentKey = this.lotteryKey(
      preview.seed,
      preview.capacity,
      applicants.map((r) => r.userId),
    );
    if (currentKey !== expectedKey) {
      return {
        ok: false,
        message: '応募者・定員・シードのいずれかが変わったため、このプレビューは公開できません。最新の内容で再確認してください。',
      };
    }

    const changes: string[] = [];
    const winners: string[] = [];
    const waitlist: string[] = [];
    const byUser = new Map(applicants.map((r) => [r.userId, r]));
    preview.ranking.forEach((userId, index) => {
      const reg = byUser.get(userId);
      if (!reg) {
        return;
      }
      const rank = index + 1;
      if (index < preview.capacity) {
        reg.status = 'confirmed';
        reg.lotteryRank = rank;
        reg.waitRank = undefined;
        winners.push(userId);
      } else {
        reg.status = 'waiting';
        reg.lotteryRank = rank;
        reg.waitRank = rank;
        waitlist.push(userId);
      }
    });
    route.nextWaitRank = preview.ranking.length + 1;
    route.resultsPublished = true;
    route.publishedKey = expectedKey;

    const notifyKeyBase = `lottery:${expectedKey}`;
    for (const userId of winners) {
      const reg = byUser.get(userId);
      this.notify(
        userId,
        'lottery',
        '抽選に当選しました',
        `現地一般枠の参加が確定しました（${reg?.id ?? ''}）。`,
        {
          routeId: 'venue_general',
          registrationId: reg?.id,
          dedupeKey: `${notifyKeyBase}:${userId}:won`,
        },
      );
    }
    for (const userId of waitlist) {
      const reg = byUser.get(userId);
      const position = waitlist.indexOf(userId) + 1;
      this.notify(
        userId,
        'lottery',
        '抽選結果：キャンセル待ち',
        `現地一般枠の待ち順は ${position} 番目です。空席が出ると案内します。`,
        {
          routeId: 'venue_general',
          registrationId: reg?.id,
          dedupeKey: `${notifyKeyBase}:${userId}:lose`,
        },
      );
    }
    changes.push(`当選: ${winners.map((id) => this.user(id).name).join('、') || 'なし'}`);
    changes.push(`キャンセル待ち: ${waitlist.map((id, i) => `${this.user(id).name}(${i + 1})`).join('、') || 'なし'}`);
    changes.push(`通知: 当選${winners.length}件 / 落選${waitlist.length}件`);
    const firstWaitlist = waitlist[0];
    if (firstWaitlist) {
      changes.push(`待ち順の先頭は${this.user(firstWaitlist).name}。以後のキャンセル・増枠はこの順位を維持`);
    }
    this.log(
      actorId,
      'lottery_publish',
      `運営が抽選結果を公開（シード「${preview.seed}」・定員${preview.capacity}）`,
      changes,
      preview.applicantIds,
    );
    return { ok: true, message: '抽選結果を公開しました。' };
  }

  // ---------------------------------------------------------------------------
  // Capacity
  // ---------------------------------------------------------------------------

  setCapacity(routeId: RouteId, capacity: number, actorId: string): ActionResult {
    const route = this.route(routeId);
    const cap = Math.floor(Number(capacity));
    if (!Number.isFinite(cap) || cap < 0) {
      return { ok: false, message: '定員は0以上の整数で入力してください。' };
    }
    if (cap === route.capacity) {
      return { ok: false, message: '定員は変わっていません。' };
    }
    const before = route.capacity;
    route.capacity = cap;
    const changes = [`${route.label}: 定員 ${before} → ${cap}`];
    if (this.overage(routeId) > 0) {
      changes.push(`超過 ${this.overage(routeId)} 名（既存の確定・取り置きは維持）`);
    }
    if (cap > before) {
      changes.push(...this.fillOffers(routeId, this.s.now));
    }
    this.log(actorId, 'capacity', `運営が${route.label}の定員を変更`, changes);
    return {
      ok: true,
      message:
        this.overage(routeId) > 0
          ? `定員を${cap}に変更しました。超過 ${this.overage(routeId)} 名を表示しています。`
          : `定員を${cap}に変更しました。`,
    };
  }

  // ---------------------------------------------------------------------------
  // Venue notice / online only switch
  // ---------------------------------------------------------------------------

  saveVenueNoticeDraft(
    draft: { title: string; body: string; venueName: string; room: string; onlineUrl: string },
    actorId: string,
  ): ActionResult {
    if (!draft.title.trim() || !draft.body.trim()) {
      return { ok: false, message: 'タイトルと本文を入力してください。' };
    }
    this.s.venueNoticeDraft = {
      ...draft,
      updatedAt: this.s.now,
      updatedBy: actorId,
    };
    this.log(
      actorId,
      'venue_notice_draft',
      '運営が会場変更のお知らせを下書き',
      [`タイトル: ${draft.title}`, `会場: ${draft.venueName} ${draft.room}`],
    );
    return { ok: true, message: '下書きを保存しました。プレビューで通知対象を確認してください。' };
  }

  previewVenueNotice(): { notice: VenueNotice; targets: User[] } {
    const targets = this.activeEventBodyUserIds()
      .map((id) => this.user(id))
      .filter((u) => u.role === 'participant');
    return { notice: this.s.venueNoticeDraft, targets };
  }

  publishVenueNotice(actorId: string): ActionResult {
    const draft = this.s.venueNoticeDraft;
    if (!draft.title.trim() || !draft.body.trim()) {
      return { ok: false, message: 'タイトルと本文を入力してください。' };
    }
    const key = hashString(
      JSON.stringify([draft.title, draft.body, draft.venueName, draft.room, draft.onlineUrl]),
    );
    if (this.s.publishedVenueNotice?.key === key) {
      return { ok: true, message: '同じ内容は公開済みです（通知は重複しません）。' };
    }
    this.s.publishedVenueNotice = {
      ...draft,
      key,
      publishedAt: this.s.now,
      publishedBy: actorId,
    };
    const targets = this.activeEventBodyUserIds()
      .map((id) => this.user(id))
      .filter((u) => u.role === 'participant');
    for (const user of targets) {
      this.notify(
        user.id,
        'venue_change',
        draft.title,
        `${draft.body}\n会場: ${draft.venueName} ${draft.room}`,
        { dedupeKey: `venue-notice:${key}:${user.id}` },
      );
    }
    this.log(
      actorId,
      'venue_notice_publish',
      '運営が会場変更のお知らせを公開',
      [
        `タイトル: ${draft.title}`,
        `会場: ${draft.venueName} ${draft.room}`,
        `通知対象: ${targets.length}名`,
      ],
      targets.map((t) => t.id),
    );
    return { ok: true, message: `お知らせを公開し、${targets.length}名へ通知しました。` };
  }

  private affectedPerson(reg: Registration): AffectedPerson {
    return {
      registrationId: reg.id,
      userId: reg.userId,
      name: this.user(reg.userId).name,
      routeId: reg.routeId,
      status: reg.status,
    };
  }

  computeVenueOnlinePreview(): VenueOnlinePreview {
    const general = this.s.registrations
      .filter((r) => r.routeId === 'venue_general' && isActive(r))
      .sort((a, b) => (a.waitRank ?? 0) - (b.waitRank ?? 0) || a.id.localeCompare(b.id))
      .map((r) => this.affectedPerson(r));
    const invited = this.s.registrations
      .filter((r) => r.routeId === 'venue_invite' && isActive(r))
      .sort((a, b) => a.id.localeCompare(b.id))
      .map((r) => this.affectedPerson(r));
    const handsOn = this.s.registrations
      .filter((r) => HANDS_ON_ROUTES.includes(r.routeId) && isActive(r))
      .sort((a, b) => a.routeId.localeCompare(b.routeId) || a.id.localeCompare(b.id))
      .map((r) => this.affectedPerson(r));
    const notifyUserIds = [
      ...new Set([...general, ...invited, ...handsOn].map((p) => p.userId)),
    ].sort();
    const key = hashString(
      JSON.stringify(
        [general, invited, handsOn].map((list) =>
          list.map((p) => `${p.registrationId}:${p.routeId}:${p.status}`),
        ),
      ),
    );
    return {
      key,
      createdAt: this.s.now,
      general,
      invited,
      handsOn,
      notifyUserIds,
    };
  }

  previewVenueOnline(actorId: string): ActionResult<VenueOnlinePreview> {
    if (this.s.event.venueOnlineOnly) {
      return { ok: false, message: 'すでにオンラインのみで開催しています。' };
    }
    if (this.s.now >= this.s.event.checkInStart) {
      return { ok: false, message: '受付開始後は現地開催を取りやめられません。' };
    }
    const preview = this.computeVenueOnlinePreview();
    this.s.venueOnlinePreview = preview;
    this.log(
      actorId,
      'venue_online_preview',
      '運営がオンラインのみ開催への変更プレビューを作成',
      [
        `影響: 現地確定${preview.general.filter((p) => p.status === 'confirmed').length}名 / 待ち・回答待ち${preview.general.filter((p) => p.status === 'waiting' || p.status === 'offered').length}名`,
        `招待${preview.invited.length}件 / ハンズオン${preview.handsOn.length}件 / 通知対象${preview.notifyUserIds.length}名`,
      ],
      preview.notifyUserIds,
    );
    return { ok: true, message: '影響範囲をプレビューしました。', data: preview };
  }

  confirmVenueOnline(expectedKey: string, actorId: string): ActionResult<VenueOnlinePreview> {
    if (this.s.event.venueOnlineOnly) {
      return { ok: false, message: 'すでにオンラインのみで開催しています。' };
    }
    if (this.s.now >= this.s.event.checkInStart) {
      return { ok: false, message: '受付開始後は現地開催を取りやめられません。' };
    }
    const current = this.computeVenueOnlinePreview();
    if (current.key !== expectedKey) {
      this.s.venueOnlinePreview = current;
      return {
        ok: false,
        message: 'プレビュー後に影響対象が変わったため、実行できませんでした。新しい対象を確認して再確認してください。',
        data: current,
      };
    }

    const changes: string[] = [];
    for (const reg of this.s.registrations) {
      if (!isActive(reg)) {
        continue;
      }
      if (reg.routeId === 'venue_general' || reg.routeId === 'venue_invite') {
        changes.push(
          `${this.route(reg.routeId).label}: ${statusLabel(reg.status)} → 終了（${reg.id}）`,
        );
        this.endRegistration(reg, 'venue_online_only', this.s.now, '現地開催中止');
      } else if (HANDS_ON_ROUTES.includes(reg.routeId)) {
        changes.push(
          `${this.route(reg.routeId).label}: ${statusLabel(reg.status)} → 終了（${reg.id}）`,
        );
        this.endRegistration(reg, 'venue_online_only', this.s.now, '現地開催中止');
      }
    }
    this.s.event.venueOnlineOnly = true;
    this.s.lotteryPreview = undefined;
    this.s.venueOnlinePreview = undefined;

    const notifyTargets = current.notifyUserIds
      .map((id) => this.user(id))
      .filter((u) => u.role === 'participant');
    for (const user of notifyTargets) {
      this.notify(
        user.id,
        'venue_online',
        '現地開催中止・オンラインのみ開催のお知らせ',
        `現地開催を中止し、オンラインのみで開催します。募集締切前であれば、ご自身でオンライン枠へお申し込みください。`,
        { dedupeKey: `venue-online:${current.key}:${user.id}` },
      );
    }
    changes.push(`理由: 現地開催中止（オンラインのみ開催へ変更）`);
    changes.push(`通知: ${notifyTargets.length}名`);
    changes.push('オンライン枠の確定・待ち順は維持。自動では消費しない');
    this.log(
      actorId,
      'venue_online_confirm',
      '運営が現地開催を中止しオンラインのみ開催へ変更',
      changes,
      notifyTargets.map((u) => u.id),
    );
    return {
      ok: true,
      message: `現地開催を終了し、${notifyTargets.length}名へ通知しました。`,
      data: current,
    };
  }

  // ---------------------------------------------------------------------------
  // Check-in / bulk / no-show / day-of
  // ---------------------------------------------------------------------------

  searchVenue(query: string): Registration[] {
    const q = query.trim();
    const regs = this.s.registrations.filter(
      (r) =>
        VENUE_ROUTES.includes(r.routeId) &&
        r.status === 'confirmed',
    );
    if (!q) {
      return regs.sort((a, b) => a.id.localeCompare(b.id));
    }
    const nq = normalizeName(q);
    const byId = q.toUpperCase();
    return regs
      .filter((r) => {
        const user = this.user(r.userId);
        return (
          r.id.toUpperCase() === byId ||
          r.id.toUpperCase().includes(byId) ||
          normalizeName(user.name).includes(nq)
        );
      })
      .sort((a, b) => a.id.localeCompare(b.id));
  }

  private checkInEligibility(reg: Registration): { ok: boolean; reason: string } {
    if (this.s.now < this.s.event.checkInStart) {
      return { ok: false, reason: `受付開始（${formatMinute(this.s.event.checkInStart)}）前です。` };
    }
    if (!VENUE_ROUTES.includes(reg.routeId)) {
      return { ok: false, reason: 'オンライン・ハンズオン・待ちの人は受付できません。' };
    }
    if (reg.status !== 'confirmed') {
      return { ok: false, reason: `${statusLabel(reg.status)}のため受付できません。` };
    }
    if (reg.noShow) {
      return { ok: false, reason: '欠席扱いのため受付できません。' };
    }
    return { ok: true, reason: '' };
  }

  checkIn(registrationId: string, staffId: string): ActionResult {
    const reg = this.registrationById(registrationId);
    if (!reg) {
      return { ok: false, message: '申込番号が見つかりません。' };
    }
    const eligibility = this.checkInEligibility(reg);
    if (!eligibility.ok) {
      return { ok: false, message: eligibility.reason };
    }
    if (reg.checkedIn) {
      return { ok: true, message: '受付済みです（人数は増えません）。', data: reg };
    }
    reg.checkedIn = true;
    reg.checkedInAt = this.s.now;
    reg.checkedInBy = staffId;
    this.notify(
      reg.userId,
      'checkin',
      '受付が完了しました',
      `${formatMinute(this.s.now)} に${this.user(staffId).name}が受付しました。`,
      {
        routeId: reg.routeId,
        registrationId: reg.id,
        dedupeKey: `checkin:${reg.id}`,
      },
    );
    this.log(
      staffId,
      'check_in',
      `${this.user(staffId).name}が${this.user(reg.userId).name}を受付`,
      [`${this.route(reg.routeId).label}: ${reg.id} を未受付 → 受付済み`],
      [reg.userId],
    );
    return { ok: true, message: `${this.user(reg.userId).name}さんを受付しました。`, data: reg };
  }

  undoCheckIn(registrationId: string, staffId: string, reason: string): ActionResult {
    const reg = this.registrationById(registrationId);
    if (!reg) {
      return { ok: false, message: '申込番号が見つかりません。' };
    }
    if (!reg.checkedIn) {
      return { ok: false, message: '受付済みではありません。' };
    }
    if (!reason.trim()) {
      return { ok: false, message: '取消理由を入力してください。' };
    }
    reg.checkedIn = false;
    reg.checkedInAt = undefined;
    reg.checkedInBy = undefined;
    this.log(
      staffId,
      'undo_check_in',
      `${this.user(staffId).name}が${this.user(reg.userId).name}の受付を取り消し`,
      [
        `${this.route(reg.routeId).label}: ${reg.id} を受付済み → 未受付`,
        `理由: ${reason.trim()}`,
      ],
      [reg.userId],
    );
    return { ok: true, message: '受付を取り消しました。' };
  }

  private bulkParse(text: string): { line: string; normalized: string; duplicate: boolean }[] {
    const seen = new Set<string>();
    return text
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => line.length > 0)
      .map((line) => {
        const normalized = line.toUpperCase();
        const duplicate = seen.has(normalized);
        seen.add(normalized);
        return { line, normalized, duplicate };
      });
  }

  private classifyBulk(line: string, duplicate: boolean): BulkRowResult {
    if (duplicate) {
      return {
        line,
        status: 'duplicate_input',
        label: '入力内で重複',
        reason: '同じ申込番号が入力内で重複しています。',
      };
    }
    const reg = this.registrationById(line);
    if (!reg) {
      return {
        line,
        status: 'not_found',
        label: '不明',
        reason: '該当する申込番号がありません。',
      };
    }
    const name = this.user(reg.userId).name;
    if (!VENUE_ROUTES.includes(reg.routeId) || reg.status !== 'confirmed') {
      return {
        line,
        registrationId: reg.id,
        name,
        status: 'not_eligible',
        label: '対象外',
        reason: `${this.route(reg.routeId).label} / ${statusLabel(reg.status)} のため受付できません。`,
      };
    }
    if (reg.noShow) {
      return {
        line,
        registrationId: reg.id,
        name,
        status: 'not_eligible',
        label: '対象外',
        reason: '欠席扱いのため受付できません。',
      };
    }
    if (reg.checkedIn) {
      return {
        line,
        registrationId: reg.id,
        name,
        status: 'checked_in',
        label: '受付済み',
      };
    }
    if (this.s.now < this.s.event.checkInStart) {
      return {
        line,
        registrationId: reg.id,
        name,
        status: 'not_eligible',
        label: '対象外',
        reason: `受付開始（${formatMinute(this.s.event.checkInStart)}）前です。`,
      };
    }
    return {
      line,
      registrationId: reg.id,
      name,
      status: 'available',
      label: '受付可能',
    };
  }

  previewBulkCheckIn(text: string): BulkRowResult[] {
    return this.bulkParse(text).map((entry) => this.classifyBulk(entry.line, entry.duplicate));
  }

  bulkCheckIn(text: string, staffId: string): ActionResult<BulkRowResult[]> {
    const parsed = this.bulkParse(text);
    const results: BulkRowResult[] = [];
    const applied: string[] = [];
    for (const entry of parsed) {
      const initial = this.classifyBulk(entry.line, entry.duplicate);
      if (initial.status !== 'available') {
        results.push(initial);
        continue;
      }
      const reg = this.registrationById(entry.line);
      const fresh = reg ? this.classifyBulk(entry.line, false) : initial;
      if (fresh.status !== 'available' || !reg) {
        results.push({
          ...fresh,
          status: fresh.status === 'checked_in' ? 'checked_in' : fresh.status,
        });
        continue;
      }
      const eligibility = this.checkInEligibility(reg);
      if (!eligibility.ok) {
        results.push({
          ...this.classifyBulk(entry.line, false),
          status: 'not_eligible',
          label: '対象外',
          reason: eligibility.reason,
        });
        continue;
      }
      reg.checkedIn = true;
      reg.checkedInAt = this.s.now;
      reg.checkedInBy = staffId;
      applied.push(reg.id);
      this.notify(
        reg.userId,
        'checkin',
        '受付が完了しました',
        `${formatMinute(this.s.now)} に${this.user(staffId).name}が一括受付しました。`,
        {
          routeId: reg.routeId,
          registrationId: reg.id,
          dedupeKey: `checkin:${reg.id}`,
        },
      );
      results.push({
        line: entry.line,
        registrationId: reg.id,
        name: this.user(reg.userId).name,
        status: 'available',
        label: '受付可能',
      });
    }
    const skipped = results.filter((r) => r.status !== 'available');
    this.log(
      staffId,
      'bulk_check_in',
      `${this.user(staffId).name}が一括受付を実行`,
      [
        `受付: ${applied.length}件${applied.length ? `（${applied.join('、')}）` : ''}`,
        `スキップ: ${skipped.length}件`,
      ],
      [],
    );
    return {
      ok: true,
      message: `一括受付を実行しました。受付 ${applied.length} 件 / スキップ ${skipped.length} 件。`,
      data: results,
    };
  }

  exportVenueCsv(): string {
    const rows: string[][] = [['申込番号', '名前', '受付状態']];
    const regs = this.s.registrations
      .filter((r) => VENUE_ROUTES.includes(r.routeId) && r.status === 'confirmed')
      .sort((a, b) => a.id.localeCompare(b.id));
    for (const reg of regs) {
      const state = reg.noShow ? '欠席' : reg.checkedIn ? '受付済み' : '未受付';
      rows.push([reg.id, this.user(reg.userId).name, state]);
    }
    return rows.map((row) => row.map(csvEscape).join(',')).join('\r\n');
  }

  dayOfSummary(): { noShowCount: number; used: number; available: number } {
    const noShowCount = this.s.registrations.filter(
      (r) => r.routeId === 'venue_general' && r.status === 'confirmed' && r.noShow,
    ).length;
    const used = this.s.dayOfRegistrations.length;
    return { noShowCount, used, available: Math.max(0, noShowCount - used) };
  }

  markNoShow(
    registrationId: string,
    reason: string,
    staffId: string,
    expectedCheckedIn = false,
  ): ActionResult {
    if (this.s.now < this.s.event.daySlotRelease) {
      return {
        ok: false,
        message: `当日枠の開放可能時刻（${formatMinute(this.s.event.daySlotRelease)}）前は欠席扱いにできません。`,
      };
    }
    const reg = this.registrationById(registrationId);
    if (!reg) {
      return { ok: false, message: '申込番号が見つかりません。' };
    }
    if (reg.routeId !== 'venue_general') {
      return { ok: false, message: '登壇者・スタッフ枠の人は欠席扱いの対象外です。' };
    }
    if (reg.status !== 'confirmed') {
      return { ok: false, message: `${statusLabel(reg.status)}のため対象外です。` };
    }
    if (reg.checkedIn) {
      return {
        ok: false,
        message: '別のスタッフがこの人を受付済みにしたため、欠席扱いにできません。',
      };
    }
    if (reg.checkedIn !== expectedCheckedIn) {
      return {
        ok: false,
        message: '確認画面を開いた後に受付状態が変わりました。最新の状態を確認してください。',
      };
    }
    if (reg.noShow) {
      return { ok: false, message: 'すでに欠席扱いです。' };
    }
    if (!reason.trim()) {
      return { ok: false, message: '欠席理由を入力してください。' };
    }
    reg.noShow = true;
    reg.noShowAt = this.s.now;
    reg.noShowReason = reason.trim();
    this.notify(
      reg.userId,
      'no_show',
      '欠席扱いになりました',
      `理由: ${reason.trim()}。当日受付枠として席を開放しました。`,
      { routeId: reg.routeId, registrationId: reg.id, dedupeKey: `no-show:${reg.id}` },
    );
    this.log(
      staffId,
      'no_show',
      `${this.user(staffId).name}が${this.user(reg.userId).name}を欠席扱い`,
      [
        `${this.route(reg.routeId).label}: ${reg.id} を未受付 → 欠席`,
        `理由: ${reason.trim()}`,
        '空席を当日受付枠へ移動（募集時の待ち列は再開しない）',
      ],
      [reg.userId],
    );
    return { ok: true, message: `${this.user(reg.userId).name}さんを欠席扱いにしました。` };
  }

  addDayOfWalkIn(name: string, staffId: string): ActionResult<DayOfRegistration> {
    if (this.s.now < this.s.event.daySlotRelease) {
      return {
        ok: false,
        message: `当日枠の開放可能時刻（${formatMinute(this.s.event.daySlotRelease)}）前です。`,
      };
    }
    if (this.s.event.venueOnlineOnly) {
      return { ok: false, message: '現地開催は中止されています。' };
    }
    if (!name.trim()) {
      return { ok: false, message: '当日参加者の名前を入力してください。' };
    }
    const summary = this.dayOfSummary();
    if (summary.available <= 0) {
      return { ok: false, message: '当日受付枠に空きがありません。' };
    }
    this.s.counters.reg += 1;
    const entry: DayOfRegistration = {
      id: `D-${this.s.counters.reg}`,
      name: name.trim(),
      createdAt: this.s.now,
      createdBy: staffId,
      checkedIn: true,
    };
    this.s.dayOfRegistrations.push(entry);
    this.log(
      staffId,
      'day_of_walk_in',
      `${this.user(staffId).name}が当日受付枠で${entry.name}を確定・受付`,
      [`当日受付枠: ${entry.id} を確定・受付`, '利用可能枠を1消費'],
    );
    return { ok: true, message: `${entry.name}さんを当日受付枠で受付しました。`, data: entry };
  }

  // ---------------------------------------------------------------------------
  // Notifications
  // ---------------------------------------------------------------------------

  markNotificationRead(notificationId: string, userId: string): ActionResult {
    const notification = this.s.notifications.find((n) => n.id === notificationId);
    if (!notification || notification.userId !== userId) {
      return { ok: false, message: '通知が見つかりません。' };
    }
    if (!notification.readAt) {
      notification.readAt = this.s.now;
    }
    return { ok: true, message: '既読にしました。' };
  }

  markAllNotificationsRead(userId: string): ActionResult {
    for (const n of this.s.notifications) {
      if (n.userId === userId && !n.readAt) {
        n.readAt = this.s.now;
      }
    }
    return { ok: true, message: 'すべて既読にしました。' };
  }

  // ---------------------------------------------------------------------------
  // Time
  // ---------------------------------------------------------------------------

  advanceTime(minutes: number, actorId: string): ActionResult {
    const amount = Math.floor(Number(minutes));
    if (!Number.isFinite(amount) || amount <= 0) {
      return { ok: false, message: '進める時間は1分以上で指定してください。' };
    }
    const start = this.s.now;
    const target = start + amount;
    this.log(
      actorId,
      'advance_time',
      `${this.user(actorId).name}がデモ時刻を${amount}分進めた`,
      [`${formatMinute(start)} → ${formatMinute(target)}`],
    );
    for (let t = start + 1; t <= target; t++) {
      this.processMinute(t);
    }
    this.s.now = target;
    const events = this.s.history.filter((h) => h.at > start && h.at <= target && h.actorId === 'system');
    return {
      ok: true,
      message: `${formatMinute(start)} → ${formatMinute(target)}。時刻イベント ${events.length} 件を発生時刻順に反映しました。`,
      data: { from: start, to: target, events: events.length },
    };
  }

  private processMinute(t: number): void {
    this.s.now = t;
    if (
      (t >= this.s.event.recruitmentClose || this.s.event.closedAt) &&
      !this.s.event.closedAt
    ) {
      this.closeRecruitment(t);
    }
    if (!this.s.event.closedAt) {
      for (const routeId of [
        'venue_general',
        'online',
        'venue_invite',
        'hands_on_x',
        'hands_on_y',
      ] as RouteId[]) {
        const due = this.offeredRegistrations(routeId).filter(
          (reg) => reg.offer && reg.offer.expiresAt <= t,
        );
        if (!due.length) {
          continue;
        }
        const changes: string[] = [];
        for (const reg of due) {
          const expiresAt = reg.offer?.expiresAt ?? t;
          changes.push(
            `${this.route(routeId).label}: ${reg.id} の取り置きを期限切れで解放（期限 ${formatMinute(expiresAt)}）`,
          );
          this.endRegistration(reg, 'expired', expiresAt, '期限切れ');
          for (const n of this.s.notifications) {
            if (n.offerToken === reg.offer?.token && !n.answeredAt && !n.resolution) {
              n.resolution = 'expired';
            }
          }
          this.notify(
            reg.userId,
            'expired',
            '案内の期限が切れました',
            `${this.route(routeId).label}の案内は ${formatMinute(expiresAt)} で期限切れとなりました。`,
            { routeId, registrationId: reg.id, dedupeKey: `offer-expired:${reg.id}:${expiresAt}` },
          );
        }
        changes.push(...this.fillOffers(routeId, t));
        this.log('system', 'offer_expired', `繰り上げ案内の期限切れ（${formatMinute(t)}）`, changes, [], t);
      }
    }
    if (t >= this.s.event.checkInStart && !this.s.event.checkInOpenedLogged) {
      this.s.event.checkInOpenedLogged = true;
      this.log(
        'system',
        'check_in_open',
        `受付開始（${formatMinute(this.s.event.checkInStart)}）`,
        ['現地確定者の受付を開始'],
        [],
        t,
      );
    }
    if (t >= this.s.event.daySlotRelease && !this.s.event.daySlotOpenedLogged) {
      this.s.event.daySlotOpenedLogged = true;
      this.log(
        'system',
        'day_slot_open',
        `当日枠の開放可能時刻（${formatMinute(this.s.event.daySlotRelease)}）`,
        ['未受付の一般参加者を欠席扱いにでき、当日受付枠を利用可能'],
        [],
        t,
      );
    }
  }

  private closeRecruitment(t: number): void {
    this.s.event.closedAt = t;
    const changes: string[] = [];
    for (const routeId of [
      'venue_general',
      'venue_invite',
      'online',
      'hands_on_x',
      'hands_on_y',
    ] as RouteId[]) {
      for (const reg of this.registrationsForRoute(routeId, ['waiting', 'offered', 'applied'])) {
        const before = reg.status;
        if (before === 'applied') {
          this.endRegistration(reg, 'closed_lottery', t, '募集締切（抽選未実施）');
          this.notify(
            reg.userId,
            'lottery',
            '抽選は実施されませんでした',
            '募集締切のため抽選応募を終了しました。',
            {
              routeId,
              registrationId: reg.id,
              dedupeKey: `close-lottery:${reg.id}`,
            },
          );
        } else {
          this.endRegistration(reg, 'closed', t, '募集締切');
          this.notify(
            reg.userId,
            'expired',
            before === 'offered' ? '案内を終了しました' : 'キャンセル待ちを終了しました',
            `募集締切（${formatMinute(t)}）のため${this.route(routeId).label}の${before === 'offered' ? '取り置き' : '待ち'}を終了しました。確定者は維持されます。`,
            {
              routeId,
              registrationId: reg.id,
              dedupeKey: `close:${reg.id}`,
            },
          );
        }
        changes.push(
          `${this.route(routeId).label}: ${reg.id} ${statusLabel(before)} → 終了`,
        );
      }
    }
    this.s.lotteryPreview = undefined;
    this.s.venueOnlinePreview = undefined;
    changes.unshift('確定者は維持。キャンセル待ち・取り置き・抽選未公開の応募を終了');
    this.log('system', 'recruitment_close', `募集締切（${formatMinute(t)}）`, changes, [], t);
  }

  // ---------------------------------------------------------------------------
  // Presentation helpers used by components/tests
  // ---------------------------------------------------------------------------

  snapshot(): AppState {
    return structuredClone(this.s);
  }

  reset(scenario: ScenarioId): AppState {
    this.s = createScenarioState(scenario);
    return this.snapshot();
  }
}

export { OFFER_TTL_MINUTES, INVITE_TTL_MINUTES, hashString, formatMinute };
