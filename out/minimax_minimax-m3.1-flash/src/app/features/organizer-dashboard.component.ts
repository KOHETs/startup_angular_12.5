import { Component, effect, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import {
  AbsencePreview,
  Application,
  ApplicationScope,
  BulkCheckinRow,
  EventSettings,
  HandsOnTrackId,
  Offer,
  TrackId,
} from '../core/meetup.models';
import { MeetupStore } from '../core/meetup-store.service';

@Component({
  selector: 'app-organizer-dashboard',
  imports: [FormsModule],
  templateUrl: './organizer-dashboard.component.html',
})
export class OrganizerDashboardComponent {
  readonly store = inject(MeetupStore);
  readonly message = signal('');
  readonly messageTone = signal<'ok' | 'error'>('ok');
  readonly absencePreview = signal<AbsencePreview | null>(null);
  readonly bulkRows = signal<BulkCheckinRow[]>([]);

  settingsDraft: EventSettings = { ...this.store.state().settings };
  capacityDraft: Record<TrackId, number> = this.initialCapacityDraft();
  drawCandidates: Record<string, boolean> = {};
  drawSeed = 42;
  inviteParticipantId = 'F';
  inviteExpiryMinutes = 10;
  venueMessage = '';
  venueName = this.store.state().settings.venue;
  checkinQuery = '';
  bulkText = '';
  absenceReason = '連絡なし';
  sameDayParticipantId = 'F';
  private lastSettingsSignature = this.settingsSignature(this.store.state().settings);
  private lastCapacitySignature = this.capacitySignature(this.store.state().tracks);

  constructor() {
    effect(() => {
      const state = this.store.state();
      const settingsSignature = this.settingsSignature(state.settings);
      if (settingsSignature !== this.lastSettingsSignature) {
        this.lastSettingsSignature = settingsSignature;
        this.settingsDraft = { ...state.settings };
      }
      const capacitySignature = this.capacitySignature(state.tracks);
      if (capacitySignature !== this.lastCapacitySignature) {
        this.lastCapacitySignature = capacitySignature;
        this.capacityDraft = this.initialCapacityDraft();
      }
    });
    effect(() => {
      this.store.resetVersion();
      this.settingsDraft = { ...this.store.state().settings };
      this.capacityDraft = this.initialCapacityDraft();
      this.venueName = this.store.state().settings.venue;
    });
  }

  get trackIds(): TrackId[] {
    return ['local-general', 'local-reserved', 'online', 'hands-on-x', 'hands-on-y', 'same-day'];
  }

  get checkinResults() {
    return this.store.searchLocal(this.checkinQuery);
  }

  get activeOffers(): Offer[] {
    return this.store.state().offers.filter((offer) => offer.status === 'active');
  }

  get localConfirmed(): Application[] {
    return this.store
      .state()
      .applications.filter(
        (application) =>
          application.scope === 'event' &&
          application.trackId === 'local-general' &&
          application.status === 'confirmed',
      );
  }

  get absenceCandidates(): Application[] {
    return this.localConfirmed.filter((application) => !this.store.absenceEligibility(application.id));
  }

  get sameDayUsage(): number {
    return this.store
      .state()
      .applications.filter(
        (application) =>
          application.scope === 'event' &&
          application.status === 'confirmed' &&
          ['local-general', 'same-day'].includes(application.trackId),
      ).length;
  }

  get sameDayOverflow(): number {
    return Math.max(0, this.sameDayUsage - this.store.state().tracks['same-day'].capacity);
  }

  get lotteryApplications(): Application[] {
    return this.store
      .state()
      .applications.filter(
        (application) =>
          application.scope === 'event' &&
          application.trackId === 'local-general' &&
          application.status === 'lottery',
      );
  }

  get participantApplications(): Application[] {
    return this.store.state().applications.filter((application) => application.scope === 'event');
  }

  get history() {
    return [...this.store.state().history].sort((left, right) => right.at - left.at || right.id.localeCompare(left.id));
  }

  waiters(trackId: TrackId, scope: ApplicationScope): Application[] {
    return this.store
      .state()
      .applications.filter(
        (application) =>
          application.scope === scope &&
          application.trackId === trackId &&
          application.status === 'waiting',
      )
      .sort((left, right) => {
        if (trackId === 'local-general' && this.store.state().publishedDraw) {
          const requeuedOrder = Number(left.requeued ?? false) - Number(right.requeued ?? false);
          if (requeuedOrder !== 0) {
            return requeuedOrder;
          }
          if (left.requeued || right.requeued) {
            return left.queueOrder - right.queueOrder;
          }
          return (left.lotteryRank ?? Number.MAX_SAFE_INTEGER) - (right.lotteryRank ?? Number.MAX_SAFE_INTEGER);
        }
        return left.queueOrder - right.queueOrder;
      });
  }

  participantName(participantId: string): string {
    return this.store.participantById(participantId)?.name ?? participantId;
  }

  applicationStatus(application: Application): string {
    const labels: Record<Application['status'], string> = {
      confirmed: '確定',
      waiting: '待ち',
      reserved: '取り置き',
      lottery: '抽選応募',
      cancelled: 'キャンセル',
      absent: '欠席',
    };
    return labels[application.status];
  }

  saveSettings(): void {
    this.show(this.store.updateSettings(this.settingsDraft));
  }

  saveCapacity(trackId: TrackId): void {
    this.show(this.store.changeCapacity(trackId, Number(this.capacityDraft[trackId])));
  }

  setAllocation(mode: 'first-come' | 'lottery'): void {
    this.show(this.store.setLocalAllocation(mode));
  }

  loadLotteryDemo(): void {
    this.store.loadLotteryDemo();
    this.drawCandidates = { F: true, G: true, H: true };
    this.message.set('抽選デモデータ（17:30、F・G・Hの抽選応募）を読み込みました。');
    this.messageTone.set('ok');
  }

  previewLottery(): void {
    const candidateIds = Object.entries(this.drawCandidates)
      .filter(([, selected]) => selected)
      .map(([participantId]) => participantId);
    this.show(this.store.previewLottery(candidateIds, Number(this.drawSeed)));
  }

  publishLottery(): void {
    const preview = this.store.state().drawPreview;
    if (!preview) {
      this.show({ ok: false, message: '先に抽選プレビューを作成してください。' });
      return;
    }
    this.show(this.store.publishLottery(preview.id));
  }

  issueInvitation(): void {
    this.show(this.store.issueInvitation(this.inviteParticipantId, Number(this.inviteExpiryMinutes)));
  }

  transferReservedSeat(): void {
    this.show(this.store.transferReservedSeat());
  }

  previewVenue(kind: 'venue-change' | 'online-only'): void {
    this.show(this.store.previewVenue(kind, this.venueMessage, this.venueName));
  }

  publishVenue(): void {
    const preview = this.store.state().venuePreview;
    if (!preview) {
      this.show({ ok: false, message: '先に影響プレビューを作成してください。' });
      return;
    }
    this.show(this.store.publishVenue(preview.id));
  }

  cancelHandsOn(trackId: HandsOnTrackId): void {
    this.show(this.store.cancelHandsOn(trackId));
  }

  checkIn(application: Application): void {
    this.show(this.store.checkInByCode(application.code));
  }

  undoCheckIn(application: Application): void {
    this.show(this.store.undoCheckIn(application.id, '運営による受付取消'));
  }

  previewBulk(): void {
    this.bulkRows.set(this.store.bulkCheckinPreview(this.bulkText));
  }

  executeBulk(): void {
    const result = this.store.executeBulkCheckin(this.bulkText);
    this.show(result);
    this.bulkRows.set((result.data as BulkCheckinRow[] | undefined) ?? []);
  }

  exportCsv(): void {
    this.store.downloadLocalCheckinCsv();
  }

  prepareAbsence(application: Application): void {
    const result = this.store.previewAbsence(application.id, this.absenceReason);
    if (result.ok && result.data) {
      this.absencePreview.set(result.data as AbsencePreview);
      this.message.set('確認画面を表示しました。確定前に受付状態を再確認します。');
      this.messageTone.set('ok');
    } else {
      this.absencePreview.set(null);
      this.show(result);
    }
  }

  confirmAbsence(): void {
    const preview = this.absencePreview();
    if (!preview) {
      this.show({ ok: false, message: '欠席扱いの確認画面がありません。' });
      return;
    }
    const result = this.store.markAbsent(preview.applicationId, preview.reason, preview.fingerprint);
    if (result.ok) {
      this.absencePreview.set(null);
    }
    this.show(result);
  }

  admitSameDay(): void {
    this.show(this.store.admitSameDay(this.sameDayParticipantId));
  }

  private settingsSignature(settings: EventSettings): string {
    return [
      settings.title,
      settings.date,
      settings.venue,
      settings.recruitmentStart,
      settings.recruitmentDeadline,
      settings.checkInStart,
      settings.sameDayOpenAt,
      settings.localMode,
    ].join('|');
  }

  private capacitySignature(tracks: Record<TrackId, { capacity: number }>): string {
    return this.trackIds.map((trackId) => `${trackId}:${tracks[trackId].capacity}`).join('|');
  }

  private initialCapacityDraft(): Record<TrackId, number> {
    const tracks = this.store.state().tracks;
    return {
      'local-general': tracks['local-general'].capacity,
      'local-reserved': tracks['local-reserved'].capacity,
      online: tracks.online.capacity,
      'hands-on-x': tracks['hands-on-x'].capacity,
      'hands-on-y': tracks['hands-on-y'].capacity,
      'same-day': tracks['same-day'].capacity,
    };
  }

  private show(result: { ok: boolean; message: string }): void {
    this.message.set(result.message);
    this.messageTone.set(result.ok ? 'ok' : 'error');
  }
}
