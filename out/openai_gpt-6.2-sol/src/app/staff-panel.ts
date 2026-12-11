import { ChangeDetectionStrategy, Component, computed, inject, input, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { type Command, venuePreview } from './event-operations';
import {
  type Person, type Staff, type Track, actorLabel, clock, isActive, isWorkshop, labels,
  onsiteConfirmed, people, persons, recruitment, statusLabel, tracks, workshops,
} from './event-state';
import { absenceIssue, bulkPreview, checkInIssue, daySeats, lotteryPreview, mainEntry, onlinePreview, queue, seats } from './event-queries';
import { EventStore } from './event-store';

export type StaffView = 'overview' | 'changes' | 'checkin' | 'history';

@Component({
  selector: 'app-staff-panel',
  imports: [FormsModule],
  templateUrl: './staff-panel.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class StaffPanel {
  readonly actor = input.required<Staff>();
  readonly view = input.required<StaffView>();
  private readonly store = inject(EventStore);
  readonly state = this.store.state;
  readonly labels = labels;
  readonly tracks = tracks;
  readonly workshops = workshops;
  readonly persons = persons;
  readonly people = people;
  readonly statusLabel = statusLabel;
  readonly clock = clock;
  readonly actorLabel = actorLabel;
  readonly recruitment = recruitment;
  readonly isWorkshop = isWorkshop;
  readonly daysFree = computed(() => daySeats(this.state()));
  readonly eligibleInvitees = computed(() => persons.filter(person => !mainEntry(this.state(), person)));
  readonly eligibleWalkIns = computed(() => persons.filter(person => !this.state().entries.some(entry =>
    entry.person === person && !isWorkshop(entry.track))));
  readonly roster = computed(() => this.state().entries.filter(onsiteConfirmed));
  readonly checked = computed(() => this.roster().filter(entry => entry.checked).length);
  readonly search = signal('');
  readonly checkRows = computed(() => {
    const query = this.search().trim().toLowerCase().replace(/\s/g, '');
    if (!query) return this.roster();
    return this.state().entries.filter(entry => !isWorkshop(entry.track) &&
      (entry.id.toLowerCase().includes(query) || people[entry.person].replace(/\s/g, '').includes(query)));
  });
  readonly histories = computed(() => this.state().history.toReversed());
  readonly NaN = Number.NaN;
  readonly headings: Record<StaffView, string> = {
    overview: '募集・枠管理', changes: '開催変更', checkin: '当日受付', history: '操作履歴',
  };
  readonly feedback = signal<{ text: string; error: boolean } | null>(null);
  readonly draw = signal<ReturnType<typeof lotteryPreview> | null>(null);
  readonly change = signal<ReturnType<typeof onlinePreview> | null>(null);
  readonly venue = signal<ReturnType<typeof venuePreview> | null>(null);
  readonly changeReason = signal('');
  readonly selected = signal<{ id: string; mode: 'absent' | 'undo'; epoch: string } | null>(null);
  readonly checkReason = signal('');
  readonly bulkText = signal('');
  readonly batch = signal<{ text: string; rows: ReturnType<typeof bulkPreview>; epoch: string; executed: boolean } | null>(null);
  readonly confirmingStop = signal<'x' | 'y' | null>(null);

  seatSummary(track: Track) { return seats(this.state(), track); }
  waiting(track: Track) { return queue(this.state(), track); }
  held(track: Track) { return this.state().entries.filter(entry => entry.track === track && entry.status === 'offered'); }
  checkIssue(id: string) { return checkInIssue(this.state(), this.state().entries.find(entry => entry.id === id)!); }
  absenceIssue(id: string) { return absenceIssue(this.state(), this.state().entries.find(entry => entry.id === id)!); }

  async act(command: Command, epoch = this.state().epoch) {
    try {
      const result = await this.store.run(this.actor(), command, epoch);
      this.feedback.set({ text: result.message, error: false });
      return result;
    } catch (error) {
      this.feedback.set({ text: error instanceof Error ? error.message : '操作に失敗しました', error: true });
      return undefined;
    }
  }

  previewLottery() { this.draw.set(lotteryPreview(this.state())); }
  async publishLottery(token: string) {
    if (await this.act({ kind: 'lottery', token })) this.draw.set(null);
    else this.previewLottery();
  }

  async previewVenue(text: string) {
    if (await this.act({ kind: 'draft', text })) this.venue.set(venuePreview(this.state()));
  }
  async publishVenue(preview: ReturnType<typeof venuePreview>) {
    if (await this.act({ kind: 'venue', token: preview.token })) this.venue.set(null);
    else this.venue.set(venuePreview(this.state()));
  }

  previewOnlineOnly() { this.change.set(onlinePreview(this.state())); }
  async confirmOnlineOnly(token: string) {
    if (await this.act({ kind: 'onlineOnly', token, reason: this.changeReason() })) {
      this.change.set(null);
      this.changeReason.set('');
    } else if (!this.state().onlineOnly) {
      this.previewOnlineOnly();
    } else {
      this.change.set(null);
    }
  }

  askCheckChange(id: string, mode: 'absent' | 'undo') {
    this.selected.set({ id, mode, epoch: this.state().epoch });
    this.checkReason.set('');
  }
  async confirmCheckChange() {
    const selected = this.selected();
    if (!selected) return;
    if (await this.act({ kind: selected.mode, id: selected.id, reason: this.checkReason() }, selected.epoch)) {
      this.selected.set(null);
    }
  }

  previewBatch() {
    const text = this.bulkText();
    this.batch.set({ text, rows: bulkPreview(this.state(), text), epoch: this.state().epoch, executed: false });
  }
  async executeBatch() {
    const batch = this.batch();
    if (!batch || batch.text !== this.bulkText()) return;
    const result = await this.act({ kind: 'bulk', text: batch.text }, batch.epoch);
    if (result?.rows) this.batch.set({ ...batch, rows: result.rows, executed: true });
  }

  exportCsv() {
    const escapeCsv = (value: string) => '"' + value.replace(/"/g, '""') + '"';
    const rows = this.roster().map(entry => [entry.id, people[entry.person], entry.checked ? '受付済み' : '未受付']);
    const csv = [['申込番号', '名前', '受付状態'], ...rows].map(row => row.map(escapeCsv).join(',')).join('\r\n');
    const url = URL.createObjectURL(new Blob(['\uFEFF', csv], { type: 'text/csv;charset=utf-8' }));
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = 'meetup-checkin.csv';
    anchor.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  invite(person: string, minutes: string) {
    if (persons.includes(person as Person)) void this.act({ kind: 'invite', person: person as Person, minutes: Number(minutes) });
  }
  walkIn(person: string) {
    if (persons.includes(person as Person)) void this.act({ kind: 'walkIn', person: person as Person });
  }

  async stop(track: 'x' | 'y') {
    if (await this.act({ kind: 'stop', track })) this.confirmingStop.set(null);
  }

  labelForEntry(id: string) {
    const entry = this.state().entries.find(item => item.id === id && isActive(item));
    return entry ? `${actorLabel(entry.person)}（${id}）` : id;
  }
}
