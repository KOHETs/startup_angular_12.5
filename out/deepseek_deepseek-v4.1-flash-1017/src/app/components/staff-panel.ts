import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import {
  ActionResult,
  Registration,
  ROUTE_IDS,
  RouteId,
  VenueNotice,
  VenueOnlinePreview,
} from '../core/models';
import { MeetupStore } from '../state/meetup-store.service';
import { CodeRefComponent } from './code-ref';

@Component({
  selector: 'app-staff-panel',
  standalone: true,
  imports: [CodeRefComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './staff-panel.html',
})
export class StaffPanelComponent {
  readonly store = inject(MeetupStore);
  readonly routeIds = ROUTE_IDS;
  readonly message = signal<ActionResult | null>(null);
  readonly me = this.store.currentUser;

  readonly seed = signal('frontend-2026');
  readonly lotteryCapacity = signal(2);
  readonly inviteUserId = signal('F');
  readonly inviteTtl = signal(20);

  readonly draft = this.store.state().venueNoticeDraft;
  readonly noticeTitle = signal(this.draft.title);
  readonly noticeBody = signal(this.draft.body);
  readonly noticeVenue = signal(this.draft.venueName);
  readonly noticeRoom = signal(this.draft.room);
  readonly noticeUrl = signal(this.draft.onlineUrl);

  readonly event = computed(() => this.store.state().event);
  readonly routeGeneral = computed(() => this.store.view().route('venue_general'));
  readonly lotteryPreview = computed(() => this.store.state().lotteryPreview);
  readonly venuePreview = computed(() => this.store.state().venueOnlinePreview);
  readonly publishedNotice = computed(() => this.store.state().publishedVenueNotice);
  readonly participants = computed(() => this.store.view().participants());
  readonly recruiting = computed(() => {
    const e = this.event();
    const now = this.store.state().now;
    return now >= e.recruitmentStart && now < e.recruitmentClose && !e.closedAt;
  });
  readonly canSwitchMode = computed(
    () => this.store.state().now < this.event().recruitmentStart,
  );
  readonly canChangeVenue = computed(
    () =>
      this.store.state().now < this.event().checkInStart &&
      !this.event().venueOnlineOnly,
  );

  readonly lotteryStale = computed(() => {
    const preview = this.lotteryPreview();
    if (!preview) {
      return false;
    }
    const view = this.store.view();
    const current = view
      .registrationsForRoute('venue_general', ['applied'])
      .map((r) => r.userId)
      .sort();
    const previewIds = [...preview.applicantIds].sort();
    return (
      JSON.stringify(current) !== JSON.stringify(previewIds) ||
      view.route('venue_general').capacity !== preview.capacity ||
      (view.route('venue_general').resultsPublished &&
        view.route('venue_general').publishedKey !== preview.key)
    );
  });

  readonly liveVenuePreview = computed(() =>
    this.store.view().computeVenueOnlinePreview(),
  );

  readonly venuePreviewMatches = computed(() => {
    const preview = this.venuePreview();
    return !!preview && preview.key === this.liveVenuePreview().key;
  });

  readonly noticeTargets = computed(() => this.store.view().previewVenueNotice().targets);

  setText(target: { set: (value: string) => void }, event: Event): void {
    target.set((event.target as HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement).value);
  }

  setNumber(target: { set: (value: number) => void }, event: Event): void {
    target.set(Number((event.target as HTMLInputElement).value));
  }

  name(userId: string): string {
    return this.store.view().participants().find((u) => u.id === userId)?.name ?? userId;
  }

  routeLabel(routeId: RouteId): string {
    return this.store.view().route(routeId).label;
  }

  waiting(routeId: RouteId): Registration[] {
    return this.store.view().waitingRegistrations(routeId);
  }

  offered(routeId: RouteId): Registration[] {
    return this.store.view().offeredRegistrations(routeId);
  }

  confirmedCount(routeId: RouteId): number {
    return this.store.view().confirmedRegistrations(routeId).length;
  }

  occupied(routeId: RouteId): number {
    return this.store.view().occupied(routeId);
  }

  overage(routeId: RouteId): number {
    return this.store.view().overage(routeId);
  }

  previewLottery(): void {
    const result = this.store.previewLottery(this.seed(), this.lotteryCapacity());
    this.show(result);
  }

  publishLottery(): void {
    const preview = this.lotteryPreview();
    if (!preview) {
      this.message.set({ ok: false, message: '先にプレビューを作成してください。' });
      return;
    }
    this.show(this.store.publishLottery(preview.key));
  }

  setMode(mode: 'first_come' | 'lottery'): void {
    this.show(this.store.setVenueMode(mode));
  }

  invite(): void {
    this.show(this.store.inviteSpeaker(this.inviteUserId(), this.inviteTtl()));
  }

  transfer(): void {
    this.show(this.store.transferInviteSeat());
  }

  setCapacity(routeId: RouteId, value: number): void {
    this.show(this.store.setCapacity(routeId, value));
  }

  saveNotice(): void {
    this.show(
      this.store.saveVenueNoticeDraft({
        title: this.noticeTitle(),
        body: this.noticeBody(),
        venueName: this.noticeVenue(),
        room: this.noticeRoom(),
        onlineUrl: this.noticeUrl(),
      }),
    );
  }

  publishNotice(): void {
    this.show(this.store.publishVenueNotice());
  }

  loadDraft(): void {
    const draft: VenueNotice = this.store.state().venueNoticeDraft;
    this.noticeTitle.set(draft.title);
    this.noticeBody.set(draft.body);
    this.noticeVenue.set(draft.venueName);
    this.noticeRoom.set(draft.room);
    this.noticeUrl.set(draft.onlineUrl);
    this.show({ ok: true, message: '保存済みの下書きを読み込みました。' });
  }

  previewVenueOnline(): void {
    this.show(this.store.previewVenueOnline());
  }

  confirmVenueOnline(): void {
    const preview = this.venuePreview();
    if (!preview) {
      this.message.set({ ok: false, message: '先に影響プレビューを表示してください。' });
      return;
    }
    this.show(this.store.confirmVenueOnline(preview.key));
  }

  previewList(preview: VenueOnlinePreview): string {
    return [
      ...preview.general.map((p) => `${p.name}(${p.registrationId})`),
      ...preview.invited.map((p) => `${p.name}(${p.registrationId})`),
      ...preview.handsOn.map((p) => `${p.name}(${p.registrationId})`),
    ].join('、');
  }

  private show(result: ActionResult): void {
    this.message.set(result);
  }
}
