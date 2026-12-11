import { Injectable, signal, computed, effect } from '@angular/core';
import {
  User,
  UserId,
  UserRole,
  Frame,
  FrameType,
  Application,
  ApplicationStatus,
  WaitlistEntry,
  Invitation,
  InvitationStatus,
  Notification,
  NotificationType,
  OperationLog,
  OperationType,
  EventSettings,
  HandsOnApplication,
  VenueChangeNotice,
  LotteryPreviewResult,
  BulkCheckInPreviewItem,
  BulkCheckInResult,
  PersistedState,
  CheckInStatus,
  LotteryStatus
} from '../models';

@Injectable({ providedIn: 'root' })
export class EventService {
  private readonly STORAGE_KEY = 'event-management-state';
  private readonly DEMO_STORAGE_KEY = 'event-management-demo-state';

  users = signal<User[]>([]);
  currentUserId = signal<UserId>('A');
  frames = signal<Record<FrameType, Frame>>({} as Record<FrameType, Frame>);
  applications = signal<Application[]>([]);
  handsOnApplications = signal<HandsOnApplication[]>([]);
  invitations = signal<Invitation[]>([]);
  notifications = signal<Notification[]>([]);
  operationLogs = signal<OperationLog[]>([]);
  venueChangeNotices = signal<VenueChangeNotice[]>([]);
  eventSettings = signal<EventSettings>({
    eventName: 'Tech Study Meetup 2026',
    eventDate: '2026-12-15',
    recruitmentStartAt: 0,
    recruitmentEndAt: 0,
    checkInStartAt: 0,
    dayOfOnsiteReleaseAt: 0,
    currentTime: 0,
    venue: 'Tokyo Conference Center',
    onlineUrl: 'https://meet.example.com/tech-study-2026',
    onsiteCancelled: false
  });
  lotteryPreviews = signal<LotteryPreviewResult[]>([]);

  currentUser = computed(() => this.users().find(u => u.id === this.currentUserId()));
  isStaff = computed(() => this.currentUser()?.role === 'staff');
  currentTime = computed(() => this.eventSettings().currentTime);
  recruitmentActive = computed(() => {
    const settings = this.eventSettings();
    return settings.currentTime >= settings.recruitmentStartAt && settings.currentTime < settings.recruitmentEndAt;
  });
  checkInActive = computed(() => this.eventSettings().currentTime >= this.eventSettings().checkInStartAt);
  dayOfOnsiteReleaseActive = computed(() => this.eventSettings().currentTime >= this.eventSettings().dayOfOnsiteReleaseAt);
  onsiteCancelled = computed(() => this.eventSettings().onsiteCancelled);

  constructor() {
    this.loadState();
    this.initializeDemoData();
    effect(() => {
      this.saveState();
    });
  }

  private generateId(prefix: string): string {
    return `${prefix}-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`;
  }

  private getUserName(userId: UserId): string {
    if (userId === 'system') return 'システム';
    const user = this.users().find(u => u.id === userId);
    return user?.name || userId;
  }

  private addOperationLog(
    operatorId: UserId,
    operation: OperationType,
    details: string,
    affectedFrames: FrameType[] = [],
    affectedUsers: UserId[] = [],
    previousState?: any,
    newState?: any
  ) {
    const log: OperationLog = {
      id: this.generateId('log'),
      operatorId,
      operatorName: this.getUserName(operatorId),
      operation,
      timestamp: this.eventSettings().currentTime,
      details,
      affectedFrames,
      affectedUsers,
      previousState,
      newState
    };
    this.operationLogs.update(logs => [log, ...logs]);
  }

  private addNotification(
    userId: UserId,
    type: NotificationType,
    title: string,
    message: string,
    options: {
      relatedApplicationId?: string;
      relatedFrameId?: FrameType;
      expiresAt?: number;
      actionRequired?: boolean;
      actionType?: 'accept_promotion' | 'accept_invitation' | 'decline_invitation';
      actionToken?: string;
    } = {}
  ) {
    const existing = this.notifications().find(n =>
      n.userId === userId &&
      n.type === type &&
      n.relatedApplicationId === options.relatedApplicationId &&
      n.actionToken === options.actionToken
    );
    if (existing) return;

    const notification: Notification = {
      id: this.generateId('notif'),
      userId,
      type,
      title,
      message,
      read: false,
      responded: false,
      createdAt: this.eventSettings().currentTime,
      ...options
    };
    this.notifications.update(notifs => [notification, ...notifs]);
  }

  private getFrame(frameId: FrameType): Frame {
    return this.frames()[frameId];
  }

  private updateFrame(frameId: FrameType, updates: Partial<Frame>) {
    this.frames.update(frames => ({
      ...frames,
      [frameId]: { ...frames[frameId], ...updates }
    }));
  }

  private getApplicationsByUser(userId: UserId): Application[] {
    return this.applications().filter(a => a.userId === userId);
  }

  private getActiveApplication(userId: UserId, frameId?: FrameType): Application | undefined {
    const apps = this.getApplicationsByUser(userId);
    return apps.find(a =>
      ['confirmed', 'waitlisted', 'invitation_pending', 'invitation_accepted', 'promotion_pending'].includes(a.status) &&
      (!frameId || a.frameId === frameId)
    );
  }

  private hasActiveApplication(userId: UserId): boolean {
    return this.getActiveApplication(userId) !== undefined;
  }

  private getWaitlist(frameId: FrameType): WaitlistEntry[] {
    return this.frames()[frameId]?.waitlist || [];
  }

  private updateWaitlist(frameId: FrameType, waitlist: WaitlistEntry[]) {
    this.updateFrame(frameId, { waitlist });
  }

  private promoteFromWaitlist(frameId: FrameType, triggeredBy: UserId) {
    const frame = this.getFrame(frameId);
    const waitlist = frame.waitlist.filter(w => w.status === 'waiting');
    if (waitlist.length === 0) return;

    const next = waitlist[0];
    const expiresAt = Math.min(
      this.eventSettings().currentTime + 10 * 60 * 1000,
      this.eventSettings().recruitmentEndAt
    );
    const token = this.generateId('promo');

    this.updateWaitlist(frameId, frame.waitlist.map(w =>
      w.userId === next.userId ? { ...w, status: 'promotion_pending', promotionExpiresAt: expiresAt, promotionToken: token } : w
    ));

    const app = this.applications().find(a => a.userId === next.userId && a.frameId === frameId);
    if (app) {
      this.applications.update(apps => apps.map(a =>
        a.id === app.id ? { ...a, status: 'promotion_pending', promotionToken: token, promotionExpiresAt: expiresAt } : a
      ));
    }

    this.addNotification(next.userId, 'promotion', '繰り上げ案内', `${frame.name}の空席が出ました。10分以内に承諾してください。`, {
      relatedApplicationId: app?.id,
      relatedFrameId: frameId,
      expiresAt,
      actionRequired: true,
      actionType: 'accept_promotion',
      actionToken: token
    });

    this.addOperationLog(triggeredBy, 'promote', `${this.getUserName(next.userId)}を${frame.name}に繰り上げ案内`, [frameId], [next.userId]);
  }

  private checkAndProcessPromotions() {
    const now = this.eventSettings().currentTime;
    const framesToCheck: FrameType[] = ['onsite_general', 'online', 'hands_on_x', 'hands_on_y'];

    framesToCheck.forEach(frameId => {
      const frame = this.getFrame(frameId);
      const waitlist = frame.waitlist.filter(w => w.status === 'promotion_pending');

      waitlist.forEach(entry => {
        if (entry.promotionExpiresAt && now >= entry.promotionExpiresAt) {
          this.expirePromotion(frameId, entry.userId, entry.promotionToken!);
        }
      });
    });
  }

  private expirePromotion(frameId: FrameType, userId: UserId, token: string) {
    const frame = this.getFrame(frameId);
    const entry = frame.waitlist.find(w => w.userId === userId && w.promotionToken === token);
    if (!entry || entry.status !== 'promotion_pending') return;

    this.updateWaitlist(frameId, frame.waitlist.map(w =>
      w.userId === userId && w.promotionToken === token ? { ...w, status: 'expired' } : w
    ));

    const app = this.applications().find(a => a.userId === userId && a.frameId === frameId && a.promotionToken === token);
    if (app) {
      this.applications.update(apps => apps.map(a =>
        a.id === app.id ? { ...a, status: 'waitlisted', promotionToken: undefined, promotionExpiresAt: undefined } : a
      ));
    }

    this.addNotification(userId, 'expiration', '繰り上げ案内の期限切れ', `${frame.name}の繰り上げ案内の期限が切れました。`, {
      relatedApplicationId: app?.id,
      relatedFrameId: frameId
    });

    this.addOperationLog('system', 'promotion_expire', `${this.getUserName(userId)}の${frame.name}繰り上げ案内が期限切れ`, [frameId], [userId]);

    this.promoteFromWaitlist(frameId, 'system');
  }

  initializeDemoData() {
    if (this.users().length > 0) return;

    const initialTime = 18 * 60 * 60 * 1000;

    const users: User[] = [
      { id: 'A', name: '田中太郎', role: 'participant', email: 'a@example.com' },
      { id: 'B', name: '田中太郎', role: 'participant', email: 'b@example.com' },
      { id: 'C', name: '佐藤花子', role: 'participant', email: 'c@example.com' },
      { id: 'D', name: '鈴木一郎', role: 'participant', email: 'd@example.com' },
      { id: 'E', name: '高橋美咲', role: 'participant', email: 'e@example.com' },
      { id: 'F', name: '伊藤健太', role: 'participant', email: 'f@example.com' },
      { id: 'G', name: '渡辺裕子', role: 'participant', email: 'g@example.com' },
      { id: 'H', name: '山田拓也', role: 'participant', email: 'h@example.com' },
      { id: 'staff1', name: '運営スタッフ1', role: 'staff', email: 'staff1@example.com' },
      { id: 'staff2', name: '運営スタッフ2', role: 'staff', email: 'staff2@example.com' }
    ];

    this.users.set(users);

    const frames: Record<FrameType, Frame> = {
      onsite_general: {
        id: 'onsite_general',
        name: '現地一般枠',
        capacity: 2,
        currentConfirmed: 2,
        waitlist: [
          { userId: 'C', appliedAt: initialTime - 1000, position: 1, status: 'waiting', frameId: 'onsite_general' },
          { userId: 'D', appliedAt: initialTime - 500, position: 2, status: 'waiting', frameId: 'onsite_general' }
        ],
        isLottery: false,
        lotteryPublished: false,
        reservedForSpeakerStaff: false
      },
      onsite_speaker_staff: {
        id: 'onsite_speaker_staff',
        name: '現地登壇者・スタッフ枠',
        capacity: 1,
        currentConfirmed: 0,
        waitlist: [],
        isLottery: false,
        lotteryPublished: false,
        reservedForSpeakerStaff: true
      },
      online: {
        id: 'online',
        name: 'オンライン枠',
        capacity: 2,
        currentConfirmed: 1,
        waitlist: [],
        isLottery: false,
        lotteryPublished: false,
        reservedForSpeakerStaff: false
      },
      hands_on_x: {
        id: 'hands_on_x',
        name: '現地ハンズオンX',
        capacity: 1,
        currentConfirmed: 1,
        waitlist: [],
        isLottery: false,
        lotteryPublished: false,
        reservedForSpeakerStaff: false
      },
      hands_on_y: {
        id: 'hands_on_y',
        name: '現地ハンズオンY',
        capacity: 1,
        currentConfirmed: 1,
        waitlist: [],
        isLottery: false,
        lotteryPublished: false,
        reservedForSpeakerStaff: false
      },
      day_of_onsite: {
        id: 'day_of_onsite',
        name: '当日受付枠',
        capacity: 0,
        currentConfirmed: 0,
        waitlist: [],
        isLottery: false,
        lotteryPublished: false,
        reservedForSpeakerStaff: false
      }
    };

    this.frames.set(frames);

    const applications: Application[] = [
      { id: 'app-A-onsite', userId: 'A', frameId: 'onsite_general', status: 'confirmed', appliedAt: initialTime - 5000, confirmedAt: initialTime - 4000 },
      { id: 'app-B-onsite', userId: 'B', frameId: 'onsite_general', status: 'confirmed', appliedAt: initialTime - 4000, confirmedAt: initialTime - 3000 },
      { id: 'app-C-onsite', userId: 'C', frameId: 'onsite_general', status: 'waitlisted', appliedAt: initialTime - 1000, waitlistPosition: 1 },
      { id: 'app-D-onsite', userId: 'D', frameId: 'onsite_general', status: 'waitlisted', appliedAt: initialTime - 500, waitlistPosition: 2 },
      { id: 'app-E-online', userId: 'E', frameId: 'online', status: 'confirmed', appliedAt: initialTime - 3000, confirmedAt: initialTime - 2000 },
      { id: 'app-A-handsx', userId: 'A', frameId: 'hands_on_x', status: 'confirmed', appliedAt: initialTime - 2000, confirmedAt: initialTime - 1000 },
      { id: 'app-B-handsy', userId: 'B', frameId: 'hands_on_y', status: 'confirmed', appliedAt: initialTime - 2000, confirmedAt: initialTime - 1000 }
    ];

    this.applications.set(applications);

    const handsOnApplications: HandsOnApplication[] = [
      { id: 'hands-A-x', userId: 'A', handsOnFrameId: 'hands_on_x', status: 'confirmed', appliedAt: initialTime - 2000, confirmedAt: initialTime - 1000 },
      { id: 'hands-B-y', userId: 'B', handsOnFrameId: 'hands_on_y', status: 'confirmed', appliedAt: initialTime - 2000, confirmedAt: initialTime - 1000 }
    ];

    this.handsOnApplications.set(handsOnApplications);

    this.eventSettings.update(settings => ({
      ...settings,
      recruitmentStartAt: initialTime,
      recruitmentEndAt: initialTime + 60 * 60 * 1000,
      checkInStartAt: initialTime + 70 * 60 * 1000,
      dayOfOnsiteReleaseAt: initialTime + 90 * 60 * 1000,
      currentTime: initialTime
    }));

    this.currentUserId.set('A');
    this.saveDemoState();
  }

  setCurrentUser(userId: UserId) {
    this.currentUserId.set(userId);
  }

  advanceTime(minutes: number) {
    const settings = this.eventSettings();
    const newTime = settings.currentTime + minutes * 60 * 1000;
    const oldTime = settings.currentTime;

    this.eventSettings.update(s => ({ ...s, currentTime: newTime }));

    this.checkAndProcessPromotions();

    this.checkRecruitmentEnd(oldTime, newTime);
    this.checkCheckInStart(oldTime, newTime);
    this.checkDayOfOnsiteRelease(oldTime, newTime);
    this.checkInvitationExpirations(oldTime, newTime);

    this.addOperationLog('system', 'time_advance', `${minutes}分時刻を進めました (${this.formatTime(oldTime)} → ${this.formatTime(newTime)})`, [], []);
  }

  private formatTime(ms: number): string {
    const date = new Date(ms);
    return `${date.getHours().toString().padStart(2, '0')}:${date.getMinutes().toString().padStart(2, '0')}`;
  }

  private checkRecruitmentEnd(oldTime: number, newTime: number) {
    const endTime = this.eventSettings().recruitmentEndAt;
    if (oldTime < endTime && newTime >= endTime) {
      this.endRecruitment();
    }
  }

  private endRecruitment() {
    const waitlistedApps = this.applications().filter(a => a.status === 'waitlisted' || a.status === 'promotion_pending');
    waitlistedApps.forEach(app => {
      this.applications.update(apps => apps.map(a =>
        a.id === app.id ? { ...a, status: 'waitlisted', promotionToken: undefined, promotionExpiresAt: undefined } : a
      ));
    });

    const framesToUpdate: FrameType[] = ['onsite_general', 'online', 'hands_on_x', 'hands_on_y'];
    framesToUpdate.forEach(frameId => {
      const frame = this.getFrame(frameId);
      this.updateWaitlist(frameId, frame.waitlist.map(w =>
        w.status === 'promotion_pending' ? { ...w, status: 'waiting', promotionToken: undefined, promotionExpiresAt: undefined } : w
      ));
    });

    this.invitations().forEach(inv => {
      if (inv.status === 'pending') {
        this.invitations.update(invs => invs.map(i =>
          i.id === inv.id ? { ...i, status: 'expired', capacityReserved: false } : i
        ));
        const app = this.applications().find(a => a.userId === inv.userId && a.frameId === inv.frameId);
        if (app) {
          this.applications.update(apps => apps.map(a =>
            a.id === app.id ? { ...a, status: 'cancelled', invitationStatus: 'expired' } : a
          ));
        }
        this.addNotification(inv.userId, 'expiration', '招待の期限切れ', '募集締切により招待が期限切れになりました。', {
          relatedFrameId: inv.frameId
        });
      }
    });

    this.addOperationLog('system', 'promotion_expire', '募集締切により全ての繰り上げ案内と招待を終了', ['onsite_general', 'online', 'hands_on_x', 'hands_on_y'], []);
  }

  private checkCheckInStart(oldTime: number, newTime: number) {
    const startTime = this.eventSettings().checkInStartAt;
    if (oldTime < startTime && newTime >= startTime) {
      this.addOperationLog('system', 'time_advance', '受付開始時刻になりました', [], []);
    }
  }

  private checkDayOfOnsiteRelease(oldTime: number, newTime: number) {
    const releaseTime = this.eventSettings().dayOfOnsiteReleaseAt;
    if (oldTime < releaseTime && newTime >= releaseTime) {
      this.addOperationLog('system', 'time_advance', '当日枠開放可能時刻になりました', [], []);
    }
  }

  private checkInvitationExpirations(oldTime: number, newTime: number) {
    this.invitations().forEach(inv => {
      if (inv.status === 'pending' && inv.expiresAt > oldTime && inv.expiresAt <= newTime) {
        this.expireInvitation(inv.id);
      }
    });
  }

  private expireInvitation(invitationId: string) {
    const inv = this.invitations().find(i => i.id === invitationId);
    if (!inv || inv.status !== 'pending') return;

    this.invitations.update(invs => invs.map(i =>
      i.id === invitationId ? { ...i, status: 'expired', capacityReserved: false } : i
    ));

    const app = this.applications().find(a => a.userId === inv.userId && a.frameId === inv.frameId);
    if (app) {
      this.applications.update(apps => apps.map(a =>
        a.id === app.id ? { ...a, status: 'cancelled', invitationStatus: 'expired' } : a
      ));
    }

    const frame = this.getFrame(inv.frameId);
    if (frame.currentConfirmed > 0) {
      this.updateFrame(inv.frameId, { currentConfirmed: frame.currentConfirmed - 1 });
      this.promoteFromWaitlist(inv.frameId, 'system');
    }

    this.addNotification(inv.userId, 'expiration', '招待の期限切れ', '招待の有効期限が切れました。', {
      relatedFrameId: inv.frameId
    });

    this.addOperationLog('system', 'invite_decline', `${this.getUserName(inv.userId)}の${frame.name}招待が期限切れ`, [inv.frameId], [inv.userId]);
  }

  applyToFrame(frameId: FrameType) {
    const userId = this.currentUserId();
    const frame = this.getFrame(frameId);
    const settings = this.eventSettings();

    if (this.hasActiveApplication(userId)) {
      throw new Error('既に有効な申込があります');
    }

    if (frameId === 'onsite_speaker_staff') {
      throw new Error('この枠へは直接申込できません');
    }

    if (frameId === 'hands_on_x' || frameId === 'hands_on_y') {
      const onsiteApp = this.getActiveApplication(userId, 'onsite_general');
      if (!onsiteApp || onsiteApp.status !== 'confirmed') {
        throw new Error('現地一般枠の確定者のみ申込可能です');
      }
      const otherHandsOn = frameId === 'hands_on_x' ? 'hands_on_y' : 'hands_on_x';
      const otherApp = this.getActiveApplication(userId, otherHandsOn);
      if (otherApp && ['confirmed', 'waitlisted', 'promotion_pending'].includes(otherApp.status)) {
        throw new Error('もう片方のハンズオンで申込中です');
      }
    }

    if (!this.recruitmentActive() && frameId !== 'day_of_onsite') {
      throw new Error('募集期間外です');
    }

    if (frame.currentConfirmed < frame.capacity) {
      const app: Application = {
        id: this.generateId('app'),
        userId,
        frameId,
        status: 'confirmed',
        appliedAt: settings.currentTime,
        confirmedAt: settings.currentTime
      };
      this.applications.update(apps => [...apps, app]);
      this.updateFrame(frameId, { currentConfirmed: frame.currentConfirmed + 1 });
      this.addNotification(userId, 'confirmed', '申込確定', `${frame.name}に確定しました。`, { relatedApplicationId: app.id, relatedFrameId: frameId });
      this.addOperationLog(userId, 'apply', `${this.getUserName(userId)}が${frame.name}に確定申込`, [frameId], [userId]);
    } else {
      const position = frame.waitlist.length + 1;
      const waitlistEntry: WaitlistEntry = {
        userId,
        appliedAt: settings.currentTime,
        position,
        status: 'waiting',
        frameId
      };
      this.updateWaitlist(frameId, [...frame.waitlist, waitlistEntry]);
      const app: Application = {
        id: this.generateId('app'),
        userId,
        frameId,
        status: 'waitlisted',
        appliedAt: settings.currentTime,
        waitlistPosition: position
      };
      this.applications.update(apps => [...apps, app]);
      this.addNotification(userId, 'confirmed', 'キャンセル待ち登録', `${frame.name}は満席です。キャンセル待ち${position}位で登録しました。`, { relatedApplicationId: app.id, relatedFrameId: frameId });
      this.addOperationLog(userId, 'apply', `${this.getUserName(userId)}が${frame.name}にキャンセル待ち登録`, [frameId], [userId]);
    }
  }

  cancelApplication(applicationId: string) {
    const userId = this.currentUserId();
    const app = this.applications().find(a => a.id === applicationId);
    if (!app || app.userId !== userId) throw new Error('申込が見つかりません');

    const frame = this.getFrame(app.frameId);
    const wasConfirmed = app.status === 'confirmed';

    if (app.status === 'confirmed') {
      this.updateFrame(app.frameId, { currentConfirmed: frame.currentConfirmed - 1 });
      this.promoteFromWaitlist(app.frameId, userId);
    } else if (app.status === 'waitlisted' || app.status === 'promotion_pending') {
      this.updateWaitlist(app.frameId, frame.waitlist.filter(w => w.userId !== userId || w.promotionToken !== app.promotionToken));
    } else if (app.status === 'invitation_accepted' || app.status === 'invitation_pending') {
      const inv = this.invitations().find(i => i.userId === userId && i.frameId === app.frameId && i.status !== 'expired' && i.status !== 'declined');
      if (inv) {
        this.invitations.update(invs => invs.map(i => i.id === inv.id ? { ...i, status: 'declined', capacityReserved: false } : i));
        if (frame.currentConfirmed > 0) {
          this.updateFrame(app.frameId, { currentConfirmed: frame.currentConfirmed - 1 });
          this.promoteFromWaitlist(app.frameId, userId);
        }
      }
    }

    if (app.frameId === 'onsite_general' && wasConfirmed) {
      this.releaseHandsOnForUser(userId);
    }

    this.applications.update(apps => apps.map(a => a.id === applicationId ? { ...a, status: 'cancelled', cancelledAt: this.eventSettings().currentTime } : a));
    this.addOperationLog(userId, 'cancel', `${this.getUserName(userId)}が${frame.name}をキャンセル`, [app.frameId], [userId]);
  }

  private releaseHandsOnForUser(userId: UserId) {
    const handsOnFrames: FrameType[] = ['hands_on_x', 'hands_on_y'];
    handsOnFrames.forEach(frameId => {
      const app = this.getActiveApplication(userId, frameId);
      if (app && ['confirmed', 'waitlisted', 'promotion_pending'].includes(app.status)) {
        const frame = this.getFrame(frameId);
        if (app.status === 'confirmed') {
          this.updateFrame(frameId, { currentConfirmed: frame.currentConfirmed - 1 });
          this.promoteFromWaitlist(frameId, 'system');
        } else if (app.status === 'waitlisted' || app.status === 'promotion_pending') {
          this.updateWaitlist(frameId, frame.waitlist.filter(w => w.userId !== userId || w.promotionToken !== app.promotionToken));
        }
        this.applications.update(apps => apps.map(a => a.id === app.id ? { ...a, status: 'cancelled', cancelledAt: this.eventSettings().currentTime } : a));
        this.handsOnApplications.update(apps => apps.map(a => a.userId === userId && a.handsOnFrameId === frameId ? { ...a, status: 'cancelled', cancelledAt: this.eventSettings().currentTime } : a));
        this.addNotification(userId, 'cancellation', 'ハンズオン申込の解放', `現地一般枠キャンセルに伴い、${frame.name}の申込も解放されました。`, { relatedFrameId: frameId });
      }
    });
  }

  acceptPromotion(applicationId: string, token: string) {
    const userId = this.currentUserId();
    const app = this.applications().find(a => a.id === applicationId && a.promotionToken === token);
    if (!app || app.userId !== userId) throw new Error('無効な案内です');
    if (app.status !== 'promotion_pending') throw new Error('この案内は無効です');
    if (app.promotionExpiresAt && this.eventSettings().currentTime >= app.promotionExpiresAt) {
      throw new Error('期限切れです');
    }

    const frame = this.getFrame(app.frameId);
    this.updateFrame(app.frameId, { currentConfirmed: frame.currentConfirmed + 1 });
    this.updateWaitlist(app.frameId, frame.waitlist.map(w =>
      w.userId === userId && w.promotionToken === token ? { ...w, status: 'promoted' } : w
    ));
    this.applications.update(apps => apps.map(a =>
      a.id === applicationId ? { ...a, status: 'confirmed', confirmedAt: this.eventSettings().currentTime, promotionToken: undefined, promotionExpiresAt: undefined } : a
    ));

    const notif = this.notifications().find(n => n.actionToken === token && n.userId === userId);
    if (notif) {
      this.notifications.update(notifs => notifs.map(n => n.id === notif.id ? { ...n, read: true, responded: true } : n));
    }

    this.addNotification(userId, 'confirmed', '繰り上げ確定', `${frame.name}に確定しました。`, { relatedApplicationId: app.id, relatedFrameId: app.frameId });
    this.addOperationLog(userId, 'apply', `${this.getUserName(userId)}が${frame.name}の繰り上げを承諾`, [app.frameId], [userId]);
  }

  declinePromotion(applicationId: string, token: string) {
    const userId = this.currentUserId();
    const app = this.applications().find(a => a.id === applicationId && a.promotionToken === token);
    if (!app || app.userId !== userId) throw new Error('無効な案内です');

    const frame = this.getFrame(app.frameId);
    this.updateWaitlist(app.frameId, frame.waitlist.map(w =>
      w.userId === userId && w.promotionToken === token ? { ...w, status: 'waiting', promotionToken: undefined, promotionExpiresAt: undefined } : w
    ));
    this.applications.update(apps => apps.map(a =>
      a.id === applicationId ? { ...a, status: 'waitlisted', promotionToken: undefined, promotionExpiresAt: undefined } : a
    ));

    const notif = this.notifications().find(n => n.actionToken === token && n.userId === userId);
    if (notif) {
      this.notifications.update(notifs => notifs.map(n => n.id === notif.id ? { ...n, read: true, responded: true } : n));
    }

    this.promoteFromWaitlist(app.frameId, userId);
    this.addOperationLog(userId, 'cancel', `${this.getUserName(userId)}が${frame.name}の繰り上げを辞退`, [app.frameId], [userId]);
  }

  switchFrame(newFrameId: FrameType) {
    const userId = this.currentUserId();
    const currentApp = this.getActiveApplication(userId);
    if (!currentApp) throw new Error('変更元の申込がありません');
    if (currentApp.frameId === newFrameId) throw new Error('同じ枠です');

    const newFrame = this.getFrame(newFrameId);
    const currentFrame = this.getFrame(currentApp.frameId);

    if (newFrameId === 'hands_on_x' || newFrameId === 'hands_on_y') {
      const onsiteApp = this.getActiveApplication(userId, 'onsite_general');
      if (!onsiteApp || onsiteApp.status !== 'confirmed') throw new Error('現地一般枠の確定者のみ申込可能です');
    }

    if (newFrameId === 'onsite_speaker_staff') throw new Error('この枠へは切り替えられません');

    if (currentApp.frameId === 'onsite_general' && (newFrameId === 'hands_on_x' || newFrameId === 'hands_on_y')) {
    } else if ((currentApp.frameId === 'hands_on_x' || currentApp.frameId === 'hands_on_y') && newFrameId === 'onsite_general') {
    } else if ((currentApp.frameId === 'onsite_general' || currentApp.frameId === 'online') &&
      (newFrameId === 'onsite_general' || newFrameId === 'online')) {
    } else {
      throw new Error('この枠への切り替えはできません');
    }

    if (!this.recruitmentActive()) throw new Error('募集期間外です');

    if (newFrame.currentConfirmed >= newFrame.capacity) {
      const waitlist = newFrame.waitlist.filter(w => w.status === 'waiting' || w.status === 'promotion_pending');
      const currentPosition = currentApp.waitlistPosition || 999;
      if (waitlist.length > 0 && waitlist[0].userId !== userId) {
        throw new Error('待ち列を追い越せません');
      }
    }

    if (currentApp.status === 'confirmed') {
      this.updateFrame(currentApp.frameId, { currentConfirmed: currentFrame.currentConfirmed - 1 });
      this.promoteFromWaitlist(currentApp.frameId, userId);
    } else if (currentApp.status === 'waitlisted' || currentApp.status === 'promotion_pending') {
      this.updateWaitlist(currentApp.frameId, currentFrame.waitlist.filter(w => w.userId !== userId || w.promotionToken !== currentApp.promotionToken));
    }

    let newStatus: ApplicationStatus = 'confirmed';
    let waitlistPosition: number | undefined;
    let promotionToken: string | undefined;
    let promotionExpiresAt: number | undefined;

    if (newFrame.currentConfirmed < newFrame.capacity) {
      this.updateFrame(newFrameId, { currentConfirmed: newFrame.currentConfirmed + 1 });
    } else {
      newStatus = 'waitlisted';
      waitlistPosition = newFrame.waitlist.length + 1;
      this.updateWaitlist(newFrameId, [...newFrame.waitlist, {
        userId,
        appliedAt: this.eventSettings().currentTime,
        position: waitlistPosition,
        status: 'waiting',
        frameId: newFrameId
      }]);
    }

    this.applications.update(apps => apps.map(a =>
      a.id === currentApp.id ? { ...a, frameId: newFrameId, status: newStatus, waitlistPosition, promotionToken, promotionExpiresAt, previousFrameId: currentApp.frameId } : a
    ));

    if (currentApp.frameId === 'hands_on_x' || currentApp.frameId === 'hands_on_y') {
      if (newFrameId === 'hands_on_x' || newFrameId === 'hands_on_y') {
        this.handsOnApplications.update(apps => apps.map(a =>
          a.id === currentApp.id ? { ...a, handsOnFrameId: newFrameId, status: newStatus } : a
        ));
      } else {
        this.handsOnApplications.update(apps => apps.map(a =>
          a.id === currentApp.id ? { ...a, status: 'cancelled', cancelledAt: this.eventSettings().currentTime } : a
        ));
      }
    } else if (newFrameId === 'hands_on_x' || newFrameId === 'hands_on_y') {
      this.handsOnApplications.update(apps => [...apps, {
        id: this.generateId('hands'),
        userId,
        handsOnFrameId: newFrameId,
        status: newStatus,
        appliedAt: this.eventSettings().currentTime,
        confirmedAt: newStatus === 'confirmed' ? this.eventSettings().currentTime : undefined,
        waitlistPosition: newStatus === 'waitlisted' ? waitlistPosition : undefined
      }]);
    }

    this.addOperationLog(userId, 'switch_frame', `${this.getUserName(userId)}が${currentFrame.name}から${newFrame.name}へ切り替え`, [currentApp.frameId, newFrameId], [userId]);
  }

  setLotteryMode(frameId: FrameType, isLottery: boolean) {
    if (!this.isStaff()) throw new Error('運営のみ実行可能');
    if (frameId !== 'onsite_general') throw new Error('現地一般枠のみ設定可能');
    if (this.eventSettings().currentTime >= this.eventSettings().recruitmentStartAt) throw new Error('募集開始後は変更できません');

    this.updateFrame(frameId, { isLottery });
    this.addOperationLog(this.currentUserId(), 'capacity_change', `${this.getFrame(frameId).name}を${isLottery ? '抽選' : '先着'}モードに設定`, [frameId], []);
  }

  previewLottery(seed: number) {
    if (!this.isStaff()) throw new Error('運営のみ実行可能');
    const frame = this.getFrame('onsite_general');
    if (!frame.isLottery) throw new Error('抽選モードではありません');

    const applicants = this.applications()
      .filter(a => a.frameId === 'onsite_general' && a.status !== 'cancelled')
      .map(a => a.userId);

    const uniqueApplicants = [...new Set(applicants)];
    const shuffled = this.shuffleWithSeed([...uniqueApplicants], seed);
    const winners = shuffled.slice(0, frame.capacity);
    const waitlist = shuffled.slice(frame.capacity);

    const preview: LotteryPreviewResult = {
      seed,
      applicants: uniqueApplicants,
      winners,
      waitlist,
      generatedAt: this.eventSettings().currentTime
    };

    this.lotteryPreviews.update(previews => [...previews, preview]);
    this.updateFrame('onsite_general', { lotteryPreview: preview, lotterySeed: seed });

    this.addOperationLog(this.currentUserId(), 'lottery_preview', `抽選プレビューを生成 (シード: ${seed})`, ['onsite_general'], uniqueApplicants);
    return preview;
  }

  private shuffleWithSeed<T>(array: T[], seed: number): T[] {
    const result = [...array];
    let currentSeed = seed;
    for (let i = result.length - 1; i > 0; i--) {
      currentSeed = (currentSeed * 1664525 + 1013904223) % 4294967296;
      const j = Math.floor((currentSeed / 4294967296) * (i + 1));
      [result[i], result[j]] = [result[j], result[i]];
    }
    return result;
  }

  publishLottery() {
    if (!this.isStaff()) throw new Error('運営のみ実行可能');
    const frame = this.getFrame('onsite_general');
    if (!frame.isLottery || !frame.lotteryPreview) throw new Error('プレビューがありません');
    if (frame.lotteryPublished) throw new Error('既に公開済みです');

    const preview = frame.lotteryPreview;
    const currentApplicants = this.applications()
      .filter(a => a.frameId === 'onsite_general' && a.status !== 'cancelled')
      .map(a => a.userId);
    const uniqueCurrentApplicants = [...new Set(currentApplicants)];

    if (JSON.stringify(uniqueCurrentApplicants.sort()) !== JSON.stringify(preview.applicants.sort()) ||
      frame.capacity !== this.getFrame('onsite_general').capacity ||
      frame.lotterySeed !== preview.seed) {
      throw new Error('応募者・定員・シードが変更されています。再プレビューしてください。');
    }

    preview.winners.forEach(userId => {
      const app = this.applications().find(a => a.userId === userId && a.frameId === 'onsite_general');
      if (app) {
        this.applications.update(apps => apps.map(a =>
          a.id === app.id ? { ...a, status: 'confirmed', confirmedAt: this.eventSettings().currentTime, lotteryStatus: 'won' } : a
        ));
      } else {
        const newApp: Application = {
          id: this.generateId('app'),
          userId,
          frameId: 'onsite_general',
          status: 'confirmed',
          appliedAt: this.eventSettings().currentTime,
          confirmedAt: this.eventSettings().currentTime,
          lotteryStatus: 'won'
        };
        this.applications.update(apps => [...apps, newApp]);
      }
      this.addNotification(userId, 'lottery_result', '抽選結果: 当選', '現地一般枠の抽選で当選しました。', { relatedFrameId: 'onsite_general' });
    });

    preview.waitlist.forEach((userId, index) => {
      const app = this.applications().find(a => a.userId === userId && a.frameId === 'onsite_general');
      if (app) {
        this.applications.update(apps => apps.map(a =>
          a.id === app.id ? { ...a, status: 'waitlisted', waitlistPosition: index + 1, lotteryStatus: 'waitlisted_after_lottery' } : a
        ));
      } else {
        const newApp: Application = {
          id: this.generateId('app'),
          userId,
          frameId: 'onsite_general',
          status: 'waitlisted',
          appliedAt: this.eventSettings().currentTime,
          waitlistPosition: index + 1,
          lotteryStatus: 'waitlisted_after_lottery'
        };
        this.applications.update(apps => [...apps, newApp]);
      }
      this.addNotification(userId, 'lottery_result', '抽選結果: 落選', `現地一般枠の抽選で落選しました。キャンセル待ち${index + 1}位です。`, { relatedFrameId: 'onsite_general' });
    });

    this.updateWaitlist('onsite_general', preview.waitlist.map((userId, index) => ({
      userId,
      appliedAt: this.eventSettings().currentTime,
      position: index + 1,
      status: 'waiting' as const,
      frameId: 'onsite_general'
    })));

    this.updateFrame('onsite_general', {
      currentConfirmed: preview.winners.length,
      lotteryPublished: true,
      lotteryPreview: undefined
    });

    this.addOperationLog(this.currentUserId(), 'lottery_publish', '抽選結果を公開', ['onsite_general'], [...preview.winners, ...preview.waitlist]);
  }

  sendInvitation(userId: UserId, frameId: FrameType, expiresInMinutes: number = 60) {
    if (!this.isStaff()) throw new Error('運営のみ実行可能');
    if (frameId !== 'onsite_speaker_staff') throw new Error('登壇者・スタッフ枠のみ招待可能');

    const frame = this.getFrame(frameId);
    if (frame.currentConfirmed >= frame.capacity) throw new Error('確保枠に空きがありません');

    if (this.hasActiveApplication(userId)) throw new Error('ユーザーは既に有効な申込があります');

    const token = this.generateId('inv');
    const expiresAt = this.eventSettings().currentTime + expiresInMinutes * 60 * 1000;

    const invitation: Invitation = {
      id: this.generateId('inv'),
      userId,
      frameId,
      status: 'pending',
      invitedAt: this.eventSettings().currentTime,
      expiresAt,
      token,
      capacityReserved: true
    };
    this.invitations.update(invs => [...invs, invitation]);

    const app: Application = {
      id: this.generateId('app'),
      userId,
      frameId,
      status: 'invitation_pending',
      appliedAt: this.eventSettings().currentTime,
      invitationStatus: 'pending',
      invitationExpiresAt: expiresAt,
      invitationToken: token
    };
    this.applications.update(apps => [...apps, app]);

    this.updateFrame(frameId, { currentConfirmed: frame.currentConfirmed + 1 });

    this.addNotification(userId, 'invitation', '招待が届きました', `${frame.name}への招待です。期限までに承諾してください。`, {
      relatedApplicationId: app.id,
      relatedFrameId: frameId,
      expiresAt,
      actionRequired: true,
      actionType: 'accept_invitation',
      actionToken: token
    });

    this.addOperationLog(this.currentUserId(), 'invite', `${this.getUserName(userId)}を${frame.name}に招待`, [frameId], [userId]);
  }

  acceptInvitation(applicationId: string, token: string) {
    const userId = this.currentUserId();
    const app = this.applications().find(a => a.id === applicationId && a.invitationToken === token);
    if (!app || app.userId !== userId) throw new Error('無効な招待です');
    if (app.invitationStatus !== 'pending') throw new Error('この招待は無効です');
    if (app.invitationExpiresAt && this.eventSettings().currentTime >= app.invitationExpiresAt) {
      throw new Error('期限切れです');
    }

    const inv = this.invitations().find(i => i.id === app.id && i.token === token);
    if (inv) {
      this.invitations.update(invs => invs.map(i => i.id === inv.id ? { ...i, status: 'accepted', acceptedAt: this.eventSettings().currentTime } : i));
    }

    this.applications.update(apps => apps.map(a =>
      a.id === applicationId ? { ...a, status: 'confirmed', confirmedAt: this.eventSettings().currentTime, invitationStatus: 'accepted' } : a
    ));

    const notif = this.notifications().find(n => n.actionToken === token && n.userId === userId);
    if (notif) {
      this.notifications.update(notifs => notifs.map(n => n.id === notif.id ? { ...n, read: true, responded: true } : n));
    }

    this.addNotification(userId, 'confirmed', '招待を承諾', `${this.getFrame(app.frameId).name}に確定しました。`, { relatedApplicationId: app.id, relatedFrameId: app.frameId });
    this.addOperationLog(userId, 'invite_accept', `${this.getUserName(userId)}が${this.getFrame(app.frameId).name}の招待を承諾`, [app.frameId], [userId]);
  }

  declineInvitation(applicationId: string, token: string) {
    const userId = this.currentUserId();
    const app = this.applications().find(a => a.id === applicationId && a.invitationToken === token);
    if (!app || app.userId !== userId) throw new Error('無効な招待です');

    const frame = this.getFrame(app.frameId);
    const inv = this.invitations().find(i => i.id === app.id && i.token === token);
    if (inv) {
      this.invitations.update(invs => invs.map(i => i.id === inv.id ? { ...i, status: 'declined', capacityReserved: false } : i));
    }

    this.updateFrame(app.frameId, { currentConfirmed: frame.currentConfirmed - 1 });
    this.promoteFromWaitlist(app.frameId, 'system');

    this.applications.update(apps => apps.map(a =>
      a.id === applicationId ? { ...a, status: 'cancelled', cancelledAt: this.eventSettings().currentTime, invitationStatus: 'declined' } : a
    ));

    const notif = this.notifications().find(n => n.actionToken === token && n.userId === userId);
    if (notif) {
      this.notifications.update(notifs => notifs.map(n => n.id === notif.id ? { ...n, read: true, responded: true } : n));
    }

    this.addOperationLog(userId, 'invite_decline', `${this.getUserName(userId)}が${frame.name}の招待を辞退`, [app.frameId], [userId]);
  }

  moveSpeakerStaffToGeneral(count: number) {
    if (!this.isStaff()) throw new Error('運営のみ実行可能');
    const frame = this.getFrame('onsite_speaker_staff');
    if (frame.currentConfirmed < count) throw new Error('移せる確保枠がありません');

    this.updateFrame('onsite_speaker_staff', { currentConfirmed: frame.currentConfirmed - count });
    this.updateFrame('onsite_general', { capacity: this.getFrame('onsite_general').capacity + count });

    for (let i = 0; i < count; i++) {
      this.promoteFromWaitlist('onsite_general', this.currentUserId());
    }

    this.addOperationLog(this.currentUserId(), 'capacity_change', `登壇者・スタッフ枠から一般枠へ${count}席移管`, ['onsite_speaker_staff', 'onsite_general'], []);
  }

  changeCapacity(frameId: FrameType, newCapacity: number) {
    if (!this.isStaff()) throw new Error('運営のみ実行可能');
    const frame = this.getFrame(frameId);
    const oldCapacity = frame.capacity;
    const diff = newCapacity - oldCapacity;

    this.updateFrame(frameId, { capacity: newCapacity });

    if (diff < 0 && frame.currentConfirmed > newCapacity) {
      this.addOperationLog(this.currentUserId(), 'capacity_change', `${frame.name}の定員を${oldCapacity}から${newCapacity}に減員 (超過: ${frame.currentConfirmed - newCapacity})`, [frameId], []);
    } else {
      for (let i = 0; i < diff; i++) {
        this.promoteFromWaitlist(frameId, this.currentUserId());
      }
      this.addOperationLog(this.currentUserId(), 'capacity_change', `${frame.name}の定員を${oldCapacity}から${newCapacity}に変更`, [frameId], []);
    }
  }

  applyHandsOn(handsOnFrameId: 'hands_on_x' | 'hands_on_y') {
    const userId = this.currentUserId();
    const onsiteApp = this.getActiveApplication(userId, 'onsite_general');
    if (!onsiteApp || onsiteApp.status !== 'confirmed') throw new Error('現地一般枠の確定者のみ申込可能');

    const otherHandsOn = handsOnFrameId === 'hands_on_x' ? 'hands_on_y' : 'hands_on_x';
    const otherApp = this.getActiveApplication(userId, otherHandsOn);
    if (otherApp && ['confirmed', 'waitlisted', 'promotion_pending'].includes(otherApp.status)) {
      throw new Error('もう片方のハンズオンで申込中です');
    }

    const frame = this.getFrame(handsOnFrameId);
    if (frame.currentConfirmed < frame.capacity) {
      const app: Application = {
        id: this.generateId('app'),
        userId,
        frameId: handsOnFrameId,
        status: 'confirmed',
        appliedAt: this.eventSettings().currentTime,
        confirmedAt: this.eventSettings().currentTime
      };
      this.applications.update(apps => [...apps, app]);
      this.handsOnApplications.update(apps => [...apps, {
        id: this.generateId('hands'),
        userId,
        handsOnFrameId,
        status: 'confirmed',
        appliedAt: this.eventSettings().currentTime,
        confirmedAt: this.eventSettings().currentTime
      }]);
      this.updateFrame(handsOnFrameId, { currentConfirmed: frame.currentConfirmed + 1 });
      this.addNotification(userId, 'confirmed', 'ハンズオン申込確定', `${frame.name}に確定しました。`, { relatedApplicationId: app.id, relatedFrameId: handsOnFrameId });
    } else {
      const position = frame.waitlist.length + 1;
      this.updateWaitlist(handsOnFrameId, [...frame.waitlist, {
        userId,
        appliedAt: this.eventSettings().currentTime,
        position,
        status: 'waiting',
        frameId: handsOnFrameId
      }]);
      const app: Application = {
        id: this.generateId('app'),
        userId,
        frameId: handsOnFrameId,
        status: 'waitlisted',
        appliedAt: this.eventSettings().currentTime,
        waitlistPosition: position
      };
      this.applications.update(apps => [...apps, app]);
      this.handsOnApplications.update(apps => [...apps, {
        id: this.generateId('hands'),
        userId,
        handsOnFrameId,
        status: 'waitlisted',
        appliedAt: this.eventSettings().currentTime,
        waitlistPosition: position
      }]);
      this.addNotification(userId, 'confirmed', 'ハンズオンキャンセル待ち', `${frame.name}は満席です。キャンセル待ち${position}位で登録しました。`, { relatedApplicationId: app.id, relatedFrameId: handsOnFrameId });
    }
    this.addOperationLog(userId, 'apply', `${this.getUserName(userId)}が${frame.name}に申込`, [handsOnFrameId], [userId]);
  }

  cancelHandsOn(handsOnFrameId: 'hands_on_x' | 'hands_on_y') {
    const userId = this.currentUserId();
    const app = this.getActiveApplication(userId, handsOnFrameId);
    if (!app) throw new Error('申込が見つかりません');

    const frame = this.getFrame(handsOnFrameId);
    if (app.status === 'confirmed') {
      this.updateFrame(handsOnFrameId, { currentConfirmed: frame.currentConfirmed - 1 });
      this.promoteFromWaitlist(handsOnFrameId, userId);
    } else if (app.status === 'waitlisted' || app.status === 'promotion_pending') {
      this.updateWaitlist(handsOnFrameId, frame.waitlist.filter(w => w.userId !== userId || w.promotionToken !== app.promotionToken));
    }

    this.applications.update(apps => apps.map(a => a.id === app.id ? { ...a, status: 'cancelled', cancelledAt: this.eventSettings().currentTime } : a));
    this.handsOnApplications.update(apps => apps.map(a => a.userId === userId && a.handsOnFrameId === handsOnFrameId ? { ...a, status: 'cancelled', cancelledAt: this.eventSettings().currentTime } : a));

    this.addOperationLog(userId, 'cancel', `${this.getUserName(userId)}が${frame.name}をキャンセル`, [handsOnFrameId], [userId]);
  }

  cancelHandsOnByStaff(handsOnFrameId: 'hands_on_x' | 'hands_on_y') {
    if (!this.isStaff()) throw new Error('運営のみ実行可能');
    const frame = this.getFrame(handsOnFrameId);

    const confirmedApps = this.applications().filter(a => a.frameId === handsOnFrameId && a.status === 'confirmed');
    confirmedApps.forEach(app => {
      this.applications.update(apps => apps.map(a => a.id === app.id ? { ...a, status: 'cancelled', cancelledAt: this.eventSettings().currentTime } : a));
      this.addNotification(app.userId, 'hands_on_cancelled', 'ハンズオン中止', `${frame.name}が中止になりました。`, { relatedFrameId: handsOnFrameId });
    });

    const waitlistedApps = this.applications().filter(a => a.frameId === handsOnFrameId && (a.status === 'waitlisted' || a.status === 'promotion_pending'));
    waitlistedApps.forEach(app => {
      this.applications.update(apps => apps.map(a => a.id === app.id ? { ...a, status: 'cancelled', cancelledAt: this.eventSettings().currentTime } : a));
      this.addNotification(app.userId, 'hands_on_cancelled', 'ハンズオン中止', `${frame.name}が中止になりました。`, { relatedFrameId: handsOnFrameId });
    });

    this.updateFrame(handsOnFrameId, { currentConfirmed: 0, capacity: 0 });
    this.updateWaitlist(handsOnFrameId, []);

    this.addOperationLog(this.currentUserId(), 'cancellation', `${frame.name}を中止`, [handsOnFrameId], []);
  }

  createVenueChangeNotice(title: string, content: string, targetUserIds: UserId[]) {
    if (!this.isStaff()) throw new Error('運営のみ実行可能');
    const notice: VenueChangeNotice = {
      id: this.generateId('venue'),
      draft: true,
      title,
      content,
      targetUserIds,
      affectedApplications: this.getAffectedApplicationsForVenueChange(targetUserIds)
    };
    this.venueChangeNotices.update(notices => [...notices, notice]);
    return notice;
  }

  private getAffectedApplicationsForVenueChange(targetUserIds: UserId[]): string[] {
    return this.applications()
      .filter(a => targetUserIds.includes(a.userId) && a.frameId === 'onsite_general' && ['confirmed', 'waitlisted', 'promotion_pending', 'invitation_pending', 'invitation_accepted'].includes(a.status))
      .map(a => a.id);
  }

  previewVenueChange(noticeId: string) {
    if (!this.isStaff()) throw new Error('運営のみ実行可能');
    const notice = this.venueChangeNotices().find(n => n.id === noticeId);
    if (!notice) throw new Error('お知らせが見つかりません');

    const currentAffected = this.getAffectedApplicationsForVenueChange(notice.targetUserIds);
    if (JSON.stringify(currentAffected.sort()) !== JSON.stringify(notice.affectedApplications.sort())) {
      notice.affectedApplications = currentAffected;
      this.venueChangeNotices.update(notices => notices.map(n => n.id === noticeId ? notice : n));
      throw new Error('対象者が変更されました。再確認してください。');
    }

    notice.previewGeneratedAt = this.eventSettings().currentTime;
    this.venueChangeNotices.update(notices => notices.map(n => n.id === noticeId ? notice : n));
    return notice;
  }

  publishVenueChange(noticeId: string) {
    if (!this.isStaff()) throw new Error('運営のみ実行可能');
    const notice = this.venueChangeNotices().find(n => n.id === noticeId);
    if (!notice) throw new Error('お知らせが見つかりません');
    if (notice.publishedAt) throw new Error('既に公開済みです');

    notice.draft = false;
    notice.publishedAt = this.eventSettings().currentTime;
    notice.publishedBy = this.currentUserId();
    this.venueChangeNotices.update(notices => notices.map(n => n.id === noticeId ? notice : n));

    notice.targetUserIds.forEach(userId => {
      this.addNotification(userId, 'venue_change', '会場変更のお知らせ', notice.content, { relatedFrameId: 'onsite_general' });
    });

    this.addOperationLog(this.currentUserId(), 'venue_change_publish', `会場変更お知らせを公開: ${notice.title}`, ['onsite_general'], notice.targetUserIds);
  }

  cancelOnsiteEvent() {
    if (!this.isStaff()) throw new Error('運営のみ実行可能');
    if (this.eventSettings().currentTime >= this.eventSettings().checkInStartAt) throw new Error('受付開始後は実行できません');

    const affectedUsers: UserId[] = [];
    const onsiteApps = this.applications().filter(a => a.frameId === 'onsite_general' && ['confirmed', 'waitlisted', 'promotion_pending', 'invitation_pending', 'invitation_accepted'].includes(a.status));
    onsiteApps.forEach(app => {
      affectedUsers.push(app.userId);
      this.applications.update(apps => apps.map(a => a.id === app.id ? { ...a, status: 'cancelled', cancelledAt: this.eventSettings().currentTime } : a));
      this.addNotification(app.userId, 'cancellation', '現地開催中止', '現地開催が中止になりました。オンライン枠への申込は募集締切前まで可能です。', { relatedFrameId: 'onsite_general' });
    });

    const handsOnFrames: FrameType[] = ['hands_on_x', 'hands_on_y'];
    handsOnFrames.forEach(frameId => {
      const handsOnApps = this.applications().filter(a => a.frameId === frameId && ['confirmed', 'waitlisted', 'promotion_pending'].includes(a.status));
      handsOnApps.forEach(app => {
        if (!affectedUsers.includes(app.userId)) affectedUsers.push(app.userId);
        this.applications.update(apps => apps.map(a => a.id === app.id ? { ...a, status: 'cancelled', cancelledAt: this.eventSettings().currentTime } : a));
        this.addNotification(app.userId, 'cancellation', 'ハンズオン中止', '現地開催中止に伴いハンズオンも中止になりました。', { relatedFrameId: frameId });
      });
      this.updateFrame(frameId, { currentConfirmed: 0, capacity: 0 });
      this.updateWaitlist(frameId, []);
    });

    const invitations = this.invitations().filter(i => i.frameId === 'onsite_speaker_staff' && i.status === 'pending');
    invitations.forEach(inv => {
      if (!affectedUsers.includes(inv.userId)) affectedUsers.push(inv.userId);
      this.invitations.update(invs => invs.map(i => i.id === inv.id ? { ...i, status: 'expired', capacityReserved: false } : i));
      const app = this.applications().find(a => a.userId === inv.userId && a.frameId === 'onsite_speaker_staff');
      if (app) {
        this.applications.update(apps => apps.map(a => a.id === app.id ? { ...a, status: 'cancelled', cancelledAt: this.eventSettings().currentTime } : a));
      }
      this.addNotification(inv.userId, 'cancellation', '招待取り消し', '現地開催中止に伴い招待が取り消されました。', { relatedFrameId: 'onsite_speaker_staff' });
    });

    this.eventSettings.update(s => ({ ...s, onsiteCancelled: true, onsiteCancelledAt: this.eventSettings().currentTime, onsiteCancelledBy: this.currentUserId() }));

    this.addOperationLog(this.currentUserId(), 'cancel_onsite', '現地開催を中止', ['onsite_general', 'hands_on_x', 'hands_on_y', 'onsite_speaker_staff'], affectedUsers);
  }

  checkIn(applicationNumber: string) {
    if (!this.isStaff()) throw new Error('運営のみ実行可能');
    if (!this.checkInActive()) throw new Error('受付開始前です');

    const app = this.applications().find(a => a.id === applicationNumber);
    if (!app) throw new Error('申込が見つかりません');
    if (app.frameId !== 'onsite_general' && app.frameId !== 'onsite_speaker_staff' && app.frameId !== 'day_of_onsite') {
      throw new Error('現地申込のみ受付可能です');
    }
    if (app.status !== 'confirmed') throw new Error('確定者のみ受付可能です');
    if (app.checkInStatus === 'checked_in') throw new Error('既に受付済みです');

    this.applications.update(apps => apps.map(a => a.id === applicationNumber ? { ...a, checkInStatus: 'checked_in', checkedInAt: this.eventSettings().currentTime, checkedInBy: this.currentUserId() } : a));
    this.addOperationLog(this.currentUserId(), 'check_in', `${this.getUserName(app.userId)}を受付 (${applicationNumber})`, [app.frameId], [app.userId]);
  }

  checkInByName(name: string) {
    if (!this.isStaff()) throw new Error('運営のみ実行可能');
    const candidates = this.applications().filter(a =>
      (a.frameId === 'onsite_general' || a.frameId === 'onsite_speaker_staff' || a.frameId === 'day_of_onsite') &&
      a.status === 'confirmed' &&
      a.checkInStatus !== 'checked_in' &&
      this.getUserName(a.userId) === name
    );

    if (candidates.length === 0) throw new Error('該当する未受付の確定者がいません');
    if (candidates.length > 1) throw new Error('同姓同名です。申込番号で指定してください');

    this.checkIn(candidates[0].id);
  }

  cancelCheckIn(applicationNumber: string, reason: string) {
    if (!this.isStaff()) throw new Error('運営のみ実行可能');
    const app = this.applications().find(a => a.id === applicationNumber);
    if (!app) throw new Error('申込が見つかりません');
    if (app.checkInStatus !== 'checked_in') throw new Error('受付済みではありません');

    this.applications.update(apps => apps.map(a => a.id === applicationNumber ? { ...a, checkInStatus: 'not_checked_in', checkedInAt: undefined, checkedInBy: undefined } : a));
    this.addOperationLog(this.currentUserId(), 'check_in_cancel', `${this.getUserName(app.userId)}の受付を取り消し (理由: ${reason})`, [app.frameId], [app.userId]);
  }

  previewBulkCheckIn(applicationNumbers: string[]): BulkCheckInPreviewItem[] {
    if (!this.isStaff()) throw new Error('運営のみ実行可能');

    const seen = new Set<string>();
    return applicationNumbers.map((num, index) => {
      const trimmed = num.trim();
      if (seen.has(trimmed)) {
        seen.add(trimmed);
        return {
          lineNumber: index + 1,
          applicationNumber: trimmed,
          name: '',
          status: 'duplicate_in_input' as const,
          reason: '入力内で重複'
        };
      }
      seen.add(trimmed);

      const app = this.applications().find(a => a.id === trimmed);
      if (!app) {
        return {
          lineNumber: index + 1,
          applicationNumber: trimmed,
          name: '',
          status: 'unknown' as const,
          reason: '申込が見つかりません'
        };
      }

      if (app.frameId !== 'onsite_general' && app.frameId !== 'onsite_speaker_staff' && app.frameId !== 'day_of_onsite') {
        return {
          lineNumber: index + 1,
          applicationNumber: trimmed,
          name: this.getUserName(app.userId),
          status: 'not_eligible' as const,
          reason: '現地申込ではありません',
          userId: app.userId
        };
      }

      if (app.status !== 'confirmed') {
        return {
          lineNumber: index + 1,
          applicationNumber: trimmed,
          name: this.getUserName(app.userId),
          status: 'not_eligible' as const,
          reason: '確定者ではありません',
          userId: app.userId
        };
      }

      if (app.checkInStatus === 'checked_in') {
        return {
          lineNumber: index + 1,
          applicationNumber: trimmed,
          name: this.getUserName(app.userId),
          status: 'already_checked_in' as const,
          reason: '既に受付済み',
          userId: app.userId
        };
      }

      return {
        lineNumber: index + 1,
        applicationNumber: trimmed,
        name: this.getUserName(app.userId),
        status: 'check_in_ok' as const,
        reason: '受付可能',
        userId: app.userId
      };
    });
  }

  executeBulkCheckIn(applicationNumbers: string[]): BulkCheckInResult[] {
    if (!this.isStaff()) throw new Error('運営のみ実行可能');
    if (!this.checkInActive()) throw new Error('受付開始前です');

    const preview = this.previewBulkCheckIn(applicationNumbers);
    const results: BulkCheckInResult[] = [];

    preview.forEach(item => {
      if (item.status === 'check_in_ok') {
        const app = this.applications().find(a => a.id === item.applicationNumber);
        if (app && app.status === 'confirmed' && app.checkInStatus !== 'checked_in') {
          this.applications.update(apps => apps.map(a => a.id === item.applicationNumber ? { ...a, checkInStatus: 'checked_in', checkedInAt: this.eventSettings().currentTime, checkedInBy: this.currentUserId() } : a));
          results.push({ lineNumber: item.lineNumber, applicationNumber: item.applicationNumber, name: item.name, success: true, reason: '受付完了' });
        } else {
          results.push({ lineNumber: item.lineNumber, applicationNumber: item.applicationNumber, name: item.name, success: false, reason: '状態が変わったため受付できません' });
        }
      } else {
        results.push({ lineNumber: item.lineNumber, applicationNumber: item.applicationNumber, name: item.name, success: false, reason: item.reason });
      }
    });

    this.addOperationLog(this.currentUserId(), 'bulk_check_in', `一括受付を実行 (${results.filter(r => r.success).length}件成功)`, ['onsite_general', 'onsite_speaker_staff', 'day_of_onsite'], []);
    return results;
  }

  exportCheckInCsv(): string {
    if (!this.isStaff()) throw new Error('運営のみ実行可能');
    const onsiteApps = this.applications().filter(a =>
      (a.frameId === 'onsite_general' || a.frameId === 'onsite_speaker_staff' || a.frameId === 'day_of_onsite') &&
      a.status === 'confirmed'
    );

    const headers = ['申込番号', '名前', '受付状態'];
    const rows = onsiteApps.map(app => [
      app.id,
      this.getUserName(app.userId),
      app.checkInStatus === 'checked_in' ? '受付済み' : '未受付'
    ]);

    return [headers, ...rows].map(row => row.join(',')).join('\n');
  }

  markNoShow(applicationNumber: string, reason: string) {
    if (!this.isStaff()) throw new Error('運営のみ実行可能');
    if (!this.dayOfOnsiteReleaseActive()) throw new Error('当日枠開放可能時刻前です');

    const app = this.applications().find(a => a.id === applicationNumber);
    if (!app) throw new Error('申込が見つかりません');
    if (app.frameId !== 'onsite_general') throw new Error('現地一般枠のみ対象です');
    if (app.status !== 'confirmed') throw new Error('確定者のみ対象です');
    if (app.checkInStatus === 'checked_in') throw new Error('受付済みは対象外です');

    const speakerStaffApps = this.applications().filter(a => a.frameId === 'onsite_speaker_staff' && a.userId === app.userId && a.status === 'confirmed');
    if (speakerStaffApps.length > 0) throw new Error('登壇者・スタッフは対象外です');

    if (app.noShowMarkedAt) throw new Error('既に欠席扱いです');

    this.applications.update(apps => apps.map(a => a.id === applicationNumber ? { ...a, noShowMarkedAt: this.eventSettings().currentTime, noShowMarkedBy: this.currentUserId(), status: 'no_show' } : a));

    const frame = this.getFrame('onsite_general');
    this.updateFrame('onsite_general', { currentConfirmed: frame.currentConfirmed - 1 });

    this.updateFrame('day_of_onsite', { capacity: this.getFrame('day_of_onsite').capacity + 1 });

    this.addNotification(app.userId, 'no_show', '欠席扱い', `当日未受付のため欠席扱いとなりました。理由: ${reason}`, { relatedFrameId: 'onsite_general' });
    this.addOperationLog(this.currentUserId(), 'mark_no_show', `${this.getUserName(app.userId)}を欠席扱い (理由: ${reason})`, ['onsite_general', 'day_of_onsite'], [app.userId]);
  }

  assignDayOfOnsite(userId: UserId) {
    if (!this.isStaff()) throw new Error('運営のみ実行可能');
    if (!this.dayOfOnsiteReleaseActive()) throw new Error('当日枠開放可能時刻前です');

    const frame = this.getFrame('day_of_onsite');
    if (frame.currentConfirmed >= frame.capacity) throw new Error('当日受付枠に空きがありません');

    if (this.hasActiveApplication(userId)) throw new Error('既に有効な申込があります');

    const app: Application = {
      id: this.generateId('app'),
      userId,
      frameId: 'day_of_onsite',
      status: 'confirmed',
      appliedAt: this.eventSettings().currentTime,
      confirmedAt: this.eventSettings().currentTime,
      checkInStatus: 'checked_in',
      checkedInAt: this.eventSettings().currentTime,
      checkedInBy: this.currentUserId()
    };
    this.applications.update(apps => [...apps, app]);
    this.updateFrame('day_of_onsite', { currentConfirmed: frame.currentConfirmed + 1 });
    this.addOperationLog(this.currentUserId(), 'day_of_onsite_assign', `${this.getUserName(userId)}を当日受付枠で確定・受付`, ['day_of_onsite'], [userId]);
  }

  markNotificationRead(notificationId: string) {
    const userId = this.currentUserId();
    this.notifications.update(notifs => notifs.map(n =>
      n.id === notificationId && n.userId === userId ? { ...n, read: true } : n
    ));
  }

  resetDemo() {
    this.users.set([]);
    this.frames.set({} as Record<FrameType, Frame>);
    this.applications.set([]);
    this.handsOnApplications.set([]);
    this.invitations.set([]);
    this.notifications.set([]);
    this.operationLogs.set([]);
    this.venueChangeNotices.set([]);
    this.lotteryPreviews.set([]);
    this.currentUserId.set('A');
    this.initializeDemoData();
    this.addOperationLog('system', 'reset_demo', 'デモデータを初期状態にリセット', [], []);
  }

  saveState() {
    const state: PersistedState = {
      eventSettings: this.eventSettings(),
      frames: this.frames(),
      applications: this.applications(),
      handsOnApplications: this.handsOnApplications(),
      invitations: this.invitations(),
      notifications: this.notifications(),
      operationLogs: this.operationLogs(),
      venueChangeNotices: this.venueChangeNotices(),
      currentUserId: this.currentUserId(),
      lotteryPreviews: this.lotteryPreviews()
    };
    try {
      localStorage.setItem(this.STORAGE_KEY, JSON.stringify(state));
    } catch (e) {
      console.warn('Failed to save state:', e);
    }
  }

  loadState() {
    try {
      const saved = localStorage.getItem(this.STORAGE_KEY);
      if (saved) {
        const state: PersistedState = JSON.parse(saved);
        this.eventSettings.set(state.eventSettings);
        this.frames.set(state.frames);
        this.applications.set(state.applications);
        this.handsOnApplications.set(state.handsOnApplications);
        this.invitations.set(state.invitations);
        this.notifications.set(state.notifications);
        this.operationLogs.set(state.operationLogs);
        this.venueChangeNotices.set(state.venueChangeNotices);
        this.currentUserId.set(state.currentUserId);
        this.lotteryPreviews.set(state.lotteryPreviews || []);
      }
    } catch (e) {
      console.warn('Failed to load state:', e);
    }
  }

  saveDemoState() {
    try {
      const state: PersistedState = {
        eventSettings: this.eventSettings(),
        frames: this.frames(),
        applications: this.applications(),
        handsOnApplications: this.handsOnApplications(),
        invitations: this.invitations(),
        notifications: this.notifications(),
        operationLogs: this.operationLogs(),
        venueChangeNotices: this.venueChangeNotices(),
        currentUserId: this.currentUserId(),
        lotteryPreviews: this.lotteryPreviews()
      };
      localStorage.setItem(this.DEMO_STORAGE_KEY, JSON.stringify(state));
    } catch (e) {
      console.warn('Failed to save demo state:', e);
    }
  }

  loadDemoState() {
    try {
      const saved = localStorage.getItem(this.DEMO_STORAGE_KEY);
      if (saved) {
        const state: PersistedState = JSON.parse(saved);
        this.eventSettings.set(state.eventSettings);
        this.frames.set(state.frames);
        this.applications.set(state.applications);
        this.handsOnApplications.set(state.handsOnApplications);
        this.invitations.set(state.invitations);
        this.notifications.set(state.notifications);
        this.operationLogs.set(state.operationLogs);
        this.venueChangeNotices.set(state.venueChangeNotices);
        this.currentUserId.set(state.currentUserId);
        this.lotteryPreviews.set(state.lotteryPreviews || []);
      }
    } catch (e) {
      console.warn('Failed to load demo state:', e);
    }
  }

  getUserApplications(userId: UserId): Application[] {
    return this.applications().filter(a => a.userId === userId);
  }

  getUserNotifications(userId: UserId): Notification[] {
    return this.notifications().filter(n => n.userId === userId);
  }

  getUnreadNotificationCount(userId: UserId): number {
    return this.notifications().filter(n => n.userId === userId && !n.read).length;
  }
}