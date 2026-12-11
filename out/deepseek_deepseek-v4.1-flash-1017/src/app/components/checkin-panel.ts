import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { ActionResult, BulkRowResult, Registration } from '../core/models';
import { MeetupStore } from '../state/meetup-store.service';
import { CodeRefComponent } from './code-ref';

interface NoShowDraft {
  registrationId: string;
  name: string;
  reason: string;
  expectedCheckedIn: boolean;
}

interface UndoDraft {
  registrationId: string;
  name: string;
  reason: string;
}

@Component({
  selector: 'app-checkin-panel',
  standalone: true,
  imports: [CodeRefComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './checkin-panel.html',
})
export class CheckinPanelComponent {
  readonly store = inject(MeetupStore);
  readonly me = this.store.currentUser;
  readonly message = signal<ActionResult | null>(null);
  readonly query = signal('');
  readonly results = computed(() => this.store.view().searchVenue(this.query()));
  readonly event = computed(() => this.store.state().event);
  readonly checkInOpen = computed(() => this.store.state().now >= this.event().checkInStart);
  readonly daySlotOpen = computed(() => this.store.state().now >= this.event().daySlotRelease);

  readonly duplicateName = computed(() => {
    const names = this.results().map((r) => this.name(r.userId));
    return names.some((n, i) => names.indexOf(n) !== i);
  });

  readonly noShowDraft = signal<NoShowDraft | null>(null);
  readonly undoDraft = signal<UndoDraft | null>(null);
  readonly bulkText = signal('V-1001\nV-1002\nV-1003');
  readonly bulkRows = signal<BulkRowResult[] | null>(null);
  readonly bulkExecuted = signal(false);
  readonly walkInName = signal('');
  readonly daySummary = computed(() => this.store.view().dayOfSummary());
  readonly dayOfList = computed(() => this.store.state().dayOfRegistrations);

  name(userId: string): string {
    return this.store.view().participants().find((u) => u.id === userId)?.name ?? userId;
  }

  routeLabel(reg: Registration): string {
    return this.store.view().route(reg.routeId).label;
  }

  stateLabel(reg: Registration): string {
    if (reg.noShow) {
      return '欠席';
    }
    if (reg.checkedIn) {
      return '受付済み';
    }
    return '未受付';
  }

  checkIn(reg: Registration): void {
    this.show(this.store.checkIn(reg.id));
  }

  openUndo(reg: Registration): void {
    this.undoDraft.set({ registrationId: reg.id, name: this.name(reg.userId), reason: '' });
    this.noShowDraft.set(null);
  }

  confirmUndo(): void {
    const draft = this.undoDraft();
    if (!draft) {
      return;
    }
    const result = this.store.undoCheckIn(draft.registrationId, draft.reason);
    this.show(result);
    if (result.ok) {
      this.undoDraft.set(null);
    }
  }

  setUndoReason(value: string): void {
    const draft = this.undoDraft();
    if (draft) {
      this.undoDraft.set({ ...draft, reason: value });
    }
  }

  openNoShow(reg: Registration): void {
    this.noShowDraft.set({
      registrationId: reg.id,
      name: this.name(reg.userId),
      reason: '',
      expectedCheckedIn: reg.checkedIn,
    });
    this.undoDraft.set(null);
  }

  setNoShowReason(value: string): void {
    const draft = this.noShowDraft();
    if (draft) {
      this.noShowDraft.set({ ...draft, reason: value });
    }
  }

  confirmNoShow(): void {
    const draft = this.noShowDraft();
    if (!draft) {
      return;
    }
    const result = this.store.markNoShowAs(
      draft.registrationId,
      draft.reason,
      draft.expectedCheckedIn,
    );
    this.show(result);
    if (result.ok) {
      this.noShowDraft.set(null);
    }
  }

  previewBulk(): void {
    this.bulkRows.set(this.store.view().previewBulkCheckIn(this.bulkText()));
    this.bulkExecuted.set(false);
  }

  executeBulk(): void {
    const result = this.store.bulkCheckIn(this.bulkText());
    this.show(result);
    this.bulkRows.set(result.data ?? null);
    this.bulkExecuted.set(result.ok);
  }

  setBulkText(value: string): void {
    this.bulkText.set(value);
    this.bulkExecuted.set(false);
    this.bulkRows.set(null);
  }

  downloadCsv(): void {
    const csv = this.store.exportCsv();
    const blob = new Blob(['\ufeff' + csv], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = 'venue-checkin.csv';
    anchor.click();
    URL.revokeObjectURL(url);
    this.show({ ok: true, message: '現地確定者全員のCSVを出力しました（検索条件は反映していません）。' });
  }

  addWalkIn(): void {
    const result = this.store.addDayOfWalkIn(this.walkInName());
    this.show(result);
    if (result.ok) {
      this.walkInName.set('');
    }
  }

  setWalkInName(value: string): void {
    this.walkInName.set(value);
  }

  setText(target: { set: (value: string) => void }, event: Event): void {
    target.set((event.target as HTMLInputElement).value);
  }

  bulkClass(status: BulkRowResult['status']): string {
    switch (status) {
      case 'available':
        return 'badge-confirmed';
      case 'checked_in':
        return 'badge-offered';
      case 'duplicate_input':
        return 'badge-waiting';
      default:
        return 'badge-ended';
    }
  }

  bulkLabel(row: BulkRowResult): string {
    if (this.bulkExecuted() && row.status === 'available') {
      return '受付済み（今回）';
    }
    return row.label;
  }

  private show(result: ActionResult): void {
    this.message.set(result);
  }
}
