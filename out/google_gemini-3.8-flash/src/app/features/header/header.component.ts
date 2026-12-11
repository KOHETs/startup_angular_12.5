import { Component, Output, EventEmitter, Input } from '@angular/core';
import { CommonModule } from '@angular/common';
import { MeetupStoreService } from '../../core/services/meetup-store.service';
import { CodeReferenceService } from '../../core/services/code-reference.service';
import { isTimeAfterOrEqual, isTimeBefore } from '../../core/services/time-utils';

@Component({
  selector: 'app-header',
  standalone: true,
  imports: [CommonModule],
  template: `
    <header class="app-header">
      <div class="container header-container">
        <!-- Logo & Title -->
        <div class="brand-group">
          <div class="logo-icon">⚡</div>
          <div>
            <h1 class="brand-title">TechMeetup Pro</h1>
            <p class="brand-subtitle">技術勉強会 募集開始〜当日受付統合管理システム</p>
          </div>
        </div>

        <!-- Clock & Timeline Control -->
        <div class="time-control-group card">
          <div class="time-display-box">
            <span class="time-label">デモ現在時刻</span>
            <span class="time-value">{{ store.schedule().currentTime }}</span>
          </div>

          <div class="phase-badge-box">
            @if (isBeforeDeadline()) {
              <span class="badge badge-success">● 募集中 (締切 19:00)</span>
            } @else if (isPrepPhase()) {
              <span class="badge badge-warning">■ 募集締切・受付準備中 (受付 19:10〜)</span>
            } @else if (isCheckinPhase()) {
              <span class="badge badge-primary">▶ 受付期間中 (当日枠 19:30〜)</span>
            } @else {
              <span class="badge badge-purple">★ 当日枠開放中 (19:30〜)</span>
            }
          </div>

          <div class="time-buttons">
            <button class="btn btn-secondary btn-sm" (click)="advance(1)">+1分</button>
            <button class="btn btn-secondary btn-sm" (click)="advance(10)">+10分</button>
            <button class="btn btn-secondary btn-sm" (click)="advance(30)">+30分</button>
            <button
              class="code-jump-btn"
              (click)="codeService.openReference('time-cascade')"
              title="時間進行時のイベント順序保証ロジックを確認"
            >
              🔍 時間ロジック
            </button>
          </div>
        </div>

        <!-- Mode Toggles & Global Actions -->
        <div class="actions-group">
          <button
            class="btn"
            [ngClass]="showDualPanel ? 'btn-primary' : 'btn-outline-primary'"
            (click)="toggleDualPanel.emit()"
          >
            {{ showDualPanel ? '🪟 デュアルパネル中' : '↔ 並列操作 (デュアル)' }}
          </button>

          <button
            class="btn btn-secondary"
            (click)="toggleGuide.emit()"
          >
            {{ showGuide ? '📖 ガイド非表示' : '🎯 90秒デモ案内' }}
          </button>

          <button
            class="btn btn-outline-primary"
            (click)="codeService.openReference('cascade-promotion')"
          >
            🔍 コード目次
          </button>

          <button class="btn btn-danger btn-sm" (click)="resetAll()" title="初期データにリセット">
            🔄 リセット
          </button>
        </div>
      </div>
    </header>
  `,
  styles: [
    `
      .app-header {
        background: #ffffff;
        border-bottom: 1px solid var(--border);
        padding: 12px 0;
        position: sticky;
        top: 0;
        z-index: 100;
        box-shadow: 0 1px 3px 0 rgba(0, 0, 0, 0.05);
      }
      .header-container {
        display: flex;
        justify-content: space-between;
        align-items: center;
        flex-wrap: wrap;
        gap: 16px;
      }
      .brand-group {
        display: flex;
        align-items: center;
        gap: 12px;
      }
      .logo-icon {
        width: 38px;
        height: 38px;
        background: linear-gradient(135deg, var(--primary), var(--secondary));
        color: #fff;
        font-size: 1.25rem;
        display: flex;
        align-items: center;
        justify-content: center;
        border-radius: 8px;
      }
      .brand-title {
        font-size: 1.15rem;
        font-weight: 700;
        color: #0f172a;
        line-height: 1.2;
      }
      .brand-subtitle {
        font-size: 0.75rem;
        color: var(--text-muted);
      }
      .time-control-group {
        display: flex;
        align-items: center;
        gap: 14px;
        padding: 8px 16px;
        background: #f8fafc;
        border: 1px solid #cbd5e1;
      }
      .time-display-box {
        display: flex;
        flex-direction: column;
        align-items: flex-start;
      }
      .time-label {
        font-size: 0.68rem;
        color: var(--text-muted);
        text-transform: uppercase;
        font-weight: 600;
      }
      .time-value {
        font-size: 1.35rem;
        font-weight: 800;
        color: #1e293b;
        font-variant-numeric: tabular-nums;
        line-height: 1.1;
      }
      .phase-badge-box {
        display: flex;
        align-items: center;
      }
      .time-buttons {
        display: flex;
        gap: 6px;
        align-items: center;
      }
      .actions-group {
        display: flex;
        align-items: center;
        gap: 8px;
        flex-wrap: wrap;
      }
    `,
  ],
})
export class HeaderComponent {
  @Input() showDualPanel: boolean = false;
  @Input() showGuide: boolean = true;
  @Output() toggleDualPanel = new EventEmitter<void>();
  @Output() toggleGuide = new EventEmitter<void>();

  constructor(
    public store: MeetupStoreService,
    public codeService: CodeReferenceService
  ) {}

  advance(minutes: number) {
    this.store.advanceTime(minutes);
  }

  resetAll() {
    if (confirm('デモデータを初期状態 (18:00) にリセットしますか？')) {
      this.store.resetToInitialState();
    }
  }

  isBeforeDeadline(): boolean {
    const cur = this.store.schedule().currentTime;
    return isTimeBefore(cur, this.store.schedule().registrationDeadline);
  }

  isPrepPhase(): boolean {
    const cur = this.store.schedule().currentTime;
    const { registrationDeadline, checkinStart } = this.store.schedule();
    return isTimeAfterOrEqual(cur, registrationDeadline) && isTimeBefore(cur, checkinStart);
  }

  isCheckinPhase(): boolean {
    const cur = this.store.schedule().currentTime;
    const { checkinStart, walkInAvailableTime } = this.store.schedule();
    return isTimeAfterOrEqual(cur, checkinStart) && isTimeBefore(cur, walkInAvailableTime);
  }
}
