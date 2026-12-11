import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { MeetupStore } from '../state/meetup-store.service';
import { CodeRefComponent } from './code-ref';

@Component({
  selector: 'app-history-panel',
  standalone: true,
  imports: [CodeRefComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './history-panel.html',
})
export class HistoryPanelComponent {
  readonly store = inject(MeetupStore);
  readonly filter = signal('');
  readonly history = computed(() => this.store.state().history);
  readonly filtered = computed(() => {
    const q = this.filter().trim().toLowerCase();
    if (!q) {
      return this.history();
    }
    return this.history().filter((entry) =>
      [entry.summary, entry.action, entry.actorName, ...entry.changes]
        .join(' ')
        .toLowerCase()
        .includes(q),
    );
  });

  setFilter(value: string): void {
    this.filter.set(value);
  }

  name(userId: string): string {
    return (
      this.store.view().participants().find((u) => u.id === userId)?.name ??
      this.store.view().staff().find((u) => u.id === userId)?.name ??
      userId
    );
  }
}
