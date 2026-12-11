import { Injectable, signal } from '@angular/core';
import * as D from './domain';

const KEY = 'tech-study-demo-state-v1';

/** signal で状態を保持し、localStorage へ保存・復元する薄いラッパー。
 *  すべての業務操作は domain.ts の純関数へ委譲します（mutate 経由で一括反映）。 */
@Injectable({ providedIn: 'root' })
export class StudyStore {
  readonly state = signal<D.State>(this.load());

  private load(): D.State {
    try {
      const raw = localStorage.getItem(KEY);
      if (!raw) return D.seedInitialState();
      const parsed = JSON.parse(raw) as D.State;
      if (!parsed || !Array.isArray(parsed.persons) || parsed.counters === undefined) return D.seedInitialState();
      return parsed;
    } catch { return D.seedInitialState(); }
  }

  private persist(s: D.State): void {
    try { localStorage.setItem(KEY, JSON.stringify(s)); } catch { /* 容量超過時はデモ継続 */ }
  }

  /** domain 関数を複製状態上で実行し、成功時のみ反映（失敗時は状態を壊さない） */
  mutate<T>(fn: (draft: D.State) => T): T {
    const draft: D.State = structuredClone(this.state());
    const result = fn(draft);
    const ok = (result as { ok?: boolean })?.ok ?? (result as { result?: { ok?: boolean } })?.result?.ok ?? false;
    if (ok) {
      this.state.set(draft);
      this.persist(draft);
    }
    return result;
  }

  /** 読み取り専用プレビュー等（状態を変更しない） */
  read<T>(fn: (s: D.State) => T): T { return fn(this.state()); }

  resetAll(): D.OpResult {
    const fresh = D.seedInitialState();
    this.state.set(fresh); this.persist(fresh);
    return { ok: true, message: '初期データに戻しました（18:00・A/B確定・C/D待ち・Eオンライン・X:A/Y:B）。' };
  }

  resetLottery(): D.OpResult {
    const fresh = D.seedLotteryState();
    this.state.set(fresh); this.persist(fresh);
    return { ok: true, message: '抽選デモ初期データに戻しました（17:40・A B C D F 応募済み）。' };
  }

  /** 別タブから更新されたら再読み込み（storage イベント用） */
  reloadFromStorage(): void {
    const next = this.load();
    if (next.version !== this.state().version || next.nowMin !== this.state().nowMin) this.state.set(next);
  }

  // --- 以下は domain への委譲（画面から辿れるよう関数名をそのまま公開） ---
  setActor(actorId: string) { return this.mutate(s => D.setActor(s, actorId)); }
  advanceTime(minutes: number) { return this.mutate(s => D.advanceTime(s, minutes, s.actorId)); }
  applyVenueGeneral() { return this.mutate(s => D.applyMain(s, s.actorId, s.actorId, 'venueGeneral')); }
  applyOnline() { return this.mutate(s => D.applyMain(s, s.actorId, s.actorId, 'online')); }
  cancelMyApplication() { return this.mutate(s => D.cancelMainApplication(s, s.actorId, s.actorId)); }
  changeToOnline() { return this.mutate(s => D.changeParticipation(s, s.actorId, s.actorId, 'online')); }
  changeToVenue() { return this.mutate(s => D.changeParticipation(s, s.actorId, s.actorId, 'venueGeneral')); }
  acceptOfferById(personId: string, offerId: string, actorId = personId) { return this.mutate(s => D.acceptOffer(s, actorId, personId, offerId)); }
  declineOfferById(personId: string, offerId: string, actorId = personId) { return this.mutate(s => D.declineOffer(s, actorId, personId, offerId)); }
  rejoinWaitlist(pool: D.PoolId) { return this.mutate(s => D.rejoinWaitlist(s, s.actorId, s.actorId, pool)); }
  applyHandsOn(pool: D.HandsPool) { return this.mutate(s => D.applyForHandsOn(s, s.actorId, s.actorId, pool)); }
  cancelHandsOnly(pool: D.HandsPool) { return this.mutate(s => D.cancelHandsOnOnly(s, s.actorId, s.actorId, pool)); }
  sendInvitation(targetPersonId: string) { return this.mutate(s => D.sendSpeakerStaffInvitation(s, s.actorId, targetPersonId)); }
  transferReserved() { return this.mutate(s => D.transferReservedToGeneral(s, s.actorId)); }
  previewLottery(seed: number) { return this.mutate(s => D.previewLottery(s, s.actorId, seed)); }
  publishLottery(previewId: string) { return this.mutate(s => D.publishLotteryPreview(s, s.actorId, previewId)); }
  setGeneralMode(mode: 'fcfs' | 'lottery') { return this.mutate(s => D.setGeneralMode(s, s.actorId, mode)); }
  setCapacity(pool: D.PoolId, capacity: number) { return this.mutate(s => D.setCapacity(s, s.actorId, pool, capacity)); }
  updateTime(field: Parameters<typeof D.updateSettingTime>[2], minute: number) { return this.mutate(s => D.updateSettingTime(s, s.actorId, field, minute)); }
  cancelHandsSession(pool: D.HandsPool, reason: string) { return this.mutate(s => D.staffCancelHandsOnSession(s, s.actorId, pool, reason)); }
  createAnnouncement(title: string, venue: string, message: string) { return this.mutate(s => D.createVenueAnnouncementDraft(s, s.actorId, title, venue, message)); }
  previewAnnouncement(id: string) { return this.mutate(s => D.previewVenueAnnouncement(s, s.actorId, id)); }
  publishAnnouncement(id: string) { return this.mutate(s => D.publishVenueAnnouncement(s, s.actorId, id)); }
  previewVenueSwitch() { return this.mutate(s => D.previewVenueOnlineOnlySwitch(s, s.actorId)); }
  confirmVenueSwitch(previewId: string, reason: string) { return this.mutate(s => D.confirmVenueOnlineOnlySwitch(s, s.actorId, previewId, reason)); }
  checkInByPerson(personId: string) { return this.mutate(s => D.checkInVenueParticipant(s, s.actorId, { personId })); }
  checkInByTicket(ticketNo: string) { return this.mutate(s => D.checkInVenueParticipant(s, s.actorId, { ticketNo })); }
  checkInByName(name: string) { return this.mutate(s => D.checkInVenueParticipant(s, s.actorId, { name })); }
  undoCheckIn(personId: string, reason: string) { return this.mutate(s => D.undoCheckIn(s, s.actorId, personId, reason)); }
  executeBulk(lines: string[]) { return this.mutate(s => D.executeBulkCheckIn(s, s.actorId, lines)); }
  markNoShow(personId: string, reason: string, snapshot?: { checkedInAtMin: number | null }) { return this.mutate(s => D.markNoShow(s, s.actorId, personId, reason, snapshot)); }
  restoreNoShow(personId: string) { return this.mutate(s => D.restoreNoShowParticipant(s, s.actorId, personId)); }
  registerWalkIn(personId: string) { return this.mutate(s => D.registerSameDayWalkIn(s, s.actorId, personId)); }
  markRead(notifId: string) { return this.mutate(s => D.markNotificationRead(s, s.actorId, notifId)); }
}
