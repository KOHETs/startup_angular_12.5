import { Injectable, computed, effect, signal } from '@angular/core';
import { createInitialState, createLotteryDemoState, PARTICIPANTS, TRACK_LABELS } from './initial-data';
import {
  AbsencePreview,
  AffectedState,
  AppNotification,
  Application,
  ApplicationScope,
  BulkCheckinRow,
  DrawPreview,
  EventSettings,
  EventTrackId,
  HandsOnTrackId,
  HistoryEntry,
  MeetupState,
  NotificationKind,
  Offer,
  OperationResult,
  Participant,
  PublishedDraw,
  PublishedVenueChange,
  TrackId,
  VenuePreview,
} from './meetup.models';

const STORAGE_KEY = 'angular-meetup-hub-state-v1';
const ACTIVE_EVENT_STATUSES = new Set(['confirmed', 'waiting', 'reserved', 'lottery']);
const ACTIVE_APPLICATION_STATUSES = new Set(['confirmed', 'waiting', 'reserved', 'lottery']);

@Injectable({ providedIn: 'root' })
export class MeetupStore {
  private readonly stateSignal = signal<MeetupState>(this.restoreState());
  readonly state = this.stateSignal.asReadonly();
  readonly currentActorId = signal('staff-1');
  readonly resetVersion = signal(0);
  readonly currentActor = computed(() => this.participantById(this.currentActorId()));

  constructor() {
    effect(() => {
      const state = this.stateSignal();
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
      }
    });

    if (typeof window !== 'undefined') {
      window.addEventListener('storage', (event) => {
        if (event.key !== STORAGE_KEY || !event.newValue) {
          return;
        }
        try {
          const incoming = JSON.parse(event.newValue) as MeetupState;
          if (incoming.revision > this.stateSignal().revision) {
            this.stateSignal.set(incoming);
          }
        } catch {
          return;
        }
      });
    }
  }

  resetDemo(): void {
    const next = createInitialState();
    next.revision = Math.max(this.stateSignal().revision + 1, Date.now() * 1000 + Math.floor(Math.random() * 1000));
    this.stateSignal.set(next);
    this.resetVersion.update((version) => version + 1);
  }

  loadLotteryDemo(): void {
    const next = createLotteryDemoState();
    next.revision = Math.max(this.stateSignal().revision + 1, Date.now() * 1000 + Math.floor(Math.random() * 1000));
    this.stateSignal.set(next);
    this.resetVersion.update((version) => version + 1);
  }

  setActor(actorId: string): void {
    if (PARTICIPANTS.some((participant) => participant.id === actorId)) {
      this.currentActorId.set(actorId);
    }
  }

  participantById(id: string): Participant | undefined {
    return PARTICIPANTS.find((participant) => participant.id === id);
  }

  participants(): Participant[] {
    return PARTICIPANTS;
  }

  trackLabel(trackId: TrackId): string {
    return TRACK_LABELS[trackId];
  }

  formatTime(minutes: number): string {
    const normalized = ((minutes % 1440) + 1440) % 1440;
    const hour = Math.floor(normalized / 60);
    const minute = normalized % 60;
    return `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
  }

  phase(): string {
    const state = this.stateSignal();
    if (state.now < state.settings.recruitmentStart) {
      return '募集前';
    }
    if (state.now < state.settings.recruitmentDeadline) {
      return '募集中';
    }
    if (state.now < state.settings.checkInStart) {
      return '募集締切・受付待ち';
    }
    if (state.now < state.settings.sameDayOpenAt) {
      return '当日受付中';
    }
    return '当日受付枠・開放中';
  }

  actorName(actorId: string): string {
    return actorId === 'system' ? '自動処理' : (this.participantById(actorId)?.name ?? actorId);
  }

  occupancy(trackId: TrackId, state = this.stateSignal()): number {
    return state.applications.filter(
      (application) =>
        application.trackId === trackId &&
        (application.status === 'confirmed' || application.status === 'reserved'),
    ).length;
  }

  overflow(trackId: TrackId, state = this.stateSignal()): number {
    return Math.max(0, this.occupancy(trackId, state) - state.tracks[trackId].capacity);
  }

  activeEventApplication(participantId: string, state = this.stateSignal()): Application | undefined {
    return state.applications.find(
      (application) =>
        application.scope === 'event' &&
        application.participantId === participantId &&
        ACTIVE_EVENT_STATUSES.has(application.status),
    );
  }

  activeHandsOnApplication(
    participantId: string,
    trackId: HandsOnTrackId,
    state = this.stateSignal(),
  ): Application | undefined {
    return state.applications.find(
      (application) =>
        application.scope === 'hands-on' &&
        application.participantId === participantId &&
        application.trackId === trackId &&
        ACTIVE_APPLICATION_STATUSES.has(application.status),
    );
  }

  advanceClock(minutes: number): OperationResult {
    const denied = this.organizerOnly();
    if (denied) {
      return denied;
    }
    if (!Number.isFinite(minutes) || minutes <= 0) {
      return { ok: false, message: '進める時間は1分以上で指定してください。' };
    }
    const state = structuredClone(this.stateSignal());
    const target = state.now + Math.floor(minutes);
    let guard = 0;

    while (guard++ < 1000) {
      const nextExpiryValue = state.offers
        .filter((offer) => offer.status === 'active' && offer.expiresAt <= target)
        .sort((left, right) => left.expiresAt - right.expiresAt)[0]?.expiresAt;
      const nextExpiry =
        nextExpiryValue === undefined ? undefined : Math.max(state.now, nextExpiryValue);
      const deadline = state.settings.recruitmentDeadline;
      const nextDeadline = deadline > state.now && deadline <= target ? deadline : undefined;
      const nextTime = [nextExpiry, nextDeadline]
        .filter((value): value is number => value !== undefined)
        .sort((left, right) => left - right)[0];

      if (nextTime === undefined) {
        break;
      }

      state.now = nextTime;
      if (nextTime >= deadline) {
        this.closeRecruitment(state, nextTime);
      } else {
        this.expireDueOffers(state, nextTime);
      }
    }

    state.now = target;
    if (target >= state.settings.recruitmentDeadline) {
      this.closeRecruitment(state, target);
    }
    this.commit(state);
    return { ok: true, message: `${this.formatTime(target)} に進みました。` };
  }

  updateSettings(patch: Partial<EventSettings>): OperationResult {
    const denied = this.organizerOnly();
    if (denied) {
      return denied;
    }
    const state = structuredClone(this.stateSignal());
    const next = { ...state.settings, ...patch };
    if (
      !Number.isFinite(next.recruitmentStart) ||
      !Number.isFinite(next.recruitmentDeadline) ||
      !Number.isFinite(next.checkInStart) ||
      !Number.isFinite(next.sameDayOpenAt) ||
      next.recruitmentStart < 0 ||
      next.recruitmentDeadline > 1439 ||
      next.checkInStart > 1439 ||
      next.sameDayOpenAt > 1439 ||
      next.recruitmentStart >= next.recruitmentDeadline ||
      next.recruitmentDeadline > next.checkInStart ||
      next.checkInStart > next.sameDayOpenAt
    ) {
      return { ok: false, message: '募集締切・受付開始・当日枠開放時刻の順で設定してください。' };
    }
    state.settings = next;
    for (const offer of state.offers) {
      if (offer.status === 'active') {
        offer.expiresAt = Math.min(offer.expiresAt, next.recruitmentDeadline);
      }
    }
    if (state.now >= next.recruitmentDeadline) {
      this.closeRecruitment(state, state.now);
    }
    this.addHistory(state, this.currentActorId(), '設定変更', '募集・受付の時刻設定を変更した', {
      trackIds: [],
      applicationIds: [],
      offerIds: [],
      participantIds: [],
    });
    this.commit(state);
    return { ok: true, message: '時刻設定を保存しました。' };
  }

  applyEvent(participantId: string, trackId: EventTrackId): OperationResult {
    const state = structuredClone(this.stateSignal());
    const now = state.now;
    const actor = this.participantById(this.currentActorId());
    if (actor?.role === 'participant' && actor.id !== participantId) {
      return { ok: false, message: '参加者は自分の申込だけを作成できます。' };
    }
    if (now < state.settings.recruitmentStart || now >= state.settings.recruitmentDeadline) {
      return { ok: false, message: '募集開始前・募集締切後の新規申込はできません。' };
    }
    if (state.tracks[trackId].cancelled) {
      return { ok: false, message: 'この枠は新規申込を受け付けていません。' };
    }
    if (this.activeEventApplication(participantId, state)) {
      return { ok: false, message: 'この参加者はイベント本体に有効な申込をすでに持っています。' };
    }

    const lotteryRoute = trackId === 'local-general' && state.localAllocation === 'lottery';
    const unpublishedLottery = lotteryRoute && !state.publishedDraw;
    const publishedLotteryWait = lotteryRoute && !!state.publishedDraw;
    const capacityAvailable = this.occupancy(trackId, state) < state.tracks[trackId].capacity;
    const status = unpublishedLottery ? 'lottery' : publishedLotteryWait ? 'waiting' : capacityAvailable ? 'confirmed' : 'waiting';
    const application = this.createApplication(state, {
      participantId,
      scope: 'event',
      trackId,
      status,
      source: lotteryRoute ? 'lottery' : 'first-come',
    });
    if (publishedLotteryWait) {
      application.requeued = true;
    }

    const affected = this.emptyAffected();
    if (publishedLotteryWait) {
      this.promoteWaiters(state, trackId, 'event', affected);
    }
    if (status === 'confirmed') {
      this.notify(
        state,
        participantId,
        'confirmed',
        `${TRACK_LABELS[trackId]}の確定`,
        `${TRACK_LABELS[trackId]}への申込が確定しました。申込番号 ${application.code}。`,
        application,
      );
    }

    affected.trackIds.push(trackId);
    affected.applicationIds.push(application.id);
    affected.participantIds.push(participantId);
    this.addHistory(state, participantId, '新規申込', `${this.actorName(participantId)}が${TRACK_LABELS[trackId]}へ申込した`, affected);
    this.commit(state);
    return {
      ok: true,
      message: status === 'confirmed' ? '申込が確定しました。' : status === 'lottery' ? '抽選応募を受け付けました。' : publishedLotteryWait ? '公開済み抽選の後に申し込んだため待ちになりました。' : '満席のため待ちになりました。',
      data: application,
    };
  }

  applyHandsOn(participantId: string, trackId: HandsOnTrackId): OperationResult {
    const state = structuredClone(this.stateSignal());
    const actor = this.participantById(this.currentActorId());
    if (actor?.role === 'participant' && actor.id !== participantId) {
      return { ok: false, message: '参加者は自分の申込だけを作成できます。' };
    }
    if (state.now < state.settings.recruitmentStart || state.now >= state.settings.recruitmentDeadline) {
      return { ok: false, message: '募集締切までのみハンズオンへ申し込めます。' };
    }
    if (state.tracks[trackId].cancelled) {
      return { ok: false, message: 'このハンズオンは受付を終了しています。' };
    }
    const localApplication = state.applications.find(
      (application) =>
        application.participantId === participantId &&
        application.scope === 'event' &&
        application.trackId !== 'online' &&
        application.trackId !== 'same-day' &&
        application.status === 'confirmed',
    );
    if (!localApplication) {
      return { ok: false, message: '現地確定者だけがハンズオンへ申し込めます。' };
    }
    if (this.activeHandsOnApplication(participantId, trackId, state)) {
      return { ok: false, message: 'このハンズオンにはすでに申込があります。' };
    }
    const otherConfirmed = state.applications.some(
      (application) =>
        application.scope === 'hands-on' &&
        application.participantId === participantId &&
        application.trackId !== trackId &&
        application.status === 'confirmed',
    );
    const capacityAvailable = this.occupancy(trackId, state) < state.tracks[trackId].capacity;
    const status = capacityAvailable && !otherConfirmed ? 'confirmed' : 'waiting';
    const application = this.createApplication(state, {
      participantId,
      scope: 'hands-on',
      trackId,
      status,
      source: 'hands-on',
    });
    if (status === 'confirmed') {
      this.notify(
        state,
        participantId,
        'confirmed',
        `${TRACK_LABELS[trackId]}の確定`,
        `${TRACK_LABELS[trackId]}への申込が確定しました。申込番号 ${application.code}。`,
        application,
      );
    }
    this.addHistory(state, participantId, 'ハンズオン申込', `${this.actorName(participantId)}が${TRACK_LABELS[trackId]}へ申込した`, {
      trackIds: [trackId],
      applicationIds: [application.id],
      offerIds: [],
      participantIds: [participantId],
    });
    this.commit(state);
    return { ok: true, message: status === 'confirmed' ? 'ハンズオンが確定しました。' : 'ハンズオンは待ちになりました。', data: application };
  }

  cancelApplication(applicationId: string, reason = '参加者によるキャンセル'): OperationResult {
    const state = structuredClone(this.stateSignal());
    const application = state.applications.find((item) => item.id === applicationId);
    if (!application) {
      return { ok: false, message: '対象の申込が見つかりません。' };
    }
    if (application.status === 'cancelled' || application.status === 'absent') {
      return { ok: false, message: 'この申込はすでに終了しています。' };
    }
    const actorId = this.currentActorId();
    const actor = this.participantById(actorId);
    if (actor?.role === 'participant' && application.participantId !== actor.id) {
      return { ok: false, message: '参加者は自分の申込だけを操作できます。' };
    }
    if (application.checkedIn && actor?.role === 'participant') {
      return { ok: false, message: '受付済みの申込は参加者本人ではキャンセルできません。' };
    }

    const affected = this.emptyAffected();
    const releasedTracks: TrackId[] = [];
    const wasConfirmed = application.status === 'confirmed';
    const wasReserved = application.status === 'reserved';
    const releasedOfferKind = application.offerId
      ? state.offers.find((offer) => offer.id === application.offerId)?.kind
      : undefined;

    if (application.offerId) {
      const offer = state.offers.find((item) => item.id === application.offerId);
      if (offer?.status === 'active') {
        offer.status = 'cancelled';
        offer.respondedAt = state.now;
        affected.offerIds.push(offer.id);
      }
    }

    application.status = 'cancelled';
    application.cancelledAt = state.now;
    application.offerId = undefined;
    affected.applicationIds.push(application.id);
    affected.participantIds.push(application.participantId);
    affected.trackIds.push(application.trackId);

    if (application.scope === 'event' && (application.trackId === 'local-general' || application.trackId === 'local-reserved')) {
      releasedTracks.push(application.trackId);
      const handsApplications = state.applications.filter(
        (item) =>
          item.participantId === application.participantId &&
          item.scope === 'hands-on' &&
          ACTIVE_APPLICATION_STATUSES.has(item.status),
      );
      for (const handsApplication of handsApplications) {
        if (handsApplication.offerId) {
          const offer = state.offers.find((item) => item.id === handsApplication.offerId);
          if (offer?.status === 'active') {
            offer.status = 'cancelled';
            offer.respondedAt = state.now;
            affected.offerIds.push(offer.id);
          }
        }
        handsApplication.status = 'cancelled';
        handsApplication.cancelledAt = state.now;
        handsApplication.offerId = undefined;
        affected.applicationIds.push(handsApplication.id);
        affected.trackIds.push(handsApplication.trackId);
        releasedTracks.push(handsApplication.trackId);
      }
    }

    if (wasConfirmed || (wasReserved && releasedOfferKind !== 'invitation')) {
      this.promoteWaiters(state, application.trackId, application.scope, affected);
    }
    for (const trackId of [...new Set(releasedTracks)]) {
      this.promoteWaiters(state, trackId, trackId.startsWith('hands-on') ? 'hands-on' : 'event', affected);
    }
    if (application.scope === 'hands-on') {
      this.promoteWaiters(state, 'hands-on-x', 'hands-on', affected);
      this.promoteWaiters(state, 'hands-on-y', 'hands-on', affected);
    }

    this.addHistory(state, actorId, 'キャンセル', `${this.actorName(application.participantId)}の申込をキャンセル（${reason}）`, affected);
    this.commit(state);
    return { ok: true, message: 'キャンセルしました。', data: affected };
  }

  acceptOffer(offerId: string): OperationResult {
    const state = structuredClone(this.stateSignal());
    const offer = state.offers.find((item) => item.id === offerId);
    if (!offer) {
      return { ok: false, message: '対象の案内が見つかりません。' };
    }
    if (offer.status !== 'active') {
      return { ok: false, message: `この案内は${this.offerStatusLabel(offer.status)}のため承諾できません。` };
    }
    if (state.now >= offer.expiresAt) {
      return { ok: false, message: '期限ちょうどの承諾は受け付けません。案内は期限切れです。' };
    }
    if (state.now >= state.settings.recruitmentDeadline) {
      return { ok: false, message: '募集締切後は未回答の案内を承諾できません。' };
    }
    if (state.tracks[offer.trackId].cancelled) {
      return { ok: false, message: 'この枠の受付は終了しました。' };
    }
    const actorId = this.currentActorId();
    const actor = this.participantById(actorId);
    if (actor?.role === 'participant' && actor.id !== offer.participantId) {
      return { ok: false, message: '参加者は自分の案内だけを回答できます。' };
    }
    const application = state.applications.find((item) => item.id === offer.applicationId);
    if (!application || application.status !== 'reserved' || application.offerId !== offer.id) {
      return { ok: false, message: '最新の有効申込と一致しません。古い通知では承諾できません。' };
    }
    const newerOffer = state.offers
      .filter(
        (item) =>
          item.participantId === offer.participantId &&
          item.scope === offer.scope &&
          item.trackId === offer.trackId &&
          item.id !== offer.id &&
          item.createdAt >= offer.createdAt,
      )
      .sort((left, right) => right.createdAt - left.createdAt)[0];
    if (newerOffer) {
      return { ok: false, message: '新しい案内に置き換えられているため、古い通知では承諾できません。' };
    }
    if (offer.scope === 'event') {
      const otherEvent = this.activeEventApplication(offer.participantId, state);
      if (otherEvent && otherEvent.id !== application.id) {
        return { ok: false, message: '別の有効なイベント申込があるため承諾できません。' };
      }
    }
    if (offer.scope === 'hands-on') {
      const otherConfirmed = state.applications.find(
        (item) =>
          item.scope === 'hands-on' &&
          item.participantId === offer.participantId &&
          item.trackId !== offer.trackId &&
          item.status === 'confirmed',
      );
      if (otherConfirmed) {
        return { ok: false, message: 'もう片方のハンズオンが確定済みのため承諾できません。' };
      }
    }

    offer.status = 'accepted';
    offer.respondedAt = state.now;
    offer.response = 'accepted';
    application.status = 'confirmed';
    application.offerId = undefined;
    const affected = this.emptyAffected();
    affected.applicationIds.push(application.id);
    affected.offerIds.push(offer.id);
    affected.participantIds.push(application.participantId);
    affected.trackIds.push(application.trackId);

    if (offer.scope === 'hands-on') {
      const otherHands = state.applications.filter(
        (item) =>
          item.scope === 'hands-on' &&
          item.participantId === offer.participantId &&
          item.trackId !== offer.trackId &&
          ACTIVE_APPLICATION_STATUSES.has(item.status),
      );
      for (const other of otherHands) {
        if (other.offerId) {
          const otherOffer = state.offers.find((item) => item.id === other.offerId);
          if (otherOffer?.status === 'active') {
            otherOffer.status = 'cancelled';
            otherOffer.respondedAt = state.now;
            affected.offerIds.push(otherOffer.id);
          }
        }
        other.status = 'cancelled';
        other.cancelledAt = state.now;
        other.offerId = undefined;
        affected.applicationIds.push(other.id);
        affected.trackIds.push(other.trackId);
        this.promoteWaiters(state, other.trackId, 'hands-on', affected);
      }
    }

    const answerNotification = state.notifications.find((notification) => notification.offerId === offer.id);
    if (answerNotification) {
      answerNotification.answeredAt = state.now;
    }
    this.notify(
      state,
      offer.participantId,
      'confirmed',
      `${TRACK_LABELS[offer.trackId]}の確定`,
      `${TRACK_LABELS[offer.trackId]}への申込が確定しました。申込番号 ${application.code}。`,
      application,
      offer,
    );
    this.addHistory(state, actorId, '案内承諾', `${this.actorName(offer.participantId)}の${TRACK_LABELS[offer.trackId]}案内を承諾した`, affected);
    this.commit(state);
    return { ok: true, message: '承諾して確定しました。', data: application };
  }

  declineOffer(offerId: string): OperationResult {
    const state = structuredClone(this.stateSignal());
    const offer = state.offers.find((item) => item.id === offerId);
    if (!offer || offer.status !== 'active') {
      return { ok: false, message: '有効な案内がありません。' };
    }
    if (state.now >= state.settings.recruitmentDeadline) {
      return { ok: false, message: '募集締切後は未回答の案内を変更できません。' };
    }
    const actorId = this.currentActorId();
    const actor = this.participantById(actorId);
    if (actor?.role === 'participant' && actor.id !== offer.participantId) {
      return { ok: false, message: '参加者は自分の案内だけを回答できます。' };
    }
    const application = state.applications.find((item) => item.id === offer.applicationId);
    if (!application) {
      return { ok: false, message: '対象の申込が見つかりません。' };
    }
    offer.status = 'declined';
    offer.respondedAt = state.now;
    offer.response = 'declined';
    const answerNotification = state.notifications.find((notification) => notification.offerId === offer.id);
    if (answerNotification) {
      answerNotification.answeredAt = state.now;
    }
    const affected = this.emptyAffected();
    affected.applicationIds.push(application.id);
    affected.offerIds.push(offer.id);
    affected.participantIds.push(offer.participantId);
    affected.trackIds.push(offer.trackId);

    if (offer.kind === 'invitation') {
      application.status = 'cancelled';
      application.cancelledAt = state.now;
    } else {
      application.status = 'waiting';
      application.offerId = undefined;
      application.requeued = true;
      application.queueOrder = this.nextQueueOrder(state);
    }
    this.promoteWaiters(state, offer.trackId, offer.scope, affected);
    this.addHistory(state, actorId, '案内辞退', `${this.actorName(offer.participantId)}の${TRACK_LABELS[offer.trackId]}案内を辞退した`, affected);
    this.commit(state);
    return { ok: true, message: '案内を辞退し、席を解放しました。', data: affected };
  }

  changeParticipation(participantId: string, targetTrackId: EventTrackId): OperationResult {
    const state = structuredClone(this.stateSignal());
    const actor = this.participantById(this.currentActorId());
    if (actor?.role === 'participant' && actor.id !== participantId) {
      return { ok: false, message: '参加者は自分の申込だけを変更できます。' };
    }
    const original = this.activeEventApplication(participantId, state);
    if (!original || original.status !== 'confirmed') {
      return { ok: false, message: '確定済みのイベント本体申込のみ変更できます。' };
    }
    if (state.now < state.settings.recruitmentStart || state.now >= state.settings.recruitmentDeadline) {
      return { ok: false, message: '募集締切後は参加方法を変更できません。' };
    }
    if (state.tracks[targetTrackId].cancelled) {
      return { ok: false, message: '変更先の枠は終了しています。' };
    }
    if (targetTrackId === original.trackId) {
      return { ok: false, message: '同じ枠への変更です。' };
    }
    if (targetTrackId === 'local-general' && state.localAllocation === 'lottery') {
      if (!state.publishedDraw) {
        return { ok: false, message: '抽選枠への変更は結果公開後に限られます。' };
      }
    }
    const targetWaitingCount = state.applications.filter(
      (application) =>
        application.scope === 'event' &&
        application.trackId === targetTrackId &&
        application.status === 'waiting',
    ).length;
    if (targetWaitingCount > 0) {
      return { ok: false, message: '変更先で待っている人がいるため追い越せません。元の申込を維持します。' };
    }
    if (this.occupancy(targetTrackId, state) >= state.tracks[targetTrackId].capacity) {
      return { ok: false, message: '変更先の席を確保できないため元の申込を維持します。' };
    }

    const affected = this.emptyAffected();
    const releasedHands = original.trackId === 'local-general' || original.trackId === 'local-reserved';
    original.status = 'cancelled';
    original.cancelledAt = state.now;
    affected.applicationIds.push(original.id);
    affected.trackIds.push(original.trackId);
    affected.participantIds.push(participantId);

    if (releasedHands) {
      const handsApplications = state.applications.filter(
        (item) =>
          item.participantId === participantId &&
          item.scope === 'hands-on' &&
          ACTIVE_APPLICATION_STATUSES.has(item.status),
      );
      for (const hands of handsApplications) {
        if (hands.offerId) {
          const offer = state.offers.find((item) => item.id === hands.offerId);
          if (offer?.status === 'active') {
            offer.status = 'cancelled';
            offer.respondedAt = state.now;
            affected.offerIds.push(offer.id);
          }
        }
        hands.status = 'cancelled';
        hands.cancelledAt = state.now;
        hands.offerId = undefined;
        affected.applicationIds.push(hands.id);
        affected.trackIds.push(hands.trackId);
        this.promoteWaiters(state, hands.trackId, 'hands-on', affected);
      }
    }

    const changed = this.createApplication(state, {
      participantId,
      scope: 'event',
      trackId: targetTrackId,
      status: 'confirmed',
      source: targetTrackId === 'local-general' && state.localAllocation === 'lottery' ? 'lottery' : 'first-come',
    });
    affected.applicationIds.push(changed.id);
    affected.trackIds.push(targetTrackId);
    this.notify(
      state,
      participantId,
      'confirmed',
      `参加方法の変更（${TRACK_LABELS[targetTrackId]}）`,
      `参加方法を${TRACK_LABELS[targetTrackId]}へ変更しました。申込番号 ${changed.code}。`,
      changed,
    );
    this.promoteWaiters(state, original.trackId, 'event', affected);
    this.addHistory(state, participantId, '参加方法変更', `${this.actorName(participantId)}を${TRACK_LABELS[original.trackId]}から${TRACK_LABELS[targetTrackId]}へ変更した`, affected);
    this.commit(state);
    return { ok: true, message: `参加方法を${TRACK_LABELS[targetTrackId]}へ変更しました。`, data: changed };
  }

  setLocalAllocation(mode: 'first-come' | 'lottery'): OperationResult {
    const denied = this.organizerOnly();
    if (denied) {
      return denied;
    }
    const state = structuredClone(this.stateSignal());
    if (state.now >= state.settings.recruitmentStart) {
      return { ok: false, message: '先着か抽選の選択は募集開始前に限られます。' };
    }
    if (state.publishedDraw) {
      return { ok: false, message: '公開済みの抽選結果は変更できません。' };
    }
    state.localAllocation = mode;
    state.drawPreview = null;
    const affected = this.emptyAffected();
    affected.trackIds.push('local-general');
    const incompatibleApplications = state.applications.filter(
      (application) =>
        application.scope === 'event' &&
        application.trackId === 'local-general' &&
        (mode === 'lottery'
          ? ['confirmed', 'waiting', 'reserved'].includes(application.status)
          : application.status === 'lottery'),
    );
    for (const application of incompatibleApplications) {
      application.status = 'cancelled';
      application.cancelledAt = state.now;
      application.offerId = undefined;
      affected.applicationIds.push(application.id);
      affected.participantIds.push(application.participantId);
    }
    this.addHistory(state, this.currentActorId(), '募集方式変更', `現地一般枠を${mode === 'lottery' ? '抽選' : '先着'}に変更した`, affected);
    this.commit(state);
    return { ok: true, message: mode === 'lottery' ? '抽選方式に変更しました。' : '先着方式に変更しました。' };
  }

  previewLottery(candidateIds: string[], seed: number): OperationResult {
    const denied = this.organizerOnly();
    if (denied) {
      return denied;
    }
    const state = structuredClone(this.stateSignal());
    if (state.localAllocation !== 'lottery') {
      return { ok: false, message: '現地一般枠を抽選方式に変更してください。' };
    }
    if (state.now >= state.settings.recruitmentDeadline) {
      return { ok: false, message: '募集締切後は抽選プレビューを作成できません。' };
    }
    if (state.publishedDraw) {
      return { ok: false, message: '抽選結果は既に公開済みです。' };
    }
    const uniqueCandidates = [...new Set(candidateIds)];
    const lotteryApplications = state.applications.filter(
      (application) =>
        application.scope === 'event' &&
        application.trackId === 'local-general' &&
        application.status === 'lottery',
    );
    const applicationCandidates = lotteryApplications.map((application) => application.participantId);
    if (
      uniqueCandidates.length !== applicationCandidates.length ||
      uniqueCandidates.some((candidate) => !applicationCandidates.includes(candidate))
    ) {
      return { ok: false, message: 'プレビュー候補は現在の抽選応募者と一致させる必要があります。' };
    }
    if (uniqueCandidates.length === 0) {
      return { ok: false, message: '抽選応募者がいません。' };
    }
    const capacity = state.tracks['local-general'].capacity;
    const ordered = this.lotteryOrder(uniqueCandidates, seed);
    const winners = ordered.slice(0, capacity);
    const losers = ordered.slice(capacity);
    const preview: DrawPreview = {
      id: this.allocateId(state, 'draw-preview'),
      createdAt: state.now,
      seed,
      capacity,
      candidateIds: uniqueCandidates,
      winners,
      losers,
      fingerprint: this.drawFingerprint(uniqueCandidates, seed, capacity),
    };
    state.drawPreview = preview;
    const affected = this.emptyAffected();
    affected.trackIds.push('local-general');
    affected.participantIds.push(...uniqueCandidates);
    this.addHistory(state, this.currentActorId(), '抽選プレビュー', `シード ${seed}・定員 ${capacity} の抽選結果候補を作成した`, affected);
    this.commit(state);
    return { ok: true, message: '抽選プレビューを作成しました。内容が変わるまで公開できません。', data: preview };
  }

  publishLottery(previewId: string): OperationResult {
    const denied = this.organizerOnly();
    if (denied) {
      return denied;
    }
    const state = structuredClone(this.stateSignal());
    const preview = state.drawPreview;
    if (state.publishedDraw) {
      if (state.publishedDraw.previewId === previewId) {
        return { ok: true, message: 'この抽選結果は既に公開済みです。通知は再送しません。' };
      }
      return { ok: false, message: '公開済みの抽選があるため古いプレビューは公開できません。' };
    }
    if (!preview || preview.id !== previewId) {
      return { ok: false, message: '最新の抽選プレビューを選んでください。' };
    }
    if (state.now >= state.settings.recruitmentDeadline) {
      return { ok: false, message: '募集締切後は抽選結果を公開できません。' };
    }
    const currentApplications = state.applications.filter(
      (application) =>
        application.scope === 'event' &&
        application.trackId === 'local-general' &&
        application.status === 'lottery',
    );
    const currentCandidates = currentApplications.map((application) => application.participantId);
    const candidatesUnchanged =
      currentCandidates.length === preview.candidateIds.length &&
      currentCandidates.every((candidate) => preview.candidateIds.includes(candidate));
    const capacity = state.tracks['local-general'].capacity;
    const fingerprint = this.drawFingerprint(preview.candidateIds, preview.seed, capacity);
    if (!candidatesUnchanged || fingerprint !== preview.fingerprint) {
      return { ok: false, message: '応募者・定員・シードが変更されたため古いプレビューは公開できません。' };
    }

    const ordered = this.lotteryOrder(preview.candidateIds, preview.seed);
    const winners = ordered.slice(0, preview.capacity);
    const losers = ordered.slice(preview.capacity);
    const published: PublishedDraw = {
      id: this.allocateId(state, 'draw'),
      previewId: preview.id,
      createdAt: state.now,
      publishedAt: state.now,
      seed: preview.seed,
      capacity: preview.capacity,
      candidateIds: preview.candidateIds,
      winners,
      losers,
      fingerprint: preview.fingerprint,
    };
    state.publishedDraw = published;
    const affected = this.emptyAffected();
    affected.trackIds.push('local-general');

    for (const application of currentApplications) {
      const rank = ordered.indexOf(application.participantId);
      application.lotteryRank = rank + 1;
      affected.applicationIds.push(application.id);
      affected.participantIds.push(application.participantId);
      if (winners.includes(application.participantId)) {
        application.status = 'confirmed';
        this.notify(
          state,
          application.participantId,
          'lottery',
          '抽選当選',
          `現地一般枠の抽選に当選しました。申込番号 ${application.code}。`,
          application,
        );
      } else {
        application.status = 'waiting';
        application.requeued = false;
        application.queueOrder = this.nextQueueOrder(state);
        this.notify(
          state,
          application.participantId,
          'lottery',
          '抽選落選・待ち',
          `抽選では落選しましたが、抽選順位 ${rank + 1} で待ちになります。`,
          application,
        );
      }
    }
    this.addHistory(state, this.currentActorId(), '抽選公開', `抽選結果を公開し、${winners.length}名を作答・${losers.length}名を待ちへ反映した`, affected);
    this.commit(state);
    return { ok: true, message: '抽選結果を公開しました。', data: published };
  }

  issueInvitation(participantId: string, expiryMinutes = 10): OperationResult {
    const denied = this.organizerOnly();
    if (denied) {
      return denied;
    }
    const state = structuredClone(this.stateSignal());
    if (state.now >= state.settings.recruitmentDeadline) {
      return { ok: false, message: '募集締切後は招待を発行できません。' };
    }
    if (state.tracks['local-reserved'].cancelled) {
      return { ok: false, message: '登壇者・スタッフ枠は終了しています。' };
    }
    if (this.activeEventApplication(participantId, state)) {
      return { ok: false, message: 'この参加者はすでに有効なイベント本体申込を持つため招待できません。' };
    }
    if (this.occupancy('local-reserved', state) >= state.tracks['local-reserved'].capacity) {
      return { ok: false, message: '登壇者・スタッフ枠に空きがありません。' };
    }
    const application = this.createApplication(state, {
      participantId,
      scope: 'event',
      trackId: 'local-reserved',
      status: 'reserved',
      source: 'invitation',
    });
    const offer: Offer = {
      id: this.allocateId(state, 'invite'),
      participantId,
      scope: 'event',
      trackId: 'local-reserved',
      applicationId: application.id,
      kind: 'invitation',
      status: 'active',
      createdAt: state.now,
      expiresAt: Math.min(state.now + expiryMinutes, state.settings.recruitmentDeadline),
    };
    application.offerId = offer.id;
    state.offers.push(offer);
    this.notify(
      state,
      participantId,
      'invitation',
      '登壇者・スタッフ枠の招待',
      `期限 ${this.formatTime(offer.expiresAt)} までの招待です。承諾まで席を取り置きます。`,
      application,
      offer,
    );
    const affected = this.emptyAffected();
    affected.trackIds.push('local-reserved');
    affected.applicationIds.push(application.id);
    affected.offerIds.push(offer.id);
    affected.participantIds.push(participantId);
    this.addHistory(state, this.currentActorId(), '招待発行', `${this.actorName(participantId)}へ期限付き招待を送った`, affected);
    this.commit(state);
    return { ok: true, message: '期限付き招待を発行しました。', data: offer };
  }

  transferReservedSeat(): OperationResult {
    const denied = this.organizerOnly();
    if (denied) {
      return denied;
    }
    const state = structuredClone(this.stateSignal());
    const reservedOccupancy = this.occupancy('local-reserved', state);
    if (state.tracks['local-reserved'].capacity <= 0) {
      return { ok: false, message: '移管できる確保枠がありません。' };
    }
    const unusedReservedSeats = state.tracks['local-reserved'].capacity - reservedOccupancy;
    if (unusedReservedSeats <= 0) {
      return { ok: false, message: '未使用の確保枠がありません。' };
    }
    if (state.now >= state.settings.recruitmentDeadline) {
      return { ok: false, message: '募集締切後は枠を移管できません。' };
    }
    state.tracks['local-reserved'].capacity -= 1;
    state.tracks['local-general'].capacity += 1;
    state.tracks['same-day'].capacity = state.tracks['local-general'].capacity;
    const affected = this.emptyAffected();
    affected.trackIds.push('local-reserved', 'local-general');
    this.promoteWaiters(state, 'local-general', 'event', affected);
    this.addHistory(state, this.currentActorId(), '確保枠移管', '未使用の登壇者・スタッフ枠1枠を現地一般枠へ移した', affected);
    this.commit(state);
    return { ok: true, message: '未使用の確保枠を一般枠へ移管しました。', data: affected };
  }

  changeCapacity(trackId: TrackId, capacity: number): OperationResult {
    const denied = this.organizerOnly();
    if (denied) {
      return denied;
    }
    const state = structuredClone(this.stateSignal());
    if (!Number.isInteger(capacity) || capacity < 0 || capacity > 999) {
      return { ok: false, message: '定員は0以上の整数で指定してください。' };
    }
    const track = state.tracks[trackId];
    if (!track) {
      return { ok: false, message: '対象の枠が見つかりません。' };
    }
    const before = track.capacity;
    track.capacity = capacity;
    if (trackId === 'local-general') {
      state.tracks['same-day'].capacity = capacity;
    }
    const affected = this.emptyAffected();
    affected.trackIds.push(trackId);
    this.promoteWaiters(state, trackId, track.scope, affected);
    this.addHistory(state, this.currentActorId(), '定員変更', `${TRACK_LABELS[trackId]}の定員を${before}から${capacity}へ変更した`, affected);
    this.commit(state);
    return { ok: true, message: `${TRACK_LABELS[trackId]}の定員を${capacity}に変更しました。` };
  }

  cancelHandsOn(trackId: HandsOnTrackId): OperationResult {
    const denied = this.organizerOnly();
    if (denied) {
      return denied;
    }
    const state = structuredClone(this.stateSignal());
    if (state.tracks[trackId].cancelled) {
      return { ok: false, message: 'このハンズオンは既に中止されています。' };
    }
    const applications = state.applications.filter(
      (application) => application.scope === 'hands-on' && application.trackId === trackId,
    );
    const affected = this.emptyAffected();
    affected.trackIds.push(trackId);
    const notifiedApplications: Application[] = [];
    for (const application of applications) {
      if (ACTIVE_APPLICATION_STATUSES.has(application.status)) {
        notifiedApplications.push(application);
        application.status = 'cancelled';
        application.cancelledAt = state.now;
        affected.applicationIds.push(application.id);
        affected.participantIds.push(application.participantId);
      }
      if (application.offerId) {
        const offer = state.offers.find((item) => item.id === application.offerId);
        if (offer?.status === 'active') {
          offer.status = 'cancelled';
          offer.respondedAt = state.now;
          affected.offerIds.push(offer.id);
        }
      }
    }
    state.tracks[trackId].cancelled = true;
    for (const application of notifiedApplications) {
      this.notify(
        state,
        application.participantId,
        'hands-on-cancelled',
        `${TRACK_LABELS[trackId]}中止`,
        `${TRACK_LABELS[trackId]}は中止されました。イベント本体の申込は維持されます。`,
        application,
      );
    }
    this.addHistory(state, this.currentActorId(), 'ハンズオン中止', `${TRACK_LABELS[trackId]}を中止し、確定・待ち・回答待ちへ通知した`, affected);
    this.commit(state);
    return { ok: true, message: `${TRACK_LABELS[trackId]}を中止しました。`, data: affected };
  }

  previewVenue(
    kind: VenuePreview['kind'],
    message: string,
    newVenue = stateVenue(this.stateSignal()),
  ): OperationResult {
    const denied = this.organizerOnly();
    if (denied) {
      return denied;
    }
    const state = structuredClone(this.stateSignal());
    if (!message.trim()) {
      return { ok: false, message: 'お知らせ内容を入力してください。' };
    }
    if (kind === 'online-only' && state.now >= state.settings.checkInStart) {
      return { ok: false, message: '受付開始前のみ現地開催をオンラインへ切り替えられます。' };
    }
    if (state.publishedVenueChange) {
      return { ok: false, message: '会場変更は既に公開済みです。' };
    }
    const target = this.venueTarget(state);
    const preview: VenuePreview = {
      id: this.allocateId(state, 'venue-preview'),
      createdAt: state.now,
      kind,
      message: message.trim(),
      newVenue: newVenue.trim(),
      targetAppIds: target.applicationIds,
      targetParticipantIds: target.participantIds,
      targetOfferIds: target.offerIds,
      targetFingerprint: this.fingerprint(target.applicationIds, target.offerIds, target.participantIds),
    };
    state.venuePreview = preview;
    const affected = this.emptyAffected();
    affected.applicationIds.push(...target.applicationIds);
    affected.offerIds.push(...target.offerIds);
    affected.participantIds.push(...target.participantIds);
    affected.trackIds.push('local-general', 'local-reserved', 'hands-on-x', 'hands-on-y');
    this.addHistory(state, this.currentActorId(), '会場変更プレビュー', `${kind === 'online-only' ? 'オンラインのみ切替' : '会場変更'}の影響対象をプレビューした`, affected);
    this.commit(state);
    return { ok: true, message: '影響対象のプレビューを作成しました。', data: preview };
  }

  publishVenue(previewId: string): OperationResult {
    const denied = this.organizerOnly();
    if (denied) {
      return denied;
    }
    const state = structuredClone(this.stateSignal());
    const preview = state.venuePreview;
    if (state.publishedVenueChange) {
      if (state.publishedVenueChange.previewId === previewId) {
        return { ok: true, message: 'このお知らせは既に公開済みです。通知は再送しません。' };
      }
      return { ok: false, message: '既に公開済みのため古いプレビューは公開できません。' };
    }
    if (!preview || preview.id !== previewId) {
      return { ok: false, message: '最新の会場変更プレビューを選んでください。' };
    }
    if (preview.kind === 'online-only' && state.now >= state.settings.checkInStart) {
      return { ok: false, message: '受付開始前のみオンラインのみへ切り替えできます。' };
    }
    const currentTarget = this.venueTarget(state);
    const currentFingerprint = this.fingerprint(
      currentTarget.applicationIds,
      currentTarget.offerIds,
      currentTarget.participantIds,
    );
    if (currentFingerprint !== preview.targetFingerprint) {
      return { ok: false, message: 'プレビュー後に対象が変わりました。対象を再確認して新しいプレビューを作成してください。' };
    }

    const affected = this.emptyAffected();
    affected.applicationIds.push(...currentTarget.applicationIds);
    affected.offerIds.push(...currentTarget.offerIds);
    affected.participantIds.push(...currentTarget.participantIds);
    affected.trackIds.push('local-general', 'local-reserved', 'hands-on-x', 'hands-on-y');

    if (preview.kind === 'online-only') {
      for (const applicationId of currentTarget.applicationIds) {
        const application = state.applications.find((item) => item.id === applicationId);
        if (!application || !ACTIVE_APPLICATION_STATUSES.has(application.status)) {
          continue;
        }
        application.status = 'cancelled';
        application.cancelledAt = state.now;
        application.offerId = undefined;
      }
      for (const offerId of currentTarget.offerIds) {
        const offer = state.offers.find((item) => item.id === offerId);
        if (offer?.status === 'active') {
          offer.status = 'cancelled';
          offer.respondedAt = state.now;
        }
      }
      state.tracks['local-general'].cancelled = true;
      state.tracks['local-reserved'].cancelled = true;
      state.tracks['hands-on-x'].cancelled = true;
      state.tracks['hands-on-y'].cancelled = true;
      state.tracks['same-day'].cancelled = true;
      state.settings.localMode = 'online-only';
    } else {
      state.settings.venue = preview.newVenue || state.settings.venue;
    }

    for (const participantId of currentTarget.participantIds) {
      this.notify(
        state,
        participantId,
        'venue-change',
        preview.kind === 'online-only' ? '現地開催中止・オンラインのみ案内' : '会場変更のお知らせ',
        preview.message,
        undefined,
        undefined,
        preview.kind === 'online-only' ? 'local-general' : undefined,
      );
    }
    const published: PublishedVenueChange = {
      id: this.allocateId(state, 'venue-published'),
      previewId: preview.id,
      publishedAt: state.now,
      kind: preview.kind,
      message: preview.message,
      targetParticipantIds: currentTarget.participantIds,
    };
    state.publishedVenueChange = published;
    this.addHistory(
      state,
      this.currentActorId(),
      '会場変更公開',
      `${currentTarget.participantIds.length}名へ会場変更を通知した（理由: ${preview.message}）`,
      affected,
    );
    this.commit(state);
    return { ok: true, message: '会場変更を公開しました。', data: published };
  }

  searchLocal(query: string): Array<{ application: Application; participantName: string; reason: string }> {
    const normalized = query.trim().toLowerCase();
    if (!normalized) {
      return [];
    }
    return this.stateSignal()
      .applications.filter(
        (application) =>
          application.scope === 'event' &&
          (application.code.toLowerCase().includes(normalized) ||
            (this.participantById(application.participantId)?.name.toLowerCase().includes(normalized) ?? false)),
      )
      .map((application) => ({
        application,
        participantName: this.participantById(application.participantId)?.name ?? application.participantId,
        reason: this.checkInReason(application),
      }));
  }

  checkInByCode(code: string): OperationResult {
    const denied = this.organizerOnly();
    if (denied) {
      return denied;
    }
    const state = structuredClone(this.stateSignal());
    const application = state.applications.find(
      (item) => item.code === code.trim() && item.scope === 'event',
    );
    if (!application) {
      return { ok: false, message: '申込番号が見つかりません。' };
    }
    const reason = this.checkInReason(application);
    if (reason) {
      return { ok: false, message: reason };
    }
    application.checkedIn = true;
    application.checkedInAt = state.now;
    const affected = this.emptyAffected();
    affected.applicationIds.push(application.id);
    affected.participantIds.push(application.participantId);
    affected.trackIds.push(application.trackId);
    this.addHistory(state, this.currentActorId(), '受付', `${this.actorName(application.participantId)}を受付（${application.code}）`, affected);
    this.commit(state);
    return { ok: true, message: `${this.actorName(application.participantId)}を受け付けました。`, data: application };
  }

  undoCheckIn(applicationId: string, reason: string): OperationResult {
    const denied = this.organizerOnly();
    if (denied) {
      return denied;
    }
    const state = structuredClone(this.stateSignal());
    const application = state.applications.find((item) => item.id === applicationId);
    if (!application?.checkedIn) {
      return { ok: false, message: '未受付の申込です。' };
    }
    application.checkedIn = false;
    application.checkedInAt = undefined;
    const affected = this.emptyAffected();
    affected.applicationIds.push(application.id);
    affected.participantIds.push(application.participantId);
    affected.trackIds.push(application.trackId);
    this.addHistory(state, this.currentActorId(), '受付取消', `${this.actorName(application.participantId)}の受付を取り消した（${reason}）`, affected);
    this.commit(state);
    return { ok: true, message: '受付を取り消しました。' };
  }

  bulkCheckinPreview(text: string): BulkCheckinRow[] {
    return this.bulkRows(text);
  }

  executeBulkCheckin(text: string): OperationResult {
    const denied = this.organizerOnly();
    if (denied) {
      return denied;
    }
    const state = structuredClone(this.stateSignal());
    const rows = this.bulkRows(text, state);
    let checkedIn = 0;
    for (const row of rows) {
      if (row.status !== 'available' || !row.applicationId) {
        continue;
      }
      const application = state.applications.find((item) => item.id === row.applicationId);
      if (!application || this.checkInReason(application, state)) {
        continue;
      }
      application.checkedIn = true;
      application.checkedInAt = state.now;
      checkedIn += 1;
      const affected = this.emptyAffected();
      affected.applicationIds.push(application.id);
      affected.participantIds.push(application.participantId);
      affected.trackIds.push(application.trackId);
      this.addHistory(state, this.currentActorId(), '一括受付', `${this.actorName(application.participantId)}を受付（${application.code}）`, affected);
    }
    if (checkedIn > 0) {
      this.commit(state);
    }
    return { ok: true, message: `受付可能な${checkedIn}件を反映しました。`, data: rows };
  }

  buildLocalCheckinCsv(): string {
    const rows = this.stateSignal()
      .applications.filter(
        (application) =>
          application.scope === 'event' &&
          application.status === 'confirmed' &&
          ['local-general', 'local-reserved', 'same-day'].includes(application.trackId),
      )
      .sort((left, right) => left.code.localeCompare(right.code));
    const escape = (value: string) => `"${value.replaceAll('"', '""')}"`;
    return [
      '申込番号,名前,受付状態',
      ...rows.map(
        (application) =>
          `${escape(application.code)},${escape(this.participantById(application.participantId)?.name ?? application.participantId)},${escape(application.checkedIn ? '受付済み' : '未受付')}`,
      ),
    ].join('\n');
  }

  downloadLocalCheckinCsv(): void {
    if (this.organizerOnly()) {
      return;
    }
    const blob = new Blob([`\uFEFF${this.buildLocalCheckinCsv()}`], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'local-checkin.csv';
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  absenceEligibility(applicationId: string): string {
    const state = this.stateSignal();
    const application = state.applications.find((item) => item.id === applicationId);
    if (!application) {
      return '対象の申込が見つかりません。';
    }
    if (state.now < state.settings.sameDayOpenAt) {
      return '当日枠の開放可能時刻を過ぎ后才能欠席扱いできます。';
    }
    if (application.status !== 'confirmed') {
      return '確定していない参加者は欠席扱いにできません。';
    }
    if (application.trackId !== 'local-general') {
      return '一般現地参加者のみ欠席扱いにできます。';
    }
    if (application.checkedIn) {
      return '受付済みの参加者は欠席扱いにできません。';
    }
    if (application.source === 'invitation') {
      return '登壇者・スタッフは欠席扱いにできません。';
    }
    return '';
  }

  previewAbsence(applicationId: string, reason: string): OperationResult {
    const denied = this.organizerOnly();
    if (denied) {
      return denied;
    }
    const state = this.stateSignal();
    const eligibility = this.absenceEligibility(applicationId);
    if (eligibility) {
      return { ok: false, message: eligibility };
    }
    const application = state.applications.find((item) => item.id === applicationId);
    if (!application) {
      return { ok: false, message: '対象の申込が見つかりません。' };
    }
    const preview: AbsencePreview = {
      applicationId: application.id,
      participantId: application.participantId,
      participantName: this.participantById(application.participantId)?.name ?? application.participantId,
      code: application.code,
      fingerprint: this.fingerprint([application.id], [], [application.participantId]),
      reason,
    };
    return { ok: true, message: '欠席扱いの確認画面を準備しました。', data: preview };
  }

  markAbsent(applicationId: string, reason: string, expectedFingerprint?: string): OperationResult {
    const denied = this.organizerOnly();
    if (denied) {
      return denied;
    }
    const state = structuredClone(this.stateSignal());
    const application = state.applications.find((item) => item.id === applicationId);
    if (!application) {
      return { ok: false, message: '対象の申込が見つかりません。' };
    }
    const eligibility = this.absenceEligibility(applicationId);
    if (eligibility) {
      return { ok: false, message: eligibility };
    }
    if (expectedFingerprint) {
      const currentFingerprint = this.fingerprint([application.id], [], [application.participantId]);
      if (currentFingerprint !== expectedFingerprint) {
        return { ok: false, message: '確認後に申込状態が変わったため、欠席扱いにできません。' };
      }
    }
    application.status = 'absent';
    application.absenceReason = reason;
    application.absenceAt = state.now;
    const affected = this.emptyAffected();
    affected.applicationIds.push(application.id);
    affected.participantIds.push(application.participantId);
    affected.trackIds.push(application.trackId);

    const handsApplications = state.applications.filter(
      (item) =>
        item.participantId === application.participantId &&
        item.scope === 'hands-on' &&
        ACTIVE_APPLICATION_STATUSES.has(item.status),
    );
    for (const hands of handsApplications) {
      if (hands.offerId) {
        const offer = state.offers.find((item) => item.id === hands.offerId);
        if (offer?.status === 'active') {
          offer.status = 'cancelled';
          offer.respondedAt = state.now;
          affected.offerIds.push(offer.id);
        }
      }
      hands.status = 'cancelled';
      hands.cancelledAt = state.now;
      hands.offerId = undefined;
      affected.applicationIds.push(hands.id);
      affected.trackIds.push(hands.trackId);
    }
    this.notify(
      state,
      application.participantId,
      'cancelled',
      '欠席扱い',
      `当日枠の解放により欠席扱いとなりました。理由: ${reason}`,
      application,
    );
    this.addHistory(state, this.currentActorId(), '欠席扱い', `${this.actorName(application.participantId)}を欠席扱い（${reason}）`, affected);
    this.commit(state);
    return { ok: true, message: '欠席扱いにして当日受付枠を空けました。', data: affected };
  }

  admitSameDay(participantId: string): OperationResult {
    const denied = this.organizerOnly();
    if (denied) {
      return denied;
    }
    const state = structuredClone(this.stateSignal());
    if (state.now < state.settings.checkInStart) {
      return { ok: false, message: '受付開始後に当日枠へ入れられます。' };
    }
    if (state.now < state.settings.sameDayOpenAt) {
      return { ok: false, message: '当日枠の開放可能時刻を過ぎてください。' };
    }
    if (state.settings.localMode === 'online-only' || state.tracks['same-day'].cancelled) {
      return { ok: false, message: 'オンラインのみ開催のため当日受付枠は利用できません。' };
    }
    if (this.activeEventApplication(participantId, state)) {
      return { ok: false, message: 'この参加者には有効な申込がすでにあります。' };
    }
    const previousAbsence = state.applications.find(
      (application) => application.participantId === participantId && application.status === 'absent',
    );
    if (previousAbsence) {
      return { ok: false, message: '欠席扱いの参加者を定員超過で復活させることはできません。' };
    }
    const localConfirmed = state.applications.filter(
      (application) =>
        application.scope === 'event' &&
        application.trackId === 'local-general' &&
        application.status === 'confirmed',
    ).length;
    const sameDayConfirmed = state.applications.filter(
      (application) =>
        application.scope === 'event' &&
        application.trackId === 'same-day' &&
        application.status === 'confirmed',
    ).length;
    if (localConfirmed + sameDayConfirmed >= state.tracks['same-day'].capacity) {
      return { ok: false, message: '当日受付枠に空きがありません。定員を超えて復活させられません。' };
    }
    const application = this.createApplication(state, {
      participantId,
      scope: 'event',
      trackId: 'same-day',
      status: 'confirmed',
      source: 'same-day',
    });
    application.checkedIn = true;
    application.checkedInAt = state.now;
    const affected = this.emptyAffected();
    affected.applicationIds.push(application.id);
    affected.participantIds.push(participantId);
    affected.trackIds.push('same-day');
    this.notify(
      state,
      participantId,
      'confirmed',
      '当日受付枠の確定',
      `当日受付枠で確定・受付しました。申込番号 ${application.code}。`,
      application,
    );
    this.addHistory(state, this.currentActorId(), '当日枠確定・受付', `${this.actorName(participantId)}を当日受付枠で確定・受付した`, affected);
    this.commit(state);
    return { ok: true, message: '当日受付枠で確定・受付しました。', data: application };
  }

  markNotificationRead(notificationId: string): void {
    const state = structuredClone(this.stateSignal());
    const notification = state.notifications.find((item) => item.id === notificationId);
    const actor = this.participantById(this.currentActorId());
    if (
      !notification ||
      notification.readAt ||
      (actor?.role === 'participant' && notification.recipientId !== actor.id)
    ) {
      return;
    }
    notification.readAt = state.now;
    this.commit(state);
  }

  private closeRecruitment(state: MeetupState, at: number): void {
    const activeApplications = state.applications.filter(
      (application) =>
        (application.scope === 'event' && ['waiting', 'reserved', 'lottery'].includes(application.status)) ||
        (application.scope === 'hands-on' && ['waiting', 'reserved'].includes(application.status)),
    );
    if (activeApplications.length === 0 && !state.offers.some((offer) => offer.status === 'active')) {
      return;
    }
    const affected = this.emptyAffected();
    for (const application of activeApplications) {
      application.status = 'cancelled';
      application.cancelledAt = at;
      const hasActiveOffer = state.offers.some(
        (offer) => offer.applicationId === application.id && offer.status === 'active',
      );
      application.offerId = undefined;
      affected.applicationIds.push(application.id);
      affected.participantIds.push(application.participantId);
      affected.trackIds.push(application.trackId);
      if (!hasActiveOffer) {
        this.notify(
          state,
          application.participantId,
          'expired',
          '募集締切による終了',
          '募集締切により、待ち・抽選応募・取り置きが終了しました。確定済みの申込は維持されます。',
          application,
        );
      }
    }
    for (const offer of state.offers.filter((item) => item.status === 'active')) {
      offer.status = 'expired';
      offer.respondedAt = at;
      affected.offerIds.push(offer.id);
      const application = state.applications.find((item) => item.id === offer.applicationId);
      this.notify(
        state,
        offer.participantId,
        'expired',
        '募集締切による終了',
        '募集締切により、未回答の案内・待ち・取り置きが終了しました。',
        application,
        offer,
      );
    }
    this.addHistory(state, 'system', '募集締切処理', '待ち・取り置き・未回答案内を終了し、確定者は維持した', affected);
  }

  private expireDueOffers(state: MeetupState, at: number): void {
    const dueOffers = state.offers
      .filter((offer) => offer.status === 'active' && offer.expiresAt <= at)
      .sort((left, right) => left.expiresAt - right.expiresAt || left.id.localeCompare(right.id));
    if (dueOffers.length === 0) {
      return;
    }
    const affected = this.emptyAffected();
    for (const offer of dueOffers) {
      offer.status = 'expired';
      offer.respondedAt = at;
      const application = state.applications.find((item) => item.id === offer.applicationId);
      affected.offerIds.push(offer.id);
      if (application) {
        affected.applicationIds.push(application.id);
        affected.participantIds.push(application.participantId);
        affected.trackIds.push(application.trackId);
        if (offer.kind === 'invitation') {
          application.status = 'cancelled';
          application.cancelledAt = at;
        } else {
          application.status = 'waiting';
          application.offerId = undefined;
          application.requeued = true;
          application.queueOrder = this.nextQueueOrder(state);
        }
      }
      this.notify(
        state,
        offer.participantId,
        'expired',
        '案内の期限切れ',
        '期限が到来したため案内の席を解放しました。待ち列へ戻った場合は末尾です。',
        application,
        offer,
      );
    }
    const trackIds = [...new Set(dueOffers.map((offer) => offer.trackId))];
    for (const trackId of trackIds) {
      const scope = trackId.startsWith('hands-on') ? 'hands-on' : 'event';
      this.promoteWaiters(state, trackId, scope, affected);
    }
    this.addHistory(state, 'system', '期限処理', `${dueOffers.length}件の案内を期限切れにし、該当枠の繰り上げを行った`, affected);
  }

  private promoteWaiters(
    state: MeetupState,
    trackId: TrackId,
    scope: ApplicationScope,
    affected: AffectedState,
  ): void {
    if (state.now >= state.settings.recruitmentDeadline || state.now >= state.settings.sameDayOpenAt) {
      return;
    }
    if (state.tracks[trackId].cancelled) {
      return;
    }
    while (this.occupancy(trackId, state) < state.tracks[trackId].capacity) {
      const waiters = state.applications
        .filter(
          (application) =>
            application.scope === scope &&
            application.trackId === trackId &&
            application.status === 'waiting',
        )
        .sort((left, right) => {
          if (trackId === 'local-general' && state.localAllocation === 'lottery' && state.publishedDraw) {
            const requeuedOrder = Number(left.requeued ?? false) - Number(right.requeued ?? false);
            if (requeuedOrder !== 0) {
              return requeuedOrder;
            }
            if (left.requeued || right.requeued) {
              return left.queueOrder - right.queueOrder || left.id.localeCompare(right.id);
            }
            return (left.lotteryRank ?? Number.MAX_SAFE_INTEGER) - (right.lotteryRank ?? Number.MAX_SAFE_INTEGER);
          }
          return left.queueOrder - right.queueOrder || left.id.localeCompare(right.id);
        });
      const candidate = waiters.find((application) => {
        if (scope === 'event') {
          const activeEvent = this.activeEventApplication(application.participantId, state);
          if (activeEvent && activeEvent.id !== application.id) {
            return false;
          }
        }
        if (scope === 'hands-on') {
          const otherConfirmed = state.applications.some(
            (item) =>
              item.scope === 'hands-on' &&
              item.participantId === application.participantId &&
              item.trackId !== trackId &&
              item.status === 'confirmed',
          );
          if (otherConfirmed) {
            return false;
          }
        }
        return true;
      });
      if (!candidate) {
        return;
      }
      const offer: Offer = {
        id: this.allocateId(state, 'offer'),
        participantId: candidate.participantId,
        scope,
        trackId,
        applicationId: candidate.id,
        kind: scope === 'hands-on' ? 'hands-on' : 'waitlist',
        status: 'active',
        createdAt: state.now,
        expiresAt: Math.min(state.now + 10, state.settings.recruitmentDeadline),
      };
      for (const previousOffer of state.offers.filter(
        (item) =>
          item.participantId === candidate.participantId &&
          item.scope === scope &&
          item.trackId === trackId &&
          item.status === 'active' &&
          item.id !== offer.id,
      )) {
        previousOffer.status = 'superseded';
        previousOffer.respondedAt = state.now;
        affected.offerIds.push(previousOffer.id);
      }
      candidate.status = 'reserved';
      candidate.offerId = offer.id;
      state.offers.push(offer);
      affected.applicationIds.push(candidate.id);
      affected.offerIds.push(offer.id);
      affected.participantIds.push(candidate.participantId);
      affected.trackIds.push(trackId);
      this.notify(
        state,
        candidate.participantId,
        'promotion',
        `${TRACK_LABELS[trackId]}への繰り上げ案内`,
        `空席ができました。${this.formatTime(offer.expiresAt)} までに承諾してください。1席のみ取り置きします。`,
        candidate,
        offer,
      );
      this.addHistory(
        state,
        'system',
        '繰り上げ案内',
        `${this.actorName(candidate.participantId)}へ${TRACK_LABELS[trackId]}の繰り上げ案内を送った`,
        affected,
      );
    }
  }

  private createApplication(
    state: MeetupState,
    input: {
      participantId: string;
      scope: ApplicationScope;
      trackId: TrackId;
      status: Application['status'];
      source: Application['source'];
    },
  ): Application {
    const id = this.allocateId(state, 'app');
    const prefix = input.trackId === 'online' ? 'O' : input.trackId.startsWith('hands-on') ? input.trackId.endsWith('x') ? 'X' : 'Y' : input.trackId === 'local-reserved' ? 'R' : input.trackId === 'same-day' ? 'D' : 'G';
    const application: Application = {
      id,
      code: `${prefix}-${String(state.sequence).padStart(4, '0')}`,
      participantId: input.participantId,
      scope: input.scope,
      trackId: input.trackId,
      status: input.status,
      createdAt: state.now,
      queueOrder: this.nextQueueOrder(state),
      source: input.source,
      checkedIn: false,
    };
    state.applications.push(application);
    return application;
  }

  private allocateId(state: MeetupState, prefix: string): string {
    const sequence = state.sequence;
    state.sequence += 1;
    return `${prefix}-${sequence}`;
  }

  private nextQueueOrder(state: MeetupState): number {
    const sequence = state.sequence;
    state.sequence += 1;
    return state.now * 1000 + sequence;
  }

  private notify(
    state: MeetupState,
    recipientId: string,
    kind: NotificationKind,
    title: string,
    message: string,
    application?: Application,
    offer?: Offer,
    trackId?: TrackId,
  ): void {
    const notification: AppNotification = {
      id: this.allocateId(state, 'notice'),
      recipientId,
      kind,
      title,
      message,
      createdAt: state.now,
      applicationId: application?.id,
      offerId: offer?.id,
      trackId: trackId ?? application?.trackId,
    };
    state.notifications.push(notification);
  }

  private addHistory(
    state: MeetupState,
    actorId: string,
    action: string,
    summary: string,
    affected: AffectedState,
  ): void {
    const history: HistoryEntry = {
      id: this.allocateId(state, 'history'),
      at: state.now,
      actorId,
      actorName: this.actorName(actorId),
      action,
      summary,
      affected: {
        trackIds: [...new Set(affected.trackIds)],
        applicationIds: [...new Set(affected.applicationIds)],
        offerIds: [...new Set(affected.offerIds)],
        participantIds: [...new Set(affected.participantIds)],
      },
    };
    state.history.push(history);
  }

  private emptyAffected(): AffectedState {
    return { trackIds: [], applicationIds: [], offerIds: [], participantIds: [] };
  }

  private checkInReason(application: Application, state = this.stateSignal()): string {
    if (state.now < state.settings.checkInStart) {
      return '受付開始前です。';
    }
    if (application.scope !== 'event') {
      return 'ハンズオン申込は当日受付対象外です。';
    }
    if (!['local-general', 'local-reserved', 'same-day'].includes(application.trackId)) {
      return 'オンライン参加者は当日受付対象外です。';
    }
    if (application.trackId === 'same-day' && state.settings.localMode === 'online-only') {
      return 'オンラインのみ開催のため当日受付枠は利用できません。';
    }
    if (application.status === 'cancelled') {
      return 'キャンセル済みの参加者は受付できません。';
    }
    if (application.status === 'absent') {
      return '欠席扱いの参加者は受付できません。';
    }
    if (application.status !== 'confirmed') {
      return application.status === 'waiting' ? '待ちは受付できません。' : application.status === 'reserved' ? '回答待ちの案内は受付できません。' : '確定していない参加者は受付できません。';
    }
    if (application.checkedIn) {
      return 'すでに受付済みです。人数は増えません。';
    }
    return '';
  }

  private bulkRows(text: string, state = this.stateSignal()): BulkCheckinRow[] {
    const seen = new Set<string>();
    return text
      .split(/\r?\n/)
      .map((raw, index) => ({ raw: raw.trim(), line: index + 1 }))
      .filter((entry) => entry.raw.length > 0)
      .map((entry): BulkCheckinRow => {
        if (seen.has(entry.raw)) {
          return { line: entry.line, input: entry.raw, status: 'duplicate', label: '入力内で重複', reason: '同じ申込番号が入力内に複数あります。' };
        }
        seen.add(entry.raw);
        const application = state.applications.find(
          (item) => item.code === entry.raw && item.scope === 'event',
        );
        if (!application) {
          return { line: entry.line, input: entry.raw, status: 'unknown', label: '不明', reason: '申込番号が見つかりません。' };
        }
        const participantName = this.participantById(application.participantId)?.name ?? application.participantId;
        const reason = this.checkInReason(application, state);
        if (application.checkedIn) {
          return { line: entry.line, input: entry.raw, status: 'already', label: '受付済み', reason: reason || 'すでに受付済みです。', applicationId: application.id, participantName };
        }
        if (reason) {
          return { line: entry.line, input: entry.raw, status: 'excluded', label: '対象外', reason, applicationId: application.id, participantName };
        }
        return { line: entry.line, input: entry.raw, status: 'available', label: '受付可能', reason: '受付できます。', applicationId: application.id, participantName };
      });
  }

  private venueTarget(state: MeetupState): { applicationIds: string[]; offerIds: string[]; participantIds: string[] } {
    const localApplications = state.applications.filter(
      (application) =>
        application.scope === 'event' &&
        ['local-general', 'local-reserved'].includes(application.trackId) &&
        ACTIVE_APPLICATION_STATUSES.has(application.status),
    );
    const participantIds = [...new Set(localApplications.map((application) => application.participantId))];
    const handsApplications = state.applications.filter(
      (application) =>
        application.scope === 'hands-on' &&
        participantIds.includes(application.participantId) &&
        ACTIVE_APPLICATION_STATUSES.has(application.status),
    );
    const applicationIds = [...localApplications, ...handsApplications].map((application) => application.id);
    const offerIds = state.offers
      .filter((offer) => offer.status === 'active' && applicationIds.includes(offer.applicationId))
      .map((offer) => offer.id);
    return { applicationIds, offerIds, participantIds };
  }

  private lotteryOrder(candidateIds: string[], seed: number): string[] {
    return [...candidateIds].sort((left, right) => {
      const leftHash = this.stringHash(`${seed}:${left}`);
      const rightHash = this.stringHash(`${seed}:${right}`);
      return leftHash - rightHash || left.localeCompare(right);
    });
  }

  private drawFingerprint(candidateIds: string[], seed: number, capacity: number): string {
    const source = JSON.stringify({
      candidateIds: [...candidateIds].sort(),
      seed,
      capacity,
    });
    return this.stringHash(source).toString();
  }

  private fingerprint(applicationIds: string[], offerIds: string[], participantIds: string[]): string {
    const state = this.stateSignal();
    const applicationPart = applicationIds
      .map((id) => {
        const application = state.applications.find((item) => item.id === id);
        return `${id}:${application?.status ?? 'missing'}:${application?.checkedIn ? 'checked' : 'unchecked'}`;
      })
      .sort();
    const offerPart = offerIds
      .map((id) => {
        const offer = state.offers.find((item) => item.id === id);
        return `${id}:${offer?.status ?? 'missing'}`;
      })
      .sort();
    const source: string = String([...applicationPart, ...offerPart, ...participantIds].sort().join('|'));
    return this.stringHash(source).toString();
  }

  private stringHash(value: string): number {
    let hash = 2166136261;
    for (let index = 0; index < value.length; index += 1) {
      hash ^= value.charCodeAt(index);
      hash = Math.imul(hash, 16777619);
    }
    return hash >>> 0;
  }

  private organizerOnly(): OperationResult | null {
    const actor = this.participantById(this.currentActorId());
    if (actor?.role === 'organizer') {
      return null;
    }
    return { ok: false, message: '運営スタッフのみ実行できる操作です。' };
  }

  private offerStatusLabel(status: Offer['status']): string {
    const labels: Record<Offer['status'], string> = {
      active: '有効',
      accepted: '承諾済み',
      declined: '辞退済み',
      expired: '期限切れ',
      cancelled: '終了',
      superseded: '新しい案内に置き換え済み',
    };
    return labels[status];
  }

  private restoreState(): MeetupState {
    if (typeof localStorage === 'undefined') {
      return createInitialState();
    }
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) {
        return createInitialState();
      }
      const restored = JSON.parse(raw) as unknown;
      if (!isRestorableState(restored)) {
        return createInitialState();
      }
      return restored;
    } catch {
      return createInitialState();
    }
  }

  private commit(state: MeetupState): void {
    const uniqueRevision = Date.now() * 1000 + Math.floor(Math.random() * 1000);
    state.revision = Math.max(this.stateSignal().revision + 1, uniqueRevision);
    this.stateSignal.set(state);
  }
}

function isRestorableState(value: unknown): value is MeetupState {
  if (!value || typeof value !== 'object') {
    return false;
  }
  const state = value as MeetupState;
  if (
    !Number.isFinite(state.revision) ||
    !Number.isFinite(state.sequence) ||
    !Number.isFinite(state.now) ||
    state.sequence < 0 ||
    state.revision < 0
  ) {
    return false;
  }
  if (
    !state.settings ||
    typeof state.settings.title !== 'string' ||
    typeof state.settings.date !== 'string' ||
    typeof state.settings.venue !== 'string' ||
    !['hybrid', 'online-only'].includes(state.settings.localMode) ||
    !Number.isFinite(state.settings.recruitmentStart) ||
    !Number.isFinite(state.settings.recruitmentDeadline) ||
    !Number.isFinite(state.settings.checkInStart) ||
    !Number.isFinite(state.settings.sameDayOpenAt)
  ) {
    return false;
  }
  if (!['first-come', 'lottery'].includes(state.localAllocation) || !state.tracks) {
    return false;
  }
  const requiredTracks: TrackId[] = [
    'local-general',
    'local-reserved',
    'online',
    'hands-on-x',
    'hands-on-y',
    'same-day',
  ];
  if (
    requiredTracks.some(
      (trackId) =>
        !state.tracks[trackId] ||
        !Number.isFinite(state.tracks[trackId].capacity) ||
        typeof state.tracks[trackId].cancelled !== 'boolean',
    )
  ) {
    return false;
  }
  const drawPreviewValid =
    state.drawPreview === null ||
    (typeof state.drawPreview.id === 'string' &&
      Number.isFinite(state.drawPreview.seed) &&
      Number.isFinite(state.drawPreview.capacity) &&
      Array.isArray(state.drawPreview.candidateIds) &&
      Array.isArray(state.drawPreview.winners) &&
      Array.isArray(state.drawPreview.losers));
  const publishedDrawValid =
    state.publishedDraw === null ||
    (typeof state.publishedDraw.id === 'string' &&
      Number.isFinite(state.publishedDraw.seed) &&
      Number.isFinite(state.publishedDraw.capacity) &&
      Array.isArray(state.publishedDraw.candidateIds) &&
      Array.isArray(state.publishedDraw.winners) &&
      Array.isArray(state.publishedDraw.losers));
  const venuePreviewValid =
    state.venuePreview === null ||
    (typeof state.venuePreview.id === 'string' &&
      Array.isArray(state.venuePreview.targetAppIds) &&
      Array.isArray(state.venuePreview.targetOfferIds) &&
      Array.isArray(state.venuePreview.targetParticipantIds));
  const publishedVenueValid =
    state.publishedVenueChange === null ||
    (typeof state.publishedVenueChange.id === 'string' &&
      Array.isArray(state.publishedVenueChange.targetParticipantIds));
  return (
    Array.isArray(state.applications) &&
    Array.isArray(state.offers) &&
    Array.isArray(state.notifications) &&
    Array.isArray(state.history) &&
    drawPreviewValid &&
    publishedDrawValid &&
    venuePreviewValid &&
    publishedVenueValid
  );
}

function stateVenue(state: MeetupState): string {
  return state.settings.venue;
}
