import { Component, computed, inject, signal } from '@angular/core';
import {
  BULK_LABEL,
  BulkRow,
  buildRosterCsv,
  checkinBlock,
  checkinEligibility,
  checkinState,
  classifyBulk,
  noShowBlock,
  restoreBlock,
  rosterEntries,
  searchCheckin,
  walkInBlock,
  walkinBlock,
} from '../domain/checkin';
import { SLOT_LABEL, hhmm, statusLabel } from '../domain/labels';
import { Entry, activeMainEntry, personName, personTag } from '../domain/model';
import { seatUsage } from '../domain/seats';
import { PanelContext } from '../state/panel-context';
import { CodeRef } from './code-ref';

@Component({
  selector: 'app-staff-checkin',
  imports: [CodeRef],
  templateUrl: './staff-checkin.html',
})
export class StaffCheckin {
  protected readonly ctx = inject(PanelContext);
  private readonly s = this.ctx.view;
  protected readonly bulkLabel = BULK_LABEL;

  protected readonly block = computed(() => checkinBlock(this.s()));
  protected readonly walkBlock = computed(() => walkinBlock(this.s()));
  protected readonly roster = computed(() => rosterEntries(this.s()).map((e) => this.row(e)));
  protected readonly stats = computed(() => {
    const r = this.roster();
    return {
      total: r.length,
      done: r.filter((x) => x.entry.checkedInAt).length,
      noShow: r.filter((x) => x.entry.status === 'noShow').length,
      pool: seatUsage(this.s(), 'walkin'),
    };
  });

  // ---- search (never feeds the CSV)
  protected readonly query = signal('');
  protected readonly results = computed(() =>
    searchCheckin(this.s(), this.query()).map((c) => this.row(c.entry)),
  );
  /** Reason shared by "undo check-in" and "restore from no-show". */
  protected readonly reason = signal('');

  private row(e: Entry) {
    const s = this.s();
    const el = checkinEligibility(s, e);
    return {
      entry: e,
      name: personName(s, e.personId),
      tag: personTag(s, e.personId),
      slot: SLOT_LABEL[e.slot],
      state: e.status === 'confirmed' || e.status === 'noShow' ? checkinState(e) : statusLabel(e),
      at: e.checkedInAt ? `${hhmm(e.checkedInAt)} ${personName(s, e.checkedInBy ?? '')}` : '',
      canCheckIn: el.kind === 'eligible',
      why: el.kind === 'eligible' ? '' : el.reason,
      noShowWhy: noShowBlock(s, e),
      restoreWhy: e.status === 'noShow' ? restoreBlock(s, e) : null,
    };
  }

  protected checkIn(entryId: string): void {
    this.ctx.run({ type: 'checkIn', entryId });
  }

  protected undo(entryId: string): void {
    this.ctx.run({ type: 'undoCheckIn', entryId, reason: this.reason() });
  }

  protected restore(entryId: string): void {
    this.ctx.run({ type: 'restoreNoShow', entryId, reason: this.reason() });
  }

  // ---- bulk
  protected readonly bulkText = signal('');
  protected readonly bulkPreview = signal<BulkRow[] | null>(null);
  protected readonly bulkResult = signal<BulkRow[] | null>(null);

  protected previewBulk(): void {
    this.bulkResult.set(null);
    this.bulkPreview.set(classifyBulk(this.s(), this.bulkText()));
  }

  protected runBulk(): void {
    const r = this.ctx.run({ type: 'bulkCheckIn', text: this.bulkText() });
    this.bulkResult.set(r.ok ? (r.data as BulkRow[]) : null);
  }

  // ---- CSV
  protected downloadCsv(): void {
    // Built from the live state and nothing else: neither the search box nor a frozen
    // panel can narrow or age the export.
    const csv = buildRosterCsv(this.ctx.live());
    const url = URL.createObjectURL(new Blob(['\uFEFF' + csv], { type: 'text/csv;charset=utf-8' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = 'onsite-roster.csv';
    a.click();
    URL.revokeObjectURL(url);
  }

  // ---- no-show
  protected readonly selected = signal<string[]>([]);
  /** The list on the confirmation step, captured when it was opened. */
  protected readonly confirming = signal<{ id: string; tag: string }[] | null>(null);

  protected toggle(id: string): void {
    this.selected.update((ids) => (ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id]));
  }

  protected openConfirm(): void {
    const rows = this.roster().filter((r) => this.selected().includes(r.entry.id));
    this.confirming.set(rows.map((r) => ({ id: r.entry.id, tag: r.tag })));
  }

  protected confirmNoShow(reason: string): void {
    const list = this.confirming();
    if (!list) return;
    const r = this.ctx.run({ type: 'markNoShow', entryIds: list.map((x) => x.id), reason });
    if (r.ok || r.code === 'state-changed') {
      this.confirming.set(null);
      this.selected.set([]);
    }
  }

  // ---- walk-in
  protected readonly walkPerson = signal('');
  protected readonly walkCandidates = computed(() => {
    const s = this.s();
    return s.persons.filter((p) => !activeMainEntry(s, p.id));
  });
  protected readonly walkWhy = computed(() =>
    this.walkPerson() ? walkInBlock(this.s(), this.walkPerson()) : '当日受付する人を選んでください',
  );

  protected walkIn(): void {
    this.ctx.run({ type: 'walkIn', personId: this.walkPerson() });
  }
}
