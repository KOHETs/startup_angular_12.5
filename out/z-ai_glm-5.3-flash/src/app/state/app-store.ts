/**
 * 状態管理。エンジンの純粋関数を signal で包み、UI と localStorage をつなぐ。
 * すべての操作は actor(現在選択中の参加者/スタッフ)として実行される。
 */
import { Injectable, computed, effect, signal } from '@angular/core';
import { AppState, Application, BodySlotId, HandsonApplication, Person, SlotId, EngineResult, personById, personName } from '../core/models';
import * as eng from '../core/engine';
import { buildPreset, PresetId } from '../core/fixtures';
import { clearAndBuild, initialOrRestored, onExternalChange, saveState } from '../core/storage';

export interface ToastState {
  ok: boolean;
  message: string;
  code?: string;
  at: number;
}

@Injectable({ providedIn: 'root' })
export class AppStore {
  private readonly stateSignal = signal<AppState>(initialOrRestored().state);
  readonly actorId = signal<string>('A');
  readonly lastResult = signal<ToastState | null>(null);

  readonly state = this.stateSignal.asReadonly();
  readonly actor = computed<Person | undefined>(() => personById(this.stateSignal(), this.actorId()));
  readonly isStaff = computed(() => this.actor()?.kind === 'staff');

  constructor() {
    effect(() => {
      saveState(this.stateSignal());
    });
    onExternalChange(() => {
      const { state } = initialOrRestored();
      this.stateSignal.set(state);
    });
  }

  setActor(id: string) {
    this.actorId.set(id);
  }

  /** エンジン操作の共通ディスパッチ。成否を UI へ通知する */
  dispatch(fn: (s: AppState) => EngineResult, opts?: { silent?: boolean }): boolean {
    const res = fn(this.stateSignal());
    if (res.ok) {
      this.stateSignal.set(res.state);
      if (!opts?.silent) this.lastResult.set({ ok: true, message: '操作を受け付けました', at: Date.now() });
      return true;
    }
    if (!opts?.silent) {
      this.lastResult.set({ ok: false, message: res.message, code: res.code, at: Date.now() });
    }
    return false;
  }

  batchDispatch(fn: (s: AppState) => EngineResult & { rows?: eng.BatchRow[] }) {
    const res = fn(this.stateSignal());
    if (res.ok) {
      this.stateSignal.set(res.state);
      const r = res.rows ?? [];
      const n = r.filter((x: eng.BatchRow) => x.status === 'receivable').length;
      this.lastResult.set({ ok: true, message: `一括受付を実行: 受付可能 ${n}行を反映`, at: Date.now() });
    } else {
      this.lastResult.set({ ok: false, message: res.message, code: res.code, at: Date.now() });
    }
    return res;
  }

  dismissToast() {
    this.lastResult.set(null);
  }

  // ---- 時計・プリセット ----

  advanceClock(minutes: number) {
    this.dispatch((s) => eng.advanceTime(s, s.clock + minutes));
  }

  loadPreset(preset: PresetId) {
    const state = clearAndBuild(preset);
    this.stateSignal.set(state);
    this.actorId.set('A');
    this.lastResult.set({ ok: true, message: `デモデータを切り替えました(${preset})`, at: Date.now() });
  }

  resetToStandard() {
    this.loadPreset('standard');
  }

  // ---- 参加者操作 ----

  apply(slotId: 'onsite-general' | 'online') {
    return this.dispatch((s) => eng.applyToSlot(s, this.actorId(), slotId));
  }

  cancelMyApplication() {
    return this.dispatch((s) => eng.cancelApplication(s, this.actorId()));
  }

  respond(token: string, accept: boolean) {
    return this.dispatch((s) => eng.respondToOffer(s, this.actorId(), token, accept));
  }

  changeParticipation(toSlotId: BodySlotId) {
    return this.dispatch((s) => eng.changeParticipation(s, this.actorId(), toSlotId));
  }

  applyHandsOn(slotId: 'handson-x' | 'handson-y') {
    return this.dispatch((s) => eng.applyHandsOn(s, this.actorId(), slotId));
  }

  cancelHandsOn(slotId: 'handson-x' | 'handson-y') {
    return this.dispatch((s) => eng.cancelHandsOn(s, this.actorId(), slotId));
  }

  markNotificationRead(notifId: string) {
    return this.dispatch((s) => {
      const n = s.notifications.find((x) => x.id === notifId && x.personId === this.actorId());
      if (!n) return { ok: false as const, code: 'not-found' as const, message: '通知が見つかりません' };
      if (n.readAt != null) return { ok: false as const, code: 'duplicate' as const, message: '既に既読です' };
      n.readAt = s.clock;
      return { ok: true as const, state: s };
    });
  }

  // ---- 運営操作(募集) ----

  setGeneralMode(mode: 'first-come' | 'lottery') {
    return this.dispatch((s) => eng.setGeneralMode(s, this.actorId(), mode));
  }

  updateSettings(next: {
    recruitmentStart?: number;
    recruitmentDeadline?: number;
    receptionStart?: number;
    daySlotReleaseTime?: number;
    offerWindowMinutes?: number;
  }) {
    return this.dispatch((s) => eng.updateSettings(s, this.actorId(), next));
  }

  previewLottery(seed: string) {
    return this.dispatch((s) => eng.previewLottery(s, this.actorId(), seed));
  }

  publishLottery() {
    return this.dispatch((s) => eng.publishLottery(s, this.actorId()));
  }

  invite(targetId: string, minutes: number) {
    return this.dispatch((s) => eng.invite(s, this.actorId(), targetId, minutes));
  }

  moveReserved(count = 1) {
    return this.dispatch((s) => eng.moveReservedToGeneral(s, this.actorId(), count));
  }

  changeCapacity(slotId: SlotId, capacity: number) {
    return this.dispatch((s) => eng.changeCapacity(s, this.actorId(), slotId, capacity));
  }

  cancelHandsOnSlot(slotId: 'handson-x' | 'handson-y', reason: string) {
    return this.dispatch((s) => eng.cancelHandsOnSlot(s, this.actorId(), slotId, reason));
  }

  // ---- 運営操作(お知らせ・開催変更) ----

  saveVenueDraft(title: string, body: string) {
    return this.dispatch((s) => eng.saveVenueDraft(s, this.actorId(), title, body));
  }

  previewVenueNotice() {
    return this.dispatch((s) => eng.previewVenueNotice(s, this.actorId()));
  }

  publishVenueNotice(expectedFingerprint?: string) {
    return this.dispatch((s) => eng.publishVenueNotice(s, this.actorId(), expectedFingerprint));
  }

  previewOnlineOnly() {
    return this.dispatch((s) => eng.previewOnlineOnly(s, this.actorId()));
  }

  commitOnlineOnly(reason: string, expectedFingerprint?: string) {
    return this.dispatch((s) => eng.commitOnlineOnly(s, this.actorId(), reason, expectedFingerprint));
  }

  // ---- 運営操作(受付) ----

  checkIn(appNumber: string) {
    return this.dispatch((s) => eng.checkInByAppNumber(s, this.actorId(), appNumber));
  }

  batchCheckIn(raw: string) {
    return this.batchDispatch((s) => eng.batchCheckIn(s, this.actorId(), raw));
  }

  revokeCheckIn(personId: string, reason: string) {
    return this.dispatch((s) => eng.revokeCheckIn(s, this.actorId(), personId, reason));
  }

  markAbsent(personId: string, reason: string) {
    return this.dispatch((s) => eng.markAbsent(s, this.actorId(), personId, reason));
  }

  restoreFromAbsent(personId: string) {
    return this.dispatch((s) => eng.restoreFromAbsent(s, this.actorId(), personId));
  }

  confirmWalkIn(personId: string) {
    return this.dispatch((s) => eng.confirmWalkIn(s, this.actorId(), personId));
  }

  // ---- 選択ヘルパ(UI用) ----

  myApplication(): Application | null {
    return eng.activeBodyApp(this.stateSignal(), this.actorId()) ?? null;
  }

  myHandson(): HandsonApplication[] {
    return eng.handsonAppsOf(this.stateSignal(), this.actorId());
  }

  personName(id: string): string {
    return personName(this.stateSignal(), id);
  }
}
