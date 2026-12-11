import { Component, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { MeetupStoreService } from '../../core/services/meetup-store.service';
import { CodeReferenceService } from '../../core/services/code-reference.service';

@Component({
  selector: 'app-stepper-guide',
  standalone: true,
  imports: [CommonModule],
  template: `
    <div class="stepper-card card">
      <div class="stepper-header">
        <div class="stepper-title-group">
          <span class="badge badge-primary">🎯 ガイド付きシナリオ実行</span>
          <h3>90秒デモ & 検証シナリオ</h3>
        </div>

        <div class="scenario-tabs">
          <button
            class="tab-btn"
            [class.active]="activeScenario() === '90s'"
            (click)="setScenario('90s')"
          >
            ① 90秒デモ (キャンセル・繰り上げ・期限切れ・次点承諾)
          </button>
          <button
            class="tab-btn"
            [class.active]="activeScenario() === 'lottery'"
            (click)="setScenario('lottery')"
          >
            ② 抽選プレビューと改変ガード
          </button>
          <button
            class="tab-btn"
            [class.active]="activeScenario() === 'concurrency'"
            (click)="setScenario('concurrency')"
          >
            ③ スタッフ2人の受付・欠席競合
          </button>
        </div>
      </div>

      <!-- SCENARIO 1: 90-SEC DEMO -->
      @if (activeScenario() === '90s') {
        <div class="scenario-body">
          <div class="step-progress-bar">
            <div class="step-item" [class.active]="currentStep() === 1" [class.done]="currentStep() > 1">
              <span class="step-num">1</span>
              <span class="step-name">Aがキャンセル</span>
            </div>
            <div class="step-arrow">→</div>
            <div class="step-item" [class.active]="currentStep() === 2" [class.done]="currentStep() > 2">
              <span class="step-num">2</span>
              <span class="step-name">Cに繰り上げ案内</span>
            </div>
            <div class="step-arrow">→</div>
            <div class="step-item" [class.active]="currentStep() === 3" [class.done]="currentStep() > 3">
              <span class="step-num">3</span>
              <span class="step-name">10分進める (期限切れ)</span>
            </div>
            <div class="step-arrow">→</div>
            <div class="step-item" [class.active]="currentStep() === 4" [class.done]="currentStep() > 4">
              <span class="step-num">4</span>
              <span class="step-name">Cの承諾拒否 & D承諾</span>
            </div>
          </div>

          <div class="step-details alert alert-info">
            <div class="step-text">
              @if (currentStep() === 1) {
                <div>
                  <strong>【Step 1】Aが現地一般枠をキャンセルする</strong><br />
                  A (山田 太郎) が現地枠をキャンセルします。現地枠が解放されるとともに、AのハンズオンXも連鎖解放され、待ち順1位のC (鈴木 一郎) へ10分期限の繰り上げ案内が発行されます。
                </div>
              } @else if (currentStep() === 2) {
                <div>
                  <strong>【Step 2】Cに繰り上げ案内が届いている状態を確認</strong><br />
                  参加者Cの画面に「【繰り上げ案内】現地一般枠」が届き、有効期限が 18:10 に設定されていることを確認します（現在時刻: 18:00）。
                </div>
              } @else if (currentStep() === 3) {
                <div>
                  <strong>【Step 3】デモ時刻を10分進める (18:00 → 18:10)</strong><br />
                  時間を10分進めると、Cの案内期限 (18:10) に達します。期限切れが反映され、次点のD (田中 健) へ新たな繰り上げ案内が発行されます。
                </div>
              } @else if (currentStep() === 4) {
                <div>
                  <strong>【Step 4】Cの古い案内承諾を試行 (拒否) ＆ Dが新しい案内を承諾 (確定)</strong><br />
                  期限切れとなったCが古い通知から承諾を試みるとエラー（期限切れのため拒否）となります。次にDが有効な案内を承諾し、Dの現地参加が確定します。
                </div>
              } @else {
                <div>
                  <strong>🎉 90秒デモ完了！</strong><br />
                  Aキャンセル → ハンズオン連鎖解放 → C案内 → 10分経過で失効 → Cの古い承諾抑止 → Dの確定まで正常に完了しました。
                </div>
              }
            </div>

            <div class="step-actions">
              @if (currentStep() <= 4) {
                <button class="btn btn-primary" (click)="executeCurrentStep()">
                  ▶️ Step {{ currentStep() }} を実行
                </button>
              } @else {
                <button class="btn btn-secondary" (click)="resetScenario()">
                  🔄 初期状態にリセットして最初から試す
                </button>
              }

              <button
                class="code-jump-btn"
                (click)="codeService.openReference(getStepCodeRef())"
              >
                🔍 対応コードを確認
              </button>
            </div>
          </div>

          @if (stepResultMessage()) {
            <div class="alert" [ngClass]="stepResultSuccess() ? 'alert-success' : 'alert-warning'">
              {{ stepResultMessage() }}
            </div>
          }
        </div>
      }

      <!-- SCENARIO 2: LOTTERY -->
      @if (activeScenario() === 'lottery') {
        <div class="scenario-body">
          <div class="alert alert-info">
            <strong>【シナリオ②】決定論的抽選プレビューと改変ガード</strong><br />
            応募者・定員・シードからプレビューを作成します。同じシードなら常に同じ当落結果となり、プレビュー後に定員や応募者が変更された場合は古いプレビューの公開がブロックされます。
            <div class="scenario-btn-group">
              <button class="btn btn-primary btn-sm" (click)="runLotteryDemo()">
                🎲 抽選デモを実行 (プレビュー → 改変検知 → 正当公開)
              </button>
              <button class="code-jump-btn" (click)="codeService.openReference('lottery-deterministic')">
                🔍 抽選コード確認
              </button>
            </div>
          </div>
          @if (lotteryDemoMessage()) {
            <div class="alert alert-success">{{ lotteryDemoMessage() }}</div>
          }
        </div>
      }

      <!-- SCENARIO 3: CONCURRENCY -->
      @if (activeScenario() === 'concurrency') {
        <div class="scenario-body">
          <div class="alert alert-info">
            <strong>【シナリオ③】スタッフ2人の受付・欠席競合 (排他制御)</strong><br />
            当日枠開放時刻 (19:30) 以降、スタッフ1が「未受付参加者を欠席扱い」にする確認画面を開いている最中に、スタッフ2がその参加者を先に個別受付します。その後スタッフ1が欠席実行を押すと、排他制御により拒否されます。
            <div class="scenario-btn-group">
              <button class="btn btn-primary btn-sm" (click)="runConcurrencyDemo()">
                ⚡ 受付 vs 欠席競合デモを実行
              </button>
              <button class="code-jump-btn" (click)="codeService.openReference('stale-guard')">
                🔍 排他制御コード確認
              </button>
            </div>
          </div>
          @if (concurrencyDemoMessage()) {
            <div class="alert" [ngClass]="concurrencySuccess() ? 'alert-success' : 'alert-danger'">
              {{ concurrencyDemoMessage() }}
            </div>
          }
        </div>
      }
    </div>
  `,
  styles: [
    `
      .stepper-card {
        margin-bottom: 16px;
        background: #ffffff;
        border: 1px solid #cbd5e1;
      }
      .stepper-header {
        display: flex;
        justify-content: space-between;
        align-items: center;
        flex-wrap: wrap;
        gap: 12px;
        margin-bottom: 12px;
      }
      .stepper-title-group h3 {
        font-size: 1.15rem;
        margin-top: 4px;
        color: #1e293b;
      }
      .scenario-tabs {
        display: flex;
        gap: 6px;
        flex-wrap: wrap;
      }
      .tab-btn {
        padding: 6px 12px;
        font-size: 0.8rem;
        font-weight: 600;
        border-radius: 6px;
        background: #f1f5f9;
        color: #475569;
        border: 1px solid #e2e8f0;
      }
      .tab-btn.active {
        background: var(--primary);
        color: #fff;
        border-color: var(--primary);
      }
      .step-progress-bar {
        display: flex;
        align-items: center;
        gap: 8px;
        margin-bottom: 12px;
        overflow-x: auto;
        padding-bottom: 4px;
      }
      .step-item {
        display: flex;
        align-items: center;
        gap: 6px;
        padding: 6px 10px;
        border-radius: 6px;
        background: #f1f5f9;
        font-size: 0.82rem;
        color: #64748b;
      }
      .step-item.active {
        background: var(--primary-light);
        color: var(--primary);
        font-weight: 700;
        border: 1px solid var(--primary);
      }
      .step-item.done {
        background: var(--success-light);
        color: var(--success);
        font-weight: 600;
      }
      .step-num {
        display: inline-flex;
        width: 18px;
        height: 18px;
        border-radius: 50%;
        background: currentColor;
        color: #fff;
        font-size: 0.7rem;
        align-items: center;
        justify-content: center;
      }
      .step-arrow {
        color: #94a3b8;
        font-weight: bold;
      }
      .step-details {
        display: flex;
        justify-content: space-between;
        align-items: center;
        flex-wrap: wrap;
        gap: 12px;
        margin-bottom: 8px;
      }
      .step-text {
        flex: 1;
        min-width: 280px;
        font-size: 0.875rem;
        line-height: 1.6;
      }
      .step-actions {
        display: flex;
        flex-direction: column;
        gap: 6px;
      }
      .scenario-btn-group {
        margin-top: 10px;
        display: flex;
        gap: 10px;
        align-items: center;
      }
    `,
  ],
})
export class StepperGuideComponent {
  activeScenario = signal<'90s' | 'lottery' | 'concurrency'>('90s');
  currentStep = signal<number>(1);
  stepResultMessage = signal<string>('');
  stepResultSuccess = signal<boolean>(true);

  lotteryDemoMessage = signal<string>('');
  concurrencyDemoMessage = signal<string>('');
  concurrencySuccess = signal<boolean>(true);

  constructor(
    public store: MeetupStoreService,
    public codeService: CodeReferenceService
  ) {}

  setScenario(type: '90s' | 'lottery' | 'concurrency') {
    this.activeScenario.set(type);
    this.stepResultMessage.set('');
    this.lotteryDemoMessage.set('');
    this.concurrencyDemoMessage.set('');
  }

  resetScenario() {
    this.store.resetToInitialState();
    this.currentStep.set(1);
    this.stepResultMessage.set('初期状態 (18:00) にリセットしました。');
    this.stepResultSuccess.set(true);
  }

  getStepCodeRef(): string {
    switch (this.currentStep()) {
      case 1:
        return 'cascade-promotion';
      case 2:
        return 'seat-calculation';
      case 3:
        return 'time-cascade';
      case 4:
        return 'stale-guard';
      default:
        return 'cascade-promotion';
    }
  }

  executeCurrentStep() {
    const step = this.currentStep();
    if (step === 1) {
      // Step 1: A cancels
      this.store.currentActorId.set('usr-a');
      const res = this.store.cancelMainRegistration('usr-a');
      if (res.success) {
        this.stepResultMessage.set('【Step 1 成功】Aがキャンセルしました。ハンズオンXが解放され、Cに繰り上げ案内が発行されました (期限: 18:10)。');
        this.stepResultSuccess.set(true);
        this.currentStep.set(2);
      } else {
        this.stepResultMessage.set(`エラー: ${res.message}`);
        this.stepResultSuccess.set(false);
      }
    } else if (step === 2) {
      // Step 2: Switch to C to observe offer
      this.store.currentActorId.set('usr-c');
      const offer = this.store.getUserOffer('usr-c');
      if (offer) {
        this.stepResultMessage.set(`【Step 2 確認】参加者Cの画面に繰り上げ案内が届いています (OfferID: ${offer.id}, 期限: ${offer.expiresAt})。`);
        this.stepResultSuccess.set(true);
      } else {
        this.stepResultMessage.set('Cの案内が見つかりませんでした。');
        this.stepResultSuccess.set(false);
      }
      this.currentStep.set(3);
    } else if (step === 3) {
      // Step 3: Advance time 10 minutes to 18:10
      this.store.advanceTime(10);
      this.stepResultMessage.set('【Step 3 成功】時刻を10分進めました (18:10)。Cの案内は期限切れとなり、待ち順2位のD (田中 健) へ繰り上げ案内が発行されました。');
      this.stepResultSuccess.set(true);
      this.currentStep.set(4);
    } else if (step === 4) {
      // Step 4: C tries to accept stale offer -> rejected! D accepts valid offer -> confirmed!
      this.store.currentActorId.set('usr-c');
      // Find C's expired or revoked offer
      const expiredOffer = this.store.offers().find((o) => o.userId === 'usr-c');
      let staleResult = '';
      if (expiredOffer) {
        const acceptRes = this.store.acceptOffer('usr-c', expiredOffer.id);
        staleResult = `Cの承諾試行: ${acceptRes.message}（期待通り拒否）`;
      }

      // Now switch to D and accept D's valid offer
      this.store.currentActorId.set('usr-d');
      const dOffer = this.store.getUserOffer('usr-d');
      if (dOffer) {
        const dRes = this.store.acceptOffer('usr-d', dOffer.id);
        this.stepResultMessage.set(`【Step 4 成功】${staleResult} → Dの有効な案内承諾: ${dRes.message} (Dの現地枠確定！)`);
        this.stepResultSuccess.set(true);
      } else {
        this.stepResultMessage.set(`【Step 4 結果】${staleResult} → Dの案内が見つかりません。`);
        this.stepResultSuccess.set(false);
      }
      this.currentStep.set(5);
    }
  }

  runLotteryDemo() {
    this.store.resetToInitialState();
    // Set onsite-general to lottery
    this.store.slots.update((s) => ({
      ...s,
      'onsite-general': { ...s['onsite-general'], selectionType: 'lottery' },
    }));

    // Generate preview with seed
    const preview1 = this.store.previewLottery('seed-alpha-2026');

    // Simulate capacity tampering
    this.store.slots.update((s) => ({
      ...s,
      'onsite-general': { ...s['onsite-general'], capacity: 3 },
    }));

    // Try to publish old preview -> Should fail!
    const publishAttempt1 = this.store.publishLottery('staff-1', preview1);

    // Re-preview with new capacity and publish
    const preview2 = this.store.previewLottery('seed-alpha-2026');
    const publishAttempt2 = this.store.publishLottery('staff-1', preview2);

    this.lotteryDemoMessage.set(
      `1. 定員変更後の古いプレビュー公開試行: 「${publishAttempt1.message}」 → 2. 最新プレビュー再作成後の公開: 「${publishAttempt2.message}」 (当選: ${preview2.winners.join(', ')})`
    );
  }

  runConcurrencyDemo() {
    // Advance time to 19:35 (walk-in release time >= 19:30)
    this.store.resetToInitialState();
    this.store.advanceTime(95); // 18:00 + 95m = 19:35

    // Attendee B is confirmed and not checked in
    // Staff 1 prepares to mark B absent with expectedCheckinStatus = 'not_checked_in'
    // Staff 2 concurrently checks B in!
    this.store.checkinAttendee('staff-2', 'usr-b');

    // Now Staff 1 tries to commit markAsAbsent
    const absentRes = this.store.markAsAbsent('staff-1', 'usr-b', '開始30分後も来場なし', 'not_checked_in');

    if (!absentRes.success) {
      this.concurrencyDemoMessage.set(
        `【排他制御成功】スタッフ2が先に受付を完了したため、スタッフ1の欠席処理は拒否されました: 「${absentRes.message}」`
      );
      this.concurrencySuccess.set(true);
    } else {
      this.concurrencyDemoMessage.set(`エラー: 競合が検出されませんでした。`);
      this.concurrencySuccess.set(false);
    }
  }
}
