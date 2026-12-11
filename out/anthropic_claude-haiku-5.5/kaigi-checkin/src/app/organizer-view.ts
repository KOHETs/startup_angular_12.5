import { Component, computed, inject, signal } from '@angular/core';
import {
  checkIn,
  checkInBulk,
  checkInReason,
  freeSeats,
  markAbsent,
  previewBulk,
  previewLottery,
  publishLottery,
  revokeCheckIn,
  searchEntries,
  setCapacity,
  setLotterySeed,
  slotSummary,
  suspendHandson,
  walkIn,
  waitQueue,
} from './domain/engine';
import { rosterCsv } from './domain/csv';
import { fmt } from './domain/time';
import { BulkLine, Entry, LotteryPreview, Outcome, SlotId, SLOT_LABEL, State } from './domain/types';
import { STATUS_LABEL } from './participant-view';
import { Store } from './store';

interface AbsentPanel {
  entryId: string;
  entryVersion: number; // 確認画面を開いた時点の申込の版
  shownVersion: number; // 確認画面を開いた時点の全体の版
}

/**
 * 運営画面。枠・待ち・抽選・受付・欠席扱い・履歴を扱う。
 * 「欠席扱い」は確認画面を開いた時点の版(entryVersion)で照合し、受付との競合を防ぐ。
 */
@Component({
  selector: 'app-organizer-view',
  template: `
    <section class="panel">
      <header>
        <h2>運営画面</h2>
        <code class="trace">organizer-view.ts → engine.ts（setCapacity / suspendHandson / publishLottery / checkIn / checkInBulk / markAbsent / walkIn）</code>
      </header>

      <label class="field">
        操作するスタッフ
        <select (change)="pickStaff($event)">
          @for (p of staff(); track p.id) {
            <option [value]="p.id" [selected]="p.id === staffId()">{{ p.name }}</option>
          }
        </select>
      </label>

      <h3>枠の状況・定員 <code class="trace">engine.ts: setCapacity / suspendHandson / slotSummary</code></h3>
      <table class="compact">
        <thead>
          <tr><th>枠</th><th>定員</th><th>確定</th><th>案内中</th><th>待ち</th><th>空席 / 超過</th><th>操作</th></tr>
        </thead>
        <tbody>
          @for (r of slots(); track r.slot) {
            <tr>
              <td>{{ r.label }}</td>
              <td>
                <input type="number" min="0" class="num" [value]="r.capacity" #cap />
              </td>
              <td>{{ r.confirmed }}</td>
              <td>{{ r.offered }}</td>
              <td>{{ r.waiting }}</td>
              <td>
                @if (r.over > 0) { <span class="badge warn">超過 {{ r.over }} 名</span> }
                @else if (r.suspended) { 中止 }
                @else { {{ r.free }} }
              </td>
              <td class="actions">
                @if (r.slot !== 'staff') {
                  <button (click)="saveCap(r.slot, cap.value)">定員を変更</button>
                }
                @if (r.slot === 'hx' || r.slot === 'hy') {
                  <button class="danger" [disabled]="r.suspended" (click)="suspend(r.slot)">中止</button>
                }
              </td>
            </tr>
          }
        </tbody>
      </table>
      <p class="muted">超過中は新規確定と繰り上げを止め、確定・有効な取り置きは残します。</p>

      <h3>待ち順 <code class="trace">engine.ts: waitQueue / fill</code></h3>
      @for (slot of queueSlots; track slot) {
        <div class="queue">
          <strong>{{ slotLabel(slot) }}</strong>
          @for (e of queue(slot); track e.id; let i = $index) {
            <span class="chip">{{ i + 1 }}. {{ nameOf(e) }}（{{ e.id }}）</span>
          } @empty {
            <span class="muted">待ちなし</span>
          }
        </div>
      }

      @if (isLottery()) {
        <h3>抽選 <code class="trace">engine.ts: previewLottery / publishLottery</code></h3>
        <p class="muted">
          応募 {{ applicantCount() }} 名 / 定員 {{ store.state().slots.onsite.capacity }} /
          シード「{{ store.state().settings.lotterySeed }}」
          @if (store.state().settings.lotteryPublished) {
            <span class="badge ok">公開済み</span>
          }
        </p>
        <div class="actions">
          <input [value]="seedDraft()" (input)="seedDraft.set(val($event))" />
          <button (click)="saveSeed()">シードを変更</button>
          <button (click)="previewNow()" [disabled]="store.state().settings.lotteryPublished">抽選プレビュー</button>
          <button class="primary" (click)="publish()" [disabled]="!preview() || store.state().settings.lotteryPublished">抽選結果を公開</button>
        </div>
        @if (preview(); as p) {
          @if (p.fingerprint !== currentFingerprint()) {
            <p class="warn-box">このプレビューは古くなっています（応募者・定員・シードが変わりました）。再プレビューしないと公開できません。</p>
          } @else {
            <p class="muted">プレビューは現在の状態と一致しています（{{ p.fingerprint }}）。</p>
          }
          <table class="compact">
            <thead><tr><th>順位</th><th>申込</th><th>氏名</th><th>結果</th></tr></thead>
            <tbody>
              @for (r of p.ranking; track r.entryId) {
                <tr>
                  <td>{{ r.rank }}</td><td>{{ r.entryId }}</td><td>{{ r.name }}</td>
                  <td>{{ r.winner ? '当選' : '落選（待ち）' }}</td>
                </tr>
              }
            </tbody>
          </table>
        }
      }

      <h3>受付 <code class="trace">engine.ts: checkIn / revokeCheckIn / searchEntries</code></h3>
      <div class="actions">
        <input placeholder="名前 または 申込番号" [value]="query()" (input)="query.set(val($event))" />
        <span class="muted">{{ results().length }} 件</span>
      </div>
      @for (r of results(); track r.entry.id) {
        <div class="row">
          <div>
            <strong>{{ r.entry.id }}</strong> {{ r.name }}
            <span class="muted">{{ slotLabel(r.entry.slot) }} / {{ statusLabel(r.entry.status) }}</span>
            @if (r.entry.checkedInAt !== undefined) {
              <span class="badge ok">受付済み {{ time(r.entry.checkedInAt) }}</span>
            } @else if (reasonOf(r.entry)) {
              <span class="muted">受付不可：{{ reasonOf(r.entry) }}</span>
            } @else {
              <span class="badge">受付可能</span>
            }
          </div>
          <div class="actions">
            @if (r.entry.checkedInAt === undefined) {
              <button [disabled]="!!reasonOf(r.entry)" (click)="checkInOne(r.entry)">受付</button>
            } @else {
              <input placeholder="取消理由（必須）" [value]="revokeReason()" (input)="revokeReason.set(val($event))" />
              <button class="danger" (click)="revoke(r.entry)">受付を取り消す</button>
            }
          </div>
        </div>
      }

      <h3>一括受付 <code class="trace">engine.ts: previewBulk / checkInBulk</code></h3>
      <p class="muted">申込番号を空白・改行・カンマで区切って貼り付けます。</p>
      <textarea rows="4" [value]="bulkText()" (input)="bulkText.set(val($event))"></textarea>
      <div class="actions">
        <button (click)="previewBulkNow()">プレビュー</button>
        <button class="primary" (click)="runBulk()">この内容で一括受付</button>
      </div>
      @if (bulkPreview(); as lines) {
        <table class="compact">
          <thead><tr><th>行</th><th>申込番号</th><th>判定（プレビュー時点）</th><th>理由</th></tr></thead>
          <tbody>
            @for (l of lines; track l.line) {
              <tr><td>{{ l.line }}</td><td>{{ l.id }}</td><td>{{ verdictLabel(l) }}</td><td>{{ l.reason }}</td></tr>
            }
          </tbody>
        </table>
      }
      @if (bulkResult().length) {
        <div class="notice">
          <strong>実行結果（実行時点で再判定）</strong>
          @for (line of bulkResult(); track $index) { <div>{{ line }}</div> }
        </div>
      }

      <h3>当日の欠席扱い・当日受付枠 <code class="trace">engine.ts: markAbsent / walkIn</code></h3>
      <p class="muted">
        {{ time(store.state().settings.sameDayAt) }} 以降に、未受付の現地確定者を欠席扱いにできます。
        当日受付枠の空席: {{ sameDayFree() }} 席
      </p>
      @if (absentCandidates().length === 0) {
        <p class="muted">欠席扱いの候補はありません</p>
      }
      @for (e of absentCandidates(); track e.id) {
        <div class="row">
          <div><strong>{{ e.id }}</strong> {{ nameOf(e) }}</div>
          <div class="actions">
            <button (click)="openAbsent(e)">欠席扱いの確認を開く</button>
          </div>
        </div>
      }
      @if (absentPanel(); as p) {
        <div class="notice">
          <strong>確認中：{{ p.entryId }}（{{ nameFromId(p.entryId) }}）</strong>
          <div class="muted">確認を開いた時点 v{{ p.shownVersion }}・申込版 {{ p.entryVersion }}</div>
          <div class="actions">
            <input placeholder="欠席扱いの理由（必須）" [value]="absentReason()" (input)="absentReason.set(val($event))" />
            <button class="danger" (click)="confirmAbsent(p)">欠席扱いを確定</button>
            <button (click)="absentPanel.set(null)">閉じる</button>
          </div>
        </div>
      }
      <div class="actions">
        <input placeholder="飛び入りの氏名" [value]="walkinName()" (input)="walkinName.set(val($event))" />
        <button (click)="walkInNow()">当日受付枠に確定・受付</button>
      </div>

      <h3>名簿CSV <code class="trace">csv.ts: rosterCsv</code></h3>
      <button (click)="downloadCsv()">現地確定者をCSVで出力（検索条件に関係なく全件）</button>

      <h3>操作履歴 <code class="trace">engine.ts: transact（history / effects）</code></h3>
      @for (h of history(); track h.no) {
        <div class="hist" [class.rejected]="h.outcome === 'rejected'">
          <div>
            <span class="muted">#{{ h.no }} {{ time(h.at) }} v{{ h.version }}</span>
            <strong>{{ h.actor }}</strong>：{{ h.action }}
            @if (h.outcome === 'rejected') { <span class="badge warn">拒否</span> }
          </div>
          @if (h.effects.length) {
            <div class="effects">{{ h.effects.join(' → ') }}</div>
          }
        </div>
      }
    </section>
  `,
})
export class OrganizerView {
  readonly store = inject(Store);
  readonly staffId = signal('S1');
  readonly staff = computed(() => this.store.state().persons.filter((p) => p.role === 'staff'));
  readonly staffName = computed(() => this.staff().find((p) => p.id === this.staffId())?.name ?? '');

  readonly queueSlots: SlotId[] = ['onsite', 'online', 'hx', 'hy'];

  readonly query = signal('');
  readonly revokeReason = signal('');
  readonly bulkText = signal('');
  readonly bulkPreview = signal<BulkLine[] | null>(null);
  readonly bulkResult = signal<string[]>([]);
  readonly seedDraft = signal(this.store.state().settings.lotterySeed);
  readonly preview = signal<LotteryPreview | null>(null);
  readonly absentPanel = signal<AbsentPanel | null>(null);
  readonly absentReason = signal('');
  readonly walkinName = signal('');

  readonly slots = computed(() => {
    const d = this.store.state();
    return (['onsite', 'staff', 'online', 'hx', 'hy'] as SlotId[]).map((slot) => ({
      slot,
      label: SLOT_LABEL[slot],
      ...slotSummary(d, slot),
    }));
  });

  readonly isLottery = computed(() => this.store.state().settings.onsiteMode === 'lottery');
  readonly applicantCount = computed(
    () => this.store.state().entries.filter((e) => e.status === 'lottery').length,
  );
  readonly currentFingerprint = computed(() => previewLottery(this.store.state()).fingerprint);

  readonly results = computed(() => searchEntries(this.store.state(), this.query()));
  readonly history = computed(() => this.store.state().history.slice().reverse());
  readonly sameDayFree = computed(() => freeSeats(this.store.state(), 'onsite'));

  readonly absentCandidates = computed(() => {
    const d = this.store.state();
    if (d.clock < d.settings.sameDayAt) return [];
    return d.entries.filter((e) => e.slot === 'onsite' && e.status === 'confirmed' && e.checkedInAt === undefined);
  });

  val(ev: Event): string {
    return (ev.target as HTMLInputElement | HTMLTextAreaElement).value;
  }

  pickStaff(ev: Event): void {
    this.staffId.set((ev.target as HTMLSelectElement).value);
  }

  slotLabel(slot: SlotId): string {
    return SLOT_LABEL[slot];
  }
  statusLabel(s: Entry['status']): string {
    return STATUS_LABEL[s];
  }
  time(t: number): string {
    return fmt(t);
  }
  nameOf(e: Entry): string {
    return this.nameFromId(e.id, e.personId);
  }
  nameFromId(entryId: string, personId?: string): string {
    const d = this.store.state();
    const pid = personId ?? d.entries.find((e) => e.id === entryId)?.personId;
    return d.persons.find((p) => p.id === pid)?.name ?? '';
  }
  queue(slot: SlotId): Entry[] {
    return waitQueue(this.store.state(), slot);
  }
  reasonOf(e: Entry): string | null {
    return checkInReason(this.store.state(), e);
  }
  verdictLabel(l: BulkLine): string {
    return (
      { ok: '受付可能', already: '受付済み', excluded: '対象外', unknown: '不明', duplicate: '入力内で重複' } as const
    )[l.verdict];
  }

  private act(fn: (s: State) => Outcome, since?: number): Outcome {
    return this.store.run(fn, since);
  }

  saveCap(slot: SlotId, value: string): void {
    const n = Number(value);
    this.act((s) => setCapacity(s, slot, n, this.staffName()));
  }

  suspend(slot: 'hx' | 'hy'): void {
    this.act((s) => suspendHandson(s, slot, this.staffName()));
  }

  saveSeed(): void {
    this.act((s) => setLotterySeed(s, this.seedDraft(), this.staffName()));
    this.preview.set(null);
  }

  previewNow(): void {
    this.preview.set(previewLottery(this.store.state()));
  }

  publish(): void {
    const p = this.preview();
    if (!p) return;
    const o = this.act((s) => publishLottery(s, p, this.staffName()));
    if (o.ok) this.preview.set(null);
  }

  checkInOne(e: Entry): void {
    this.act((s) => checkIn(s, e.id, this.staffName()));
  }

  revoke(e: Entry): void {
    this.act((s) => revokeCheckIn(s, e.id, this.revokeReason(), this.staffName()));
  }

  previewBulkNow(): void {
    this.bulkPreview.set(previewBulk(this.store.state(), this.bulkText()));
    this.bulkResult.set([]);
  }

  runBulk(): void {
    const o = this.act((s) => checkInBulk(s, this.bulkText(), this.staffName()));
    this.bulkResult.set(o.details ?? [o.message]);
    this.bulkPreview.set(previewBulk(this.store.state(), this.bulkText()));
  }

  openAbsent(e: Entry): void {
    this.absentPanel.set({
      entryId: e.id,
      entryVersion: e.version,
      shownVersion: this.store.state().version,
    });
    this.absentReason.set('');
  }

  confirmAbsent(p: AbsentPanel): void {
    const o = this.act((s) => markAbsent(s, p.entryId, this.absentReason(), p.entryVersion, this.staffName()), p.shownVersion);
    if (o.ok) this.absentPanel.set(null);
  }

  walkInNow(): void {
    const o = this.act((s) => walkIn(s, this.walkinName(), this.staffName()));
    if (o.ok) this.walkinName.set('');
  }

  downloadCsv(): void {
    const blob = new Blob([rosterCsv(this.store.state())], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'roster.csv';
    a.click();
    URL.revokeObjectURL(url);
  }
}
