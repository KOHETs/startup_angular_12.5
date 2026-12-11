import { ChangeDetectionStrategy, Component, computed, inject, input, signal } from '@angular/core';
import { type Command } from './event-operations';
import {
  type Person, type Track, clock, isActive, isWorkshop, labels, onsiteConfirmed, people,
  recruitment, statusLabel, workshops,
} from './event-state';
import { mainEntry, queue, seats } from './event-queries';
import { EventStore } from './event-store';

@Component({
  selector: 'app-participant-panel',
  templateUrl: './participant-panel.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ParticipantPanel {
  readonly person = input.required<Person>();
  private readonly store = inject(EventStore);
  readonly state = this.store.state;
  readonly active = computed(() => mainEntry(this.state(), this.person()));
  readonly mine = computed(() => this.state().entries.filter(item => item.person === this.person() && isActive(item)));
  readonly previous = computed(() => this.state().entries.filter(item => item.person === this.person() && !isActive(item)));
  readonly notices = computed(() => this.state().notices.filter(item => item.person === this.person()).toReversed());
  readonly unread = computed(() => this.notices().filter(item => !item.read).length);
  readonly pending = signal<string | null>(null);
  readonly feedback = signal<{ person: Person; text: string; error: boolean } | null>(null);
  readonly mainTracks = ['onsite', 'online'] as const;
  readonly labels = labels;
  readonly statusLabel = statusLabel;
  readonly clock = clock;
  readonly recruitment = recruitment;
  readonly isWorkshop = isWorkshop;
  readonly onsiteConfirmed = onsiteConfirmed;
  readonly workshops = workshops;
  readonly people = people;

  place(track: Track, id: string) {
    return queue(this.state(), track).findIndex(entry => entry.id === id) + 1;
  }

  trackSummary(track: Track) {
    const state = this.state();
    const available = seats(state, track);
    if (state.onlineOnly && track !== 'online' || isWorkshop(track) && state.stopped.includes(track)) return '中止';
    if (track === 'onsite' && state.mode === 'lottery' && !state.published) return '抽選方式';
    return available.free > 0 ? `残り ${available.free} 席` : '満席';
  }

  workshopAvailable(track: 'x' | 'y') {
    return recruitment(this.state()) && !this.state().stopped.includes(track) &&
      !this.mine().some(entry => isWorkshop(entry.track) && (entry.track === track || entry.status === 'confirmed'));
  }

  async act(command: Command) {
    const person = this.person();
    try {
      const result = await this.store.run(person, command, this.state().epoch);
      this.feedback.set({ person, text: result.message, error: false });
      this.pending.set(null);
    } catch (error) {
      this.feedback.set({ person, text: error instanceof Error ? error.message : '操作に失敗しました', error: true });
    }
  }
}
