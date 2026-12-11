import { Component, Input, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { MeetupStoreService } from '../../core/services/meetup-store.service';
import { CodeReferenceService } from '../../core/services/code-reference.service';
import { LotteryPreview } from '../../core/models/meetup.models';

@Component({
  selector: 'app-lottery-manager',
  standalone: true,
  imports: [CommonModule, FormsModule],
  template: `
    <div class="lottery-container">
      <div class="section-title-bar">
        <div>
          <h4>抽選管理 & 決定論的プレビュー</h4>
          <p class="subtitle">シード値を用いた公平で再現性のある抽選と、条件変更による古いプレビューの公開防止</p>
        </div>
        <div class="header-actions">
          <button
            class="code-jump-btn"
            (click)="codeService.openReference('lottery-deterministic')"
          >
            🔍 決定論的抽選コード
          </button>
        </div>
      </div>

      <!-- Mode Toggle -->
      <div class="card mode-card">
        <div class="mode-row">
          <div>
            <strong>現地一般枠の選考方式:</strong>
            <span class="badge" [ngClass]="isLotteryMode() ? 'badge-purple' : 'badge-primary'">
              {{ isLotteryMode() ? '抽選制' : '先着制' }}
            </span>
          </div>

          <div class="toggle-btns">
            <button
              class="btn btn-sm"
              [ngClass]="!isLotteryMode() ? 'btn-primary' : 'btn-secondary'"
              (click)="setSelectionType('first-come')"
            >
              先着制に変更
            </button>
            <button
              class="btn btn-sm"
              [ngClass]="isLotteryMode() ? 'btn-primary' : 'btn-secondary'"
              (click)="setSelectionType('lottery')"
            >
              抽選制に変更
            </button>
          </div>
        </div>
        <p class="mini-text text-muted">※募集開始前の選定、またはデモ用切り替えが可能です。オンライン枠は先着固定です。</p>
      </div>

      <!-- Lottery Controls -->
      <div class="card lottery-card">
        <div class="input-row">
          <div class="form-group">
            <label>抽選シード値 (Seed):</label>
            <input
              type="text"
              [(ngModel)]="seedInput"
              placeholder="任意のシード文字列 (例: tech-meetup-2026)"
              [disabled]="store.isLotteryPublished()"
            />
          </div>

          <div class="form-group cap-display">
            <label>対象定員:</label>
            <span class="cap-number">{{ store.slots()['onsite-general'].capacity }}名</span>
          </div>

          <div class="form-group action-group">
            <button
              class="btn btn-primary"
              [disabled]="store.isLotteryPublished()"
              (click)="generatePreview()"
            >
              🎲 抽選プレビューを生成
            </button>
          </div>
        </div>

        <!-- Candidate Pool -->
        <div class="candidates-box">
          <span class="box-label">現在の応募者プール ({{ getCandidateUsers().length }}名):</span>
          <div class="candidate-tags">
            @for (cand of getCandidateUsers(); track cand.id) {
              <span class="candidate-tag">
                {{ cand.name }} <small>({{ cand.regNumber || cand.id }})</small>
              </span>
            }
          </div>
        </div>

        <!-- Preview Results -->
        @if (preview(); as p) {
          <div class="preview-result-box alert alert-info">
            <div class="preview-header">
              <strong>抽選結果プレビュー (シード: {{ p.seed }})</strong>
              <span class="fingerprint-tag">Hash: {{ p.previewHash }}</span>
            </div>

            <div class="preview-grid">
              <!-- Winners -->
              <div class="preview-col">
                <span class="col-title text-success">🎉 当選枠 ({{ p.winners.length }}名)</span>
                <ol class="winner-list">
                  @for (w of p.winners; track w) {
                    <li>{{ getUserName(w) }}</li>
                  }
                </ol>
              </div>

              <!-- Waitlist -->
              <div class="preview-col">
                <span class="col-title text-warning">⏳ キャンセル待ち順位 ({{ p.waitlist.length }}名)</span>
                <ol class="waitlist-order">
                  @for (l of p.waitlist; track l; let idx = $index) {
                    <li>{{ idx + 1 }}位: {{ getUserName(l) }}</li>
                  }
                </ol>
              </div>
            </div>

            <!-- Publish Action -->
            <div class="publish-bar">
              @if (!store.isLotteryPublished()) {
                <button class="btn btn-success" (click)="publishResults()">
                  📢 抽選結果を確定・公開する
                </button>
                <span class="mini-text text-muted">
                  公開すると当選者は確定となり、落選者は上記順位でキャンセル待ちに登録されます。
                </span>
              } @else {
                <span class="badge badge-success">✓ 抽選結果公開済み</span>
              }
            </div>
          </div>
        }

        <!-- Error Feedback -->
        @if (errorMessage()) {
          <div class="alert alert-danger">
            {{ errorMessage() }}
          </div>
        }

        @if (successMessage()) {
          <div class="alert alert-success">
            {{ successMessage() }}
          </div>
        }
      </div>
    </div>
  `,
  styles: [
    `
      .lottery-container {
        display: flex;
        flex-direction: column;
        gap: 14px;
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
      .mode-card {
        padding: 12px 16px;
      }
      .mode-row {
        display: flex;
        justify-content: space-between;
        align-items: center;
        margin-bottom: 6px;
      }
      .toggle-btns {
        display: flex;
        gap: 8px;
      }
      .input-row {
        display: flex;
        align-items: flex-end;
        gap: 16px;
        flex-wrap: wrap;
        margin-bottom: 16px;
      }
      .form-group {
        display: flex;
        flex-direction: column;
        gap: 6px;
      }
      .form-group label {
        font-size: 0.8rem;
        font-weight: 600;
        color: #475569;
      }
      .cap-display {
        justify-content: flex-end;
      }
      .cap-number {
        font-size: 1.15rem;
        font-weight: 700;
        color: #1e293b;
      }
      .candidates-box {
        background: #f8fafc;
        border: 1px solid var(--border);
        border-radius: 8px;
        padding: 10px 14px;
        margin-bottom: 16px;
      }
      .box-label {
        font-size: 0.78rem;
        font-weight: 600;
        color: var(--text-muted);
        display: block;
        margin-bottom: 8px;
      }
      .candidate-tags {
        display: flex;
        flex-wrap: wrap;
        gap: 8px;
      }
      .candidate-tag {
        background: #fff;
        border: 1px solid var(--border);
        border-radius: 6px;
        padding: 4px 10px;
        font-size: 0.8rem;
      }
      .preview-result-box {
        display: flex;
        flex-direction: column;
        gap: 12px;
      }
      .preview-header {
        display: flex;
        justify-content: space-between;
        align-items: center;
        flex-wrap: wrap;
        gap: 8px;
      }
      .fingerprint-tag {
        font-family: monospace;
        font-size: 0.72rem;
        background: #e0e7ff;
        padding: 2px 6px;
        border-radius: 4px;
      }
      .preview-grid {
        display: grid;
        grid-template-columns: 1fr 1fr;
        gap: 16px;
      }
      .preview-col {
        background: #fff;
        border: 1px solid var(--border);
        border-radius: 8px;
        padding: 12px;
      }
      .col-title {
        font-size: 0.85rem;
        font-weight: 700;
        display: block;
        margin-bottom: 8px;
      }
      .winner-list, .waitlist-order {
        padding-left: 20px;
        font-size: 0.85rem;
      }
      .publish-bar {
        display: flex;
        align-items: center;
        gap: 12px;
        padding-top: 10px;
        border-top: 1px solid #c7d2fe;
      }
    `,
  ],
})
export class LotteryManagerComponent {
  @Input() staffId: string = 'staff-1';
  seedInput: string = 'tech-meetup-2026';
  preview = signal<LotteryPreview | null>(null);
  errorMessage = signal<string>('');
  successMessage = signal<string>('');

  constructor(
    public store: MeetupStoreService,
    public codeService: CodeReferenceService
  ) {
    if (this.store.lotteryPreview()) {
      this.preview.set(this.store.lotteryPreview());
    }
  }

  isLotteryMode(): boolean {
    return this.store.slots()['onsite-general'].selectionType === 'lottery';
  }

  setSelectionType(type: 'first-come' | 'lottery') {
    this.store.slots.update((s) => ({
      ...s,
      'onsite-general': { ...s['onsite-general'], selectionType: type },
    }));
  }

  getCandidateUsers() {
    const mainRegs = Object.values(this.store.mainRegistrations());
    const pool = mainRegs
      .filter((m) => m.slotType === 'onsite-general' && (m.status === 'lottery_applicant' || m.status === 'confirmed' || m.status === 'waitlist'))
      .map((m) => this.store.getUser(m.userId)!)
      .filter(Boolean);

    if (pool.length > 0) return pool;
    // Default candidates A, B, C, D if empty
    return ['usr-a', 'usr-b', 'usr-c', 'usr-d'].map((id) => this.store.getUser(id)!).filter(Boolean);
  }

  getUserName(userId: string): string {
    const user = this.store.getUser(userId);
    return user ? `${user.name} (${user.regNumber || userId})` : userId;
  }

  generatePreview() {
    this.errorMessage.set('');
    this.successMessage.set('');
    const prev = this.store.previewLottery(this.seedInput);
    this.preview.set(prev);
    this.successMessage.set('プレビューを生成しました。同一のシード・定員・応募者であれば常に同一の結果となります。');
  }

  publishResults() {
    this.errorMessage.set('');
    this.successMessage.set('');
    const p = this.preview();
    if (!p) {
      this.errorMessage.set('プレビューが存在しません。');
      return;
    }

    const res = this.store.publishLottery(this.staffId, p);
    if (res.success) {
      this.successMessage.set(res.message);
    } else {
      this.errorMessage.set(res.message);
    }
  }
}
