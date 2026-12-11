import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { ActionResult, Registration } from '../core/models';
import { MeetupStore } from '../state/meetup-store.service';
import { CodeRefComponent } from './code-ref';

interface NoShowTarget {
  registrationId: string;
  name: string;
  expectedCheckedIn: boolean;
}

@Component({
  selector: 'app-simulator-panel',
  standalone: true,
  imports: [CodeRefComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './simulator-panel.html',
})
export class SimulatorPanelComponent {
  readonly store = inject(MeetupStore);
  readonly me = this.store.currentUser;
  readonly message = signal<ActionResult | null>(null);

  readonly offerTokenC = signal<string | null>(null);
  readonly offerTokenD = signal<string | null>(null);
  readonly lotterySeed = signal('frontend-2026');
  readonly lotteryCapacity = signal(2);
  readonly lotteryKey = signal<string | null>(null);
  readonly venueKey = signal<string | null>(null);
  readonly noShowTarget = signal<NoShowTarget | null>(null);

  readonly scenario = computed(() => this.store.state().scenario);
  readonly event = computed(() => this.store.state().event);
  readonly checkInOpen = computed(() => this.store.state().now >= this.event().checkInStart);
  readonly daySlotOpen = computed(() => this.store.state().now >= this.event().daySlotRelease);
  readonly venuePreview = computed(() => this.store.state().venueOnlinePreview);
  readonly liveVenueKey = computed(() => this.store.view().computeVenueOnlinePreview().key);
  readonly currentApplied = computed(() =>
    this.store.view().registrationsForRoute('venue_general', ['applied']),
  );

  name(userId: string): string {
    return (
      this.store.view().participants().find((u) => u.id === userId)?.name ?? userId
    );
  }

  /** 90 second demo: A cancel -> C offer -> +10 min -> C old offer rejected -> D accept */
  demoCancelA(): void {
    const reg = this.findReg('A', 'venue_general', 'confirmed');
    if (!reg) {
      this.show({ ok: false, message: 'Aの現地一般枠の確定申込がありません。シナリオ「デモ」に戻してください。' });
      return;
    }
    const result = this.store.cancelEventAs('A', reg.id);
    this.show(result);
    const cOffer = this.findReg('C', 'venue_general', 'offered');
    this.offerTokenC.set(cOffer?.offer?.token ?? null);
    if (!cOffer) {
      this.message.set({
        ok: false,
        message: `${result.message} ただしCへの案内が見つかりませんでした。`,
      });
    }
  }

  demoAdvance10(): void {
    this.show(this.store.advance(10));
    const dOffer = this.findReg('D', 'venue_general', 'offered');
    this.offerTokenD.set(dOffer?.offer?.token ?? null);
    const cReg = this.findRegByUser('C', 'venue_general');
    if (cReg && cReg.status === 'ended') {
      this.message.set({
        ok: true,
        message: `10分進めました。Cの案内は期限切れ（${cReg.endReason ?? '終了'}）、Dへ新しい案内が出ています。`,
      });
    }
  }

  demoOldAcceptC(): void {
    const token = this.offerTokenC();
    if (!token) {
      this.show({ ok: false, message: '先に「Aがキャンセル」を実行してCの案内トークンを取得してください。' });
      return;
    }
    this.show(this.store.acceptOfferAs('C', token));
  }

  demoAcceptD(): void {
    const offer = this.findReg('D', 'venue_general', 'offered');
    if (!offer?.offer) {
      this.show({ ok: false, message: 'Dへの有効な案内がありません。手順を最初から試してください。' });
      return;
    }
    this.show(this.store.acceptOfferAs('D', offer.offer.token));
    this.offerTokenD.set(offer.offer.token);
  }

  lotteryPreview(): void {
    const result = this.store.previewLottery(this.lotterySeed(), this.lotteryCapacity());
    this.show(result);
    if (result.ok && result.data) {
      this.lotteryKey.set(result.data.key);
    }
  }

  lotteryChangeApplicants(): void {
    const applied = this.currentApplied();
    if (!applied.length) {
      this.show({ ok: false, message: '抽選応募者がいません。シナリオ「抽選」を使ってください。' });
      return;
    }
    const target = applied[0];
    const result = this.store.cancelEventAs(target.userId, target.id);
    this.show({
      ...result,
      message: `${this.name(target.userId)}の抽選応募を取消しました。${result.message} これで古いプレビューは無効です。`,
    });
  }

  lotteryPublishOld(): void {
    const key = this.lotteryKey();
    if (!key) {
      this.show({ ok: false, message: '先に抽選プレビューを作成してください。' });
      return;
    }
    this.show(this.store.publishLottery(key));
  }

  runVenuePreview(): void {
    const result = this.store.previewVenueOnline();
    this.show(result);
    if (result.ok && result.data) {
      this.venueKey.set(result.data.key);
    }
  }

  venueChangeTarget(): void {
    const reg = this.findReg('A', 'venue_general', 'confirmed');
    if (!reg) {
      this.show({ ok: false, message: 'Aの現地確定がありません。シナリオ「デモ」に戻すか、既にキャンセル済みです。' });
      return;
    }
    this.show(this.store.cancelEventAs('A', reg.id));
  }

  venueConfirmOld(): void {
    const key = this.venueKey();
    if (!key) {
      this.show({ ok: false, message: '先に影響プレビューを取得してください。' });
      return;
    }
    this.show(this.store.confirmVenueOnline(key));
  }

  noShowOpen(): void {
    const reg = this.store
      .state()
      .registrations.find(
        (r) =>
          r.routeId === 'venue_general' &&
          r.status === 'confirmed' &&
          !r.checkedIn &&
          !r.noShow,
      );
    if (!reg) {
      this.show({ ok: false, message: '未受付の現地一般確定者がいません。受付シナリオを使ってください。' });
      return;
    }
    this.noShowTarget.set({
      registrationId: reg.id,
      name: this.name(reg.userId),
      expectedCheckedIn: reg.checkedIn,
    });
    this.show({
      ok: true,
      message: `${this.name(reg.userId)}（${reg.id}）の欠席確認画面を開きました（この時点の受付状態: 未受付）。`,
    });
  }

  noShowCheckInAsOther(): void {
    const target = this.noShowTarget();
    if (!target) {
      this.show({ ok: false, message: '先に欠席確認画面を開いてください。' });
      return;
    }
    this.show(this.store.checkInAs('staff2', target.registrationId));
  }

  noShowConfirmOld(): void {
    const target = this.noShowTarget();
    if (!target) {
      this.show({ ok: false, message: '先に欠席確認画面を開いてください。' });
      return;
    }
    this.show(
      this.store.markNoShowAs(target.registrationId, '確認画面を開いた後に受付が入った', target.expectedCheckedIn),
    );
  }

  setText(target: { set: (value: string) => void }, event: Event): void {
    target.set((event.target as HTMLInputElement).value);
  }

  setNumber(target: { set: (value: number) => void }, event: Event): void {
    target.set(Number((event.target as HTMLInputElement).value));
  }

  private findReg(
    userId: string,
    routeId: Registration['routeId'],
    status: Registration['status'],
  ): Registration | undefined {
    return this.store
      .state()
      .registrations.find(
        (r) => r.userId === userId && r.routeId === routeId && r.status === status,
      );
  }

  private findRegByUser(
    userId: string,
    routeId: Registration['routeId'],
  ): Registration | undefined {
    return this.store.state().registrations.find((r) => r.userId === userId && r.routeId === routeId);
  }

  private show(result: ActionResult): void {
    this.message.set(result);
  }
}
