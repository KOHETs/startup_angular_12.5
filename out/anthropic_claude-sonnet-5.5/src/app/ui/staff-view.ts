import { Component, computed, input, signal } from '@angular/core';
import {
  ActorId,
  BulkResultRow,
  BulkRow,
  buildRosterCsv,
  cancelHandsOnSlot,
  Candidate,
  checkedInCount,
  checkIn,
  classifyBulk,
  computeLottery,
  confirmOnlineOnly,
  executeBulk,
  fmt,
  freeSeats,
  generateLotteryPreview,
  HandsOnSlot,
  inviteStaff,
  markAbsent,
  noticeAudience,
  noticeFingerprint,
  OnlineOnlyImpact,
  overflow,
  PEOPLE,
  PersonId,
  personLabel,
  phaseOf,
  previewOnlineOnly,
  publishLottery,
  publishNotice,
  rosterEntries,
  rosterState,
  saveNoticeDraft,
  searchRoster,
  setCapacity,
  setOnsiteMode,
  setSchedule,
  setSeed,
  SLOT_LABEL,
  SlotId,
  STATUS_LABEL,
  transferStaffToGeneral,
  undoCheckIn,
  walkinRegister,
  waitingQueue,
  walkinStarted,
  checkinStarted,
  parseHm,
  Entry,
  used,
} from '../domain';
import { PanelCtx } from './panel-ctx';
import { RefTag } from './ref-tag';

type Tab = 'status' | 'lottery' | 'venue' | 'checkin';

interface NoticePreview {
  draftId: string;
  fingerprint: string;
  venue: string;
  message: string;
  audience: PersonId[];
}

interface SlotRow {
  slot: SlotId;
  cap: number;
  confirmed: number;
  offered: number;
  free: number;
  overflow: number;
  queue: Entry[];
}

@Component({
  selector: 'app-staff-view',
  imports: [RefTag],
  templateUrl: './staff-view.html',
})
export class StaffView {
  readonly ctx = input.required<PanelCtx>();
  readonly staff = input.required<ActorId>();

  protected readonly tab = signal<Tab>('status');
  protected readonly people = PEOPLE;
  protected readonly label = personLabel;
  protected readonly fmt = fmt;
  protected readonly slotLabel = SLOT_LABEL;
  protected readonly statusLabel = STATUS_LABEL;
  protected readonly slots: SlotId[] = ['onsite', 'staff', 'online', 'hx', 'hy'];

  protected readonly s = computed(() => this.ctx().view());
  protected readonly phase = computed(() => phaseOf(this.s()));
  protected readonly checkinOpen = computed(() => checkinStarted(this.s()));
  protected readonly walkinOpen = computed(() => walkinStarted(this.s()));

  protected readonly rows = computed<SlotRow[]>(() => {
    const s = this.s();
    return this.slots.map((slot) => ({
      slot,
      cap: s.caps[slot],
      confirmed: s.entries.filter((e) => e.slot === slot && e.status === 'confirmed').length,
      offered: s.entries.filter((e) => e.slot === slot && e.status === 'offered').length,
      free: freeSeats(s, slot),
      overflow: overflow(s, slot),
      queue: waitingQueue(s, slot),
    }));
  });
  protected readonly staffUnused = computed(() => this.s().caps.staff - used(this.s(), 'staff'));

  // ---- 日程・方式・枠
  protected hm(minutes: number): string {
    return fmt(minutes);
  }
  protected inputTime(minutes: number): string {
    return fmt(minutes).slice(-5);
  }

  protected saveSchedule(vals: Record<'openAt' | 'closeAt' | 'checkinAt' | 'walkinAt', string>): void {
    const patch: Record<string, number> = {};
    for (const [k, v] of Object.entries(vals)) {
      const m = parseHm(v);
      if (m === null) return void this.ctx().feedback.set({ kind: 'error', text: `${k} は HH:MM で入力してください`, changes: [] });
      patch[k] = m;
    }
    this.ctx().run('日程を保存', (st) => setSchedule(st, { actor: this.staff(), patch }));
  }

  protected setMode(mode: 'fcfs' | 'lottery'): void {
    this.ctx().run(`現地一般枠を${mode === 'lottery' ? '抽選' : '先着'}に設定`, (st) => setOnsiteMode(st, { actor: this.staff(), mode }));
  }

  protected changeCap(slot: SlotId, value: string): void {
    this.ctx().run(`${SLOT_LABEL[slot]}の定員変更`, (st) => setCapacity(st, { actor: this.staff(), slot, cap: Number(value) }));
  }

  protected invite(personId: string): void {
    this.ctx().run('招待', (st) => inviteStaff(st, { actor: this.staff(), personId: personId as PersonId }));
  }

  protected transfer(count: string): void {
    this.ctx().run('確保枠を一般枠へ移管', (st) => transferStaffToGeneral(st, { actor: this.staff(), count: Number(count) }));
  }

  protected cancelHandsOn(slot: string, reason: string): void {
    this.ctx().run('ハンズオン中止', (st) => cancelHandsOnSlot(st, { actor: this.staff(), slot: slot as HandsOnSlot, reason }));
  }

  // ---- 抽選
  protected readonly lotteryFp = signal<string | null>(null);
  protected readonly lottery = computed(() => computeLottery(this.s()));
  protected readonly storedPreview = computed(() => this.s().lottery.preview);

  protected changeSeed(seed: string): void {
    this.ctx().run('シード変更', (st) => setSeed(st, { actor: this.staff(), seed }));
  }
  protected makePreview(): void {
    const r = this.ctx().run('抽選プレビュー作成', (st) => generateLotteryPreview(st, { actor: this.staff() }));
    if (r.ok) this.lotteryFp.set(r.data.fingerprint);
  }
  protected publish(): void {
    // 「画面に見せたプレビュー」の fingerprint を送る。古い画面なら最新の入力と食い違って拒否される。
    const fp = this.lotteryFp() ?? this.storedPreview()?.fingerprint;
    this.ctx().run('抽選結果の公開', (st) => publishLottery(st, { actor: this.staff(), fingerprint: fp }));
  }

  // ---- 開催変更
  protected readonly noticePreview = signal<NoticePreview | null>(null);
  protected readonly onlinePreview = signal<OnlineOnlyImpact | null>(null);
  protected readonly reasonText = signal('');

  protected previewNotice(venue: string, message: string): void {
    const r = this.ctx().run('会場変更の下書き保存', (st) => saveNoticeDraft(st, { actor: this.staff(), venue, message }));
    if (!r.ok) return;
    const latest = this.ctx().store.state();
    this.noticePreview.set({
      draftId: r.data.draftId,
      fingerprint: noticeFingerprint(latest, venue.trim(), message.trim()),
      venue: venue.trim(),
      message: message.trim(),
      audience: noticeAudience(latest),
    });
  }

  protected publishNoticeNow(): void {
    const p = this.noticePreview();
    if (!p) return;
    const r = this.ctx().run('会場変更の公開', (st) => publishNotice(st, { actor: this.staff(), draftId: p.draftId, fingerprint: p.fingerprint }));
    if (r.ok) this.noticePreview.set(null);
    else if (r.code === 'stale-preview') {
      const d = r.data as { audience: PersonId[]; fingerprint: string };
      this.noticePreview.set({ ...p, audience: d.audience, fingerprint: d.fingerprint }); // 新しい対象を見せて再確認
    }
  }

  protected previewOnline(): void {
    this.onlinePreview.set(previewOnlineOnly(this.ctx().store.state()));
  }

  protected confirmOnline(reason: string): void {
    const p = this.onlinePreview();
    if (!p) return;
    const r = this.ctx().run('現地開催の取りやめ', (st) => confirmOnlineOnly(st, { actor: this.staff(), reason, fingerprint: p.fingerprint }));
    if (r.ok) this.onlinePreview.set(null);
    else if (r.code === 'stale-preview') this.onlinePreview.set(r.data as OnlineOnlyImpact); // 新しい対象を見せて再確認
  }

  protected names(ids: PersonId[]): string {
    return ids.map((i) => personLabel(i)).join('、') || 'なし';
  }

  // ---- 受付
  protected readonly query = signal('');
  protected readonly candidates = computed<Candidate[]>(() => searchRoster(this.s(), this.query()));
  protected readonly bulkText = signal('');
  protected readonly bulkPreview = computed<BulkRow[]>(() => classifyBulk(this.s(), this.bulkText()));
  protected readonly bulkResult = signal<BulkResultRow[] | null>(null);
  protected readonly absentTarget = signal<{ appNo: string; name: string; seenRev: number } | null>(null);
  protected readonly undoTarget = signal<string | null>(null);
  protected readonly roster = computed(() => rosterEntries(this.s()));
  protected readonly checkedIn = computed(() => checkedInCount(this.s()));
  protected readonly unapplied = computed(() =>
    PEOPLE.filter((p) => !this.s().entries.some((e) => e.personId === p.id && ['confirmed', 'waiting', 'offered', 'lottery', 'absent'].includes(e.status) && e.slot !== 'hx' && e.slot !== 'hy')),
  );

  protected doCheckIn(appNo: string): void {
    this.ctx().run(`受付 ${appNo}`, (st) => checkIn(st, { actor: this.staff(), appNo }));
  }

  protected runBulk(): void {
    const text = this.bulkText();
    const r = this.ctx().run('一括受付', (st) => executeBulk(st, { actor: this.staff(), text }));
    if (r.ok) this.bulkResult.set(r.data.rows);
  }

  protected openAbsent(e: Entry): void {
    this.absentTarget.set({ appNo: e.appNo!, name: personLabel(e.personId), seenRev: this.ctx().seenRev() });
  }

  protected confirmAbsent(reason: string): void {
    const t = this.absentTarget();
    if (!t) return;
    const r = this.ctx().run(`欠席扱い ${t.appNo}`, (st) => markAbsent(st, { actor: this.staff(), appNo: t.appNo, reason, seenRev: t.seenRev }));
    if (r.ok) this.absentTarget.set(null);
  }

  protected confirmUndo(appNo: string, reason: string): void {
    const r = this.ctx().run(`受付取消 ${appNo}`, (st) => undoCheckIn(st, { actor: this.staff(), appNo, reason }));
    if (r.ok) this.undoTarget.set(null);
  }

  protected walkin(personId: string): void {
    this.ctx().run('当日受付枠で確定・受付', (st) => walkinRegister(st, { actor: this.staff(), personId: personId as PersonId }));
  }

  protected downloadCsv(): void {
    // 画面の検索条件には関係なく、最新の現地確定者全員を出力する
    const csv = '\uFEFF' + buildRosterCsv(this.ctx().store.state());
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = 'onsite-roster.csv';
    a.click();
    URL.revokeObjectURL(url);
  }

  protected canAbsent(e: Entry): boolean {
    return this.walkinOpen() && e.slot === 'onsite' && e.status === 'confirmed' && e.checkedInAt === undefined;
  }

  protected rosterStateOf = rosterState;

  protected readonly bulkPreviewLabel: Record<BulkRow['outcome'], string> = {
    ready: '受付可能',
    done: '受付済み',
    ineligible: '対象外',
    unknown: '不明',
    duplicate: '入力内で重複',
  };
  protected readonly bulkResultLabel: Record<BulkResultRow['outcome'], string> = {
    checked: '受付した',
    done: '受付済み',
    ineligible: '対象外',
    unknown: '不明',
    duplicate: '入力内で重複',
  };
  protected readonly anyOverflow = computed(() => this.rows().some((r) => r.overflow > 0));
}
