import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import {
  BULK_LABEL,
  BulkRow,
  STATUS_LABEL,
  absenceCandidates,
  admitWalkin,
  bulkCheckIn,
  checkIn,
  checkinEligibility,
  classifyBulk,
  hhmm,
  markAbsent,
  onsiteRosterCsv,
  restoreAbsent,
  searchCheckin,
  undoCheckIn,
  walkinSeats,
} from '../domain';
import { PanelContext } from '../state/panel-context';

@Component({
  selector: 'app-staff-checkin',
  imports: [FormsModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @let s = ctx.state();
    <section>
      <h3>受付（申込番号 or 名前） <code class="src">checkin.ts › searchCheckin / checkIn</code></h3>
      <p class="small">受付済み {{ checkedIn().length }} / 現地確定 {{ onsiteConfirmed() }} 人</p>
      <input [value]="query()" (input)="query.set($any($event.target).value)" placeholder="R-2 / 佐藤" />
      @if (results().length > 1) {
        <p class="small muted">{{ results().length }} 件が該当します。申込番号で選んでください。</p>
      }
      <table class="small">
        @for (r of results(); track r.id) {
          <tr>
            <td>{{ r.id }}</td><td>{{ r.who }}</td><td>{{ r.slot }}</td><td>{{ r.text }}</td>
            <td><button (click)="doCheckIn(r.id)">受付</button></td>
          </tr>
        }
      </table>
    </section>

    <section>
      <h3>一括受付 <code class="src">checkin.ts › classifyBulk / bulkCheckIn</code></h3>
      <textarea rows="4" [(ngModel)]="bulkText" placeholder="申込番号を1行に1つ"></textarea>
      <div class="row">
        <button class="secondary" (click)="bulkPreview.set(classify())">プレビュー</button>
        <button (click)="runBulk()">実行（最新状態で再判定）</button>
      </div>
      @if (bulkPreview(); as rows) {
        <h4>プレビュー</h4>
        <table class="small">
          @for (r of rows; track r.line) {
            <tr><td>{{ r.line }}行目</td><td>{{ r.input }}</td><td>{{ r.name ?? '' }}</td>
              <td><span class="tag" [class.ok]="r.kind === 'ok'">{{ bulkLabel[r.kind] }}</span></td><td class="muted">{{ r.detail }}</td></tr>
          }
        </table>
      }
      @if (bulkResult(); as rows) {
        <h4>実行結果</h4>
        <table class="small">
          @for (r of rows; track r.line) {
            <tr><td>{{ r.line }}行目</td><td>{{ r.input }}</td><td>{{ r.result }}</td></tr>
          }
        </table>
      }
    </section>

    <section>
      <h3>受付の取り消し <code class="src">checkin.ts › undoCheckIn</code></h3>
      <label class="field">理由<input [(ngModel)]="undoReason" placeholder="例: 別人を受付した" /></label>
      <ul class="small">
        @for (e of checkedIn(); track e.id) {
          <li>{{ e.id }} {{ name(e.personId) }}（{{ hhmm(e.checkedInAt!) }}）
            <button class="link" (click)="undo(e.id)">取り消す</button></li>
        } @empty { <li class="muted">受付済みの人はいません</li> }
      </ul>
    </section>

    <section>
      <h3>名簿CSV <code class="src">checkin.ts › onsiteRosterCsv</code></h3>
      <p class="small muted">検索条件に関係なく、現地確定者全員を出力します。</p>
      <button class="secondary" (click)="downloadCsv()">CSVをダウンロード</button>
      <pre class="small">{{ csv() }}</pre>
    </section>

    <section>
      <h3>欠席扱い・当日受付枠 <code class="src">checkin.ts › markAbsent / admitWalkin / restoreAbsent</code></h3>
      <p class="small">当日枠の開放可能時刻 {{ hhmm(s.schedule.releaseAt) }}／当日受付枠の空き <strong>{{ walkin() }}</strong> 席（募集時の待ち列は再開しません）</p>
      <ul class="small">
        @for (e of candidates(); track e.id) {
          <li><label><input type="checkbox" [checked]="selected().has(e.id)" (change)="toggle(e.id)" /> {{ e.id }} {{ name(e.personId) }}</label></li>
        } @empty { <li class="muted">対象者なし（受付済み・登壇者/スタッフ・欠席扱い済みは対象外）</li> }
      </ul>
      <button class="secondary" (click)="openAbsence()" [disabled]="!selected().size">確認画面を開く</button>
      @if (absenceDialog(); as d) {
        <div class="preview">
          <p class="small">確認画面を開いた時点（{{ hhmm(d.openedAt) }}）の対象: {{ d.labels.join('、') }}</p>
          <div class="row wrap">
            <label class="field">理由<input [(ngModel)]="absenceReason" placeholder="例: 連絡なし" /></label>
            <button class="danger" (click)="confirmAbsence(d.ids)">欠席扱いにする</button>
            <button class="link" (click)="absenceDialog.set(null)">閉じる</button>
          </div>
        </div>
      }
      <div class="row wrap">
        <label class="field">当日の未申込者<input [(ngModel)]="walkinName" placeholder="名前" /></label>
        <button (click)="admit()">当日受付枠で確定・受付</button>
      </div>
      <h4>欠席扱いの人</h4>
      <ul class="small">
        @for (e of absent(); track e.id) {
          <li>{{ e.id }} {{ name(e.personId) }}（{{ e.note }}） <button class="link" (click)="restore(e.id)">遅れて来た: 復帰して受付</button></li>
        } @empty { <li class="muted">なし</li> }
      </ul>
    </section>
  `,
})
export class StaffCheckin {
  protected readonly ctx = inject(PanelContext);
  protected readonly hhmm = hhmm;
  protected readonly bulkLabel = BULK_LABEL;

  protected readonly query = signal('');
  protected bulkText = 'R-2\nR-2\nR-5\nR-1\nR-999';
  protected undoReason = '';
  protected absenceReason = '';
  protected walkinName = '';
  protected readonly bulkPreview = signal<BulkRow[] | null>(null);
  protected readonly bulkResult = signal<BulkRow[] | null>(null);
  protected readonly selected = signal(new Set<string>());
  /** Snapshot of what the operator saw; markAbsent re-checks each id against the latest state. */
  protected readonly absenceDialog = signal<{ ids: string[]; labels: string[]; openedAt: number } | null>(null);

  protected readonly results = computed(() => {
    const s = this.ctx.state();
    return searchCheckin(s, this.query()).map((e) => {
      const el = checkinEligibility(e);
      const text = el.kind === 'ok' ? '受付可能' : el.kind === 'already' ? `受付済み（${hhmm(el.at)}）` : `受付不可: ${el.reason}`;
      return { id: e.id, who: this.name(e.personId), slot: s.slots[e.slot].label, text };
    });
  });
  protected readonly checkedIn = computed(() => this.ctx.state().entries.filter((e) => e.checkedInAt !== undefined));
  protected readonly onsiteConfirmed = computed(
    () => this.ctx.state().entries.filter((e) => (e.slot === 'general' || e.slot === 'reserved') && e.status === 'confirmed').length,
  );
  protected readonly candidates = computed(() => absenceCandidates(this.ctx.state()));
  protected readonly absent = computed(() => this.ctx.state().entries.filter((e) => e.status === 'absent'));
  protected readonly walkin = computed(() => walkinSeats(this.ctx.state()));
  protected readonly csv = computed(() => onsiteRosterCsv(this.ctx.state()));

  protected name(personId: string): string {
    const p = this.ctx.state().people.find((x) => x.id === personId);
    return p ? `${p.id} ${p.name}` : personId;
  }

  protected doCheckIn(entryId: string): void {
    this.ctx.run((s, id) => checkIn(s, id, entryId));
  }
  protected classify(): BulkRow[] {
    return classifyBulk(this.ctx.state(), this.bulkText);
  }
  protected runBulk(): void {
    const r = this.ctx.run((s, id) => bulkCheckIn(s, id, this.bulkText));
    this.bulkResult.set(r.ok ? (r.value ?? null) : null);
  }
  protected undo(entryId: string): void {
    this.ctx.run((s, id) => undoCheckIn(s, id, entryId, this.undoReason));
  }
  protected downloadCsv(): void {
    // BOM so that Excel opens the Japanese names as UTF-8.
    const blob = new Blob(['﻿' + this.csv()], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'onsite-roster.csv';
    a.click();
    URL.revokeObjectURL(a.href);
  }
  protected toggle(id: string): void {
    const next = new Set(this.selected());
    if (next.has(id)) next.delete(id);
    else next.add(id);
    this.selected.set(next);
  }
  protected openAbsence(): void {
    const ids = [...this.selected()];
    this.absenceDialog.set({ ids, labels: ids.map((id) => this.label(id)), openedAt: this.ctx.state().now });
  }
  protected confirmAbsence(ids: string[]): void {
    const r = this.ctx.run((s, id) => markAbsent(s, id, ids, this.absenceReason));
    if (r.ok) {
      this.absenceDialog.set(null);
      this.selected.set(new Set());
    }
  }
  protected admit(): void {
    const r = this.ctx.run((s, id) => admitWalkin(s, id, this.walkinName));
    if (r.ok) this.walkinName = '';
  }
  protected restore(entryId: string): void {
    this.ctx.run((s, id) => restoreAbsent(s, id, entryId));
  }
  private label(entryId: string): string {
    const e = this.ctx.state().entries.find((x) => x.id === entryId);
    return e ? `${e.id} ${this.name(e.personId)}（${STATUS_LABEL[e.status]}）` : entryId;
  }
}
