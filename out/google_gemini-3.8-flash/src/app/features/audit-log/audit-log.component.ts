import { Component, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { MeetupStoreService } from '../../core/services/meetup-store.service';
import { CodeReferenceService } from '../../core/services/code-reference.service';
import { AuditLogEntry } from '../../core/models/meetup.models';

@Component({
  selector: 'app-audit-log',
  standalone: true,
  imports: [CommonModule, FormsModule],
  template: `
    <div class="audit-log-container card">
      <div class="log-header">
        <div>
          <h4>📜 操作履歴・波及効果タイムライン</h4>
          <p class="subtitle">「誰が・いつ・何をしたか」「どの枠や案内が連鎖的に変化したか」を完全に記録しています</p>
        </div>

        <div class="filter-row">
          <input
            type="text"
            [(ngModel)]="searchFilter"
            placeholder="アクションや波及効果を検索..."
          />
          <button class="code-jump-btn" (click)="codeService.openReference('cascade-promotion')">
            🔍 波及効果コード確認
          </button>
        </div>
      </div>

      <div class="timeline-list">
        @if (getFilteredLogs().length === 0) {
          <div class="empty-state text-muted">該当する操作履歴はありません</div>
        } @else {
          @for (log of getFilteredLogs(); track log.id) {
            <div class="timeline-entry">
              <div class="time-col">
                <span class="entry-time">{{ log.timestamp }}</span>
                <span class="actor-badge">{{ log.actorName }}</span>
              </div>

              <div class="content-col">
                <div class="action-line">
                  <strong>{{ log.action }}</strong>
                  <span class="action-desc">{{ log.description }}</span>
                </div>

                @if (log.rippleEffects && log.rippleEffects.length > 0) {
                  <div class="ripples-box">
                    <span class="ripple-title">↳ 連鎖した枠・案内の波及変化:</span>
                    <ul class="ripple-list">
                      @for (r of log.rippleEffects; track r) {
                        <li>{{ r }}</li>
                      }
                    </ul>
                  </div>
                }
              </div>
            </div>
          }
        }
      </div>
    </div>
  `,
  styles: [
    `
      .audit-log-container {
        display: flex;
        flex-direction: column;
        gap: 14px;
      }
      .log-header {
        display: flex;
        justify-content: space-between;
        align-items: center;
        flex-wrap: wrap;
        gap: 10px;
        border-bottom: 1px solid var(--border);
        padding-bottom: 12px;
      }
      .log-header h4 {
        font-size: 1.05rem;
        color: #1e293b;
      }
      .subtitle {
        font-size: 0.8rem;
        color: var(--text-muted);
      }
      .filter-row {
        display: flex;
        align-items: center;
        gap: 8px;
      }
      .timeline-list {
        display: flex;
        flex-direction: column;
        gap: 12px;
        max-height: 480px;
        overflow-y: auto;
        padding-right: 6px;
      }
      .timeline-entry {
        display: flex;
        gap: 16px;
        padding: 10px 12px;
        border-radius: 8px;
        background: #f8fafc;
        border: 1px solid var(--border);
        transition: background 0.15s;
      }
      .timeline-entry:hover {
        background: #f1f5f9;
      }
      .time-col {
        display: flex;
        flex-direction: column;
        align-items: flex-start;
        min-width: 100px;
      }
      .entry-time {
        font-size: 0.85rem;
        font-weight: 700;
        color: var(--primary);
      }
      .actor-badge {
        font-size: 0.72rem;
        color: var(--text-muted);
        background: #e2e8f0;
        padding: 2px 6px;
        border-radius: 4px;
        margin-top: 4px;
      }
      .content-col {
        flex: 1;
        display: flex;
        flex-direction: column;
        gap: 6px;
      }
      .action-line {
        display: flex;
        align-items: baseline;
        gap: 8px;
        flex-wrap: wrap;
        font-size: 0.88rem;
      }
      .action-desc {
        color: #334155;
        font-size: 0.84rem;
      }
      .ripples-box {
        background: #fff;
        border: 1px solid #e0e7ff;
        border-radius: 6px;
        padding: 8px 12px;
      }
      .ripple-title {
        font-size: 0.75rem;
        font-weight: 700;
        color: var(--primary);
        display: block;
        margin-bottom: 4px;
      }
      .ripple-list {
        padding-left: 18px;
        font-size: 0.78rem;
        color: #475569;
      }
      .empty-state {
        text-align: center;
        padding: 24px;
      }
    `,
  ],
})
export class AuditLogComponent {
  searchFilter: string = '';

  constructor(
    public store: MeetupStoreService,
    public codeService: CodeReferenceService
  ) {}

  getFilteredLogs(): AuditLogEntry[] {
    const q = this.searchFilter.trim().toLowerCase();
    if (!q) return this.store.auditLogs();
    return this.store.auditLogs().filter((l) => {
      const matchAction = l.action.toLowerCase().includes(q);
      const matchDesc = l.description.toLowerCase().includes(q);
      const matchActor = l.actorName.toLowerCase().includes(q);
      const matchRipples = l.rippleEffects.some((r) => r.toLowerCase().includes(q));
      return matchAction || matchDesc || matchActor || matchRipples;
    });
  }
}
