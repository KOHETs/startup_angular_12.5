import { CommonModule } from '@angular/common';
import { Component } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MeetupEngine, MeetupState, MainMode, MainSignup, PEOPLE, Preview, WorkshopId } from './meetup-engine';

@Component({
  selector: 'app-root', standalone: true, imports: [CommonModule, FormsModule],
  templateUrl: './app.component.html'
})
export class AppComponent {
  readonly engine = new MeetupEngine(localStorage);
  readonly people = PEOPLE;
  readonly workshopKeys: WorkshopId[] = ['X', 'Y'];
  currentId = 'A';
  view: 'participant' | 'operator' = 'participant';
  operatorTab: 'overview' | 'checkin' | 'history' = 'overview';
  checkinQuery = '';
  batchIds = '';
  batchResult: Array<{ value: string; result: string }> = [];
  lotteryPreview?: ReturnType<MeetupEngine['previewLottery']>;
  venuePreview?: Preview;
  onsitePreview?: Preview;
  venueDraftInput = this.engine.state.venueDraft;
  venueReason = '設備トラブルのため、会場をオンライン配信のみへ変更します。';
  absentSignupId = '';
  absentVersion = -1;
  absentReason = '集合時刻までに来場が確認できませんでした';
  invitePerson = 'S1';
  selectedWalkIn = 'F';
  toast = '';

  get state(): MeetupState { return this.engine.state; }
  get person() { return this.engine.person(this.currentId); }
  get mySignup() { return this.engine.signupFor(this.currentId); }
  get myNotices() { return this.state.notices.filter((notice) => notice.personId === this.currentId); }
  get myWorkshops() { return this.state.workshops.filter((item) => item.personId === this.currentId); }
  get onsiteRoster() { return this.state.signups.filter((item) => item.mode === 'onsite' && item.status === 'confirmed' && item.route !== 'day'); }
  get lotteryApplicants() { return this.state.signups.filter((item) => item.mode === 'onsite' && item.route === 'general' && item.status === 'waiting'); }
  get pendingOffers() { return this.state.signups.filter((item) => item.status === 'offered'); }
  get queuedSignups() { return this.state.signups.filter((item) => item.status === 'waiting' || item.status === 'offered').sort((a, b) => (a.waitOrder ?? 0) - (b.waitOrder ?? 0)); }
  get waitingCount() { return this.state.signups.filter((item) => item.status === 'waiting').length; }
  get checkinPendingCount() { return this.onsiteRoster.filter((item) => !item.checkedIn).length; }
  get unreadCount() { return this.myNotices.filter((item) => !item.read).length; }
  get onlineOccupied() { return this.state.signups.filter((item) => item.mode === 'online' && ['confirmed', 'offered'].includes(item.status)).length; }
  get onlineWaiting() { return this.state.signups.filter((item) => item.mode === 'online' && item.status === 'waiting').length; }
  get onsiteWaiting() { return this.state.signups.filter((item) => item.mode === 'onsite' && item.status === 'waiting').length; }
  get onsiteOffered() { return this.state.signups.filter((item) => item.mode === 'onsite' && item.status === 'offered').length; }
  get pendingCount() { return this.state.signups.filter((item) => item.status === 'waiting' || item.status === 'offered').length; }
  get batchDisplayRows(): Array<{ value: string; status: string; result: string }> {
    return this.batchResult.length
      ? this.batchResult.map((row) => ({ value: row.value, status: row.result, result: row.result }))
      : this.previewBatch().map((row) => ({ value: row.value, status: row.status, result: row.status }));
  }
  get noShowCandidates() { return this.onsiteRoster.filter((item) => item.route === 'general' && !item.checkedIn && !item.absentReason); }
  get hasNoShowCandidates() { return this.noShowCandidates.length > 0; }
  get hasWaitingSignups() { return this.waitingCount > 0; }
  get inviteForCurrent() { return this.state.invites.find((item) => item.personId === this.currentId && item.status === 'pending'); }
  get checkinRows() { return this.engine.searchCheckin(this.checkinQuery); }
  get generalOnsite() { return this.state.signups.filter((item) => item.mode === 'onsite' && item.route === 'general' && ['confirmed', 'offered'].includes(item.status)).length; }
  get onsitePercent() { return Math.min(100, this.engine.mainCapacity('onsite') ? this.generalOnsite / this.engine.mainCapacity('onsite') * 100 : 100); }

  run(action: () => unknown): void { action(); this.engine.persist(); this.toast = this.state.lastMessage; }
  setCurrent(id: string): void { this.currentId = id; this.toast = ''; }
  setView(view: 'participant' | 'operator'): void { this.view = view; this.toast = ''; }
  signup(mode: MainMode): void { this.run(() => this.engine.apply(this.currentId, mode)); }
  cancel(): void { this.run(() => this.engine.cancel(this.currentId)); }
  acceptCurrentOffer(token?: string): void { this.run(() => this.engine.acceptOffer(this.currentId, token)); }
  declineCurrentOffer(token?: string): void { this.run(() => this.engine.declineOffer(this.currentId, token)); }
  switchMy(mode: MainMode): void { this.run(() => this.engine.switchMode(this.currentId, mode)); }
  answerInvite(accept: boolean): void { const invite = this.inviteForCurrent; if (invite) this.run(() => this.engine.answerInvite(this.currentId, invite.token, accept)); }
  advance(minutes: number): void { this.run(() => this.engine.advance(minutes)); }
  setAllocation(value: 'first-come' | 'lottery'): void { this.run(() => this.engine.setAllocation(value)); }
  loadLotteryDemo(): void { this.engine.loadLotteryDemo(); this.lotteryPreview = undefined; this.toast = this.state.lastMessage; }
  showLotteryPreview(): void { this.lotteryPreview = this.engine.previewLottery(); }
  publishLottery(): void { if (this.lotteryPreview) { this.run(() => this.engine.publishLottery(this.lotteryPreview!.fingerprint)); this.lotteryPreview = undefined; } }
  answerNotice(noticeId: string): void { this.engine.markRead(noticeId); this.engine.persist(); }
  retryNoticeOffer(token: string): void { this.run(() => this.engine.acceptOffer(this.currentId, token)); }
  applyWorkshop(workshop: WorkshopId): void { this.run(() => this.engine.applyWorkshop(this.currentId, workshop)); }
  acceptWorkshop(workshop: WorkshopId): void { this.run(() => this.engine.acceptWorkshop(this.currentId, workshop)); }
  cancelWorkshop(workshop: WorkshopId): void { this.run(() => this.engine.cancelWorkshop(this.currentId, workshop)); }
  workshopOccupancy(key: string): number { return this.state.workshops.filter((w) => w.workshop === key && (w.status === 'confirmed' || w.status === 'offered')).length; }
  activeMyWorkshop(key: string) { return this.myWorkshops.find((w) => w.workshop === key && ['confirmed', 'waiting', 'offered'].includes(w.status)); }
  myWorkshopStatus(key: string) { return this.myWorkshops.find((w) => w.workshop === key && ['confirmed', 'waiting', 'offered', 'ended'].includes(w.status)); }
  workshopIsOffered(key: string): boolean { return this.myWorkshops.some((w) => w.workshop === key && w.status === 'offered'); }
  workshopStatusLabel(key: string): string { const item = this.myWorkshopStatus(key); return item ? this.statusLabel(item.status) : ''; }
  isWorkshopWaiting(key: string): boolean { return this.activeMyWorkshop(key)?.status === 'waiting'; }
  cancelWorkshopByStaff(key: string): void { this.run(() => this.engine.cancelWorkshopByStaff(key as WorkshopId)); }
  adjustCapacity(key: 'onsite' | 'online' | 'reserved' | 'X' | 'Y', event: Event): void {
    const value = Number((event.target as HTMLInputElement).value); this.run(() => this.engine.setCapacity(key, value));
  }
  invite(): void { this.run(() => this.engine.createInvite(this.invitePerson)); }
  transferReserved(): void { this.run(() => this.engine.transferReservedToGeneral()); }
  publishVenue(): void { if (this.venuePreview) { this.run(() => this.engine.publishVenue(this.venuePreview!.fingerprint)); this.venuePreview = undefined; } }
  makeVenuePreview(): void { this.state.venueDraft = this.venueDraftInput; this.venuePreview = this.engine.venuePreview(); this.engine.persist(); }
  syncVenueDraft(): void { if (this.state.venueDraft !== this.venueDraftInput) { this.state.venueDraft = this.venueDraftInput; this.state.venueVersion++; this.engine.persist(); } }
  makeOnsitePreview(): void { this.onsitePreview = this.engine.onsiteImpact(); }
  endOnsite(): void { if (this.onsitePreview) this.run(() => this.engine.endOnsite(this.onsitePreview!.fingerprint, this.venueReason)); this.onsitePreview = undefined; }
  changeTime(field: 'openAt' | 'closeAt' | 'checkinAt' | 'dayReleaseAt', event: Event): void {
    const value = (event.target as HTMLInputElement).value.split(':').map(Number);
    this.state[field] = value[0]! * 60 + value[1]!; this.state.eventVersion++; this.engine.persist();
  }
  checkIn(id: string): void { this.run(() => this.engine.checkIn(id)); }
  previewBatch() { return this.engine.previewBatch(this.batchIds); }
  runBatch(): void { this.batchResult = this.engine.runBatch(this.batchIds); this.toast = this.state.lastMessage; }
  downloadCsv(): void {
    const blob = new Blob(['\uFEFF' + this.engine.csv()], { type: 'text/csv;charset=utf-8' });
    const link = document.createElement('a'); link.href = URL.createObjectURL(blob); link.download = 'meetup-checkin.csv'; link.click(); URL.revokeObjectURL(link.href);
  }
  captureAbsence(signup: MainSignup): void { this.absentSignupId = signup.id; this.absentVersion = signup.version; }
  commitAbsence(): void { this.run(() => this.engine.markAbsent(this.absentSignupId, this.absentVersion, this.absentReason)); this.absentSignupId = ''; }
  staleCheckin(): void { this.run(() => this.engine.checkIn(this.absentSignupId)); }
  walkIn(): void { this.run(() => this.engine.acceptWalkIn(this.selectedWalkIn)); }
  staffName(id: string): string { return this.engine.person(id).name; }
  statusLabel(status: string): string { return ({ confirmed: '確定', waiting: '待ち', offered: '回答待ち', cancelled: 'キャンセル', absent: '欠席', ended: '終了' } as Record<string, string>)[status] ?? status; }
  noticeCount(id: string): number { return this.state.notices.filter((notice) => notice.personId === id && !notice.read).length; }
  timeValue(key: 'openAt' | 'closeAt' | 'checkinAt' | 'dayReleaseAt'): string { return this.engine.clock(this.state[key]); }
}
