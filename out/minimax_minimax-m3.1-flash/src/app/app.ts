import { Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MeetupStore } from './core/meetup-store.service';
import { OrganizerDashboardComponent } from './features/organizer-dashboard.component';
import { ParticipantDashboardComponent } from './features/participant-dashboard.component';

@Component({
  imports: [FormsModule, OrganizerDashboardComponent, ParticipantDashboardComponent],
  selector: 'app-root',
  styleUrl: './app.css',
  templateUrl: './app.html',
})
export class App {
  readonly store = inject(MeetupStore);
  readonly demoMessage = signal('');
  readonly demoTone = signal<'ok' | 'error'>('ok');
  readonly isOrganizer = computed(() => this.store.currentActor()?.role === 'organizer');

  onActorChange(actorId: string): void {
    this.store.setActor(actorId);
    this.demoMessage.set('');
  }

  advance(minutes: number): void {
    this.showDemo(this.store.advanceClock(minutes));
  }

  reset(): void {
    this.store.resetDemo();
    this.demoMessage.set('初期状態に戻しました。デモ時刻は18:00です。');
    this.demoTone.set('ok');
  }

  demoCancelA(): void {
    this.store.setActor('A');
    const application = this.store
      .state()
      .applications.find(
        (item) => item.participantId === 'A' && item.scope === 'event' && item.trackId === 'local-general',
      );
    if (!application) {
      this.showDemo({ ok: false, message: 'Aの現地申込が見つかりません。' });
      return;
    }
    this.showDemo(this.store.cancelApplication(application.id));
  }

  demoAdvanceTen(): void {
    this.store.setActor('staff-1');
    this.advance(10);
  }

  demoRejectOldC(): void {
    this.store.setActor('C');
    const offer = this.store
      .state()
      .offers.filter((item) => item.participantId === 'C' && item.scope === 'event')
      .sort((left, right) => right.createdAt - left.createdAt)[0];
    if (!offer) {
      this.showDemo({ ok: false, message: 'Cへの案内が見つかりません。' });
      return;
    }
    this.showDemo(this.store.acceptOffer(offer.id));
  }

  demoAcceptD(): void {
    this.store.setActor('D');
    const dOffer = this.store
      .state()
      .offers.filter((item) => item.participantId === 'D' && item.scope === 'event' && item.status === 'active')
      .sort((left, right) => right.createdAt - left.createdAt)[0];
    this.showDemo(this.store.acceptOffer(dOffer?.id ?? ''));
  }

  private showDemo(result: { ok: boolean; message: string }): void {
    this.demoMessage.set(result.message);
    this.demoTone.set(result.ok ? 'ok' : 'error');
  }
}
