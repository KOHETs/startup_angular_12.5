import { Component, Input, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { MeetupStoreService } from '../../core/services/meetup-store.service';
import { CodeReferenceService } from '../../core/services/code-reference.service';
import { OnlineOnlyPreview } from '../../core/models/meetup.models';

@Component({
  selector: 'app-event-change-modal',
  standalone: true,
  imports: [CommonModule, FormsModule],
  template: `
    <div class="event-change-container">
      <div class="section-title-bar">
        <div>
          <h4>開催変更・会場変更プレビュー</h4>
          <p class="subtitle">会場変更通知の公開と、受付開始前の完全オンライン移行（影響プレビューと改変ガード）</p>
        </div>
        <div class="header-actions">
          <button
            class="code-jump-btn"
            (click)="codeService.openReference('stale-guard')"
          >
            🔍 排他制御・改変ガードコード
          </button>
        </div>
      </div>

      <!-- VENUE CHANGE DRAFT -->
      <div class="card venue-draft-card">
        <h5>🏢 会場変更のお知らせ下書き & プレビュー</h5>
        <div class="form-row">
          <div class="form-group flex-1">
            <label>新会場名:</label>
            <input type="text" [(ngModel)]="draftVenueName" placeholder="例: 渋谷スクエアホール 5F" />
          </div>
          <div class="form-group flex-2">
            <label>通知メッセージ:</label>
            <input type="text" [(ngModel)]="draftNoticeMessage" placeholder="例: 会場設備トラブルのため、同ビル別室へ変更となりました。" />
          </div>
        </div>

        <div class="preview-box alert alert-info">
          <span class="box-title">【参加者画面プレビュー】</span>
          <div><strong>新会場:</strong> {{ draftVenueName || store.venueName() }}</div>
          <div><strong>お知らせ本文:</strong> {{ draftNoticeMessage || '（お知らせメッセージを入力してください）' }}</div>
          <div class="mini-text text-muted" style="margin-top: 4px;">
            通知対象: 現地・オンライン・待ちを含む全登録者 (重複送信防止)
          </div>
        </div>

        <div class="action-row">
          <button
            class="btn btn-primary"
            [disabled]="!draftNoticeMessage.trim()"
            (click)="publishVenue()"
          >
            📢 会場変更のお知らせを公開
          </button>
        </div>

        @if (venueMessage()) {
          <div class="alert alert-success">{{ venueMessage() }}</div>
        }
      </div>

      <!-- ONLINE-ONLY SWITCH -->
      <div class="card online-only-card" [class.already-online]="store.isOnlineOnly()">
        <h5>🌐 現地開催取りやめ・完全オンライン移行 (受付開始前限定)</h5>

        @if (!store.isOnlineOnly()) {
          <p class="desc-text">
            台風や感染拡大等のため、現地開催を中止し完全オンラインに切り替えます。
            既存のオンライン確定者・待ち順は維持され、現地確定者・待ち・ハンズオンは終了となります。
          </p>

          <div class="action-row">
            <button class="btn btn-outline-primary" (click)="generateImpactPreview()">
              🔍 影響プレビューを生成
            </button>
          </div>

          <!-- Impact Preview Box -->
          @if (impactPreview(); as prev) {
            <div class="alert alert-warning impact-box">
              <div class="impact-header">
                <strong>⚠️ 影響を受ける参加者プレビュー (Fingerprint照合)</strong>
                <span class="fingerprint-tag">Fingerprint Hash: {{ getShortHash(prev.fingerprint) }}</span>
              </div>

              <div class="impact-grid">
                <div class="impact-item">
                  <span class="label">現地確定者 (終了対象):</span>
                  <strong>{{ prev.affectedConfirmed.length }}名</strong>
                  <div class="names">{{ getUserNames(prev.affectedConfirmed) }}</div>
                </div>

                <div class="impact-item">
                  <span class="label">現地待ち・取り置き (終了対象):</span>
                  <strong>{{ prev.affectedWaitlist.length + prev.affectedOffered.length }}名</strong>
                  <div class="names">{{ getUserNames([...prev.affectedWaitlist, ...prev.affectedOffered]) }}</div>
                </div>

                <div class="impact-item">
                  <span class="label">ハンズオン(X/Y)参加者 (終了対象):</span>
                  <strong>{{ prev.affectedHandsonX.length + prev.affectedHandsonY.length }}名</strong>
                  <div class="names">{{ getUserNames([...prev.affectedHandsonX, ...prev.affectedHandsonY]) }}</div>
                </div>

                <div class="impact-item">
                  <span class="label">通知送信対象 (合計):</span>
                  <strong class="text-danger">{{ prev.notificationTargetUserIds.length }}名</strong>
                  <div class="names">{{ getUserNames(prev.notificationTargetUserIds) }}</div>
                </div>
              </div>

              <div class="confirm-bar">
                <button class="btn btn-danger" (click)="confirmOnlineOnly(prev)">
                  ⚠️ 完全オンライン移行を確定・実行する
                </button>
                <span class="mini-text text-muted">
                  ※プレビュー後に対象者が入れ替わった場合、改変ガードにより自動で拒否されます。
                </span>
              </div>
            </div>
          }
        } @else {
          <div class="alert alert-info">
            ✓ 現在、完全オンライン開催に移行済みです（現地開催・ハンズオンは終了）。
          </div>
        }

        @if (onlineErrorMessage()) {
          <div class="alert alert-danger">{{ onlineErrorMessage() }}</div>
        }

        @if (onlineSuccessMessage()) {
          <div class="alert alert-success">{{ onlineSuccessMessage() }}</div>
        }
      </div>
    </div>
  `,
  styles: [
    `
      .event-change-container {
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
      .venue-draft-card h5, .online-only-card h5 {
        font-size: 0.95rem;
        margin-bottom: 12px;
      }
      .form-row {
        display: flex;
        gap: 14px;
        flex-wrap: wrap;
        margin-bottom: 12px;
      }
      .form-group {
        display: flex;
        flex-direction: column;
        gap: 6px;
      }
      .flex-1 { flex: 1; min-width: 200px; }
      .flex-2 { flex: 2; min-width: 300px; }
      .preview-box {
        margin-bottom: 12px;
      }
      .box-title {
        font-size: 0.78rem;
        font-weight: 700;
        display: block;
        margin-bottom: 4px;
      }
      .desc-text {
        font-size: 0.875rem;
        color: #475569;
        margin-bottom: 12px;
        line-height: 1.5;
      }
      .impact-box {
        margin-top: 12px;
      }
      .impact-header {
        display: flex;
        justify-content: space-between;
        align-items: center;
        flex-wrap: wrap;
        gap: 8px;
        margin-bottom: 10px;
      }
      .fingerprint-tag {
        font-family: monospace;
        font-size: 0.72rem;
        background: #fef08a;
        padding: 2px 6px;
        border-radius: 4px;
      }
      .impact-grid {
        display: grid;
        grid-template-columns: repeat(auto-fill, minmax(220px, 1fr));
        gap: 12px;
        margin-bottom: 12px;
      }
      .impact-item {
        background: #fff;
        border: 1px solid var(--border);
        border-radius: 6px;
        padding: 8px 10px;
        font-size: 0.82rem;
      }
      .impact-item .label {
        display: block;
        font-size: 0.75rem;
        color: var(--text-muted);
      }
      .impact-item .names {
        font-size: 0.75rem;
        color: #334155;
        margin-top: 4px;
      }
      .confirm-bar {
        display: flex;
        align-items: center;
        gap: 12px;
        flex-wrap: wrap;
        padding-top: 8px;
        border-top: 1px solid #fde68a;
      }
    `,
  ],
})
export class EventChangeModalComponent {
  @Input() staffId: string = 'staff-1';

  draftVenueName: string = '秋葉原コンファレンスセンター 3F';
  draftNoticeMessage: string = 'プロジェクター設備更新のため、秋葉原コンファレンスセンターへ会場を変更いたします。';
  venueMessage = signal<string>('');

  impactPreview = signal<OnlineOnlyPreview | null>(null);
  onlineErrorMessage = signal<string>('');
  onlineSuccessMessage = signal<string>('');

  constructor(
    public store: MeetupStoreService,
    public codeService: CodeReferenceService
  ) {}

  publishVenue() {
    const res = this.store.publishVenueNotice(this.staffId, this.draftVenueName, this.draftNoticeMessage);
    this.venueMessage.set(res.message);
  }

  generateImpactPreview() {
    this.onlineErrorMessage.set('');
    this.onlineSuccessMessage.set('');
    const prev = this.store.generateOnlineOnlyPreview();
    this.impactPreview.set(prev);
  }

  confirmOnlineOnly(preview: OnlineOnlyPreview) {
    this.onlineErrorMessage.set('');
    this.onlineSuccessMessage.set('');
    const res = this.store.switchOnlineOnly(this.staffId, preview);
    if (res.success) {
      this.onlineSuccessMessage.set(res.message);
      this.impactPreview.set(null);
    } else {
      this.onlineErrorMessage.set(res.message);
    }
  }

  getShortHash(str: string): string {
    return str.substring(0, 32) + '...';
  }

  getUserNames(userIds: string[]): string {
    if (userIds.length === 0) return 'なし';
    return userIds
      .map((id) => this.store.getUser(id)?.name || id)
      .slice(0, 4)
      .join(', ') + (userIds.length > 4 ? ` 他${userIds.length - 4}名` : '');
  }
}
