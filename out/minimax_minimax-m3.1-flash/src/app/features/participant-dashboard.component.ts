import { Component, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { AppNotification, Application, EventTrackId, HandsOnTrackId, Offer } from '../core/meetup.models';
import { MeetupStore } from '../core/meetup-store.service';

@Component({
  selector: 'app-participant-dashboard',
  imports: [FormsModule],
  templateUrl: './participant-dashboard.component.html',
})
export class ParticipantDashboardComponent {
  readonly store = inject(MeetupStore);
  readonly message = signal('');
  readonly messageTone = signal<'ok' | 'error'>('ok');
  targetTrack: EventTrackId = 'online';

  get participant() {
    const actor = this.store.currentActor();
    return actor?.role === 'participant' ? actor : undefined;
  }

  get eventApplication(): Application | undefined {
    const participant = this.participant;
    return participant ? this.store.activeEventApplication(participant.id) : undefined;
  }

  get myApplications(): Application[] {
    const participant = this.participant;
    if (!participant) {
      return [];
    }
    return this.store
      .state()
      .applications.filter((application) => application.participantId === participant.id)
      .sort((left, right) => right.createdAt - left.createdAt);
  }

  get myHandsOnApplications(): Application[] {
    return this.myApplications.filter((application) => application.scope === 'hands-on');
  }

  get myEventApplications(): Application[] {
    return this.myApplications.filter((application) => application.scope === 'event');
  }

  get myOffers(): Offer[] {
    const participant = this.participant;
    if (!participant) {
      return [];
    }
    return this.store
      .state()
      .offers.filter((offer) => offer.participantId === participant.id)
      .sort((left, right) => right.createdAt - left.createdAt);
  }

  get myNotifications() {
    const participant = this.participant;
    if (!participant) {
      return [];
    }
    return this.store
      .state()
      .notifications.filter((notification) => notification.recipientId === participant.id)
      .sort((left, right) => right.createdAt - left.createdAt);
  }

  get myHistory() {
    const participant = this.participant;
    if (!participant) {
      return [];
    }
    return this.store
      .state()
      .history.filter((entry) => entry.affected.participantIds.includes(participant.id))
      .sort((left, right) => right.at - left.at);
  }

  get canApply(): boolean {
    const state = this.store.state();
    return state.now >= state.settings.recruitmentStart && state.now < state.settings.recruitmentDeadline;
  }

  get isLocalConfirmed(): boolean {
    const application = this.eventApplication;
    return (
      application?.status === 'confirmed' &&
      (application.trackId === 'local-general' || application.trackId === 'local-reserved')
    );
  }

  apply(trackId: EventTrackId): void {
    const participant = this.participant;
    if (!participant) {
      return;
    }
    this.show(this.store.applyEvent(participant.id, trackId));
  }

  applyHandsOn(trackId: HandsOnTrackId): void {
    const participant = this.participant;
    if (!participant) {
      return;
    }
    this.show(this.store.applyHandsOn(participant.id, trackId));
  }

  changeParticipation(): void {
    const participant = this.participant;
    if (!participant) {
      return;
    }
    this.show(this.store.changeParticipation(participant.id, this.targetTrack));
  }

  cancel(application: Application): void {
    this.show(this.store.cancelApplication(application.id));
  }

  accept(offer: Offer): void {
    this.show(this.store.acceptOffer(offer.id));
  }

  decline(offer: Offer): void {
    this.show(this.store.declineOffer(offer.id));
  }

  markRead(notificationId: string): void {
    this.store.markNotificationRead(notificationId);
  }

  offerFor(offerId: string): Offer | undefined {
    return this.store.state().offers.find((offer) => offer.id === offerId);
  }

  applicationStatus(application: Application): string {
    const labels: Record<Application['status'], string> = {
      confirmed: '確定',
      waiting: '待ち',
      reserved: '回答待ち・取り置き',
      lottery: '抽選応募',
      cancelled: 'キャンセル済み',
      absent: '欠席扱い',
    };
    return labels[application.status];
  }

  offerStatus(offer: Offer): string {
    const labels: Record<Offer['status'], string> = {
      active: '回答可能',
      accepted: '承諾済み',
      declined: '辞退済み',
      expired: '期限切れ',
      cancelled: '終了',
      superseded: '新しい案内に置き換え済み',
    };
    return labels[offer.status];
  }

  notificationStatus(notification: AppNotification): string {
    const read = notification.readAt ? '既読' : '未読';
    const requiresAnswer = notification.kind === 'promotion' || notification.kind === 'invitation';
    const answered = requiresAnswer ? (notification.answeredAt ? '回答済み' : '未回答') : '回答不要';
    return `${read} / ${answered}`;
  }

  private show(result: { ok: boolean; message: string }): void {
    this.message.set(result.message);
    this.messageTone.set(result.ok ? 'ok' : 'error');
  }
}
