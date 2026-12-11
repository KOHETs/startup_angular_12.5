import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { ActionResult, Notification, Registration, RouteId } from '../core/models';
import { MeetupStore } from '../state/meetup-store.service';
import { CodeRefComponent } from './code-ref';

@Component({
  selector: 'app-participant-panel',
  standalone: true,
  imports: [CodeRefComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './participant-panel.html',
})
export class ParticipantPanelComponent {
  readonly store = inject(MeetupStore);
  readonly message = signal<ActionResult | null>(null);

  readonly me = this.store.currentUser;
  readonly event = computed(() => this.store.state().event);
  readonly myRegistrations = computed(() => this.store.view().registrationsForUser(this.me().id));
  readonly activeRegs = computed(() =>
    this.store.view().activeRegistrationsForUser(this.me().id),
  );
  readonly eventReg = computed(() =>
    this.activeRegs().find((r) => ['venue_general', 'venue_invite', 'online'].includes(r.routeId)),
  );
  readonly handsOnRegs = computed(() =>
    this.activeRegs().filter((r) => r.routeId === 'hands_on_x' || r.routeId === 'hands_on_y'),
  );
  readonly venueConfirmed = computed(() => {
    const reg = this.eventReg();
    return !!reg && reg.status === 'confirmed' && ['venue_general', 'venue_invite'].includes(reg.routeId);
  });
  readonly confirmedHandsOn = computed(() =>
    this.handsOnRegs().find((r) => r.status === 'confirmed'),
  );
  readonly activeOffer = computed(() =>
    this.activeRegs().find((r) => r.status === 'offered' && r.offer),
  );
  readonly notifications = computed(() =>
    this.store.view().notificationsForUser(this.me().id),
  );
  readonly unread = computed(() => this.store.view().unreadNotificationCount(this.me().id));

  readonly recruiting = computed(() => {
    const e = this.event();
    const now = this.store.state().now;
    return now >= e.recruitmentStart && now < e.recruitmentClose && !e.closedAt;
  });
  readonly checkInOpen = computed(() => this.store.state().now >= this.event().checkInStart);
  readonly daySlotOpen = computed(() => this.store.state().now >= this.event().daySlotRelease);
  readonly venueMode = computed(() => this.store.view().route('venue_general').mode);
  readonly publishedNotice = computed(() => this.store.state().publishedVenueNotice);
  readonly venueOnlineOnly = computed(() => this.event().venueOnlineOnly);

  routeLabel(routeId: RouteId): string {
    return this.store.view().route(routeId).label;
  }

  regStatus(reg: Registration): string {
    if (reg.status === 'confirmed' && reg.checkedIn) {
      return '確定・受付済み';
    }
    if (reg.status === 'confirmed' && reg.noShow) {
      return '確定・欠席';
    }
    if (reg.status === 'waiting') {
      const pos = this.store.view().waitlistPosition(reg);
      return `キャンセル待ち${pos ? ` ${pos}番目` : ''}`;
    }
    if (reg.status === 'offered') {
      return '案内・取り置き中';
    }
    if (reg.status === 'applied') {
      return '抽選応募中';
    }
    const reason = reg.endReason;
    return reason ? `終了（${reason}）` : '終了';
  }

  isActiveOffer(notification: Notification): boolean {
    if (!notification.offerToken) {
      return false;
    }
    const reg = this.store
      .state()
      .registrations.find((r) => r.offer?.token === notification.offerToken);
    return (
      !!reg &&
      reg.status === 'offered' &&
      reg.offer !== undefined &&
      this.store.state().now < reg.offer.expiresAt
    );
  }

  offerDeadline(notification: Notification): number | undefined {
    if (!notification.offerToken) {
      return undefined;
    }
    return this.store
      .state()
      .registrations.find((r) => r.offer?.token === notification.offerToken)?.offer?.expiresAt;
  }

  notificationState(notification: Notification): string {
    if (notification.answeredAt) {
      return notification.action === 'accepted' ? '回答済み（承諾）' : '回答済み（辞退）';
    }
    if (notification.resolution === 'expired') {
      return '期限切れ（未回答）';
    }
    if (notification.resolution === 'superseded') {
      return '新しい案内に更新済み';
    }
    if (notification.resolution === 'closed') {
      return '締切により終了';
    }
    return notification.readAt ? '既読' : '未読';
  }

  apply(routeId: RouteId): void {
    this.show(this.store.applyToRoute(routeId));
  }

  applyHandsOn(routeId: RouteId): void {
    this.show(this.store.applyHandsOn(routeId));
  }

  cancel(reg: Registration): void {
    this.show(
      ['hands_on_x', 'hands_on_y'].includes(reg.routeId)
        ? this.store.cancelHandsOn(reg.id)
        : this.store.cancelEventRegistration(reg.id),
    );
  }

  changeMethod(routeId: RouteId): void {
    this.show(this.store.changeMethod(routeId));
  }

  accept(token: string): void {
    this.show(this.store.acceptOffer(token));
  }

  decline(token: string): void {
    this.show(this.store.declineOffer(token));
  }

  markRead(notification: Notification): void {
    this.store.markNotificationRead(notification.id);
  }

  markAllRead(): void {
    this.show(this.store.markAllNotificationsRead());
  }

  private show(result: ActionResult): void {
    this.message.set(result);
  }

  canApply(routeId: RouteId): boolean {
    if (!this.recruiting() || this.eventReg()) {
      return false;
    }
    if (routeId !== 'online' && this.venueOnlineOnly()) {
      return false;
    }
    return true;
  }
}
