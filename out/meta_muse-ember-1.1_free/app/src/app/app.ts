import { Component, OnInit, Signal, computed, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { CommonModule } from '@angular/common';
import { StudyStore } from './store';
import * as D from './domain';

interface PanelSnap {
  label: string; version: number; nowLabel: string;
  offerId?: string; offerPerson?: string; offerExpires?: string; offerPool?: string;
  venuePreviewId?: string; venueTargets?: string[];
  noShowPersonId?: string; noShowCheckedInAtMin: number | null;
}

@Component({
  selector: 'app-root',
  imports: [CommonModule, FormsModule],
  templateUrl: './app.html',
  styleUrl: './app.css',
})
export class App implements OnInit {
  readonly D = D;
  readonly pools: D.PoolId[] = ['venueGeneral', 'venueReserved', 'online', 'handsX', 'handsY'];
  readonly handsPools: D.HandsPool[] = ['handsX', 'handsY'];
  readonly state: Signal<D.State>;

  readonly lastResult = signal<D.OpResult | null>(null);
  readonly bulkPreviewRows = signal<D.BulkRow[]>([]);
  readonly bulkResultRows = signal<D.BulkRow[]>([]);
  readonly checkinQuery = signal('');
  readonly noShowSnap = signal<{ personId: string; checkedInAtMin: number | null; personLabel: string } | null>(null);
  readonly panel1 = signal<PanelSnap | null>(null);
  readonly panel2 = signal<PanelSnap | null>(null);
  readonly panel1Msg = signal('');
  readonly panel2Msg = signal('');

  seedInput = 42;
  inviteTarget = 'F';
  handsCancelReason = '';
  annTitle = '会場変更のお知らせ';
  annVenue = '第2会議室';
  annMessage = '会場を第1会議室から第2会議室へ変更します。受付位置も変更になります。';
  venueSwitchReason = '会場が使用不可になりました';
  undoReason = '';
  noShowReason = '来場なし';
  walkInTarget = 'H';
  bulkText = 'V-001\nV-002';
  timeStart = '17:30'; timeDeadline = '19:00'; timeReception = '19:10'; timeSameDay = '19:30';
  capInputs: Record<D.PoolId, number> = { venueGeneral: 2, venueReserved: 1, online: 2, handsX: 1, handsY: 1 };

  currentActor = computed(() => {
    const s = this.state();
    return D.personOf(s, s.actorId);
  });
  isStaffActor = computed(() => this.currentActor()?.role === 'staff');
  searchResults = computed<D.CheckinCandidate[]>(() => {
    const q = this.checkinQuery().trim();
    if (!q) return [];
    return D.searchForCheckIn(this.state(), q);
  });

  constructor(private store: StudyStore) {
    this.state = store.state;
    this.syncInputs();
  }

  ngOnInit(): void {
    window.addEventListener('storage', (e) => {
      if (e.key === 'tech-study-demo-state-v1') this.store.reloadFromStorage();
    });
  }

  private syncInputs(): void {
    const s = this.state();
    this.timeStart = D.fmt(s.recruitStartMin);
    this.timeDeadline = D.fmt(s.recruitDeadlineMin);
    this.timeReception = D.fmt(s.receptionStartMin);
    this.timeSameDay = D.fmt(s.sameDayReleaseMin);
    this.capInputs = { ...s.capacities };
  }

  private run(result: D.OpResult): void {
    this.lastResult.set(result);
    if (result.ok) this.syncInputs();
  }

  // header / clock
  onActorChange(id: string): void { this.run(this.store.setActor(id)); }
  advance(min: number): void { this.run(this.store.advanceTime(min)); }
  resetAll(): void { this.run(this.store.resetAll()); this.bulkPreviewRows.set([]); this.bulkResultRows.set([]); this.checkinQuery.set(''); }
  resetLottery(): void { this.run(this.store.resetLottery()); }

  // participant
  applyVenue(): void { this.run(this.store.applyVenueGeneral()); }
  applyOnline(): void { this.run(this.store.applyOnline()); }
  cancelMine(): void { this.run(this.store.cancelMyApplication()); }
  changeOnline(): void { this.run(this.store.changeToOnline()); }
  changeVenue(): void { this.run(this.store.changeToVenue()); }
  acceptOffer(personId: string, offerId: string): void { this.run(this.store.acceptOfferById(personId, offerId)); }
  declineOffer(personId: string, offerId: string): void { this.run(this.store.declineOfferById(personId, offerId)); }
  rejoin(pool: D.PoolId): void { this.run(this.store.rejoinWaitlist(pool)); }
  applyHands(pool: D.HandsPool): void { this.run(this.store.applyHandsOn(pool)); }
  cancelHands(pool: D.HandsPool): void { this.run(this.store.cancelHandsOnly(pool)); }
  markRead(id: string): void { this.run(this.store.markRead(id)); }

  myMain(s: D.State): D.MainApp | undefined { return D.activeMainApp(s, s.actorId); }
  myLatest(s: D.State): D.MainApp | undefined { return D.latestMainApp(s, s.actorId); }
  myOffer(s: D.State): D.Offer | undefined { return s.offers.find(o => o.personId === s.actorId && o.status === 'pending'); }
  myHands(s: D.State, pool: D.HandsPool): D.HandsApp | undefined { return D.activeHandsApp(s, s.actorId, pool); }
  myNotifications(s: D.State): D.AppNotification[] {
    return [...s.notifications].filter(n => n.personId === s.actorId).reverse();
  }
  unreadCount(s: D.State): number { return s.notifications.filter(n => n.personId === s.actorId && !n.read).length; }
  canRejoinMain(s: D.State): boolean {
    const a = this.myLatest(s);
    return !!a && (a.status === 'offerExpired' || a.status === 'declinedOffer');
  }
  canRejoinHands(s: D.State, pool: D.HandsPool): boolean {
    return [...s.handsApps].reverse().some(a => a.personId === s.actorId && a.pool === pool && (a.status === 'offerExpired' || a.status === 'declinedOffer'))
      && !D.activeHandsApp(s, s.actorId, pool);
  }

  phaseLabel(s: D.State): string {
    if (s.venueClosed) return '現地取りやめ（オンラインのみ）';
    if (s.nowMin < s.recruitStartMin) return '募集開始前';
    if (s.nowMin < s.recruitDeadlineMin) return '募集中';
    if (s.nowMin < s.receptionStartMin) return '募集締切後・受付開始前';
    if (s.nowMin < s.sameDayReleaseMin) return '受付中';
    return '受付中・当日枠の開放可能時刻を過ぎた';
  }
  availableNow(s: D.State): string[] {
    const out: string[] = [];
    const actor = D.personOf(s, s.actorId);
    if (D.recruitmentOpen(s)) out.push('新規申込・参加方法変更・繰り上げ案内への回答が可能です');
    else if (s.nowMin < s.recruitStartMin) out.push('募集開始前: 先着/抽選の方式設定と設定変更が可能です');
    else out.push('募集締切後は新規申込・参加方法変更・新しい案内はできません（確定者は維持）');
    if (actor?.role === 'staff') {
      if (s.nowMin >= s.receptionStartMin) out.push('運営: 現地確定者の受付・一括受付が可能です');
      else out.push('運営: 受付はまだ開始前です');
      if (s.nowMin >= s.sameDayReleaseMin) out.push('運営: 未受付の一般参加者を欠席扱いにし、当日枠へ登録できます');
      if (s.nowMin < s.receptionStartMin && !s.venueClosed) out.push('運営: 現地取りやめ（オンラインのみ）のプレビュー・確定が可能です');
    }
    const offer = this.myOffer(s);
    if (offer) out.push(`あなたへの案内 ${offer.id}（${D.POOL_LABEL[offer.pool]}・期限 ${D.fmt(offer.expiresAtMin)}）に回答できます`);
    return out;
  }

  // staff settings
  applyTimes(): void {
    const pairs: Array<[D.State['recruitStartMin'] extends number ? 'recruitStartMin' | 'recruitDeadlineMin' | 'receptionStartMin' | 'sameDayReleaseMin' : never, string]> = [
      ['recruitStartMin', this.timeStart], ['recruitDeadlineMin', this.timeDeadline],
      ['receptionStartMin', this.timeReception], ['sameDayReleaseMin', this.timeSameDay],
    ];
    let last: D.OpResult = { ok: true, message: '時刻設定を反映しました。' };
    for (const [field, val] of pairs) {
      const min = D.parseTime(val);
      if (min === null) { this.run({ ok: false, message: `時刻の形式が不正です: ${val}` }); return; }
      last = this.store.updateTime(field, min);
    }
    this.run(last);
  }
  setCapacity(pool: D.PoolId): void { this.run(this.store.setCapacity(pool, Number(this.capInputs[pool]))); }
  setMode(mode: 'fcfs' | 'lottery'): void { this.run(this.store.setGeneralMode(mode)); }
  transferReserved(): void { this.run(this.store.transferReserved()); }
  sendInvite(): void { this.run(this.store.sendInvitation(this.inviteTarget)); }
  cancelHandsSession(pool: D.HandsPool): void { this.run(this.store.cancelHandsSession(pool, this.handsCancelReason)); }

  // lottery
  doPreviewLottery(): void { this.run(this.store.previewLottery(Number(this.seedInput))); }
  doPublishLottery(): void {
    const s = this.state();
    if (!s.lotteryPreview) { this.run({ ok: false, message: '先にプレビューしてください。' }); return; }
    this.run(this.store.publishLottery(s.lotteryPreview.id));
  }
  lotteryStaleReason(s: D.State): string {
    const p = s.lotteryPreview; if (!p || p.published) return '';
    const nowIds = D.currentLotteryApplicants(s).map(a => a.personId).sort().join(',');
    const prevIds = [...p.applicantIds].sort().join(',');
    if (nowIds !== prevIds) return '応募者が変わったため、このプレビューは公開できません（新しいプレビューが必要です）。';
    if (s.capacities.venueGeneral !== p.capacitySnapshot) return '定員が変わったため、このプレビューは公開できません。';
    return '';
  }

  // announcements & venue switch
  createDraft(): void { this.run(this.store.createAnnouncement(this.annTitle, this.annVenue, this.annMessage)); }
  previewAnn(id: string): void { this.run(this.store.previewAnnouncement(id)); }
  publishAnn(id: string): void { this.run(this.store.publishAnnouncement(id)); }
  previewSwitch(): void { this.run(this.store.previewVenueSwitch()); }
  confirmSwitch(): void {
    const s = this.state();
    if (!s.venueSwitchPreview) { this.run({ ok: false, message: '先に影響をプレビューしてください。' }); return; }
    this.run(this.store.confirmVenueSwitch(s.venueSwitchPreview.id, this.venueSwitchReason));
  }
  switchStale(s: D.State): string {
    const p = s.venueSwitchPreview; if (!p) return '';
    const cur = D.computeVenueSwitchImpact(s);
    return cur.targetIds.join(',') === p.targetIds.join(',') ? '' : `対象が変わっています（プレビュー: ${p.targetIds.join(', ') || 'なし'}／現在: ${cur.targetIds.join(', ') || 'なし'}）。再プレビューして再確認してください。`;
  }

  // check-in
  searchCheckin(q: string): void { this.checkinQuery.set(q); }
  checkInPerson(pid: string): void { this.run(this.store.checkInByPerson(pid)); }
  checkInTicket(t: string): void { this.run(this.store.checkInByTicket(t)); }
  checkInByNameOnly(name: string): void { this.run(this.store.checkInByName(name)); }
  doUndo(pid: string): void { this.run(this.store.undoCheckIn(pid, this.undoReason)); }
  bulkLines(): string[] { return this.bulkText.split(/\n/).map(x => x.trim()).filter(Boolean); }
  bulkPreview(): void {
    this.bulkPreviewRows.set(D.classifyBulkCheckIn(this.state(), this.bulkLines()));
    this.lastResult.set({ ok: true, message: '一括受付をプレビューしました。実行時は最新状態で再判定します。' });
  }
  bulkExecute(): void {
    const out = this.store.executeBulk(this.bulkLinesRaw());
    this.bulkResultRows.set(out.rows);
    this.run(out.result);
  }
  private bulkLinesRaw(): string[] { return this.bulkText.split(/\n/); }
  downloadCsv(): void {
    const csv = D.buildCheckInCsv(this.state());
    const blob = new Blob(['\ufeff' + csv], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = 'checkin-roster.csv'; a.click();
    URL.revokeObjectURL(url);
    this.lastResult.set({ ok: true, message: '現地確定者全員の受付名簿CSVを出力しました（検索条件の影響を受けません）。' });
  }

  // no-show / walk-in
  openNoShow(pid: string): void {
    const s = this.state();
    const app = D.activeMainApp(s, pid);
    this.noShowSnap.set({ personId: pid, checkedInAtMin: app?.checkedInAtMin ?? null, personLabel: D.personLabel(s, pid) });
  }
  confirmNoShow(): void {
    const snap = this.noShowSnap();
    if (!snap) return;
    this.run(this.store.markNoShow(snap.personId, this.noShowReason, { checkedInAtMin: snap.checkedInAtMin }));
    this.noShowSnap.set(null);
  }
  restoreNoShow(pid: string): void { this.run(this.store.restoreNoShow(pid)); }
  registerWalkIn(): void { this.run(this.store.registerWalkIn(this.walkInTarget)); }

  // two operation panels (stale screen reproduction)
  capturePanel(which: 1 | 2): void {
    const s = this.state();
    const offer = s.offers.find(o => o.status === 'pending' && o.personId === s.actorId)
      ?? s.offers.find(o => o.status === 'pending');
    const noShowCandidate = D.noShowEligible(s)[0];
    const snap: PanelSnap = {
      label: which === 1 ? 'パネル1' : 'パネル2',
      version: s.version, nowLabel: D.fmt(s.nowMin),
      offerId: offer?.id, offerPerson: offer?.personId,
      offerExpires: offer ? D.fmt(offer.expiresAtMin) : undefined,
      offerPool: offer ? D.POOL_LABEL[offer.pool] : undefined,
      venuePreviewId: s.venueSwitchPreview?.id,
      venueTargets: s.venueSwitchPreview?.targetIds,
      noShowPersonId: noShowCandidate?.personId,
      noShowCheckedInAtMin: noShowCandidate?.checkedInAtMin ?? null,
    };
    if (which === 1) { this.panel1.set(snap); this.panel1Msg.set(''); } else { this.panel2.set(snap); this.panel2Msg.set(''); }
  }
  panelAccept(which: 1 | 2): void {
    const snap = which === 1 ? this.panel1() : this.panel2();
    if (!snap?.offerId || !snap.offerPerson) { this.setPanelMsg(which, 'スナップショット取得時に案内がありませんでした。再取得してください。'); return; }
    const r = this.store.acceptOfferById(snap.offerPerson, snap.offerId, snap.offerPerson);
    this.setPanelMsg(which, `${r.ok ? '成功' : '拒否'}: ${r.message}`);
    this.lastResult.set(r);
  }
  panelVenueSwitch(which: 1 | 2): void {
    const snap = which === 1 ? this.panel1() : this.panel2();
    if (!snap?.venuePreviewId) { this.setPanelMsg(which, 'スナップショット取得時に開催変更プレビューがありませんでした。'); return; }
    const r = this.store.confirmVenueSwitch(snap.venuePreviewId, this.venueSwitchReason || 'パネルからの確定');
    this.setPanelMsg(which, `${r.ok ? '成功' : '拒否'}: ${r.message}`);
    this.lastResult.set(r);
  }
  panelNoShow(which: 1 | 2): void {
    const snap = which === 1 ? this.panel1() : this.panel2();
    if (!snap?.noShowPersonId) { this.setPanelMsg(which, 'スナップショット取得時に対象者がいませんでした（当日枠の開放時刻・未受付の一般参加者を確認）。'); return; }
    const r = this.store.markNoShow(snap.noShowPersonId, this.noShowReason, { checkedInAtMin: snap.noShowCheckedInAtMin });
    this.setPanelMsg(which, `${r.ok ? '成功' : '拒否'}: ${r.message}`);
    this.lastResult.set(r);
  }
  private setPanelMsg(which: 1 | 2, msg: string): void {
    if (which === 1) this.panel1Msg.set(msg); else this.panel2Msg.set(msg);
  }
  panelDiff(snap: PanelSnap | null): string {
    const s = this.state();
    if (!snap) return '';
    const parts: string[] = [`スナップショット版 v${snap.version}（${snap.nowLabel}）→ 現在 v${s.version}（${D.fmt(s.nowMin)}）`];
    if (snap.offerId) {
      const cur = s.offers.find(o => o.id === snap.offerId);
      parts.push(`案内 ${snap.offerId}: ${cur ? cur.status : 'なし'}` + (cur?.status === 'pending' ? `（期限 ${D.fmt(cur.expiresAtMin)}）` : ''));
    }
    if (snap.venuePreviewId) {
      const cur = D.computeVenueSwitchImpact(s);
      parts.push(`開催変更の対象: スナップショット ${snap.venueTargets?.join(', ') || 'なし'}／現在 ${cur.targetIds.join(', ') || 'なし'}`);
    }
    if (snap.noShowPersonId) {
      const app = D.activeMainApp(s, snap.noShowPersonId);
      parts.push(`欠席対象 ${snap.noShowPersonId}: 受付=${app?.checkedInAtMin !== null && app?.checkedInAtMin !== undefined ? D.fmt(app.checkedInAtMin) : '未受付'}／欠席扱い=${app?.noShow ? '済み' : 'いいえ'}`);
    }
    return parts.join('／');
  }

  // pool display helpers
  poolConfirmedMain(s: D.State, pool: D.MainPool): D.MainApp[] { return D.effectiveConfirmedMain(s, pool); }
  poolConfirmedHands(s: D.State, pool: D.HandsPool): D.HandsApp[] { return s.handsApps.filter(a => a.pool === pool && a.status === 'confirmed'); }
  poolWaitersMain(s: D.State, pool: D.MainPool): D.MainApp[] { return D.mainWaiters(s, pool); }
  poolWaitersHands(s: D.State, pool: D.HandsPool): D.HandsApp[] { return D.handsWaiters(s, pool); }
  poolOffers(s: D.State, pool: D.PoolId): D.Offer[] { return D.pendingOffers(s, pool); }
  statusLabel(status: string): string {
    const map: Record<string, string> = {
      confirmed: '確定', waiting: '待ち', offered: '案内回答待ち', invited: '招待回答待ち',
      lotteryApplied: '抽選応募中', cancelled: 'キャンセル', declinedOffer: '案内を辞退',
      offerExpired: '案内期限切れ', waitEnded: '待ち終了', venueCancelled: '現地取りやめで終了',
      changed: '変更済み', declinedInvite: '招待を辞退', handsCancelled: 'ハンズオン中止',
      releasedByOtherHands: '片方確定で解放', venueReleased: '現地離脱で解放',
    };
    return map[status] ?? status;
  }
  reverseHistory(s: D.State): D.HistoryEntry[] { return [...s.history].reverse(); }
  unappliedParticipants(s: D.State): D.Person[] {
    return s.persons.filter(p => p.role === 'participant' && !D.activeMainApp(s, p.id));
  }
  inviteCandidates(s: D.State): D.Person[] { return this.unappliedParticipants(s); }
}
