import { Component, Input } from '@angular/core';
import { CommonModule } from '@angular/common';
import { MeetupStoreService } from '../../core/services/meetup-store.service';
import { CodeReferenceService } from '../../core/services/code-reference.service';
import { SlotType, HandsonSlotType } from '../../core/models/meetup.models';

@Component({
  selector: 'app-slots-management',
  standalone: true,
  imports: [CommonModule],
  template: `
    <div class="slots-container">
      <div class="section-title-bar">
        <div>
          <h4>枠・定員・募集状況管理</h4>
          <p class="subtitle">各枠の定員変更、超過数、取り置き状況、確保枠の移管を管理します</p>
        </div>
        <div class="header-actions">
          <button
            class="code-jump-btn"
            (click)="codeService.openReference('seat-calculation')"
          >
            🔍 残席・超過数計算コード
          </button>
        </div>
      </div>

      <!-- SLOTS GRID -->
      <div class="slots-grid">
        <!-- Onsite General -->
        <div class="slot-card card" [class.border-warning]="getMetrics('onsite-general').isOverCapacity">
          <div class="slot-header">
            <div class="slot-name-group">
              <span class="slot-icon">🏢</span>
              <strong>現地一般枠</strong>
            </div>
            <span class="badge" [ngClass]="store.slots()['onsite-general'].selectionType === 'lottery' ? 'badge-purple' : 'badge-primary'">
              {{ store.slots()['onsite-general'].selectionType === 'lottery' ? '抽選制' : '先着制' }}
            </span>
          </div>

          <div class="slot-body">
            <div class="metric-row">
              <span class="label">定員</span>
              <div class="cap-controls">
                <button class="btn btn-secondary btn-sm" (click)="adjustCapacity('onsite-general', -1)">-</button>
                <span class="cap-val">{{ getMetrics('onsite-general').capacity }}名</span>
                <button class="btn btn-secondary btn-sm" (click)="adjustCapacity('onsite-general', 1)">+</button>
              </div>
            </div>

            <div class="metric-stats">
              <div class="stat-pill"><span class="k">確定</span> <strong class="v text-success">{{ getMetrics('onsite-general').confirmedCount }}</strong></div>
              <div class="stat-pill"><span class="k">取り置き</span> <strong class="v text-primary">{{ getMetrics('onsite-general').offeredCount }}</strong></div>
              <div class="stat-pill"><span class="k">空席</span> <strong class="v">{{ getMetrics('onsite-general').available }}</strong></div>
              <div class="stat-pill"><span class="k">待ち</span> <strong class="v text-warning">{{ getMetrics('onsite-general').waitlistCount }}</strong></div>
            </div>

            @if (getMetrics('onsite-general').isOverCapacity) {
              <div class="alert alert-warning excess-alert">
                ⚠️ 減員超過中: <strong>{{ getMetrics('onsite-general').excess }}名 超過</strong><br />
                既存確定者と有効な取り置きは保護されます。空席ができるまで繰り上げ停止中。
              </div>
            }

            <div class="waitlist-preview">
              <span class="mini-label">現在の待ち列:</span>
              @if (getWaitlist('onsite-general').length === 0) {
                <span class="text-muted mini-text">待ち列はありません</span>
              } @else {
                <ol class="waitlist-list">
                  @for (w of getWaitlist('onsite-general'); track w.user.id) {
                    <li>{{ w.rank }}位: {{ w.user.name }} ({{ w.user.regNumber }})</li>
                  }
                </ol>
              }
            </div>
          </div>
        </div>

        <!-- Onsite Speaker / Staff Reserved -->
        <div class="slot-card card">
          <div class="slot-header">
            <div class="slot-name-group">
              <span class="slot-icon">🎤</span>
              <strong>登壇者・スタッフ枠</strong>
            </div>
            <span class="badge badge-purple">確保枠</span>
          </div>

          <div class="slot-body">
            <div class="metric-row">
              <span class="label">定員</span>
              <div class="cap-controls">
                <button class="btn btn-secondary btn-sm" (click)="adjustCapacity('onsite-speaker', -1)">-</button>
                <span class="cap-val">{{ getMetrics('onsite-speaker').capacity }}名</span>
                <button class="btn btn-secondary btn-sm" (click)="adjustCapacity('onsite-speaker', 1)">+</button>
              </div>
            </div>

            <div class="metric-stats">
              <div class="stat-pill"><span class="k">確定</span> <strong class="v text-success">{{ getMetrics('onsite-speaker').confirmedCount }}</strong></div>
              <div class="stat-pill"><span class="k">招待中</span> <strong class="v text-primary">{{ getMetrics('onsite-speaker').offeredCount }}</strong></div>
              <div class="stat-pill"><span class="k">空席</span> <strong class="v">{{ getMetrics('onsite-speaker').available }}</strong></div>
            </div>

            <div class="transfer-box">
              <button
                class="btn btn-outline-primary btn-sm"
                [disabled]="getMetrics('onsite-speaker').available < 1"
                (click)="transferToGeneral()"
              >
                🔄 未使用確保枠を一般枠へ移管 (1席)
              </button>
              <p class="mini-text text-muted">移管された席は現地一般枠の待ち順に従って即座に案内されます。</p>
            </div>
          </div>
        </div>

        <!-- Online -->
        <div class="slot-card card">
          <div class="slot-header">
            <div class="slot-name-group">
              <span class="slot-icon">🌐</span>
              <strong>オンライン枠</strong>
            </div>
            <span class="badge badge-primary">先着制</span>
          </div>

          <div class="slot-body">
            <div class="metric-row">
              <span class="label">定員</span>
              <div class="cap-controls">
                <button class="btn btn-secondary btn-sm" (click)="adjustCapacity('online', -1)">-</button>
                <span class="cap-val">{{ getMetrics('online').capacity }}名</span>
                <button class="btn btn-secondary btn-sm" (click)="adjustCapacity('online', 1)">+</button>
              </div>
            </div>

            <div class="metric-stats">
              <div class="stat-pill"><span class="k">確定</span> <strong class="v text-success">{{ getMetrics('online').confirmedCount }}</strong></div>
              <div class="stat-pill"><span class="k">取り置き</span> <strong class="v text-primary">{{ getMetrics('online').offeredCount }}</strong></div>
              <div class="stat-pill"><span class="k">空席</span> <strong class="v">{{ getMetrics('online').available }}</strong></div>
              <div class="stat-pill"><span class="k">待ち</span> <strong class="v text-warning">{{ getMetrics('online').waitlistCount }}</strong></div>
            </div>

            <div class="waitlist-preview">
              <span class="mini-label">現在の待ち列:</span>
              @if (getWaitlist('online').length === 0) {
                <span class="text-muted mini-text">待ち列はありません</span>
              } @else {
                <ol class="waitlist-list">
                  @for (w of getWaitlist('online'); track w.user.id) {
                    <li>{{ w.rank }}位: {{ w.user.name }} ({{ w.user.regNumber }})</li>
                  }
                </ol>
              }
            </div>
          </div>
        </div>

        <!-- Hands-on X -->
        <div class="slot-card card" [class.cancelled-slot]="store.slots()['handson-x'].isCancelled">
          <div class="slot-header">
            <div class="slot-name-group">
              <span class="slot-icon">💻</span>
              <strong>ハンズオンX (同時刻)</strong>
            </div>
            @if (store.slots()['handson-x'].isCancelled) {
              <span class="badge badge-danger">中止</span>
            } @else {
              <span class="badge badge-neutral">現地限定</span>
            }
          </div>

          <div class="slot-body">
            @if (!store.slots()['handson-x'].isCancelled) {
              <div class="metric-row">
                <span class="label">定員</span>
                <div class="cap-controls">
                  <button class="btn btn-secondary btn-sm" (click)="adjustCapacity('handson-x', -1)">-</button>
                  <span class="cap-val">{{ getMetrics('handson-x').capacity }}名</span>
                  <button class="btn btn-secondary btn-sm" (click)="adjustCapacity('handson-x', 1)">+</button>
                </div>
              </div>

              <div class="metric-stats">
                <div class="stat-pill"><span class="k">確定</span> <strong class="v text-success">{{ getMetrics('handson-x').confirmedCount }}</strong></div>
                <div class="stat-pill"><span class="k">取り置き</span> <strong class="v text-primary">{{ getMetrics('handson-x').offeredCount }}</strong></div>
                <div class="stat-pill"><span class="k">空席</span> <strong class="v">{{ getMetrics('handson-x').available }}</strong></div>
                <div class="stat-pill"><span class="k">待ち</span> <strong class="v text-warning">{{ getMetrics('handson-x').waitlistCount }}</strong></div>
              </div>

              <div class="cancel-slot-action">
                <button class="btn btn-danger btn-sm" (click)="cancelHandson('handson-x')">
                  🚫 ハンズオンXを中止する
                </button>
              </div>
            } @else {
              <div class="alert alert-danger mini-text">
                運営により中止されました。対象者へ通知済み、本編申込は維持されています。
              </div>
            }
          </div>
        </div>

        <!-- Hands-on Y -->
        <div class="slot-card card" [class.cancelled-slot]="store.slots()['handson-y'].isCancelled">
          <div class="slot-header">
            <div class="slot-name-group">
              <span class="slot-icon">💻</span>
              <strong>ハンズオンY (同時刻)</strong>
            </div>
            @if (store.slots()['handson-y'].isCancelled) {
              <span class="badge badge-danger">中止</span>
            } @else {
              <span class="badge badge-neutral">現地限定</span>
            }
          </div>

          <div class="slot-body">
            @if (!store.slots()['handson-y'].isCancelled) {
              <div class="metric-row">
                <span class="label">定員</span>
                <div class="cap-controls">
                  <button class="btn btn-secondary btn-sm" (click)="adjustCapacity('handson-y', -1)">-</button>
                  <span class="cap-val">{{ getMetrics('handson-y').capacity }}名</span>
                  <button class="btn btn-secondary btn-sm" (click)="adjustCapacity('handson-y', 1)">+</button>
                </div>
              </div>

              <div class="metric-stats">
                <div class="stat-pill"><span class="k">確定</span> <strong class="v text-success">{{ getMetrics('handson-y').confirmedCount }}</strong></div>
                <div class="stat-pill"><span class="k">取り置き</span> <strong class="v text-primary">{{ getMetrics('handson-y').offeredCount }}</strong></div>
                <div class="stat-pill"><span class="k">空席</span> <strong class="v">{{ getMetrics('handson-y').available }}</strong></div>
                <div class="stat-pill"><span class="k">待ち</span> <strong class="v text-warning">{{ getMetrics('handson-y').waitlistCount }}</strong></div>
              </div>

              <div class="cancel-slot-action">
                <button class="btn btn-danger btn-sm" (click)="cancelHandson('handson-y')">
                  🚫 ハンズオンYを中止する
                </button>
              </div>
            } @else {
              <div class="alert alert-danger mini-text">
                運営により中止されました。対象者へ通知済み、本編申込は維持されています。
              </div>
            }
          </div>
        </div>
      </div>
    </div>
  `,
  styles: [
    `
      .slots-container {
        display: flex;
        flex-direction: column;
        gap: 16px;
      }
      .section-title-bar {
        display: flex;
        justify-content: space-between;
        align-items: center;
        flex-wrap: wrap;
        gap: 8px;
      }
      .section-title-bar h4 {
        font-size: 1.05rem;
        color: #1e293b;
      }
      .subtitle {
        font-size: 0.8rem;
        color: var(--text-muted);
      }
      .slots-grid {
        display: grid;
        grid-template-columns: repeat(auto-fill, minmax(300px, 1fr));
        gap: 14px;
      }
      .slot-card {
        display: flex;
        flex-direction: column;
        gap: 12px;
      }
      .border-warning {
        border-color: #f59e0b;
        background: #fffdf5;
      }
      .cancelled-slot {
        opacity: 0.75;
        background: #fef2f2;
      }
      .slot-header {
        display: flex;
        justify-content: space-between;
        align-items: center;
        border-bottom: 1px solid var(--border);
        padding-bottom: 8px;
      }
      .slot-name-group {
        display: flex;
        align-items: center;
        gap: 8px;
        font-size: 0.95rem;
      }
      .metric-row {
        display: flex;
        justify-content: space-between;
        align-items: center;
        margin-bottom: 8px;
      }
      .cap-controls {
        display: flex;
        align-items: center;
        gap: 8px;
      }
      .cap-val {
        font-weight: 700;
        font-size: 1rem;
        min-width: 40px;
        text-align: center;
      }
      .metric-stats {
        display: flex;
        gap: 6px;
        flex-wrap: wrap;
        margin-bottom: 10px;
      }
      .stat-pill {
        background: #f8fafc;
        border: 1px solid var(--border);
        border-radius: 6px;
        padding: 4px 8px;
        font-size: 0.75rem;
        display: flex;
        gap: 4px;
      }
      .stat-pill .k {
        color: var(--text-muted);
      }
      .stat-pill .v {
        font-weight: 700;
      }
      .excess-alert {
        font-size: 0.78rem;
        padding: 8px 10px;
        margin-bottom: 8px;
      }
      .mini-label {
        font-size: 0.72rem;
        color: var(--text-muted);
        font-weight: 600;
        display: block;
        margin-bottom: 4px;
      }
      .mini-text {
        font-size: 0.75rem;
      }
      .waitlist-list {
        padding-left: 20px;
        font-size: 0.78rem;
        color: #334155;
      }
      .transfer-box {
        margin-top: 10px;
        padding-top: 8px;
        border-top: 1px dashed var(--border);
      }
      .cancel-slot-action {
        margin-top: 8px;
      }
    `,
  ],
})
export class SlotsManagementComponent {
  @Input() staffId: string = 'staff-1';

  constructor(
    public store: MeetupStoreService,
    public codeService: CodeReferenceService
  ) {}

  getMetrics(slotType: SlotType) {
    return this.store.getSlotMetrics(slotType);
  }

  getWaitlist(slotType: SlotType) {
    return this.store.getWaitlistUsers(slotType);
  }

  adjustCapacity(slotType: SlotType, delta: number) {
    const current = this.store.slots()[slotType].capacity;
    const next = Math.max(0, current + delta);
    this.store.changeCapacity(this.staffId, slotType, next);
  }

  transferToGeneral() {
    this.store.transferReservedSlotToGeneral(this.staffId, 1);
  }

  cancelHandson(slotType: HandsonSlotType) {
    if (confirm(`本当に${this.store.slots()[slotType].name}を中止しますか？対象者へ通知が送信されます。`)) {
      this.store.organizerCancelHandson(this.staffId, slotType);
    }
  }
}
