import { Component, computed, HostListener, signal } from '@angular/core';
import {
  acceptInvite, acceptOffer, activeEventEntry, addWalkin, advanceTime, answerNotice, apply,
  applyHandson, bulkCheckin, bulkPreview, cancel, cancelHandsonSlot, changeQuota, checkin,
  computeVenueTargets, createInvite, declineInvite, declineOffer, getEntry, makeLotteryPreview,
  makeVenueDraft, markAbsent, overflow, publishLottery, publishVenue, readNotice, resetState,
  setMode, setSeed, switchMethod, switchOnlineOnly, transferReserved, undoCheckin,
  waiting, confirmed,
} from './domain/engine';
import { formatTime, PEOPLE, personById, personName, SLOT_LABELS, TIME } from './domain/initial';
import { AppState, OpResult, PersonId, SlotId } from './domain/types';

type Tab = 'participant' | 'staff' | 'notice' | 'history' | 'settings';
type Panel = 'A' | 'B';
type Draft = { kind: 'offer' | 'invite' | 'absent' | 'venue' | 'onlineOnly'; key: string; label: string; baseVersion: number };

const STORAGE_KEY = 'study-meetup-demo-v1';

type Saved = { state: AppState; actor: string; tab: Tab };

interface ActionItem { id: string; label: string; hint: string }

@Component({
  selector: 'app-root',
  templateUrl: './app.html',
  styleUrl: './app.css',
})
export class App {
  readonly slots: SlotId[] = ['local', 'speaker', 'online', 'handsonX', 'handsonY', 'walkin'];
  readonly people = PEOPLE.filter((p) => p.role === 'participant');
  readonly staff = PEOPLE.filter((p) => p.role === 'staff');
  readonly panelIds: Panel[] = ['A', 'B'];
  readonly personById = personById;
  readonly labels = SLOT_LABELS;
  readonly times = TIME;
  readonly fmt = formatTime;
  readonly name = personName;
  readonly statusName = (status: string): string =>
    ({ confirmed: '確定', waiting: '待ち', offer: '回答待ち', invited: '招待中', absent: '欠席', cancelled: '取消', ended: '終了' } as Record<string, string>)[status] ?? status;

  state = signal<AppState>(this.load().state);
  actor = signal<string>(this.load().actor);
  tab = signal<Tab>(this.load().tab);
  panel = signal<Panel>('A');
  drafts = signal<Record<Panel, Draft | null>>({ A: null, B: null });
  lastResult = signal<OpResult | null>(null);
  demoOldOffer = signal<string | null>(null);
  selectedPerson = signal<PersonId>('F');
  staffTarget = signal<PersonId>('F');
  query = signal('');
  checkinNo = signal('');
  bulkText = signal('');
  reason = signal('遅刻のため');
  seedInput = signal('');
  venueContent = signal('会場を3階の大会議室に変更します。');
  quotaDraft = signal<Record<string, number>>({});

  isStaff = computed(() => this.actor().startsWith('staff'));
  phase = computed(() => {
    const now = this.state().now;
    if (now >= TIME.walkinOpen) return '当日枠・受付中';
    if (now >= TIME.checkinOpen) return '受付中';
    if (now >= TIME.applyClose) return '募集締切（受付前）';
    return '募集中';
  });
  myActive = computed(() => activeEventEntry(this.state(), this.actor()));
  myOffers = computed(() => this.state().offers.filter((o) => o.personId === this.actor() && o.status === 'pending'));
  myInvites = computed(() => this.state().invites.filter((i) => i.personId === this.actor() && i.status === 'pending'));
  myNotices = computed(() => this.state().notices.filter((n) => n.personId === this.actor()));
  unread = computed(() => this.myNotices().filter((n) => !n.read).length);
  lotteryPreview = computed(() => this.state().lotteryPreview);
  checkinRows = computed(() => bulkPreview(this.state(), this.bulkText()));
  venueTargets = computed(() => computeVenueTargets(this.state()));
  csvLines = computed(() => {
    const rows = this.state().slots.local.entries
      .filter((e) => e.status === 'confirmed')
      .map((e) => `${personById(e.personId)?.applicationNo ?? ''},${personName(e.personId)},${e.checkedIn ? '受付済み' : '未受付'}`);
    return ['申込番号,名前,受付状態', ...rows].join('\n');
  });
  reservedCount = (slot: SlotId): number => this.entriesOf(slot).filter((e) => e.status === 'offer' || e.status === 'invited').length;
  pendingOffersAll = () => this.state().offers.filter((o) => o.status === 'pending');
  versionLogText = computed(() => this.state().versionLog.map((v) => `v${v.version}: ${v.summary}`).join(' ／ '));
  overflowOf = (slot: SlotId): number => overflow(this.state(), slot);
  entriesOf = (slot: SlotId) => this.state().slots[slot].entries;
  waitingOf = (slot: SlotId) => waiting(this.state(), slot);
  confirmedOf = (slot: SlotId) => confirmed(this.state(), slot);
  entryFor = (slot: SlotId, personId: PersonId) => getEntry(this.state(), slot, personId);
  slotOf = (slot: SlotId) => this.state().slots[slot];
  actionNotice = computed(() => {
    const s = this.state();
    const id = this.actor();
    const lines: string[] = [];
    if (s.now >= TIME.applyClose) lines.push('新規申込・変更・承諾は終了しました');
    else lines.push('募集中：新規申込・変更・案内承諾が可能です');
    if (s.now >= TIME.checkinOpen) lines.push('受付開始後：運営がチェックインできます');
    if (s.now >= TIME.walkinOpen) lines.push('当日枠の開放可能時刻を過ぎました');
    if (s.offers.some((o) => o.personId === id && o.status === 'pending')) lines.push('回答待ちの案内があります');
    if (s.invites.some((i) => i.personId === id && i.status === 'pending')) lines.push('期限付き招待があります');
    return lines;
  });
  actions = computed<ActionItem[]>(() => {
    const s = this.state();
    const id = this.actor();
    const list: ActionItem[] = [];
    if (this.isStaff()) {
      list.push({ id: 'goStaff', label: '運営ツールを開く', hint: '募集・抽選・受付・欠席・会場変更' });
      return list;
    }
    if (s.now < TIME.applyClose && !activeEventEntry(s, id)) {
      list.push({ id: 'applyLocal', label: '現地一般枠に申込', hint: s.mode === 'lottery' ? '抽選応募（公開前のみ）' : '先着：空席があれば確定' });
      list.push({ id: 'applyOnline', label: 'オンライン枠に申込', hint: '先着：空席があれば確定' });
    }
    for (const offer of this.myOffers()) {
      list.push({ id: `accept:${offer.id}`, label: `案内 ${offer.id} を承諾`, hint: `期限 ${formatTime(offer.expiresAt)}・ぎりぎりは不可` });
      list.push({ id: `decline:${offer.id}`, label: `案内 ${offer.id} を辞退`, hint: '次の待ちへ案内します' });
    }
    for (const invite of this.myInvites()) {
      list.push({ id: `invite:${invite.id}`, label: `招待 ${invite.id} を承諾`, hint: `期限 ${formatTime(invite.expiresAt)}` });
      list.push({ id: `declineInvite:${invite.id}`, label: `招待 ${invite.id} を辞退`, hint: '確保枠を解放' });
    }
    const active = activeEventEntry(s, id);
    if (active && active.entry.status === 'confirmed') {
      if (active.slotId === 'local' || active.slotId === 'online') {
        const target = active.slotId === 'local' ? 'online' : 'local';
        list.push({ id: 'switch', label: `${SLOT_LABELS[target]}へ変更`, hint: '変更先に空きがあり待ちを追い越さない場合のみ' });
      }
      if (active.slotId === 'local') {
        for (const slot of ['handsonX', 'handsonY'] as const) {
          const mine = getEntry(s, slot, id);
          if (!mine) list.push({ id: `handson:${slot}`, label: `${SLOT_LABELS[slot]}に申込`, hint: '現地確定者だけ・両方待てる' });
          else if (mine.status === 'confirmed' || mine.status === 'waiting' || mine.status === 'offer') {
            list.push({ id: `cancelHandson:${slot}`, label: `${SLOT_LABELS[slot]}をキャンセル`, hint: '本体の申込は維持' });
          }
        }
      }
      if (!active.entry.checkedIn) {
        list.push({ id: `cancel:${active.slotId}`, label: `${SLOT_LABELS[active.slotId]}をキャンセル`, hint: '待ち順の先頭へ案内します' });
      } else {
        list.push({ id: 'checkedIn', label: '受付済み（本人は取消不可）', hint: '運営のみ理由を添えて取消できます' });
      }
    }
    if (!list.length) list.push({ id: 'none', label: '今できる操作はありません', hint: '運営による案内をお待ちください' });
    return list;
  });

  private load(): Saved {
    try {
      const raw = typeof localStorage === 'undefined' ? null : localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as Saved;
        if (parsed.state?.slots?.local && parsed.actor && parsed.tab) return parsed;
      }
    } catch { }
    return { state: resetState(), actor: 'A', tab: 'participant' };
  }

  private persist(): void {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ state: this.state(), actor: this.actor(), tab: this.tab() } satisfies Saved));
  }

  @HostListener('window:storage', ['$event'])
  onStorage(event: StorageEvent): void {
    if (event.key !== STORAGE_KEY || !event.newValue) return;
    try {
      const saved = JSON.parse(event.newValue) as Saved;
      this.state.set(saved.state);
      this.actor.set(saved.actor);
      this.tab.set(saved.tab);
    } catch { }
  }

  private report(result: OpResult): void {
    this.lastResult.set(result);
    this.state.set({ ...this.state() });
    if (result.ok) this.persist();
  }

  setActor(id: string): void {
    this.actor.set(id);
    this.persist();
  }

  setTab(tab: Tab): void {
    this.tab.set(tab);
    this.persist();
  }

  advance(minutes: number): void {
    this.report(advanceTime(this.state(), minutes));
  }

  runAction(id: string): void {
    const s = this.state();
    const me = this.actor();
    if (id === 'goStaff') return this.setTab('staff');
    if (id === 'none' || id === 'checkedIn') return;
    if (id.startsWith('accept:')) return this.report(acceptOffer(s, me, id.slice(7)));
    if (id.startsWith('decline:')) return this.report(declineOffer(s, me, id.slice(8)));
    if (id.startsWith('invite:')) return this.report(acceptInvite(s, me, id.slice(7)));
    if (id.startsWith('declineInvite:')) return this.report(declineInvite(s, me, id.slice(14)));
    if (id === 'applyLocal') return this.report(apply(s, me, 'local'));
    if (id === 'applyOnline') return this.report(apply(s, me, 'online'));
    if (id === 'switch') {
      const active = activeEventEntry(s, me);
      return this.report(switchMethod(s, me, active?.slotId === 'local' ? 'online' : 'local'));
    }
    if (id.startsWith('cancelHandson:')) return this.report(cancel(s, me, id.slice(14) as SlotId, me));
    if (id.startsWith('handson:')) return this.report(applyHandson(s, me, id.slice(8) as 'handsonX' | 'handsonY'));
    if (id.startsWith('cancel:')) return this.report(cancel(s, me, id.slice(7) as SlotId, me));
  }

  openDraft(kind: Draft['kind'], key: string, label: string): void {
    const p = this.panel();
    this.drafts.update((d) => ({ ...d, [p]: { kind, key, label, baseVersion: this.state().version } }));
    if (kind === 'offer') {
      const offer = this.state().offers.find((o) => o.id === key);
      if (offer) this.demoOldOffer.set(offer.id);
    }
  }

  commitDraft(p: Panel): void {
    const draft = this.drafts()[p];
    if (!draft) return;
    const s = this.state();
    let result: OpResult;
    switch (draft.kind) {
      case 'offer': result = acceptOffer(s, draft.key.split(':')[0], draft.key.split(':')[1], draft.baseVersion); break;
      case 'invite': result = acceptInvite(s, draft.key.split(':')[0], draft.key.split(':')[1]); break;
      case 'absent': result = markAbsent(s, draft.key, this.actor(), this.reason(), draft.baseVersion); break;
      case 'venue': result = publishVenue(s, draft.key, draft.baseVersion); break;
      case 'onlineOnly': result = switchOnlineOnly(s, draft.key, draft.baseVersion); break;
    }
    this.report(result);
    if (result.ok) this.drafts.update((d) => ({ ...d, [p]: null }));
  }

  demoCancelA(): void {
    const s = this.state();
    const r = cancel(s, 'A', 'local');
    if (r.ok) this.demoOldOffer.set(s.offers.find((o) => o.personId === 'C')?.id ?? null);
    this.report(r);
  }

  demoStaleAccept(): void {
    const id = this.demoOldOffer();
    if (!id) return this.report({ ok: false, message: 'まず「Aがキャンセル」を実行してください。' });
    this.report(acceptOffer(this.state(), 'C', id));
  }

  demoAcceptD(): void {
    const s = this.state();
    const offer = s.offers.find((o) => o.personId === 'D' && o.status === 'pending');
    this.report(offer ? acceptOffer(s, 'D', offer.id) : { ok: false, message: 'Dへの有効な案内がありません。' });
  }

  staffApply(target: 'local' | 'online'): void {
    this.report(apply(this.state(), this.staffTarget(), target));
  }

  staffCancel(slot: SlotId): void {
    this.report(cancel(this.state(), this.staffTarget(), slot, this.actor()));
  }

  staffCheckin(): void {
    this.report(checkin(this.state(), this.query(), this.actor(), this.checkinNo() || undefined));
  }

  staffUndo(personId: PersonId): void {
    this.report(undoCheckin(this.state(), personId, this.actor(), this.reason()));
  }

  executeBulk(): void {
    this.report(bulkCheckin(this.state(), this.bulkText(), this.actor()));
  }

  createInvite(): void {
    this.report(createInvite(this.state(), this.staffTarget(), this.actor()));
  }

  transfer(): void {
    this.report(transferReserved(this.state(), this.actor()));
  }

  setQuotaDraft(slot: SlotId, value: number): void {
    this.quotaDraft.set({ ...this.quotaDraft(), [slot]: value });
  }

  changeQuota(slot: SlotId): void {
    const value = this.quotaDraft()[slot];
    if (value === undefined) return;
    this.report(changeQuota(this.state(), slot, Number(value), this.actor()));
  }

  changeMode(mode: 'first' | 'lottery'): void {
    this.report(setMode(this.state(), mode));
  }

  changeSeed(): void {
    this.report(setSeed(this.state(), this.seedInput() || 'study-2026'));
  }

  previewLottery(): void {
    this.report(makeLotteryPreview(this.state()));
  }

  prepareLotteryDemo(): void {
    const s = this.state();
    if (s.mode !== 'lottery') this.report(setMode(s, 'lottery'));
    if (this.state().mode !== 'lottery') return;
    const s2 = this.state();
    for (const id of ['A', 'B']) {
      if (getEntry(s2, 'local', id)?.status === 'confirmed') {
        cancel(s2, id, 'local', 'staff1');
      }
    }
    for (const offer of s2.offers.filter((o) => o.slotId === 'local' && o.status === 'pending')) {
      declineOffer(s2, offer.personId, offer.id);
    }
    for (const id of ['F', 'G', 'H']) {
      if (!activeEventEntry(this.state(), id)) apply(this.state(), id, 'local');
    }
    this.report(makeLotteryPreview(this.state()));
  }

  publishLottery(id: string): void {
    this.report(publishLottery(this.state(), id, this.actor()));
  }

  previewVenue(): void {
    this.report(makeVenueDraft(this.state(), this.venueContent()));
  }

  cancelHandson(slot: 'handsonX' | 'handsonY'): void {
    this.report(cancelHandsonSlot(this.state(), slot, this.actor()));
  }

  absentCandidates() {
    return this.entriesOf('local').filter((e) => e.status === 'confirmed' && !e.checkedIn);
  }

  walkinCandidates() {
    return this.people.filter((p) => !activeEventEntry(this.state(), p.id));
  }

  markAbsent(personId: PersonId): void {
    this.openDraft('absent', personId, `${personName(personId)}を欠席扱い`);
  }

  addWalkin(personId: PersonId): void {
    this.report(addWalkin(this.state(), personId, this.actor()));
  }

  readNotice(id: string): void {
    this.report(readNotice(this.state(), id, this.actor()));
  }

  answerNotice(id: string): void {
    this.report(answerNotice(this.state(), id, this.actor()));
  }

  downloadCsv(): void {
    const blob = new Blob(['\uFEFF' + this.csvLines()], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'local-checkin.csv';
    a.click();
    URL.revokeObjectURL(url);
  }

  reset(): void {
    this.state.set(resetState());
    this.actor.set('A');
    this.tab.set('participant');
    this.drafts.set({ A: null, B: null });
    this.lastResult.set(null);
    this.demoOldOffer.set(null);
    this.persist();
  }
}
