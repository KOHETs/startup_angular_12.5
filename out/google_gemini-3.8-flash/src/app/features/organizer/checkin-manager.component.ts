import { Component, Input, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { MeetupStoreService } from '../../core/services/meetup-store.service';
import { CodeReferenceService } from '../../core/services/code-reference.service';
import { BulkCheckinResultRow, MainRegistration, User } from '../../core/models/meetup.models';
import { isTimeAfterOrEqual, isTimeBefore } from '../../core/services/time-utils';

@Component({
  selector: 'app-checkin-manager',
  standalone: true,
  imports: [CommonModule, FormsModule],
  template: `
    <div class="checkin-container">
      <div class="section-title-bar">
        <div>
          <h4>当日受付・一括受付・欠席・当日枠管理</h4>
          <p class="subtitle">現地確定者の検索受付、同姓同名選択、一括貼り付け受付、名簿CSV出力、当日枠開放</p>
        </div>
        <div class="header-actions">
          <button
            class="code-jump-btn"
            (click)="codeService.openReference('bulk-checkin')"
          >
            🔍 一括受付再判定コード
          </button>
          <button
            class="code-jump-btn"
            (click)="codeService.openReference('stale-guard')"
          >
            🔍 欠席競合排他制御コード
          </button>
        </div>
      </div>

      <!-- Phase Notification -->
      @if (isBeforeCheckin()) {
        <div class="alert alert-warning">
          ⏳ 現在は受付開始前です（受付開始: {{ store.schedule().checkinStart }}）。チェックイン操作は受付開始後に有効化されます。
        </div>
      }

      <!-- Top Row: Search & Checkin + CSV Export -->
      <div class="card search-card">
        <div class="search-header">
          <h5>🔍 申込番号・氏名検索による個別チェックイン</h5>
          <button class="btn btn-secondary btn-sm" (click)="exportCsv()">
            📥 現地確定者 名簿CSV出力
          </button>
        </div>

        <div class="search-bar">
          <input
            type="text"
            [(ngModel)]="searchQuery"
            placeholder="申込番号 (例: REG-001) または 氏名 (例: 田中 健)"
            (input)="onSearch()"
          />
          <button class="btn btn-primary" (click)="onSearch()">検索</button>
        </div>

        <!-- Search Results (Handles Disambiguation for identical names like 田中 健) -->
        @if (searchResults().length > 0) {
          <div class="search-results-box">
            @if (searchResults().length > 1) {
              <div class="alert alert-info mini-text">
                💡 該当する参加者が複数件見つかりました（同姓同名等）。申込番号をご確認の上、対象者を受付してください。
              </div>
            }

            <div class="results-grid">
              @for (item of searchResults(); track item.reg.userId) {
                <div class="result-item-card" [class.already-checked]="item.reg.checkinStatus === 'checked_in'">
                  <div class="item-head">
                    <span class="reg-no"><code>{{ item.reg.registrationNumber }}</code></span>
                    <strong>{{ item.user.name }}</strong>
                    <span class="badge" [ngClass]="getSlotBadgeClass(item.reg.slotType)">
                      {{ store.slots()[item.reg.slotType].name }}
                    </span>
                  </div>

                  <div class="item-status-row">
                    <span class="mini-label">申込状態:</span>
                    <span class="badge" [ngClass]="getRegStatusBadgeClass(item.reg.status)">
                      {{ getRegStatusLabel(item.reg.status) }}
                    </span>
                    <span class="mini-label">受付状態:</span>
                    <span class="badge" [ngClass]="item.reg.checkinStatus === 'checked_in' ? 'badge-success' : 'badge-neutral'">
                      {{ item.reg.checkinStatus === 'checked_in' ? '✓ 受付済み (' + item.reg.checkinAt + ')' : '未受付' }}
                    </span>
                  </div>

                  <div class="item-action-row">
                    @if (item.reg.checkinStatus !== 'checked_in') {
                      <button
                        class="btn btn-success btn-sm"
                        [disabled]="isBeforeCheckin() || !isCheckinEligible(item.reg)"
                        (click)="doCheckin(item.reg.registrationNumber)"
                      >
                        ✓ チェックイン
                      </button>
                    } @else {
                      <button
                        class="btn btn-outline-danger btn-sm"
                        (click)="openCancelCheckinModal(item.reg.userId)"
                      >
                        受付取り消し
                      </button>
                    }

                    @if (!isCheckinEligible(item.reg) && item.reg.checkinStatus !== 'checked_in') {
                      <span class="text-danger mini-text">{{ getIneligibleReason(item.reg) }}</span>
                    }
                  </div>
                </div>
              }
            </div>
          </div>
        }

        @if (individualMessage()) {
          <div class="alert" [ngClass]="individualSuccess() ? 'alert-success' : 'alert-danger'">
            {{ individualMessage() }}
          </div>
        }
      </div>

      <!-- BULK CHECK-IN CARD -->
      <div class="card bulk-card">
        <h5>📋 申込番号リスト貼り付けによる一括受付</h5>
        <p class="subtitle">申込番号を改行区切りで入力。「プレビュー」で最新状態を分類し、「一括受付実行」で最新状態を再判定して反映します。</p>

        <div class="bulk-form">
          <textarea
            [(ngModel)]="bulkInput"
            rows="4"
            placeholder="REG-001&#10;REG-002&#10;REG-003&#10;REG-999"
          ></textarea>

          <div class="bulk-actions">
            <button class="btn btn-secondary" (click)="previewBulk()">
              🔍 一括受付プレビュー
            </button>
            <button
              class="btn btn-primary"
              [disabled]="isBeforeCheckin() || bulkPreviewRows().length === 0"
              (click)="executeBulk()"
            >
              ▶️ 一括受付を実行 (最新状態で再評価)
            </button>
          </div>
        </div>

        <!-- Bulk Preview Table -->
        @if (bulkPreviewRows().length > 0) {
          <div class="table-container bulk-table">
            <table>
              <thead>
                <tr>
                  <th>行</th>
                  <th>申込番号</th>
                  <th>氏名</th>
                  <th>判定状態</th>
                  <th>メッセージ</th>
                  <th>実行結果</th>
                </tr>
              </thead>
              <tbody>
                @for (row of bulkPreviewRows(); track row.lineIndex) {
                  <tr>
                    <td>{{ row.lineIndex }}</td>
                    <td><code>{{ row.regNumber }}</code></td>
                    <td>{{ row.userName || '-' }}</td>
                    <td>
                      <span class="badge" [ngClass]="getBulkStatusBadge(row.status)">
                        {{ row.statusLabel }}
                      </span>
                    </td>
                    <td class="mini-text">{{ row.message }}</td>
                    <td>
                      @if (row.executed) {
                        <span class="badge badge-success">✓ 成功</span>
                      } @else if (bulkExecuted()) {
                        <span class="badge badge-neutral">スキップ</span>
                      } @else {
                        <span class="text-muted">-</span>
                      }
                    </td>
                  </tr>
                }
              </tbody>
            </table>
          </div>
        }
      </div>

      <!-- WALK-IN / ABSENTEE SECTION (AFTER 19:30) -->
      <div class="card walkin-card" [class.disabled-section]="isBeforeWalkIn()">
        <div class="walkin-header">
          <div>
            <h5>★ 当日枠・欠席枠の開放管理 (19:30〜開放可能)</h5>
            <p class="subtitle">
              未来場の現地一般枠参加者を欠席扱いに変更し、空いた席を「当日受付枠」として会場にいる未申込者に割り当てます。
            </p>
          </div>

          <div class="walkin-counter-box">
            <div class="counter-item">
              <span class="label">当日受付枠 (空き)</span>
              <strong class="count-val text-primary">{{ store.walkInAvailableCount() }}席</strong>
            </div>
            <div class="counter-item">
              <span class="label">当日参加受付済み</span>
              <strong class="count-val text-success">{{ store.walkInAdmittedCount() }}名</strong>
            </div>
          </div>
        </div>

        @if (isBeforeWalkIn()) {
          <div class="alert alert-warning mini-text">
            ⚠️ 現在時刻は {{ store.schedule().currentTime }} です。当日枠の開放は 19:30 以降に有効化されます。
          </div>
        } @else {
          <!-- Absent Candidate List -->
          <div class="absent-section">
            <span class="section-sub">未受付の現地一般参加者一覧 (欠席扱い候補):</span>
            @if (getUncheckedGeneralAttendees().length === 0) {
              <p class="mini-text text-muted">現在、未受付の現地一般参加者はいません。</p>
            } @else {
              <div class="absent-table-container">
                <table>
                  <thead>
                    <tr>
                      <th>申込番号</th>
                      <th>氏名</th>
                      <th>申込時刻</th>
                      <th>操作</th>
                    </tr>
                  </thead>
                  <tbody>
                    @for (item of getUncheckedGeneralAttendees(); track item.userId) {
                      <tr>
                        <td><code>{{ item.registrationNumber }}</code></td>
                        <td>{{ getUserName(item.userId) }}</td>
                        <td>{{ item.registeredAt }}</td>
                        <td>
                          <button
                            class="btn btn-danger btn-sm"
                            (click)="openAbsentModal(item)"
                          >
                            欠席扱いに変更 & 当日枠へ
                          </button>
                        </td>
                      </tr>
                    }
                  </tbody>
                </table>
              </div>
            }
          </div>

          <!-- Walk-in Registration Form -->
          <div class="walkin-form-box">
            <span class="section-sub">会場の未申込者を当日受付枠に即時登録・チェックイン:</span>
            <div class="walkin-input-row">
              <input
                type="text"
                [(ngModel)]="walkInAttendeeName"
                placeholder="当日参加者の氏名 (例: 当日参加 鈴木)"
                [disabled]="store.walkInAvailableCount() <= 0"
              />
              <button
                class="btn btn-success"
                [disabled]="store.walkInAvailableCount() <= 0 || !walkInAttendeeName.trim()"
                (click)="admitWalkIn()"
              >
                ＋ 当日参加者を確定・受付
              </button>
            </div>
            @if (store.walkInAvailableCount() <= 0) {
              <p class="mini-text text-muted">※当日枠の空き席がないため、新たな当日参加者は受付できません。</p>
            }
          </div>
        }

        @if (walkInMessage()) {
          <div class="alert" [ngClass]="walkInSuccess() ? 'alert-success' : 'alert-danger'">
            {{ walkInMessage() }}
          </div>
        }
      </div>

      <!-- ABSENT REASON MODAL -->
      @if (targetAbsentReg(); as target) {
        <div class="modal-backdrop" (click)="closeAbsentModal()">
          <div class="modal-content" (click)="$event.stopPropagation()">
            <h5>⚠️ 参加者を欠席扱いに変更</h5>
            <p class="mini-text">
              <strong>{{ getUserName(target.userId) }}</strong> ({{ target.registrationNumber }}) を欠席扱いに変更します。<br />
              開放された席は「当日受付枠」に回されます。
            </p>

            <div class="form-group">
              <label>欠席理由を入力 (必須):</label>
              <input
                type="text"
                [(ngModel)]="absentReasonInput"
                placeholder="例: 開会30分後も連絡なし・未受付のため"
              />
            </div>

            <div class="modal-actions">
              <button class="btn btn-secondary" (click)="closeAbsentModal()">キャンセル</button>
              <button
                class="btn btn-danger"
                [disabled]="!absentReasonInput.trim()"
                (click)="confirmMarkAsAbsent()"
              >
                欠席扱いに確定
              </button>
            </div>
          </div>
        </div>
      }

      <!-- CANCEL CHECK-IN REASON MODAL -->
      @if (targetCancelCheckinUserId(); as targetUid) {
        <div class="modal-backdrop" (click)="closeCancelCheckinModal()">
          <div class="modal-content" (click)="$event.stopPropagation()">
            <h5>受付の取り消し</h5>
            <p class="mini-text">
              <strong>{{ getUserName(targetUid) }}</strong> の受付を取り消します。
            </p>

            <div class="form-group">
              <label>取り消し理由を入力 (必須):</label>
              <input
                type="text"
                [(ngModel)]="cancelCheckinReasonInput"
                placeholder="例: 誤って別参加者を受付処理したため"
              />
            </div>

            <div class="modal-actions">
              <button class="btn btn-secondary" (click)="closeCancelCheckinModal()">閉じる</button>
              <button
                class="btn btn-danger"
                [disabled]="!cancelCheckinReasonInput.trim()"
                (click)="confirmCancelCheckin()"
              >
                取り消し実行
              </button>
            </div>
          </div>
        </div>
      }
    </div>
  `,
  styles: [
    `
      .checkin-container {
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
      .search-card h5, .bulk-card h5, .walkin-card h5 {
        font-size: 0.95rem;
      }
      .search-header {
        display: flex;
        justify-content: space-between;
        align-items: center;
        flex-wrap: wrap;
        gap: 8px;
        margin-bottom: 12px;
      }
      .search-bar {
        display: flex;
        gap: 10px;
        margin-bottom: 14px;
      }
      .search-bar input {
        flex: 1;
      }
      .results-grid {
        display: grid;
        grid-template-columns: repeat(auto-fill, minmax(320px, 1fr));
        gap: 12px;
        margin-top: 10px;
      }
      .result-item-card {
        background: #f8fafc;
        border: 1px solid var(--border);
        border-radius: 8px;
        padding: 12px;
        display: flex;
        flex-direction: column;
        gap: 8px;
      }
      .result-item-card.already-checked {
        border-color: #10b981;
        background: #f0fdf4;
      }
      .item-head {
        display: flex;
        align-items: center;
        gap: 8px;
        flex-wrap: wrap;
      }
      .item-status-row {
        display: flex;
        align-items: center;
        gap: 8px;
        flex-wrap: wrap;
        font-size: 0.8rem;
      }
      .item-action-row {
        display: flex;
        align-items: center;
        gap: 10px;
        margin-top: 4px;
      }
      .bulk-form {
        display: flex;
        flex-direction: column;
        gap: 10px;
        margin-top: 10px;
      }
      .bulk-actions {
        display: flex;
        gap: 10px;
      }
      .bulk-table {
        margin-top: 12px;
      }
      .walkin-card {
        display: flex;
        flex-direction: column;
        gap: 14px;
      }
      .walkin-card.disabled-section {
        opacity: 0.7;
      }
      .walkin-header {
        display: flex;
        justify-content: space-between;
        align-items: center;
        flex-wrap: wrap;
        gap: 14px;
      }
      .walkin-counter-box {
        display: flex;
        gap: 16px;
        background: #f8fafc;
        border: 1px solid var(--border);
        border-radius: 8px;
        padding: 8px 14px;
      }
      .counter-item {
        display: flex;
        flex-direction: column;
        align-items: center;
      }
      .counter-item .label {
        font-size: 0.72rem;
        color: var(--text-muted);
      }
      .count-val {
        font-size: 1.25rem;
      }
      .section-sub {
        font-size: 0.85rem;
        font-weight: 700;
        color: #334155;
        display: block;
        margin-bottom: 8px;
      }
      .absent-table-container {
        border: 1px solid var(--border);
        border-radius: 6px;
        overflow-x: auto;
      }
      .walkin-input-row {
        display: flex;
        gap: 10px;
      }
      .walkin-input-row input {
        flex: 1;
      }
      .modal-actions {
        display: flex;
        justify-content: flex-end;
        gap: 10px;
        margin-top: 10px;
      }
    `,
  ],
})
export class CheckinManagerComponent {
  @Input() staffId: string = 'staff-1';

  searchQuery: string = '';
  searchResults = signal<{ user: User; reg: MainRegistration }[]>([]);
  individualMessage = signal<string>('');
  individualSuccess = signal<boolean>(true);

  bulkInput: string = 'REG-001\nREG-002\nREG-003\nREG-001\nREG-999';
  bulkPreviewRows = signal<BulkCheckinResultRow[]>([]);
  bulkExecuted = signal<boolean>(false);

  walkInAttendeeName: string = '';
  walkInMessage = signal<string>('');
  walkInSuccess = signal<boolean>(true);

  // Absent Modal State
  targetAbsentReg = signal<MainRegistration | null>(null);
  absentReasonInput: string = '開始30分後も連絡なし・未受付のため';

  // Cancel Checkin Modal State
  targetCancelCheckinUserId = signal<string | null>(null);
  cancelCheckinReasonInput: string = '誤操作による取り消し';

  constructor(
    public store: MeetupStoreService,
    public codeService: CodeReferenceService
  ) {}

  isBeforeCheckin(): boolean {
    const cur = this.store.schedule().currentTime;
    return isTimeBefore(cur, this.store.schedule().checkinStart);
  }

  isBeforeWalkIn(): boolean {
    const cur = this.store.schedule().currentTime;
    return isTimeBefore(cur, this.store.schedule().walkInAvailableTime);
  }

  onSearch() {
    this.individualMessage.set('');
    const q = this.searchQuery.trim().toLowerCase();
    if (!q) {
      this.searchResults.set([]);
      return;
    }

    const allMain = Object.values(this.store.mainRegistrations());
    const matched = allMain
      .map((reg) => ({ reg, user: this.store.getUser(reg.userId)! }))
      .filter((item) => {
        if (!item.user) return false;
        const regMatches = item.reg.registrationNumber.toLowerCase().includes(q);
        const nameMatches = item.user.name.toLowerCase().includes(q);
        return regMatches || nameMatches;
      });

    this.searchResults.set(matched);
  }

  isCheckinEligible(reg: MainRegistration): boolean {
    if (this.store.isOnlineOnly() || reg.slotType === 'online') return false;
    if (reg.status !== 'confirmed') return false;
    return true;
  }

  getIneligibleReason(reg: MainRegistration): string {
    if (this.store.isOnlineOnly() || reg.slotType === 'online') return 'オンライン枠のため現地受付不可';
    if (reg.status === 'absent') return '欠席扱いのため受付不可';
    if (reg.status === 'cancelled') return 'キャンセル済みのため受付不可';
    if (reg.status === 'waitlist') return 'キャンセル待ちのため受付不可';
    if (reg.status === 'offered') return '案内中（未承諾）のため受付不可';
    return '受付対象外です';
  }

  doCheckin(regNumber: string) {
    const res = this.store.checkinAttendee(this.staffId, regNumber);
    this.individualMessage.set(res.message);
    this.individualSuccess.set(res.success);
    this.onSearch(); // Refresh search view
  }

  openCancelCheckinModal(userId: string) {
    this.targetCancelCheckinUserId.set(userId);
    this.cancelCheckinReasonInput = 'スタッフによる受付取り消し';
  }

  closeCancelCheckinModal() {
    this.targetCancelCheckinUserId.set(null);
  }

  confirmCancelCheckin() {
    const uid = this.targetCancelCheckinUserId();
    if (!uid) return;
    const res = this.store.cancelCheckin(this.staffId, uid, this.cancelCheckinReasonInput);
    this.individualMessage.set(res.message);
    this.individualSuccess.set(res.success);
    this.closeCancelCheckinModal();
    this.onSearch();
  }

  previewBulk() {
    const lines = this.bulkInput.split('\n');
    const rows = this.store.previewBulkCheckin(lines);
    this.bulkPreviewRows.set(rows);
    this.bulkExecuted.set(false);
  }

  executeBulk() {
    const lines = this.bulkInput.split('\n');
    const results = this.store.executeBulkCheckin(this.staffId, lines);
    this.bulkPreviewRows.set(results);
    this.bulkExecuted.set(true);
    this.onSearch();
  }

  exportCsv() {
    const csvContent = this.store.exportCheckinCsv();
    const blob = new Blob([new Uint8Array([0xef, 0xbb, 0xbf]), csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `onsite_attendees_${this.store.schedule().currentTime.replace(':', '')}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  getUncheckedGeneralAttendees(): MainRegistration[] {
    const all = Object.values(this.store.mainRegistrations());
    return all.filter(
      (m) =>
        m.slotType === 'onsite-general' &&
        m.status === 'confirmed' &&
        m.checkinStatus === 'not_checked_in'
    );
  }

  openAbsentModal(reg: MainRegistration) {
    this.targetAbsentReg.set(reg);
    this.absentReasonInput = '開始30分後も連絡なし・未受付のため';
  }

  closeAbsentModal() {
    this.targetAbsentReg.set(null);
  }

  confirmMarkAsAbsent() {
    const target = this.targetAbsentReg();
    if (!target) return;
    const res = this.store.markAsAbsent(
      this.staffId,
      target.userId,
      this.absentReasonInput,
      target.checkinStatus
    );
    this.walkInMessage.set(res.message);
    this.walkInSuccess.set(res.success);
    this.closeAbsentModal();
  }

  admitWalkIn() {
    const res = this.store.admitWalkIn(this.staffId, this.walkInAttendeeName);
    this.walkInMessage.set(res.message);
    this.walkInSuccess.set(res.success);
    if (res.success) {
      this.walkInAttendeeName = '';
    }
  }

  getUserName(userId: string): string {
    return this.store.getUser(userId)?.name || userId;
  }

  getSlotBadgeClass(slotType: string): string {
    switch (slotType) {
      case 'onsite-general':
        return 'badge-primary';
      case 'onsite-speaker':
        return 'badge-purple';
      case 'online':
        return 'badge-secondary';
      default:
        return 'badge-neutral';
    }
  }

  getRegStatusBadgeClass(status: string): string {
    switch (status) {
      case 'confirmed':
        return 'badge-success';
      case 'waitlist':
        return 'badge-warning';
      case 'offered':
        return 'badge-primary';
      case 'cancelled':
        return 'badge-danger';
      case 'absent':
        return 'badge-neutral';
      default:
        return 'badge-neutral';
    }
  }

  getRegStatusLabel(status: string): string {
    switch (status) {
      case 'confirmed':
        return '確定';
      case 'waitlist':
        return 'キャンセル待ち';
      case 'offered':
        return '繰り上げ案内中';
      case 'cancelled':
        return 'キャンセル';
      case 'absent':
        return '欠席';
      default:
        return status;
    }
  }

  getBulkStatusBadge(status: string): string {
    switch (status) {
      case 'eligible':
        return 'badge-success';
      case 'already_checked_in':
        return 'badge-primary';
      case 'ineligible':
        return 'badge-danger';
      case 'unknown':
        return 'badge-warning';
      case 'duplicate_in_input':
        return 'badge-neutral';
      default:
        return 'badge-neutral';
    }
  }
}
