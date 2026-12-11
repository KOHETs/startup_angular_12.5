import { Injectable, signal, computed, effect } from '@angular/core';
import {
  MeetupState,
  User,
  SlotType,
  MainSlotType,
  HandsonSlotType,
  SlotConfig,
  CheckinStatus,
  Offer,
  SpeakerInvitation,
  MainRegistration,
  HandsonRegistration,
  AppNotification,
  AuditLogEntry,
  LotteryPreview,
  OnlineOnlyPreview,
  BulkCheckinResultRow,
  INITIAL_USERS,
  INITIAL_SCHEDULE,
  INITIAL_SLOTS,
} from '../models/meetup.models';
import {
  addMinutesToTime,
  compareTimeStr,
  isTimeAfterOrEqual,
  isTimeBefore,
  isTimeBeforeOrEqual,
  minTimeStr,
  timeToMinutes,
} from './time-utils';
import { LotteryService } from './lottery.service';

const STORAGE_KEY = 'tech_meetup_app_state_v1';

@Injectable({
  providedIn: 'root',
})
export class MeetupStoreService {
  // Reactive root signals
  schedule = signal(INITIAL_SCHEDULE);
  isOnlineOnly = signal(false);
  venueName = signal('東京イノベーションホール A会議室');
  venueNotice = signal<string | null>(null);
  slots = signal<Record<SlotType, SlotConfig>>(INITIAL_SLOTS);
  walkInAvailableCount = signal(0);
  walkInAdmittedCount = signal(0);
  users = signal<User[]>(INITIAL_USERS);
  mainRegistrations = signal<Record<string, MainRegistration>>({});
  handsonRegistrations = signal<Record<string, HandsonRegistration[]>>({});
  offers = signal<Offer[]>([]);
  invitations = signal<SpeakerInvitation[]>([]);
  notifications = signal<AppNotification[]>([]);
  auditLogs = signal<AuditLogEntry[]>([]);
  lotteryPreview = signal<LotteryPreview | null>(null);
  isLotteryPublished = signal(false);

  // Active user selection for UI simulation
  currentActorId = signal<string>('usr-c'); // Default to C for 90-sec demo
  secondaryActorId = signal<string>('usr-a'); // For dual panel simulation

  constructor(private lotteryService: LotteryService) {
    this.loadFromStorage();
  }

  // ==========================================
  // INITIAL DATA INITIALIZER
  // ==========================================
  public resetToInitialState() {
    this.schedule.set({ ...INITIAL_SCHEDULE });
    this.isOnlineOnly.set(false);
    this.venueName.set('東京イノベーションホール A会議室');
    this.venueNotice.set(null);
    this.slots.set(JSON.parse(JSON.stringify(INITIAL_SLOTS)));
    this.walkInAvailableCount.set(0);
    this.walkInAdmittedCount.set(0);
    this.users.set(JSON.parse(JSON.stringify(INITIAL_USERS)));
    this.offers.set([]);
    this.invitations.set([]);
    this.notifications.set([]);
    this.auditLogs.set([]);
    this.lotteryPreview.set(null);
    this.isLotteryPublished.set(false);

    // Initial registrations according to Section 8:
    // Onsite General: capacity 2. A and B confirmed. C and D waiting (in this order).
    // Online: capacity 2. E confirmed.
    // Hands-on X: capacity 1. A confirmed.
    // Hands-on Y: capacity 1. B confirmed.
    // F, G, H: not registered.
    const mainRegs: Record<string, MainRegistration> = {
      'usr-a': {
        userId: 'usr-a',
        registrationNumber: 'REG-001',
        slotType: 'onsite-general',
        status: 'confirmed',
        registeredAt: '17:30',
        checkinStatus: 'not_checked_in',
      },
      'usr-b': {
        userId: 'usr-b',
        registrationNumber: 'REG-002',
        slotType: 'onsite-general',
        status: 'confirmed',
        registeredAt: '17:35',
        checkinStatus: 'not_checked_in',
      },
      'usr-c': {
        userId: 'usr-c',
        registrationNumber: 'REG-003',
        slotType: 'onsite-general',
        status: 'waitlist',
        registeredAt: '17:40',
        waitlistRank: 1,
        checkinStatus: 'not_checked_in',
      },
      'usr-d': {
        userId: 'usr-d',
        registrationNumber: 'REG-004',
        slotType: 'onsite-general',
        status: 'waitlist',
        registeredAt: '17:45',
        waitlistRank: 2,
        checkinStatus: 'not_checked_in',
      },
      'usr-e': {
        userId: 'usr-e',
        registrationNumber: 'REG-005',
        slotType: 'online',
        status: 'confirmed',
        registeredAt: '17:50',
        checkinStatus: 'not_checked_in',
      },
    };
    this.mainRegistrations.set(mainRegs);

    const handsonRegs: Record<string, HandsonRegistration[]> = {
      'usr-a': [
        {
          userId: 'usr-a',
          slotType: 'handson-x',
          status: 'confirmed',
          registeredAt: '17:30',
        },
      ],
      'usr-b': [
        {
          userId: 'usr-b',
          slotType: 'handson-y',
          status: 'confirmed',
          registeredAt: '17:35',
        },
      ],
    };
    this.handsonRegistrations.set(handsonRegs);

    // Initial audit log
    this.addAuditLog(
      'sys',
      'システム',
      '初期デモデータ初期化',
      '初期状態を設定しました (時刻: 18:00, 締切: 19:00, 受付開始: 19:10, 当日枠開放: 19:30)',
      ['現地枠確定: A, B', '現地枠待ち: C (1位), D (2位)', 'オンライン枠確定: E', 'ハンズオンX確定: A', 'ハンズオンY確定: B']
    );

    this.saveToStorage();
  }

  // ==========================================
  // STORAGE PERSISTENCE
  // ==========================================
  private saveToStorage() {
    try {
      const state: MeetupState = {
        schedule: this.schedule(),
        isOnlineOnly: this.isOnlineOnly(),
        venueName: this.venueName(),
        venueNotice: this.venueNotice(),
        slots: this.slots(),
        walkInAvailableCount: this.walkInAvailableCount(),
        walkInAdmittedCount: this.walkInAdmittedCount(),
        users: this.users(),
        mainRegistrations: this.mainRegistrations(),
        handsonRegistrations: this.handsonRegistrations(),
        offers: this.offers(),
        invitations: this.invitations(),
        notifications: this.notifications(),
        auditLogs: this.auditLogs(),
        lotteryPreview: this.lotteryPreview(),
        isLotteryPublished: this.isLotteryPublished(),
      };
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch (e) {
      console.error('Failed to save state to localStorage', e);
    }
  }

  private loadFromStorage() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) {
        this.resetToInitialState();
        return;
      }
      const state: MeetupState = JSON.parse(raw);
      this.schedule.set(state.schedule || INITIAL_SCHEDULE);
      this.isOnlineOnly.set(state.isOnlineOnly ?? false);
      this.venueName.set(state.venueName || '東京イノベーションホール A会議室');
      this.venueNotice.set(state.venueNotice || null);
      this.slots.set(state.slots || INITIAL_SLOTS);
      this.walkInAvailableCount.set(state.walkInAvailableCount || 0);
      this.walkInAdmittedCount.set(state.walkInAdmittedCount || 0);
      this.users.set(state.users || INITIAL_USERS);
      this.mainRegistrations.set(state.mainRegistrations || {});
      this.handsonRegistrations.set(state.handsonRegistrations || {});
      this.offers.set(state.offers || []);
      this.invitations.set(state.invitations || []);
      this.notifications.set(state.notifications || []);
      this.auditLogs.set(state.auditLogs || []);
      this.lotteryPreview.set(state.lotteryPreview || null);
      this.isLotteryPublished.set(state.isLotteryPublished ?? false);
    } catch (e) {
      console.error('Failed to parse state from localStorage, resetting', e);
      this.resetToInitialState();
    }
  }

  // ==========================================
  // COMPUTED METRICS & HELPERS
  // ==========================================
  public getUser(userId: string): User | undefined {
    return this.users().find((u) => u.id === userId);
  }

  public getSlotConfig(slotType: SlotType): SlotConfig {
    return this.slots()[slotType];
  }

  /**
   * Calculate slot capacity metrics (confirmed, offered, available, excess)
   */
  public getSlotMetrics(slotType: SlotType) {
    const slot = this.slots()[slotType];
    const capacity = slot.capacity;

    let confirmedCount = 0;
    let offeredCount = 0;
    let waitlistCount = 0;

    if (slotType === 'handson-x' || slotType === 'handson-y') {
      const allHands = Object.values(this.handsonRegistrations()).flat();
      confirmedCount = allHands.filter((h) => h.slotType === slotType && h.status === 'confirmed').length;
      offeredCount = allHands.filter((h) => h.slotType === slotType && h.status === 'offered').length;
      waitlistCount = allHands.filter((h) => h.slotType === slotType && h.status === 'waitlist').length;
    } else {
      const allMain = Object.values(this.mainRegistrations());
      confirmedCount = allMain.filter((m) => m.slotType === slotType && m.status === 'confirmed').length;
      offeredCount = allMain.filter((m) => m.slotType === slotType && m.status === 'offered').length;
      waitlistCount = allMain.filter((m) => m.slotType === slotType && m.status === 'waitlist').length;
    }

    const occupied = confirmedCount + offeredCount;
    const available = Math.max(0, capacity - occupied);
    const excess = Math.max(0, occupied - capacity);

    return {
      capacity,
      confirmedCount,
      offeredCount,
      waitlistCount,
      occupied,
      available,
      excess,
      isOverCapacity: excess > 0,
      isCancelled: slot.isCancelled || false,
    };
  }

  public getWaitlistUsers(slotType: SlotType): { user: User; rank: number; registeredAt: string }[] {
    if (slotType === 'handson-x' || slotType === 'handson-y') {
      const allHands = Object.values(this.handsonRegistrations()).flat();
      return allHands
        .filter((h) => h.slotType === slotType && h.status === 'waitlist')
        .sort((a, b) => (a.waitlistRank || 0) - (b.waitlistRank || 0))
        .map((h) => ({
          user: this.getUser(h.userId)!,
          rank: h.waitlistRank || 1,
          registeredAt: h.registeredAt,
        }));
    } else {
      const allMain = Object.values(this.mainRegistrations());
      return allMain
        .filter((m) => m.slotType === slotType && m.status === 'waitlist')
        .sort((a, b) => (a.waitlistRank || 0) - (b.waitlistRank || 0))
        .map((m) => ({
          user: this.getUser(m.userId)!,
          rank: m.waitlistRank || 1,
          registeredAt: m.registeredAt,
        }));
    }
  }

  public getActiveOffer(slotType: SlotType): Offer | undefined {
    return this.offers().find((o) => o.slotType === slotType && o.status === 'pending');
  }

  public getUserOffer(userId: string): Offer | undefined {
    return this.offers().find((o) => o.userId === userId && o.status === 'pending');
  }

  // ==========================================
  // AUDIT LOG & NOTIFICATIONS
  // ==========================================
  private addAuditLog(
    actorId: string,
    actorName: string,
    action: string,
    description: string,
    rippleEffects: string[] = []
  ) {
    const entry: AuditLogEntry = {
      id: `log-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
      timestamp: this.schedule().currentTime,
      actorId,
      actorName,
      action,
      description,
      rippleEffects,
    };
    this.auditLogs.update((logs) => [entry, ...logs]);
  }

  private addNotification(
    userId: string,
    type: AppNotification['type'],
    title: string,
    message: string,
    options: { offerId?: string; invitationId?: string; slotType?: SlotType } = {}
  ) {
    const notif: AppNotification = {
      id: `notif-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
      userId,
      type,
      title,
      message,
      createdAt: this.schedule().currentTime,
      isRead: false,
      isActioned: false,
      offerId: options.offerId,
      invitationId: options.invitationId,
      slotType: options.slotType,
    };
    this.notifications.update((list) => [notif, ...list]);
  }

  public markNotificationAsRead(notifId: string) {
    this.notifications.update((list) =>
      list.map((n) => (n.id === notifId ? { ...n, isRead: true } : n))
    );
    this.saveToStorage();
  }

  // ==========================================
  // TIME ENGINE & CHRONOLOGICAL CASCADE
  // ==========================================
  public advanceTime(minutesToAdd: number) {
    const startTime = this.schedule().currentTime;
    const targetTime = addMinutesToTime(startTime, minutesToAdd);

    // Sequentially advance through each milestone / expiration between startTime and targetTime
    while (true) {
      const current = this.schedule().currentTime;
      if (compareTimeStr(current, targetTime) >= 0) {
        break;
      }

      // Find the earliest upcoming event time strictly between current and targetTime
      const nextEventTime = this.findNextChronologicalEventTime(current, targetTime);
      if (!nextEventTime || compareTimeStr(nextEventTime, targetTime) > 0) {
        // No intermediate event, jump to targetTime
        this.schedule.update((s) => ({ ...s, currentTime: targetTime }));
        break;
      }

      // Step to nextEventTime
      this.schedule.update((s) => ({ ...s, currentTime: nextEventTime }));

      // Process everything occurring at or before nextEventTime
      this.processEventsAtCurrentTime();
    }

    this.addAuditLog(
      'sys',
      'システム (時間進行)',
      `時間を +${minutesToAdd}分 進めました`,
      `時刻を ${startTime} から ${this.schedule().currentTime} に更新しました`,
      []
    );
    this.saveToStorage();
  }

  private findNextChronologicalEventTime(current: string, target: string): string | null {
    const candidates: string[] = [];

    // Pending offers expiration times
    for (const offer of this.offers()) {
      if (offer.status === 'pending' && compareTimeStr(offer.expiresAt, current) > 0 && compareTimeStr(offer.expiresAt, target) <= 0) {
        candidates.push(offer.expiresAt);
      }
    }

    // Pending speaker invitations expiration times
    for (const inv of this.invitations()) {
      if (inv.status === 'pending' && compareTimeStr(inv.expiresAt, current) > 0 && compareTimeStr(inv.expiresAt, target) <= 0) {
        candidates.push(inv.expiresAt);
      }
    }

    // Fixed schedule boundaries
    const { registrationDeadline, checkinStart, walkInAvailableTime } = this.schedule();
    for (const boundary of [registrationDeadline, checkinStart, walkInAvailableTime]) {
      if (compareTimeStr(boundary, current) > 0 && compareTimeStr(boundary, target) <= 0) {
        candidates.push(boundary);
      }
    }

    if (candidates.length === 0) return null;

    // Pick earliest
    candidates.sort((a, b) => compareTimeStr(a, b));
    return candidates[0];
  }

  private processEventsAtCurrentTime() {
    const now = this.schedule().currentTime;
    const deadline = this.schedule().registrationDeadline;

    // 1. Expire any pending offers whose expiresAt <= now
    const pendingOffers = this.offers().filter((o) => o.status === 'pending' && isTimeAfterOrEqual(now, o.expiresAt));
    for (const offer of pendingOffers) {
      this.handleOfferExpired(offer);
    }

    // 2. Expire any pending speaker invitations whose expiresAt <= now
    const pendingInvs = this.invitations().filter((i) => i.status === 'pending' && isTimeAfterOrEqual(now, i.expiresAt));
    for (const inv of pendingInvs) {
      this.handleInvitationExpired(inv);
    }

    // 3. Boundary check: if now >= registrationDeadline
    if (isTimeAfterOrEqual(now, deadline)) {
      this.handleRegistrationDeadlinePassed();
    }
  }

  private handleOfferExpired(offer: Offer) {
    const now = this.schedule().currentTime;
    const user = this.getUser(offer.userId);
    const userName = user ? user.name : offer.userId;

    // Mark offer as expired
    this.offers.update((list) =>
      list.map((o) => (o.id === offer.id ? { ...o, status: 'expired' } : o))
    );

    // Update registration state
    if (offer.slotType === 'handson-x' || offer.slotType === 'handson-y') {
      const userHands = this.handsonRegistrations()[offer.userId] || [];
      const updated = userHands.map((h) =>
        h.slotType === offer.slotType ? { ...h, status: 'cancelled' as const, offerId: undefined, offerExpiresAt: undefined } : h
      );
      this.handsonRegistrations.update((map) => ({ ...map, [offer.userId]: updated }));
    } else {
      const mainReg = this.mainRegistrations()[offer.userId];
      if (mainReg && mainReg.status === 'offered') {
        this.mainRegistrations.update((map) => ({
          ...map,
          [offer.userId]: {
            ...mainReg,
            status: 'cancelled',
            offerId: undefined,
            offerExpiresAt: undefined,
          },
        }));
      }
    }

    // Notify user of expiration
    const slotName = this.slots()[offer.slotType].name;
    this.addNotification(
      offer.userId,
      'offer_expired',
      `【期限切れ】${slotName}の繰り上げ案内が失効しました`,
      `案内期限 (${offer.expiresAt}) までに応答がなかったため、案内は失効しました。`
    );

    const ripples = [`${slotName} 繰り上げ失効: ${userName}`];

    // If still before deadline, promote next in waitlist
    if (isTimeBefore(now, this.schedule().registrationDeadline)) {
      const nextPromoted = this.promoteNextInWaitlist(offer.slotType);
      if (nextPromoted) {
        ripples.push(...nextPromoted);
      }
    }

    this.addAuditLog('sys', 'システム (期限切れ処理)', `${slotName} 繰り上げ期限切れ`, `${userName} への繰り上げ案内が期限切れとなりました`, ripples);
  }

  private handleInvitationExpired(inv: SpeakerInvitation) {
    this.invitations.update((list) =>
      list.map((i) => (i.id === inv.id ? { ...i, status: 'expired' } : i))
    );
    const user = this.getUser(inv.userId);
    const userName = user ? user.name : inv.userId;
    this.addNotification(
      inv.userId,
      'offer_expired',
      '【招待期限切れ】登壇者・スタッフ枠の招待が失効しました',
      `招待期限 (${inv.expiresAt}) までに承諾されなかったため、招待は失効しました。`
    );
    this.addAuditLog('sys', 'システム', '招待期限切れ', `${userName} への登壇者枠招待が失効しました`, []);
  }

  private handleRegistrationDeadlinePassed() {
    // End any remaining pending offers and waitlists
    let hasChanges = false;
    const ripples: string[] = [];

    // Expire pending offers
    const pendingOffers = this.offers().filter((o) => o.status === 'pending');
    if (pendingOffers.length > 0) {
      hasChanges = true;
      this.offers.update((list) =>
        list.map((o) => (o.status === 'pending' ? { ...o, status: 'expired' } : o))
      );
      for (const po of pendingOffers) {
        ripples.push(`未回答案内終了: ${this.getUser(po.userId)?.name || po.userId} (${this.slots()[po.slotType].name})`);
      }
    }

    // Cancel main waitlists
    const mainRegs = { ...this.mainRegistrations() };
    for (const [uid, reg] of Object.entries(mainRegs)) {
      if (reg.status === 'waitlist' || reg.status === 'offered') {
        mainRegs[uid] = { ...reg, status: 'cancelled' };
        hasChanges = true;
      }
    }
    if (hasChanges) {
      this.mainRegistrations.set(mainRegs);
    }

    // Cancel hands-on waitlists
    const handsonMap = { ...this.handsonRegistrations() };
    for (const [uid, list] of Object.entries(handsonMap)) {
      handsonMap[uid] = list.map((h) =>
        h.status === 'waitlist' || h.status === 'offered' ? { ...h, status: 'cancelled' as const } : h
      );
    }
    this.handsonRegistrations.set(handsonMap);

    if (ripples.length > 0) {
      this.addAuditLog('sys', 'システム', '募集締切処理', '募集締切時刻に達したため、待ち順および未回答案内を終了しました', ripples);
    }
  }

  // ==========================================
  // WAITLIST PROMOTION CASCADE
  // ==========================================
  /**
   * Promotes the next person in waitlist for a given slot.
   * Returns list of ripple effect messages.
   */
  public promoteNextInWaitlist(slotType: SlotType): string[] {
    const now = this.schedule().currentTime;
    const deadline = this.schedule().registrationDeadline;

    // Cannot promote if past deadline
    if (isTimeAfterOrEqual(now, deadline)) {
      return [];
    }

    // Check if slot has capacity for promotion (available > 0)
    const metrics = this.getSlotMetrics(slotType);
    if (metrics.available <= 0 || metrics.isOverCapacity) {
      return [];
    }

    const ripples: string[] = [];

    if (slotType === 'handson-x' || slotType === 'handson-y') {
      // Find top waitlist person for this hands-on
      const allHands = Object.values(this.handsonRegistrations()).flat();
      const waiting = allHands
        .filter((h) => h.slotType === slotType && h.status === 'waitlist')
        .sort((a, b) => (a.waitlistRank || 0) - (b.waitlistRank || 0));

      if (waiting.length === 0) return [];
      const nextCandidate = waiting[0];
      const user = this.getUser(nextCandidate.userId);
      const userName = user ? user.name : nextCandidate.userId;

      // Calculate offer expiration: min(now + 10m, deadline)
      const expiresAt = minTimeStr(addMinutesToTime(now, 10), deadline);
      const offerId = `off-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`;

      const newOffer: Offer = {
        id: offerId,
        slotType,
        userId: nextCandidate.userId,
        offeredAt: now,
        expiresAt,
        status: 'pending',
      };
      this.offers.update((list) => [newOffer, ...list]);

      // Update candidate's hands-on registration
      const userHands = this.handsonRegistrations()[nextCandidate.userId] || [];
      const updatedUserHands = userHands.map((h) =>
        h.slotType === slotType
          ? { ...h, status: 'offered' as const, offerId, offerExpiresAt: expiresAt, waitlistRank: undefined }
          : h
      );
      this.handsonRegistrations.update((map) => ({ ...map, [nextCandidate.userId]: updatedUserHands }));

      // Re-rank remaining waitlist
      this.reRankHandsonWaitlist(slotType);

      // Send notification
      const slotName = this.slots()[slotType].name;
      this.addNotification(
        nextCandidate.userId,
        'promotion_offer',
        `【繰り上げ案内】${slotName}のお席が用意できました`,
        `お席に空きが出たため、繰り上げ案内が届きました。回答期限は ${expiresAt} です（期限を過ぎると失効します）。`,
        { offerId, slotType }
      );

      ripples.push(`${slotName} 繰り上げ案内送信: ${userName} (期限: ${expiresAt})`);
    } else {
      // Main registration waitlist
      const allMain = Object.values(this.mainRegistrations());
      const waiting = allMain
        .filter((m) => m.slotType === slotType && m.status === 'waitlist')
        .sort((a, b) => (a.waitlistRank || 0) - (b.waitlistRank || 0));

      if (waiting.length === 0) return [];
      const nextCandidate = waiting[0];
      const user = this.getUser(nextCandidate.userId);
      const userName = user ? user.name : nextCandidate.userId;

      const expiresAt = minTimeStr(addMinutesToTime(now, 10), deadline);
      const offerId = `off-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`;

      const newOffer: Offer = {
        id: offerId,
        slotType,
        userId: nextCandidate.userId,
        offeredAt: now,
        expiresAt,
        status: 'pending',
      };
      this.offers.update((list) => [newOffer, ...list]);

      // Update candidate's main registration
      this.mainRegistrations.update((map) => ({
        ...map,
        [nextCandidate.userId]: {
          ...nextCandidate,
          status: 'offered',
          offerId,
          offerExpiresAt: expiresAt,
          waitlistRank: undefined,
        },
      }));

      // Re-rank remaining waitlist
      this.reRankMainWaitlist(slotType);

      // Send notification
      const slotName = this.slots()[slotType].name;
      this.addNotification(
        nextCandidate.userId,
        'promotion_offer',
        `【繰り上げ案内】${slotName}のお席が用意できました`,
        `お席に空きが出たため、繰り上げ案内が届きました。回答期限は ${expiresAt} です（期限を過ぎると失効します）。`,
        { offerId, slotType }
      );

      ripples.push(`${slotName} 繰り上げ案内送信: ${userName} (期限: ${expiresAt})`);
    }

    return ripples;
  }

  private reRankMainWaitlist(slotType: SlotType) {
    const allMain = { ...this.mainRegistrations() };
    const waiting = Object.values(allMain)
      .filter((m) => m.slotType === slotType && m.status === 'waitlist')
      .sort((a, b) => (a.waitlistRank || 0) - (b.waitlistRank || 0));

    waiting.forEach((m, idx) => {
      allMain[m.userId] = { ...m, waitlistRank: idx + 1 };
    });
    this.mainRegistrations.set(allMain);
  }

  private reRankHandsonWaitlist(slotType: HandsonSlotType) {
    const allHandsMap = { ...this.handsonRegistrations() };
    const waiting: { userId: string; reg: HandsonRegistration }[] = [];

    for (const [uid, list] of Object.entries(allHandsMap)) {
      for (const h of list) {
        if (h.slotType === slotType && h.status === 'waitlist') {
          waiting.push({ userId: uid, reg: h });
        }
      }
    }

    waiting.sort((a, b) => (a.reg.waitlistRank || 0) - (b.reg.waitlistRank || 0));
    waiting.forEach((item, idx) => {
      const userList = allHandsMap[item.userId];
      allHandsMap[item.userId] = userList.map((h) =>
        h.slotType === slotType ? { ...h, waitlistRank: idx + 1 } : h
      );
    });
    this.handsonRegistrations.set(allHandsMap);
  }

  // ==========================================
  // REGISTRATION & APPLICATIONS
  // ==========================================
  public applyForMainSlot(
    userId: string,
    slotType: MainSlotType
  ): { success: boolean; message: string } {
    const now = this.schedule().currentTime;
    const deadline = this.schedule().registrationDeadline;

    if (isTimeAfterOrEqual(now, deadline)) {
      return { success: false, message: '募集締切時刻を過ぎているため申込できません。' };
    }

    // Check mutual exclusivity: one person cannot hold active main registration
    const currentReg = this.mainRegistrations()[userId];
    if (currentReg && ['confirmed', 'waitlist', 'offered', 'lottery_applicant'].includes(currentReg.status)) {
      return { success: false, message: '既に有効なイベント本体の申込（確定・待ち・案内中・抽選応募）をお持ちです。' };
    }

    const slotConfig = this.slots()[slotType];
    const user = this.getUser(userId);
    const regNo = user?.regNumber || `REG-${Math.floor(100 + Math.random() * 900)}`;

    // If slot is lottery-based and not yet published
    if (slotType === 'onsite-general' && slotConfig.selectionType === 'lottery' && !this.isLotteryPublished()) {
      this.mainRegistrations.update((map) => ({
        ...map,
        [userId]: {
          userId,
          registrationNumber: regNo,
          slotType,
          status: 'lottery_applicant',
          registeredAt: now,
          checkinStatus: 'not_checked_in',
        },
      }));
      this.addAuditLog(userId, user?.name || userId, '抽選応募', `現地一般枠 (抽選) に応募しました`);
      this.saveToStorage();
      return { success: true, message: '抽選への応募が完了しました。抽選結果の公開をお待ちください。' };
    }

    // First-come basis
    const metrics = this.getSlotMetrics(slotType);
    if (metrics.available > 0 && metrics.waitlistCount === 0) {
      // Confirmed
      this.mainRegistrations.update((map) => ({
        ...map,
        [userId]: {
          userId,
          registrationNumber: regNo,
          slotType,
          status: 'confirmed',
          registeredAt: now,
          checkinStatus: 'not_checked_in',
        },
      }));
      this.addNotification(userId, 'confirmed', `【申込確定】${slotConfig.name}への参加が確定しました`, `参加が確定しました。申込番号: ${regNo}`);
      this.addAuditLog(userId, user?.name || userId, '新規申込 (即時確定)', `${slotConfig.name} に即時確定しました (申込番号: ${regNo})`);
      this.saveToStorage();
      return { success: true, message: `${slotConfig.name} のお席が確定しました！` };
    } else {
      // Waitlist
      const rank = metrics.waitlistCount + 1;
      this.mainRegistrations.update((map) => ({
        ...map,
        [userId]: {
          userId,
          registrationNumber: regNo,
          slotType,
          status: 'waitlist',
          registeredAt: now,
          waitlistRank: rank,
          checkinStatus: 'not_checked_in',
        },
      }));
      this.addNotification(userId, 'confirmed', `【キャンセル待ち】${slotConfig.name}のキャンセル待ちに登録されました`, `待ち順位: ${rank}番目 です。空席が出次第、案内が届きます。`);
      this.addAuditLog(userId, user?.name || userId, '新規申込 (キャンセル待ち)', `${slotConfig.name} のキャンセル待ちに登録しました (順位: ${rank}位)`);
      this.saveToStorage();
      return { success: true, message: `満席のためキャンセル待ち (${rank}番目) に登録しました。` };
    }
  }

  // ==========================================
  // OFFER ACCEPT / DECLINE (STALE GUARD & TIMEOUTS)
  // ==========================================
  public acceptOffer(userId: string, offerId: string): { success: boolean; message: string } {
    const now = this.schedule().currentTime;
    const deadline = this.schedule().registrationDeadline;
    const user = this.getUser(userId);
    const userName = user ? user.name : userId;

    const offer = this.offers().find((o) => o.id === offerId);
    if (!offer || offer.status !== 'pending' || offer.userId !== userId) {
      return {
        success: false,
        message: 'この案内は無効化されているか、既に失効または取り消されています。最新の状態をご確認ください。',
      };
    }

    // 期限ちょうどの承諾は受け付けません (Strictly currentTime < expiresAt)
    if (isTimeAfterOrEqual(now, offer.expiresAt)) {
      return {
        success: false,
        message: `案内期限 (${offer.expiresAt}) を過ぎているため承諾できません。（※期限ちょうどの承諾は受け付けません）`,
      };
    }

    if (isTimeAfterOrEqual(now, deadline)) {
      return {
        success: false,
        message: '募集締切時刻を過ぎているため、案内を承諾できません。',
      };
    }

    // Mark offer as accepted
    this.offers.update((list) =>
      list.map((o) => (o.id === offerId ? { ...o, status: 'accepted' } : o))
    );

    const ripples: string[] = [];

    if (offer.slotType === 'handson-x' || offer.slotType === 'handson-y') {
      // Hands-on acceptance
      const userHands = this.handsonRegistrations()[userId] || [];
      const updated = userHands.map((h) =>
        h.slotType === offer.slotType
          ? { ...h, status: 'confirmed' as const, offerId: undefined, offerExpiresAt: undefined }
          : h
      );
      this.handsonRegistrations.update((map) => ({ ...map, [userId]: updated }));

      ripples.push(`${this.slots()[offer.slotType].name} 確定: ${userName}`);

      // Hands-on Exclusivity:
      // "片方が確定したら、もう片方の待ちと取り置きを解放し、次の人に案内してください。"
      const otherSlot: HandsonSlotType = offer.slotType === 'handson-x' ? 'handson-y' : 'handson-x';
      const cascadeRipples = this.releaseOtherHandson(userId, otherSlot);
      ripples.push(...cascadeRipples);
    } else {
      // Main slot acceptance
      const mainReg = this.mainRegistrations()[userId];
      if (mainReg) {
        this.mainRegistrations.update((map) => ({
          ...map,
          [userId]: {
            ...mainReg,
            status: 'confirmed',
            offerId: undefined,
            offerExpiresAt: undefined,
          },
        }));
      }
      ripples.push(`${this.slots()[offer.slotType].name} 確定: ${userName}`);
    }

    // Mark corresponding notification as actioned
    this.notifications.update((list) =>
      list.map((n) => (n.offerId === offerId ? { ...n, isActioned: true, isRead: true } : n))
    );

    const slotName = this.slots()[offer.slotType].name;
    this.addNotification(userId, 'confirmed', `【繰り上げ承諾完了】${slotName}のお席が確定しました`, '繰り上げ案内を承諾し、正式にお席が確保されました。');
    this.addAuditLog(userId, userName, '繰り上げ承諾', `${slotName} の繰り上げ案内を承諾し、参加を確定しました`, ripples);

    this.saveToStorage();
    return { success: true, message: `${slotName} のお席が確定しました！` };
  }

  public declineOffer(userId: string, offerId: string): { success: boolean; message: string } {
    const user = this.getUser(userId);
    const userName = user ? user.name : userId;

    const offer = this.offers().find((o) => o.id === offerId);
    if (!offer || offer.status !== 'pending' || offer.userId !== userId) {
      return { success: false, message: '案内が無効です。' };
    }

    this.offers.update((list) =>
      list.map((o) => (o.id === offerId ? { ...o, status: 'declined' } : o))
    );

    const slotName = this.slots()[offer.slotType].name;
    const ripples = [`${slotName} 繰り上げ辞退: ${userName}`];

    if (offer.slotType === 'handson-x' || offer.slotType === 'handson-y') {
      const userHands = this.handsonRegistrations()[userId] || [];
      const updated = userHands.map((h) =>
        h.slotType === offer.slotType ? { ...h, status: 'cancelled' as const, offerId: undefined } : h
      );
      this.handsonRegistrations.update((map) => ({ ...map, [userId]: updated }));
    } else {
      const mainReg = this.mainRegistrations()[userId];
      if (mainReg) {
        this.mainRegistrations.update((map) => ({
          ...map,
          [userId]: { ...mainReg, status: 'cancelled', offerId: undefined },
        }));
      }
    }

    // Mark notification actioned
    this.notifications.update((list) =>
      list.map((n) => (n.offerId === offerId ? { ...n, isActioned: true, isRead: true } : n))
    );

    // Promote next person in line
    const nextPromoted = this.promoteNextInWaitlist(offer.slotType);
    ripples.push(...nextPromoted);

    this.addAuditLog(userId, userName, '繰り上げ辞退', `${slotName} の繰り上げ案内を辞退しました`, ripples);
    this.saveToStorage();
    return { success: true, message: `${slotName} の案内を辞退しました。` };
  }

  // ==========================================
  // CANCEL REGISTRATION & CASCADE TO HANDSON
  // ==========================================
  public cancelMainRegistration(userId: string): { success: boolean; message: string } {
    const reg = this.mainRegistrations()[userId];
    if (!reg || reg.status === 'none' || reg.status === 'cancelled') {
      return { success: false, message: '有効な申込が見つかりません。' };
    }

    // "受付済みの人は本人からキャンセルできません"
    if (reg.checkinStatus === 'checked_in') {
      return { success: false, message: '受付済みの参加者はキャンセルできません。運営スタッフにお申し出ください。' };
    }

    const user = this.getUser(userId);
    const userName = user ? user.name : userId;
    const previousStatus = reg.status;
    const slotType = reg.slotType;
    const slotName = this.slots()[slotType].name;

    // Revoke any active offer if user had one
    if (reg.offerId) {
      this.offers.update((list) =>
        list.map((o) => (o.id === reg.offerId ? { ...o, status: 'revoked' } : o))
      );
    }

    // Mark main registration cancelled
    this.mainRegistrations.update((map) => ({
      ...map,
      [userId]: {
        ...reg,
        status: 'cancelled',
        offerId: undefined,
        offerExpiresAt: undefined,
        waitlistRank: undefined,
      },
    }));

    const ripples: string[] = [`${slotName} 解放: ${userName}`];

    // If leaving onsite: release hands-on registrations and promote next
    if (slotType === 'onsite-general' || slotType === 'onsite-speaker') {
      const userHands = this.handsonRegistrations()[userId] || [];
      for (const h of userHands) {
        if (h.status === 'confirmed' || h.status === 'waitlist' || h.status === 'offered') {
          // Revoke hands-on offer if present
          if (h.offerId) {
            this.offers.update((list) =>
              list.map((o) => (o.id === h.offerId ? { ...o, status: 'revoked' } : o))
            );
          }
          ripples.push(`現地離脱に伴う${this.slots()[h.slotType].name}自動解放: ${userName}`);
        }
      }

      // Clear hands-on for this user
      this.handsonRegistrations.update((map) => ({ ...map, [userId]: [] }));

      // Promote next in hands-on X and Y if vacancies opened
      const handsonXRipples = this.promoteNextInWaitlist('handson-x');
      const handsonYRipples = this.promoteNextInWaitlist('handson-y');
      ripples.push(...handsonXRipples, ...handsonYRipples);
    }

    // If previous status was waitlist, re-rank
    if (previousStatus === 'waitlist') {
      this.reRankMainWaitlist(slotType);
    }

    // If previous status was confirmed or offered, promote next person in waitlist!
    if (previousStatus === 'confirmed' || previousStatus === 'offered') {
      const promoted = this.promoteNextInWaitlist(slotType);
      ripples.push(...promoted);
    }

    this.addAuditLog(userId, userName, '申込キャンセル', `${slotName} の申込をキャンセルしました`, ripples);
    this.saveToStorage();
    return { success: true, message: `${slotName} の申込をキャンセルしました。` };
  }

  // ==========================================
  // SWITCH PARTICIPATION METHOD (現地 <-> オンライン)
  // ==========================================
  public switchMainSlot(
    userId: string,
    targetSlot: MainSlotType
  ): { success: boolean; message: string } {
    const now = this.schedule().currentTime;
    const deadline = this.schedule().registrationDeadline;

    if (isTimeAfterOrEqual(now, deadline)) {
      return { success: false, message: '募集締切時刻を過ぎているため、参加方法を変更できません。' };
    }

    const reg = this.mainRegistrations()[userId];
    if (!reg || reg.status !== 'confirmed') {
      return { success: false, message: '確定状態の申込のみ参加方法を変更できます。' };
    }

    if (reg.slotType === targetSlot) {
      return { success: false, message: '既に同じ参加方法に申し込まれています。' };
    }

    // Check target conditions:
    // "募集中は、変更先に空きがあり、待っている人を追い越さない場合に現地とオンラインを切り替えられます。抽選枠への切り替えは結果公開後に限ります。変更先を確保できなければ元の枠を維持してください。"
    const targetConfig = this.slots()[targetSlot];
    if (targetSlot === 'onsite-general' && targetConfig.selectionType === 'lottery' && !this.isLotteryPublished()) {
      return { success: false, message: '抽選結果公開前は現地一般枠への変更はできません。元の申込を維持します。' };
    }

    const targetMetrics = this.getSlotMetrics(targetSlot);
    if (targetMetrics.available <= 0 || targetMetrics.waitlistCount > 0) {
      return {
        success: false,
        message: `変更先 (${targetConfig.name}) に空き席がないか、既にキャンセル待ちの方がいるため変更できません。元の申込を維持します。`,
      };
    }

    const oldSlot = reg.slotType;
    const oldSlotName = this.slots()[oldSlot].name;
    const user = this.getUser(userId);
    const userName = user ? user.name : userId;
    const ripples: string[] = [`参加方法変更: ${oldSlotName} -> ${targetConfig.name}`];

    // If switching from onsite to online, release hands-on!
    if ((oldSlot === 'onsite-general' || oldSlot === 'onsite-speaker') && targetSlot === 'online') {
      const userHands = this.handsonRegistrations()[userId] || [];
      for (const h of userHands) {
        if (h.status === 'confirmed' || h.status === 'waitlist' || h.status === 'offered') {
          if (h.offerId) {
            this.offers.update((list) =>
              list.map((o) => (o.id === h.offerId ? { ...o, status: 'revoked' } : o))
            );
          }
          ripples.push(`オンライン移行に伴う${this.slots()[h.slotType].name}自動解放: ${userName}`);
        }
      }
      this.handsonRegistrations.update((map) => ({ ...map, [userId]: [] }));

      // Promote next in hands-on
      ripples.push(...this.promoteNextInWaitlist('handson-x'), ...this.promoteNextInWaitlist('handson-y'));
    }

    // Update registration to targetSlot
    this.mainRegistrations.update((map) => ({
      ...map,
      [userId]: {
        ...reg,
        slotType: targetSlot,
        registeredAt: now,
      },
    }));

    // Old slot seat opened up -> promote waitlist in old slot!
    const oldSlotPromoted = this.promoteNextInWaitlist(oldSlot);
    ripples.push(...oldSlotPromoted);

    this.addNotification(
      userId,
      'confirmed',
      `【参加方法変更完了】${targetConfig.name}に変更しました`,
      `${oldSlotName} から ${targetConfig.name} への変更が完了しました。`
    );
    this.addAuditLog(userId, userName, '参加方法変更', `${oldSlotName} から ${targetConfig.name} へ変更しました`, ripples);

    this.saveToStorage();
    return { success: true, message: `${targetConfig.name} への参加方法変更が完了しました！` };
  }

  // ==========================================
  // HANDS-ON LOGIC & EXCLUSIVITY
  // ==========================================
  public applyForHandson(userId: string, handsonSlot: HandsonSlotType): { success: boolean; message: string } {
    const mainReg = this.mainRegistrations()[userId];
    if (!mainReg || (mainReg.slotType !== 'onsite-general' && mainReg.slotType !== 'onsite-speaker') || mainReg.status !== 'confirmed') {
      return { success: false, message: 'ハンズオンは現地確定者のみ申し込めます。' };
    }

    const slotConfig = this.slots()[handsonSlot];
    if (slotConfig.isCancelled) {
      return { success: false, message: 'このハンズオンは中止されたため申し込めません。' };
    }

    const userHands = this.handsonRegistrations()[userId] || [];
    const existingForSlot = userHands.find((h) => h.slotType === handsonSlot);
    if (existingForSlot && (existingForSlot.status === 'confirmed' || existingForSlot.status === 'waitlist' || existingForSlot.status === 'offered')) {
      return { success: false, message: `既に ${slotConfig.name} に申込・待機済みです。` };
    }

    // Exclusivity: can wait/receive offers for both, but can confirm only one
    const otherSlot: HandsonSlotType = handsonSlot === 'handson-x' ? 'handson-y' : 'handson-x';

    const now = this.schedule().currentTime;
    const metrics = this.getSlotMetrics(handsonSlot);

    if (metrics.available > 0 && metrics.waitlistCount === 0) {
      // Instant confirm
      const newReg: HandsonRegistration = {
        userId,
        slotType: handsonSlot,
        status: 'confirmed',
        registeredAt: now,
      };
      this.handsonRegistrations.update((map) => ({
        ...map,
        [userId]: [...(map[userId] || []).filter((h) => h.slotType !== handsonSlot), newReg],
      }));

      // If user had waitlist, offer, or confirmed in other hands-on, release it and promote next person!
      const cascadeRipples = this.releaseOtherHandson(userId, otherSlot);

      const user = this.getUser(userId);
      this.addAuditLog(userId, user?.name || userId, 'ハンズオン即時確定', `${slotConfig.name} が確定しました`, cascadeRipples);
      this.saveToStorage();
      return { success: true, message: `${slotConfig.name} のお席が確定しました！` };
    } else {
      // Waitlist (can wait for both X and Y)
      const rank = metrics.waitlistCount + 1;
      const newReg: HandsonRegistration = {
        userId,
        slotType: handsonSlot,
        status: 'waitlist',
        registeredAt: now,
        waitlistRank: rank,
      };
      this.handsonRegistrations.update((map) => ({
        ...map,
        [userId]: [...(map[userId] || []).filter((h) => h.slotType !== handsonSlot), newReg],
      }));

      const user = this.getUser(userId);
      this.addAuditLog(userId, user?.name || userId, 'ハンズオン待ち登録', `${slotConfig.name} のキャンセル待ち (${rank}位) に登録しました`);
      this.saveToStorage();
      return { success: true, message: `${slotConfig.name} のキャンセル待ち (${rank}位) に登録しました。` };
    }
  }

  private releaseOtherHandson(userId: string, otherSlot: HandsonSlotType): string[] {
    const userHands = this.handsonRegistrations()[userId] || [];
    const other = userHands.find((h) => h.slotType === otherSlot);
    if (!other || (other.status !== 'waitlist' && other.status !== 'offered' && other.status !== 'confirmed')) {
      return [];
    }

    const ripples: string[] = [];
    const user = this.getUser(userId);
    const userName = user ? user.name : userId;
    const otherSlotName = this.slots()[otherSlot].name;

    if (other.offerId) {
      this.offers.update((list) =>
        list.map((o) => (o.id === other.offerId ? { ...o, status: 'revoked' } : o))
      );
    }

    // Remove from other hands-on
    const updated = userHands.filter((h) => h.slotType !== otherSlot);
    this.handsonRegistrations.update((map) => ({ ...map, [userId]: updated }));

    ripples.push(`片方確定に伴う${otherSlotName}自動解放: ${userName}`);

    // Re-rank or promote next person in other slot
    if (other.status === 'waitlist') {
      this.reRankHandsonWaitlist(otherSlot);
    } else if (other.status === 'offered' || other.status === 'confirmed') {
      const nextPromoted = this.promoteNextInWaitlist(otherSlot);
      ripples.push(...nextPromoted);
    }

    return ripples;
  }

  public cancelHandsonOnly(userId: string, handsonSlot: HandsonSlotType): { success: boolean; message: string } {
    const userHands = this.handsonRegistrations()[userId] || [];
    const target = userHands.find((h) => h.slotType === handsonSlot);
    if (!target) {
      return { success: false, message: '該当のハンズオン申込がありません。' };
    }

    const user = this.getUser(userId);
    const userName = user ? user.name : userId;
    const slotName = this.slots()[handsonSlot].name;

    if (target.offerId) {
      this.offers.update((list) =>
        list.map((o) => (o.id === target.offerId ? { ...o, status: 'revoked' } : o))
      );
    }

    const updated = userHands.filter((h) => h.slotType !== handsonSlot);
    this.handsonRegistrations.update((map) => ({ ...map, [userId]: updated }));

    const ripples = [`${slotName} キャンセル: ${userName}`];

    if (target.status === 'waitlist') {
      this.reRankHandsonWaitlist(handsonSlot);
    } else {
      const promoted = this.promoteNextInWaitlist(handsonSlot);
      ripples.push(...promoted);
    }

    this.addAuditLog(userId, userName, 'ハンズオン単体キャンセル', `${slotName} のみをキャンセルしました (本編申込は維持)`, ripples);
    this.saveToStorage();
    return { success: true, message: `${slotName} をキャンセルしました。本編の参加登録は維持されます。` };
  }

  public organizerCancelHandson(
    staffId: string,
    handsonSlot: HandsonSlotType
  ): { success: boolean; message: string } {
    const slot = this.slots()[handsonSlot];
    if (slot.isCancelled) {
      return { success: false, message: '既に中止されています。' };
    }

    // Mark slot cancelled
    this.slots.update((s) => ({
      ...s,
      [handsonSlot]: { ...s[handsonSlot], isCancelled: true },
    }));

    // Find all affected users
    const affectedUserIds: string[] = [];
    const allHandsMap = { ...this.handsonRegistrations() };
    for (const [uid, list] of Object.entries(allHandsMap)) {
      const target = list.find((h) => h.slotType === handsonSlot);
      if (target && ['confirmed', 'waitlist', 'offered'].includes(target.status)) {
        affectedUserIds.push(uid);
      }
      allHandsMap[uid] = list.filter((h) => h.slotType !== handsonSlot);
    }
    this.handsonRegistrations.set(allHandsMap);

    // Revoke any pending offers for this slot
    this.offers.update((list) =>
      list.map((o) => (o.slotType === handsonSlot && o.status === 'pending' ? { ...o, status: 'revoked' } : o))
    );

    // Notify all affected attendees
    const staff = this.getUser(staffId);
    for (const uid of affectedUserIds) {
      this.addNotification(
        uid,
        'handson_cancelled',
        `【重要・中止】${slot.name}の開催が中止されました`,
        `${slot.name} は運営の判断により中止となりました。イベント本編の申込はそのまま維持されます。`
      );
    }

    this.addAuditLog(
      staffId,
      staff?.name || staffId,
      'ハンズオン中止',
      `${slot.name} を中止しました`,
      [`対象者 ${affectedUserIds.length}名 に通知を送信`, '本編の申込はすべて維持']
    );

    this.saveToStorage();
    return { success: true, message: `${slot.name} を中止し、対象者へ通知しました。本編申込は維持されます。` };
  }

  // ==========================================
  // CAPACITY CHANGES & RESERVED SLOT TRANSFER
  // ==========================================
  public changeCapacity(
    staffId: string,
    slotType: SlotType,
    newCapacity: number
  ): { success: boolean; message: string } {
    if (newCapacity < 0) {
      return { success: false, message: '定員は0以上を指定してください。' };
    }

    const oldConfig = this.slots()[slotType];
    const oldCap = oldConfig.capacity;
    this.slots.update((s) => ({
      ...s,
      [slotType]: { ...s[slotType], capacity: newCapacity },
    }));

    const metrics = this.getSlotMetrics(slotType);
    const staff = this.getUser(staffId);
    const ripples: string[] = [`定員変更: ${oldCap}名 -> ${newCapacity}名`];

    if (metrics.isOverCapacity) {
      ripples.push(`減員により超過発生: 超過数 ${metrics.excess}名 (既存の確定者・取り置きは保護)`);
    } else if (newCapacity > oldCap) {
      // Promoted if waitlist exists and seats are open
      const promoted = this.promoteNextInWaitlist(slotType);
      ripples.push(...promoted);
    }

    this.addAuditLog(staffId, staff?.name || staffId, '定員変更', `${oldConfig.name} の定員を ${newCapacity}名 に変更しました`, ripples);
    this.saveToStorage();
    return { success: true, message: `${oldConfig.name} の定員を ${newCapacity}名 に更新しました。` };
  }

  public transferReservedSlotToGeneral(staffId: string, count: number = 1): { success: boolean; message: string } {
    const speakerSlot = this.slots()['onsite-speaker'];
    const speakerMetrics = this.getSlotMetrics('onsite-speaker');

    if (speakerMetrics.available < count) {
      return { success: false, message: `移管可能な未使用の登壇者・スタッフ枠が不足しています (空席: ${speakerMetrics.available})。` };
    }

    // Decrease speaker slot capacity, increase general slot capacity
    this.slots.update((s) => ({
      ...s,
      'onsite-speaker': { ...s['onsite-speaker'], capacity: s['onsite-speaker'].capacity - count },
      'onsite-general': { ...s['onsite-general'], capacity: s['onsite-general'].capacity + count },
    }));

    const staff = this.getUser(staffId);
    const ripples = [`登壇者・スタッフ枠 -> 現地一般枠 移管: ${count}席`];

    // Newly freed general seats trigger waitlist promotions
    for (let i = 0; i < count; i++) {
      const promoted = this.promoteNextInWaitlist('onsite-general');
      ripples.push(...promoted);
    }

    this.addAuditLog(
      staffId,
      staff?.name || staffId,
      '確保枠の一般枠移管',
      `未使用の登壇者枠 ${count}席 を現地一般枠へ移管しました`,
      ripples
    );

    this.saveToStorage();
    return { success: true, message: `登壇者枠 ${count}席 を現地一般枠へ移管しました。` };
  }

  // ==========================================
  // SPEAKER INVITATIONS
  // ==========================================
  public issueSpeakerInvitation(
    staffId: string,
    targetUserId: string
  ): { success: boolean; message: string } {
    const mainReg = this.mainRegistrations()[targetUserId];
    if (mainReg && ['confirmed', 'waitlist', 'offered'].includes(mainReg.status)) {
      return { success: false, message: '既に他の枠で有効な申込を持っています。' };
    }

    const speakerMetrics = this.getSlotMetrics('onsite-speaker');
    if (speakerMetrics.available <= 0) {
      return { success: false, message: '登壇者・スタッフ枠の空きがありません。' };
    }

    const now = this.schedule().currentTime;
    const deadline = this.schedule().registrationDeadline;
    const expiresAt = minTimeStr(addMinutesToTime(now, 10), deadline);
    const invitationId = `inv-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`;

    const invitation: SpeakerInvitation = {
      id: invitationId,
      userId: targetUserId,
      invitedAt: now,
      expiresAt,
      status: 'pending',
    };
    this.invitations.update((list) => [invitation, ...list]);

    // Create offered main registration to hold the seat
    const user = this.getUser(targetUserId);
    const regNo = user?.regNumber || `REG-${Math.floor(100 + Math.random() * 900)}`;

    this.mainRegistrations.update((map) => ({
      ...map,
      [targetUserId]: {
        userId: targetUserId,
        registrationNumber: regNo,
        slotType: 'onsite-speaker',
        status: 'offered',
        registeredAt: now,
        offerExpiresAt: expiresAt,
        checkinStatus: 'not_checked_in',
      },
    }));

    this.addNotification(
      targetUserId,
      'invitation',
      '【招待状】登壇者・スタッフ枠へのご招待',
      `登壇者・スタッフ枠への招待が届きました。承諾期限は ${expiresAt} です。`,
      { invitationId }
    );

    const staff = this.getUser(staffId);
    this.addAuditLog(
      staffId,
      staff?.name || staffId,
      '登壇者枠招待発行',
      `${user?.name || targetUserId} へ登壇者枠の招待を発行しました (期限: ${expiresAt})`
    );

    this.saveToStorage();
    return { success: true, message: `${user?.name || targetUserId} に招待状を送信しました。` };
  }

  public acceptSpeakerInvitation(userId: string, invitationId: string): { success: boolean; message: string } {
    const inv = this.invitations().find((i) => i.id === invitationId);
    if (!inv || inv.status !== 'pending' || inv.userId !== userId) {
      return { success: false, message: 'この招待は無効です。' };
    }

    const now = this.schedule().currentTime;
    if (isTimeAfterOrEqual(now, inv.expiresAt)) {
      return { success: false, message: '招待期限を過ぎているため承諾できません。' };
    }

    this.invitations.update((list) =>
      list.map((i) => (i.id === invitationId ? { ...i, status: 'accepted' } : i))
    );

    this.mainRegistrations.update((map) => ({
      ...map,
      [userId]: {
        ...map[userId],
        status: 'confirmed',
        offerExpiresAt: undefined,
      },
    }));

    this.notifications.update((list) =>
      list.map((n) => (n.invitationId === invitationId ? { ...n, isActioned: true, isRead: true } : n))
    );

    const user = this.getUser(userId);
    this.addAuditLog(userId, user?.name || userId, '登壇者招待承諾', '登壇者・スタッフ枠の招待を承諾し、席を確定しました');
    this.saveToStorage();
    return { success: true, message: '登壇者枠への参加が確定しました！' };
  }

  // ==========================================
  // LOTTERY PREVIEW & PUBLISH (STALE GUARD)
  // ==========================================
  public previewLottery(seed: string): LotteryPreview {
    const generalSlot = this.slots()['onsite-general'];
    const applicants = Object.values(this.mainRegistrations())
      .filter((m) => m.slotType === 'onsite-general' && (m.status === 'lottery_applicant' || m.status === 'confirmed' || m.status === 'waitlist'))
      .map((m) => m.userId);

    // If initial demo or empty, use attendees A, B, C, D as sample pool if none explicitly applied
    const candidatePool = applicants.length > 0 ? applicants : ['usr-a', 'usr-b', 'usr-c', 'usr-d'];
    const preview = this.lotteryService.generatePreview(candidatePool, generalSlot.capacity, seed);
    this.lotteryPreview.set(preview);
    this.saveToStorage();
    return preview;
  }

  public publishLottery(staffId: string, previewToPublish: LotteryPreview): { success: boolean; message: string } {
    if (this.isLotteryPublished()) {
      return { success: false, message: '抽選結果は既に公開済みです。重複公開は行われません。' };
    }

    const generalSlot = this.slots()['onsite-general'];
    const applicants = Object.values(this.mainRegistrations())
      .filter((m) => m.slotType === 'onsite-general' && (m.status === 'lottery_applicant' || m.status === 'confirmed' || m.status === 'waitlist'))
      .map((m) => m.userId);
    const candidatePool = applicants.length > 0 ? applicants : ['usr-a', 'usr-b', 'usr-c', 'usr-d'];

    // Guard against stale preview!
    const isValid = this.lotteryService.isCurrentPreviewValid(
      previewToPublish,
      candidatePool,
      generalSlot.capacity,
      previewToPublish.seed
    );

    if (!isValid) {
      return {
        success: false,
        message: '応募者・定員・シードが変更されたため、古いプレビューは公開できません。再プレビューしてください。',
      };
    }

    // Apply winners and waitlists
    const now = this.schedule().currentTime;
    const mainRegs = { ...this.mainRegistrations() };

    previewToPublish.winners.forEach((uid) => {
      const user = this.getUser(uid);
      const regNo = user?.regNumber || `REG-${Math.floor(100 + Math.random() * 900)}`;
      mainRegs[uid] = {
        userId: uid,
        registrationNumber: regNo,
        slotType: 'onsite-general',
        status: 'confirmed',
        registeredAt: now,
        checkinStatus: 'not_checked_in',
      };
      this.addNotification(uid, 'lottery_result', '【抽選結果】当選しました！', '現地一般枠の抽選に当選しました。お席が確定しました。');
    });

    previewToPublish.waitlist.forEach((uid, idx) => {
      const user = this.getUser(uid);
      const regNo = user?.regNumber || `REG-${Math.floor(100 + Math.random() * 900)}`;
      mainRegs[uid] = {
        userId: uid,
        registrationNumber: regNo,
        slotType: 'onsite-general',
        status: 'waitlist',
        registeredAt: now,
        waitlistRank: idx + 1,
        checkinStatus: 'not_checked_in',
      };
      this.addNotification(
        uid,
        'lottery_result',
        `【抽選結果】落選（キャンセル待ち ${idx + 1}位）`,
        `現地一般枠は落選となりましたが、キャンセル待ち ${idx + 1}位 に登録されました。空きが出次第、順次繰り上げ案内を行います。`
      );
    });

    this.mainRegistrations.set(mainRegs);
    this.isLotteryPublished.set(true);

    const staff = this.getUser(staffId);
    this.addAuditLog(
      staffId,
      staff?.name || staffId,
      '抽選結果公開',
      `シード [${previewToPublish.seed}] による抽選結果を公開しました`,
      [
        `当選者 (${previewToPublish.winners.length}名): ${previewToPublish.winners.map((id) => this.getUser(id)?.name).join(', ')}`,
        `待ち順位 (${previewToPublish.waitlist.length}名): ${previewToPublish.waitlist.map((id, idx) => `${idx + 1}位:${this.getUser(id)?.name}`).join(', ')}`,
      ]
    );

    this.saveToStorage();
    return { success: true, message: '抽選結果を公開しました。当選者および落選者へ通知を送信しました。' };
  }

  // ==========================================
  // VENUE CHANGE NOTICE
  // ==========================================
  public publishVenueNotice(
    staffId: string,
    newVenueName: string,
    noticeMessage: string
  ): { success: boolean; message: string } {
    this.venueName.set(newVenueName);
    this.venueNotice.set(noticeMessage);

    // Notify all confirmed / waiting attendees without duplication
    const allUsers = Object.keys(this.mainRegistrations());
    const uniqueUserIds = Array.from(new Set(allUsers));

    for (const uid of uniqueUserIds) {
      this.addNotification(
        uid,
        'venue_change',
        `【会場変更】${newVenueName}`,
        `会場および開催情報が変更されました: ${noticeMessage}`
      );
    }

    const staff = this.getUser(staffId);
    this.addAuditLog(
      staffId,
      staff?.name || staffId,
      '会場変更通知公開',
      `会場を「${newVenueName}」に変更し、お知らせを公開しました`,
      [`対象者 ${uniqueUserIds.length}名 に通知送信`]
    );

    this.saveToStorage();
    return { success: true, message: '会場変更のお知らせを公開しました。' };
  }

  // ==========================================
  // ONLINE-ONLY SWITCH & STALE PREVIEW
  // ==========================================
  public generateOnlineOnlyPreview(): OnlineOnlyPreview {
    const allMain = Object.values(this.mainRegistrations());
    const affectedConfirmed = allMain
      .filter((m) => (m.slotType === 'onsite-general' || m.slotType === 'onsite-speaker') && m.status === 'confirmed')
      .map((m) => m.userId)
      .sort();

    const affectedWaitlist = allMain
      .filter((m) => (m.slotType === 'onsite-general' || m.slotType === 'onsite-speaker') && m.status === 'waitlist')
      .map((m) => m.userId)
      .sort();

    const affectedOffered = allMain
      .filter((m) => (m.slotType === 'onsite-general' || m.slotType === 'onsite-speaker') && m.status === 'offered')
      .map((m) => m.userId)
      .sort();

    const affectedInvited = this.invitations()
      .filter((i) => i.status === 'pending')
      .map((i) => i.userId)
      .sort();

    const allHands = Object.values(this.handsonRegistrations()).flat();
    const affectedHandsonX = allHands
      .filter((h) => h.slotType === 'handson-x' && ['confirmed', 'waitlist', 'offered'].includes(h.status))
      .map((h) => h.userId)
      .sort();

    const affectedHandsonY = allHands
      .filter((h) => h.slotType === 'handson-y' && ['confirmed', 'waitlist', 'offered'].includes(h.status))
      .map((h) => h.userId)
      .sort();

    const notificationTargetUserIds = Array.from(
      new Set([
        ...affectedConfirmed,
        ...affectedWaitlist,
        ...affectedOffered,
        ...affectedInvited,
        ...affectedHandsonX,
        ...affectedHandsonY,
      ])
    ).sort();

    const fingerprint = JSON.stringify({
      affectedConfirmed,
      affectedWaitlist,
      affectedOffered,
      affectedInvited,
      affectedHandsonX,
      affectedHandsonY,
    });

    return {
      fingerprint,
      affectedConfirmed,
      affectedWaitlist,
      affectedOffered,
      affectedInvited,
      affectedHandsonX,
      affectedHandsonY,
      notificationTargetUserIds,
    };
  }

  public switchOnlineOnly(
    staffId: string,
    previewToConfirm: OnlineOnlyPreview
  ): { success: boolean; message: string } {
    const now = this.schedule().currentTime;
    const checkinStart = this.schedule().checkinStart;

    if (isTimeAfterOrEqual(now, checkinStart)) {
      return { success: false, message: '受付開始後は現地開催の取りやめはできません。' };
    }

    // Stale preview guard! Check current fingerprint
    const currentPreview = this.generateOnlineOnlyPreview();
    if (currentPreview.fingerprint !== previewToConfirm.fingerprint) {
      return {
        success: false,
        message: 'プレビュー後に対象者または申込状態が変更されました。最新の対象を確認して再確認してください。',
      };
    }

    // Execute switch
    this.isOnlineOnly.set(true);

    // Cancel onsite main registrations
    const mainRegs = { ...this.mainRegistrations() };
    for (const [uid, reg] of Object.entries(mainRegs)) {
      if (reg.slotType === 'onsite-general' || reg.slotType === 'onsite-speaker') {
        mainRegs[uid] = { ...reg, status: 'cancelled' };
      }
    }
    this.mainRegistrations.set(mainRegs);

    // Cancel all hands-on
    this.handsonRegistrations.set({});

    // Revoke onsite offers and invitations
    this.offers.update((list) =>
      list.map((o) => (o.slotType !== 'online' && o.status === 'pending' ? { ...o, status: 'revoked' } : o))
    );
    this.invitations.update((list) =>
      list.map((i) => (i.status === 'pending' ? { ...i, status: 'expired' } : i))
    );

    // Send notifications to affected attendees
    for (const uid of previewToConfirm.notificationTargetUserIds) {
      this.addNotification(
        uid,
        'online_switched',
        '【開催変更】現地開催中止・完全オンライン開催への移行のお知らせ',
        '現地開催を取りやめ、オンラインのみの開催となりました。現地参加・ハンズオンは終了となりました。募集締切前であればオンライン枠へのお申し込みが可能です（自動移行は行われません）。'
      );
    }

    const staff = this.getUser(staffId);
    this.addAuditLog(
      staffId,
      staff?.name || staffId,
      '完全オンライン移行',
      '現地開催を中止し、完全オンライン開催に切り替えました',
      [
        `影響を受けた現地確定者: ${previewToConfirm.affectedConfirmed.length}名`,
        `影響を受けた待ち・取り置き: ${previewToConfirm.affectedWaitlist.length + previewToConfirm.affectedOffered.length}名`,
        `影響を受けたハンズオン参加者: ${previewToConfirm.affectedHandsonX.length + previewToConfirm.affectedHandsonY.length}名`,
        'オンライン既存確定者・待ち順は維持',
      ]
    );

    this.saveToStorage();
    return { success: true, message: '完全オンライン開催への切り替えが完了しました。' };
  }

  // ==========================================
  // CHECK-IN, BULK CHECK-IN & ABSENTEE HANDLING
  // ==========================================
  public checkinAttendee(staffId: string, regNumberOrUserId: string): { success: boolean; message: string } {
    const now = this.schedule().currentTime;
    const checkinStart = this.schedule().checkinStart;

    if (isTimeBefore(now, checkinStart)) {
      return { success: false, message: `受付開始時刻 (${checkinStart}) 前のため受付できません。` };
    }

    // Lookup registration by regNumber or userId
    const allMain = Object.values(this.mainRegistrations());
    const reg = allMain.find(
      (m) => m.registrationNumber === regNumberOrUserId || m.userId === regNumberOrUserId
    );

    if (!reg) {
      return { success: false, message: '申込番号が見つかりません。' };
    }

    if (this.isOnlineOnly() || reg.slotType === 'online') {
      return { success: false, message: 'オンライン参加枠のため、現地受付はできません。' };
    }

    if (reg.status === 'absent') {
      return { success: false, message: '欠席扱いとなっているため受付できません。' };
    }

    if (reg.status === 'cancelled') {
      return { success: false, message: 'キャンセル済みのため受付できません。' };
    }

    if (reg.status === 'waitlist' || reg.status === 'offered' || reg.status === 'lottery_applicant') {
      return { success: false, message: '未確定（待ちまたは案内中）のため受付できません。' };
    }

    if (reg.checkinStatus === 'checked_in') {
      return { success: false, message: `既に受付済みです（${reg.checkinAt} 受付完了）。人数は増加しません。` };
    }

    // Perform check-in
    this.mainRegistrations.update((map) => ({
      ...map,
      [reg.userId]: {
        ...reg,
        checkinStatus: 'checked_in',
        checkinAt: now,
        checkinStaffId: staffId,
      },
    }));

    const user = this.getUser(reg.userId);
    const staff = this.getUser(staffId);
    this.addNotification(reg.userId, 'checkin_completed', '【受付完了】チェックインが完了しました', `チェックインが完了しました（時刻: ${now}）。会場へご入場ください。`);
    this.addAuditLog(staffId, staff?.name || staffId, '個別受付完了', `${user?.name || reg.userId} の受付を完了しました (申込番号: ${reg.registrationNumber})`);

    this.saveToStorage();
    return { success: true, message: `${user?.name || reg.userId} のチェックインを完了しました！` };
  }

  public cancelCheckin(staffId: string, userId: string, reason: string): { success: boolean; message: string } {
    if (!reason.trim()) {
      return { success: false, message: '受付取り消しの理由を入力してください。' };
    }

    const reg = this.mainRegistrations()[userId];
    if (!reg || reg.checkinStatus !== 'checked_in') {
      return { success: false, message: '受付済みの参加者ではありません。' };
    }

    this.mainRegistrations.update((map) => ({
      ...map,
      [userId]: {
        ...reg,
        checkinStatus: 'not_checked_in',
        checkinAt: undefined,
        checkinStaffId: undefined,
        checkinCancelledReason: reason,
      },
    }));

    const user = this.getUser(userId);
    const staff = this.getUser(staffId);
    this.addAuditLog(
      staffId,
      staff?.name || staffId,
      '受付取り消し',
      `${user?.name || userId} の受付を取り消しました (理由: ${reason})`
    );

    this.saveToStorage();
    return { success: true, message: `${user?.name || userId} の受付を取り消しました。` };
  }

  public previewBulkCheckin(inputLines: string[]): BulkCheckinResultRow[] {
    const cleanLines = inputLines.map((l) => l.trim()).filter((l) => l.length > 0);
    const seen = new Set<string>();
    const results: BulkCheckinResultRow[] = [];

    const allMain = Object.values(this.mainRegistrations());

    cleanLines.forEach((line, idx) => {
      if (seen.has(line)) {
        results.push({
          lineIndex: idx + 1,
          regNumber: line,
          status: 'duplicate_in_input',
          statusLabel: '入力内で重複',
          executed: false,
          message: '同じ申込番号が入力内で重複しています',
        });
        return;
      }
      seen.add(line);

      const reg = allMain.find((m) => m.registrationNumber === line);
      if (!reg) {
        results.push({
          lineIndex: idx + 1,
          regNumber: line,
          status: 'unknown',
          statusLabel: '不明',
          executed: false,
          message: '該当する申込番号が見つかりません',
        });
        return;
      }

      const user = this.getUser(reg.userId);
      const userName = user?.name || reg.userId;

      if (this.isOnlineOnly() || reg.slotType === 'online') {
        results.push({
          lineIndex: idx + 1,
          regNumber: line,
          userName,
          status: 'ineligible',
          statusLabel: '対象外',
          executed: false,
          message: 'オンライン参加枠のため現地受付の対象外です',
        });
        return;
      }

      if (reg.status === 'absent') {
        results.push({
          lineIndex: idx + 1,
          regNumber: line,
          userName,
          status: 'ineligible',
          statusLabel: '対象外',
          executed: false,
          message: '欠席扱いのため受付できません',
        });
        return;
      }

      if (reg.status === 'cancelled') {
        results.push({
          lineIndex: idx + 1,
          regNumber: line,
          userName,
          status: 'ineligible',
          statusLabel: '対象外',
          executed: false,
          message: 'キャンセル済みのため受付できません',
        });
        return;
      }

      if (reg.status !== 'confirmed') {
        results.push({
          lineIndex: idx + 1,
          regNumber: line,
          userName,
          status: 'ineligible',
          statusLabel: '対象外',
          executed: false,
          message: '未確定（待ちまたは案内中）のため受付できません',
        });
        return;
      }

      if (reg.checkinStatus === 'checked_in') {
        results.push({
          lineIndex: idx + 1,
          regNumber: line,
          userName,
          status: 'already_checked_in',
          statusLabel: '受付済み',
          executed: false,
          message: `既に受付済みです (${reg.checkinAt})`,
        });
        return;
      }

      // Eligible!
      results.push({
        lineIndex: idx + 1,
        regNumber: line,
        userName,
        status: 'eligible',
        statusLabel: '受付可能',
        executed: false,
        message: '受付可能です',
      });
    });

    return results;
  }

  public executeBulkCheckin(staffId: string, inputLines: string[]): BulkCheckinResultRow[] {
    const now = this.schedule().currentTime;
    const checkinStart = this.schedule().checkinStart;

    if (isTimeBefore(now, checkinStart)) {
      return [];
    }

    // Re-evaluate on live state!
    const preview = this.previewBulkCheckin(inputLines);
    const executedRows: BulkCheckinResultRow[] = [];
    const staff = this.getUser(staffId);
    let successCount = 0;

    for (const row of preview) {
      if (row.status === 'eligible') {
        // Find again in live store
        const allMain = Object.values(this.mainRegistrations());
        const reg = allMain.find((m) => m.registrationNumber === row.regNumber);

        // Concurrency guard: check if state changed since preview
        if (reg && reg.checkinStatus === 'not_checked_in' && reg.status === 'confirmed') {
          this.mainRegistrations.update((map) => ({
            ...map,
            [reg.userId]: {
              ...reg,
              checkinStatus: 'checked_in',
              checkinAt: now,
              checkinStaffId: staffId,
            },
          }));
          this.addNotification(reg.userId, 'checkin_completed', '【受付完了】チェックインが完了しました', `一括受付によりチェックインが完了しました（時刻: ${now}）。`);
          executedRows.push({ ...row, executed: true, message: '受付完了' });
          successCount++;
        } else {
          executedRows.push({ ...row, executed: false, status: 'already_checked_in', message: '実行直前に既に受付または変更されました' });
        }
      } else {
        executedRows.push(row);
      }
    }

    this.addAuditLog(
      staffId,
      staff?.name || staffId,
      '一括受付実行',
      `申込番号リストから一括受付を実行しました (成功: ${successCount}件)`,
      [`処理行数: ${inputLines.length}件`, `受付完了: ${successCount}件`]
    );

    this.saveToStorage();
    return executedRows;
  }

  public exportCheckinCsv(): string {
    const allMain = Object.values(this.mainRegistrations());
    const onsiteConfirmed = allMain.filter(
      (m) => (m.slotType === 'onsite-general' || m.slotType === 'onsite-speaker') && m.status === 'confirmed'
    );

    const headers = ['申込番号', '氏名', '枠種別', '受付状態', '受付時刻', '欠席理由'];
    const rows = onsiteConfirmed.map((m) => {
      const user = this.getUser(m.userId);
      const name = user?.name || m.userId;
      const slotName = this.slots()[m.slotType].name;
      const statusLabel = m.checkinStatus === 'checked_in' ? '受付済み' : m.checkinStatus === 'absent' ? '欠席' : '未受付';
      return [
        m.registrationNumber,
        `"${name.replace(/"/g, '""')}"`,
        `"${slotName}"`,
        statusLabel,
        m.checkinAt || '-',
        `"${(m.absentReason || '').replace(/"/g, '""')}"`,
      ].join(',');
    });

    return [headers.join(','), ...rows].join('\n');
  }

  // ==========================================
  // WALK-IN SLOT RELEASE & ABSENTEE CONCURRENCY
  // ==========================================
  public markAsAbsent(
    staffId: string,
    userId: string,
    reason: string,
    expectedCheckinStatus: CheckinStatus = 'not_checked_in'
  ): { success: boolean; message: string } {
    const now = this.schedule().currentTime;
    const walkInTime = this.schedule().walkInAvailableTime;

    if (isTimeBefore(now, walkInTime)) {
      return { success: false, message: `当日枠の開放可能時刻 (${walkInTime}) 前のため欠席扱いにできません。` };
    }

    if (!reason.trim()) {
      return { success: false, message: '欠席扱いに変更する理由を入力してください。' };
    }

    const reg = this.mainRegistrations()[userId];
    if (!reg) {
      return { success: false, message: '申込が見つかりません。' };
    }

    if (reg.slotType !== 'onsite-general') {
      return { success: false, message: '登壇者・スタッフ枠やオンライン枠は当日欠席扱いの対象外です。' };
    }

    if (reg.status === 'absent') {
      return { success: false, message: '既に欠席扱いとなっています。' };
    }

    // CONCURRENCY CHECK: If another staff checked them in while confirmation was open!
    if (reg.checkinStatus === 'checked_in' || expectedCheckinStatus !== reg.checkinStatus) {
      return {
        success: false,
        message: '確認中に他のスタッフによって既に受付されたため、欠席扱いにできません。',
      };
    }

    // Mark as absent
    this.mainRegistrations.update((map) => ({
      ...map,
      [userId]: {
        ...reg,
        status: 'absent',
        checkinStatus: 'absent',
        absentReason: reason,
      },
    }));

    // Release seat to Walk-in slot (当日受付枠)
    this.walkInAvailableCount.update((c) => c + 1);

    const user = this.getUser(userId);
    const staff = this.getUser(staffId);
    this.addNotification(
      userId,
      'absent_marked',
      '【欠席処理】当日欠席扱いとなりました',
      `開始時刻を過ぎたため、欠席扱いとなりました。お席は当日受付枠に回されました (理由: ${reason})。`
    );

    this.addAuditLog(
      staffId,
      staff?.name || staffId,
      '欠席扱い変更 & 当日枠開放',
      `${user?.name || userId} を欠席扱いにし、当日受付枠を1席開放しました (理由: ${reason})`,
      ['当日受付枠: +1席 (空き枠)', '募集時の待ち列は再開しません']
    );

    this.saveToStorage();
    return { success: true, message: `${user?.name || userId} を欠席扱いに変更し、当日受付枠を1席開放しました。` };
  }

  public admitWalkIn(
    staffId: string,
    walkInName: string
  ): { success: boolean; message: string; regNumber?: string } {
    if (this.walkInAvailableCount() <= 0) {
      return { success: false, message: '当日受付枠の空きがありません。' };
    }

    if (!walkInName.trim()) {
      return { success: false, message: '当日参加者の氏名を入力してください。' };
    }

    const now = this.schedule().currentTime;
    const walkInId = `walkin-${Date.now()}`;
    const regNo = `WALK-${Math.floor(1000 + Math.random() * 9000)}`;

    const newUser: User = {
      id: walkInId,
      name: walkInName.trim(),
      email: `walkin.${walkInId}@example.com`,
      isStaff: false,
      regNumber: regNo,
    };
    this.users.update((list) => [...list, newUser]);

    // Create confirmed & checked-in registration
    const newReg: MainRegistration = {
      userId: walkInId,
      registrationNumber: regNo,
      slotType: 'onsite-general',
      status: 'confirmed',
      registeredAt: now,
      checkinStatus: 'checked_in',
      checkinAt: now,
      checkinStaffId: staffId,
      isWalkIn: true,
    };
    this.mainRegistrations.update((map) => ({ ...map, [walkInId]: newReg }));

    // Decrement available, increment admitted
    this.walkInAvailableCount.update((c) => Math.max(0, c - 1));
    this.walkInAdmittedCount.update((c) => c + 1);

    const staff = this.getUser(staffId);
    this.addAuditLog(
      staffId,
      staff?.name || staffId,
      '当日枠参加・即時受付',
      `当日参加者「${walkInName.trim()}」を確定・チェックインしました (申込番号: ${regNo})`,
      ['当日受付枠消費: 1席', '即時チェックイン完了']
    );

    this.saveToStorage();
    return { success: true, message: `当日参加「${walkInName.trim()}」の登録・受付を完了しました (申込番号: ${regNo})`, regNumber: regNo };
  }

  public attemptReviveLateAbsentee(
    staffId: string,
    userId: string
  ): { success: boolean; message: string } {
    const reg = this.mainRegistrations()[userId];
    if (!reg || reg.status !== 'absent') {
      return { success: false, message: '欠席扱いの参加者ではありません。' };
    }

    // Check if seats can accommodate:
    // If walk-in available seats exist, we can re-assign one walk-in seat to revive them
    if (this.walkInAvailableCount() <= 0) {
      return {
        success: false,
        message: '当日受付枠が全て消費または満席のため、定員を超えて復活させることはできません。',
      };
    }

    // Revive
    this.walkInAvailableCount.update((c) => c - 1);
    this.mainRegistrations.update((map) => ({
      ...map,
      [userId]: {
        ...reg,
        status: 'confirmed',
        checkinStatus: 'not_checked_in',
        absentReason: undefined,
      },
    }));

    const user = this.getUser(userId);
    const staff = this.getUser(staffId);
    this.addAuditLog(
      staffId,
      staff?.name || staffId,
      '遅刻参加者の復活',
      `空いていた当日枠を割り当て、${user?.name || userId} の現地一般枠を復活させました`
    );

    this.saveToStorage();
    return { success: true, message: `${user?.name || userId} の参加登録を復活させました。` };
  }
}
