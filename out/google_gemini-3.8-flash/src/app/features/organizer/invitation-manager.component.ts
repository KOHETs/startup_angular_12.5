import { Component, Input, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { MeetupStoreService } from '../../core/services/meetup-store.service';
import { CodeReferenceService } from '../../core/services/code-reference.service';
import { User } from '../../core/models/meetup.models';

@Component({
  selector: 'app-invitation-manager',
  standalone: true,
  imports: [CommonModule, FormsModule],
  template: `
    <div class="invitation-container">
      <div class="section-title-bar">
        <div>
          <h4>登壇者・スタッフ枠 招待管理</h4>
          <p class="subtitle">確保枠からの期限付き招待発行と、未使用枠の一般枠への移管</p>
        </div>
        <div class="header-actions">
          <button
            class="code-jump-btn"
            (click)="codeService.openReference('cascade-promotion')"
          >
            🔍 招待・枠移管コード
          </button>
        </div>
      </div>

      <!-- Issue Invitation Card -->
      <div class="card issue-card">
        <h5>✉️ 新規招待状を発行する</h5>
        <div class="issue-form">
          <div class="form-group">
            <label>招待対象の参加者:</label>
            <select [(ngModel)]="selectedUserId">
              <option value="" disabled>参加者を選択してください</option>
              @for (u of getEligibleUsers(); track u.id) {
                <option [value]="u.id">{{ u.name }} ({{ u.regNumber || u.id }}) - {{ u.email }}</option>
              }
            </select>
          </div>

          <div class="form-group">
            <label>確保枠の空き状況:</label>
            <span class="status-val">
              空き <strong>{{ store.getSlotMetrics('onsite-speaker').available }}</strong> 席 (定員: {{ store.slots()['onsite-speaker'].capacity }})
            </span>
          </div>

          <div class="form-actions">
            <button
              class="btn btn-primary"
              [disabled]="!selectedUserId || store.getSlotMetrics('onsite-speaker').available < 1"
              (click)="sendInvitation()"
            >
              招待状を送信 (有効期限: 10分)
            </button>
          </div>
        </div>

        @if (feedbackMessage()) {
          <div class="alert" [ngClass]="isSuccess() ? 'alert-success' : 'alert-danger'">
            {{ feedbackMessage() }}
          </div>
        }
      </div>

      <!-- Invitations Table -->
      <div class="card">
        <h5>📋 発行済み招待履歴</h5>
        <div class="table-container">
          <table>
            <thead>
              <tr>
                <th>招待ID</th>
                <th>招待対象者</th>
                <th>発行時刻</th>
                <th>承諾期限</th>
                <th>状態</th>
              </tr>
            </thead>
            <tbody>
              @if (store.invitations().length === 0) {
                <tr>
                  <td colspan="5" class="text-center text-muted">招待履歴はありません</td>
                </tr>
              } @else {
                @for (inv of store.invitations(); track inv.id) {
                  <tr>
                    <td><code>{{ inv.id }}</code></td>
                    <td>{{ getUserName(inv.userId) }}</td>
                    <td>{{ inv.invitedAt }}</td>
                    <td>{{ inv.expiresAt }}</td>
                    <td>
                      @if (inv.status === 'pending') {
                        <span class="badge badge-warning">回答待ち (保留中)</span>
                      } @else if (inv.status === 'accepted') {
                        <span class="badge badge-success">✓ 承諾済み (確定)</span>
                      } @else if (inv.status === 'declined') {
                        <span class="badge badge-danger">辞退</span>
                      } @else {
                        <span class="badge badge-neutral">期限切れ失効</span>
                      }
                    </td>
                  </tr>
                }
              }
            </tbody>
          </table>
        </div>
      </div>
    </div>
  `,
  styles: [
    `
      .invitation-container {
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
      .issue-card h5 {
        font-size: 0.95rem;
        margin-bottom: 12px;
      }
      .issue-form {
        display: flex;
        align-items: flex-end;
        gap: 16px;
        flex-wrap: wrap;
        margin-bottom: 10px;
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
      .status-val {
        font-size: 0.9rem;
        color: #334155;
      }
      .table-container {
        margin-top: 10px;
      }
    `,
  ],
})
export class InvitationManagerComponent {
  @Input() staffId: string = 'staff-1';
  selectedUserId: string = '';
  feedbackMessage = signal<string>('');
  isSuccess = signal<boolean>(true);

  constructor(
    public store: MeetupStoreService,
    public codeService: CodeReferenceService
  ) {}

  getEligibleUsers(): User[] {
    const mainRegs = this.store.mainRegistrations();
    return this.store
      .users()
      .filter((u) => !u.isStaff)
      .filter((u) => {
        const reg = mainRegs[u.id];
        return !reg || ['none', 'cancelled'].includes(reg.status);
      });
  }

  getUserName(userId: string): string {
    const user = this.store.getUser(userId);
    return user ? `${user.name} (${user.regNumber || userId})` : userId;
  }

  sendInvitation() {
    if (!this.selectedUserId) return;
    const res = this.store.issueSpeakerInvitation(this.staffId, this.selectedUserId);
    this.feedbackMessage.set(res.message);
    this.isSuccess.set(res.success);
    if (res.success) {
      this.selectedUserId = '';
    }
  }
}
