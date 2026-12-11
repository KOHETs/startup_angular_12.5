import { computed, Injectable, signal } from '@angular/core';
import { EventEngine } from '../core/engine';
import {
  ActionResult,
  AppState,
  BulkRowResult,
  LotteryPreview,
  RouteId,
  ScenarioId,
  VenueOnlinePreview,
} from '../core/models';
import { createScenarioState, formatMinute } from '../core/seed';

const STORAGE_KEY = 'frontend-night-demo-state-v1';
const CHANNEL = 'frontend-night-demo-sync';

@Injectable({ providedIn: 'root' })
export class MeetupStore {
  private engine: EventEngine;
  private readonly _state = signal<AppState>(createScenarioState('demo'));
  private readonly _currentUserId = signal<string>('A');
  private channel: BroadcastChannel | null = null;

  readonly state = this._state.asReadonly();
  readonly currentUserId = this._currentUserId.asReadonly();
  readonly currentUser = computed(
    () =>
      this.view().participants().find((u) => u.id === this._currentUserId()) ??
      this.view().staff().find((u) => u.id === this._currentUserId()) ??
      this.view().participants()[0],
  );
  readonly view = computed(() => new EventEngine(this._state()));
  readonly nowLabel = computed(() => formatMinute(this._state().now));

  constructor() {
    const restored = this.load();
    this.engine = new EventEngine(restored ?? createScenarioState('demo'));
    this._state.set(this.engine.snapshot());
    if (typeof window !== 'undefined') {
      window.addEventListener('storage', (event) => {
        if (event.key === STORAGE_KEY) {
          this.reloadFromStorage();
        }
      });
      try {
        this.channel = new BroadcastChannel(CHANNEL);
        this.channel.onmessage = () => this.reloadFromStorage();
      } catch {
        this.channel = null;
      }
    }
  }

  format(value: number): string {
    return formatMinute(value);
  }

  switchUser(userId: string): void {
    if (this._state().users.some((u) => u.id === userId)) {
      this._currentUserId.set(userId);
    }
  }

  setScenario(scenario: ScenarioId): void {
    const state = createScenarioState(scenario);
    this.engine = new EventEngine(state);
    this._state.set(this.engine.snapshot());
    this._currentUserId.set(scenario === 'lottery' ? 'staff1' : 'A');
    this.persist(true);
  }

  resetDemo(): void {
    this.setScenario('demo');
  }

  // ---------------------------------------------------------------------------
  // Wrapped actions
  // ---------------------------------------------------------------------------

  private run<T>(fn: () => T): T {
    const result = fn();
    this.refresh();
    return result;
  }

  private refresh(): void {
    this._state.set(this.engine.snapshot());
    this.persist(true);
  }

  advance(minutes: number): ActionResult {
    return this.run(() => this.engine.advanceTime(minutes, this._currentUserId()));
  }

  applyToRouteAs(userId: string, routeId: RouteId): ActionResult {
    return this.run(() => this.engine.applyToRoute(userId, routeId, userId));
  }

  cancelEventAs(userId: string, registrationId: string): ActionResult {
    return this.run(() => this.engine.cancelEventRegistration(userId, registrationId, userId));
  }

  checkInAs(staffId: string, registrationId: string): ActionResult {
    return this.run(() => this.engine.checkIn(registrationId, staffId));
  }

  applyToRoute(routeId: RouteId): ActionResult {
    return this.run(() =>
      this.engine.applyToRoute(this._currentUserId(), routeId, this._currentUserId()),
    );
  }

  applyHandsOn(routeId: RouteId): ActionResult {
    return this.run(() =>
      this.engine.applyHandsOn(this._currentUserId(), routeId, this._currentUserId()),
    );
  }

  cancelEventRegistration(registrationId: string): ActionResult {
    return this.run(() =>
      this.engine.cancelEventRegistration(this._currentUserId(), registrationId, this._currentUserId()),
    );
  }

  cancelHandsOn(registrationId: string): ActionResult {
    return this.run(() =>
      this.engine.cancelHandsOn(this._currentUserId(), registrationId, this._currentUserId()),
    );
  }

  changeMethod(targetRouteId: RouteId): ActionResult {
    return this.run(() =>
      this.engine.changeMethod(this._currentUserId(), targetRouteId, this._currentUserId()),
    );
  }

  acceptOfferAs(userId: string, token: string): ActionResult {
    return this.run(() => this.engine.acceptOffer(userId, token, userId));
  }

  declineOfferAs(userId: string, token: string): ActionResult {
    return this.run(() => this.engine.declineOffer(userId, token, userId));
  }

  acceptOffer(token: string): ActionResult {
    return this.run(() => this.engine.acceptOffer(this._currentUserId(), token, this._currentUserId()));
  }

  declineOffer(token: string): ActionResult {
    return this.run(() => this.engine.declineOffer(this._currentUserId(), token, this._currentUserId()));
  }

  setVenueMode(mode: 'first_come' | 'lottery'): ActionResult {
    return this.run(() => this.engine.setVenueMode(mode, this._currentUserId()));
  }

  previewLottery(seed: string, capacity: number): ActionResult<LotteryPreview> {
    return this.run(() => this.engine.previewLottery(seed, capacity, this._currentUserId()));
  }

  publishLottery(key: string): ActionResult {
    return this.run(() => this.engine.publishLottery(key, this._currentUserId()));
  }

  inviteSpeaker(userId: string, ttlMinutes: number): ActionResult {
    return this.run(() => this.engine.inviteSpeaker(userId, ttlMinutes, this._currentUserId()));
  }

  transferInviteSeat(): ActionResult {
    return this.run(() => this.engine.transferInviteSeat(this._currentUserId()));
  }

  setCapacity(routeId: RouteId, capacity: number): ActionResult {
    return this.run(() => this.engine.setCapacity(routeId, capacity, this._currentUserId()));
  }

  saveVenueNoticeDraft(draft: {
    title: string;
    body: string;
    venueName: string;
    room: string;
    onlineUrl: string;
  }): ActionResult {
    return this.run(() => this.engine.saveVenueNoticeDraft(draft, this._currentUserId()));
  }

  publishVenueNotice(): ActionResult {
    return this.run(() => this.engine.publishVenueNotice(this._currentUserId()));
  }

  previewVenueOnline(): ActionResult<VenueOnlinePreview> {
    return this.run(() => this.engine.previewVenueOnline(this._currentUserId()));
  }

  confirmVenueOnline(key: string): ActionResult<VenueOnlinePreview> {
    return this.run(() => this.engine.confirmVenueOnline(key, this._currentUserId()));
  }

  checkIn(registrationId: string): ActionResult {
    return this.run(() => this.engine.checkIn(registrationId, this._currentUserId()));
  }

  undoCheckIn(registrationId: string, reason: string): ActionResult {
    return this.run(() => this.engine.undoCheckIn(registrationId, this._currentUserId(), reason));
  }

  bulkCheckIn(text: string): ActionResult<BulkRowResult[]> {
    return this.run(() => this.engine.bulkCheckIn(text, this._currentUserId()));
  }

  markNoShowAs(registrationId: string, reason: string, expectedCheckedIn = false): ActionResult {
    return this.run(() =>
      this.engine.markNoShow(registrationId, reason, this._currentUserId(), expectedCheckedIn),
    );
  }

  addDayOfWalkIn(name: string): ActionResult {
    return this.run(() => this.engine.addDayOfWalkIn(name, this._currentUserId()));
  }

  markNotificationRead(notificationId: string): ActionResult {
    return this.run(() =>
      this.engine.markNotificationRead(notificationId, this._currentUserId()),
    );
  }

  markAllNotificationsRead(): ActionResult {
    return this.run(() => this.engine.markAllNotificationsRead(this._currentUserId()));
  }

  exportCsv(): string {
    return this.engine.exportVenueCsv();
  }

  // ---------------------------------------------------------------------------
  // Persistence / cross-tab
  // ---------------------------------------------------------------------------

  private persist(broadcast: boolean): void {
    if (typeof localStorage === 'undefined') {
      return;
    }
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(this.engine.s));
      if (broadcast && this.channel) {
        this.channel.postMessage({ type: 'sync', at: Date.now() });
      }
    } catch {
      // Storage can be full/unavailable; the demo still works in-memory.
    }
  }

  private load(): AppState | null {
    if (typeof localStorage === 'undefined') {
      return null;
    }
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) {
        return null;
      }
      const parsed = JSON.parse(raw) as AppState;
      if (!parsed || !parsed.event || !parsed.routes || !Array.isArray(parsed.registrations)) {
        return null;
      }
      return parsed;
    } catch {
      return null;
    }
  }

  private reloadFromStorage(): void {
    const restored = this.load();
    if (!restored) {
      return;
    }
    this.engine = new EventEngine(restored);
    this._state.set(this.engine.snapshot());
    if (!restored.users.some((u) => u.id === this._currentUserId())) {
      this._currentUserId.set(restored.users[0]?.id ?? 'A');
    }
  }
}
