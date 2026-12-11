import { Component, Input, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { MeetupStoreService } from '../../core/services/meetup-store.service';
import { CodeReferenceService } from '../../core/services/code-reference.service';
import {
  AppNotification,
  HandsonRegistration,
  HandsonSlotType,
  MainRegistration,
  MainSlotType,
  Offer,
  SpeakerInvitation,
  User,
} from '../../core/models/meetup.models';

@Component({
  selector: 'app-attendee-panel',
  standalone: true,
  imports: [CommonModule, FormsModule],
  template: `
    <div class="attendee-panel">
      <!-- User Selector Header -->
      <div class="user-header-bar card">
        <div class="user-info">
          <span class="badge badge-primary">参加者操作画面</span>
          <div class="user-selector">
            <label>参加者切替:</label>
            <select [value]="activeUserId()" (change)="onUserChange($event)">
              @for (u of getAttendees(); track u.id) {
                <option [value]="u.id">
                  {{ u.name }} ({{ u.regNumber || u.id }}) - {{ getUserStatusSnippet(u.id) }}
                </option>
              }
            </select>
          </div>
        </div>

        <div class="current-user-tag">
          <span>操作中:</span>
          <strong>{{ currentUser()?.name }}</strong>
          <code>{{ currentUser()?.regNumber }}</code>
        </div>
      </div>

      <!-- MAIN REGISTRATION STATUS CARD -->
      <div class="card status-card">
        <div class="card-head">
          <div class="title-group">
            <span class="head-icon">🎫</span>
            <h5>イベント本編 参加状況</h5>
          </div>

          <div class="badges-group">
            @if (mainReg(); as reg) {
              <span class="badge" [ngClass]="getStatusBadgeClass(reg.status)">
                {{ getStatusLabel(reg.status, reg.waitlistRank) }}
              </span>
              @if (reg.status === 'confirmed' && (reg.slotType === 'onsite-general' || reg.slotType === 'onsite-speaker')) {
                <span class="badge" [ngClass]="reg.checkinStatus === 'checked_in' ? 'badge-success' : 'badge-neutral'">
                  {{ reg.checkinStatus === 'checked_in' ? '✓ 受付済み (' + reg.checkinAt + ')' : reg.checkinStatus === 'absent' ? '欠席扱い' : '未受付' }}
                </span>
              }
            } @else {
              <span class="badge badge-neutral">未申込</span>
            }
          </div>
        </div>

        <!-- Venue / Online Notice -->
        <div class="venue-info-box">
          <div class="venue-line">
            <span class="label">開催形式 / 会場:</span>
            @if (store.isOnlineOnly()) {
              <strong class="text-danger">完全オンライン開催 (現地中止)</strong>
            } @else {
              <strong>{{ store.venueName() }}</strong>
            }
          </div>
          @if (store.venueNotice(); as notice) {
            <div class="alert alert-warning mini-text notice-alert">
              📢 <strong>運営からのお知らせ:</strong> {{ notice }}
            </div>
          }
        </div>

        <!-- Registration Details -->
        @if (mainReg(); as reg) {
          @if (reg.status !== 'cancelled' && reg.status !== 'none') {
            <div class="reg-detail-grid">
              <div class="detail-item">
                <span class="label">申込枠種別</span>
                <strong>{{ store.slots()[reg.slotType].name }}</strong>
              </div>

              <div class="detail-item">
                <span class="label">申込番号</span>
                <code>{{ reg.registrationNumber }}</code>
              </div>

              <div class="detail-item">
                <span class="label">申込時刻</span>
                <span>{{ reg.registeredAt }}</span>
              </div>

              @if (reg.absentReason) {
                <div class="detail-item text-danger">
                  <span class="label">欠席理由</span>
                  <span>{{ reg.absentReason }}</span>
                </div>
              }
            </div>

            <!-- Action Buttons for Main Registration -->
            <div class="reg-actions-row">
              @if (reg.status === 'confirmed' && !store.isOnlineOnly()) {
                <button
                  class="btn btn-outline-primary btn-sm"
                  (click)="openSwitchMethodModal()"
                >
                  🔄 参加方法を変更 (現地 ⇄ オンライン)
                </button>
              }

              @if (reg.checkinStatus !== 'checked_in' && reg.status !== 'absent') {
                <button
                  class="btn btn-outline-danger btn-sm"
                  (click)="cancelMain()"
                >
                  ✕ 申込をキャンセル
                </button>
              } @else if (reg.checkinStatus === 'checked_in') {
                <span class="mini-text text-muted">※受付済みの参加者は本人からキャンセルできません。</span>
              }
            </div>
          } @else {
            <!-- Cancelled state -->
            <div class="alert alert-neutral mini-text">
              申込はキャンセルされています。
            </div>
            <div class="new-apply-bar">
              <button class="btn btn-primary btn-sm" (click)="apply('onsite-general')">
                現地一般枠に申し込む
              </button>
              <button class="btn btn-secondary btn-sm" (click)="apply('online')">
                オンライン枠に申し込む
              </button>
            </div>
          }
        } @else {
          <!-- Not registered -->
          <div class="new-apply-box">
            <p class="desc-text">まだイベント本編に申し込んでいません。</p>
            <div class="apply-buttons">
              @if (!store.isOnlineOnly()) {
                <button class="btn btn-primary" (click)="apply('onsite-general')">
                  🏢 現地一般枠に申し込む (空席: {{ store.getSlotMetrics('onsite-general').available }})
                </button>
              }
              <button class="btn btn-secondary" (click)="apply('online')">
                🌐 オンライン枠に申し込む (空席: {{ store.getSlotMetrics('online').available }})
              </button>
            </div>
          </div>
        }

        <!-- Operation Feedback Message -->
        @if (actionMessage()) {
          <div class="alert" [ngClass]="actionSuccess() ? 'alert-success' : 'alert-danger'">
            {{ actionMessage() }}
          </div>
        }
      </div>

      <!-- PENDING OFFER CARD (取り置き・繰り上げ案内) -->
      @if (pendingOffer(); as offer) {
        <div class="card offer-card alert-warning">
          <div class="offer-head">
            <span class="badge badge-warning">⚡ 繰り上げ案内 (取り置き中)</span>
            <span class="offer-expiry">回答期限: <strong>{{ offer.expiresAt }}</strong></span>
          </div>

          <p class="offer-desc">
            <strong>{{ store.slots()[offer.slotType].name }}</strong> に空席が出たため、繰り上げ案内が発行されました！<br />
            現在席を1席取り置きしています。期限 ({{ offer.expiresAt }}) までに承諾すると参加が確定します。
          </p>

          <div class="offer-actions">
            <button class="btn btn-success" (click)="acceptOffer(offer.id)">
              ✓ 繰り上げ案内を承諾する (確定)
            </button>
            <button class="btn btn-secondary" (click)="declineOffer(offer.id)">
              ✕ 辞退する (次点者へ)
            </button>
            <button class="code-jump-btn" (click)="codeService.openReference('stale-guard')">
              🔍 期限判定コード確認
            </button>
          </div>
        </div>
      }

      <!-- PENDING SPEAKER INVITATION CARD -->
      @if (pendingInvitation(); as inv) {
        <div class="card invitation-card alert-info">
          <div class="inv-head">
            <span class="badge badge-purple">✉️ 登壇者・スタッフ枠 招待状</span>
            <span class="inv-expiry">回答期限: <strong>{{ inv.expiresAt }}</strong></span>
          </div>

          <p class="inv-desc">
            運営スタッフより「現地登壇者・スタッフ枠」への特別招待が届いています。
          </p>

          <div class="inv-actions">
            <button class="btn btn-success" (click)="acceptInvitation(inv.id)">
              ✓ 招待を承諾する (確定)
            </button>
          </div>
        </div>
      }

      <!-- HANDS-ON WORKSHOPS (X and Y) -->
      @if (isMainOnsiteConfirmed() && !store.isOnlineOnly()) {
        <div class="card handson-card">
          <div class="card-head">
            <div class="title-group">
              <span class="head-icon">💻</span>
              <h5>同時刻 現地ハンズオンワークショップ (X / Y)</h5>
            </div>
            <button class="code-jump-btn" (click)="codeService.openReference('cascade-promotion')">
              🔍 ハンズオン排他・波及コード
            </button>
          </div>

          <p class="subtitle">
            ※ハンズオンは両方でキャンセル待ちや案内を受けられますが、確定できるのはどちらか片方のみです。片方が確定すると、もう片方は自動的に解放されます。
          </p>

          <div class="handson-grid">
            <!-- Workshop X -->
            <div class="handson-item card" [class.cancelled]="store.slots()['handson-x'].isCancelled">
              <div class="item-top">
                <strong>ハンズオンX</strong>
                <span class="badge" [ngClass]="getHandsonStatusBadgeClass('handson-x')">
                  {{ getHandsonStatusLabel('handson-x') }}
                </span>
              </div>

              <div class="handson-details">
                <span>定員: {{ store.slots()['handson-x'].capacity }}名 (空き: {{ store.getSlotMetrics('handson-x').available }})</span>
              </div>

              <div class="handson-actions">
                @if (!getHandsonReg('handson-x')) {
                  <button
                    class="btn btn-primary btn-sm"
                    [disabled]="store.slots()['handson-x'].isCancelled"
                    (click)="applyHandson('handson-x')"
                  >
                    申し込む
                  </button>
                } @else {
                  <button
                    class="btn btn-outline-danger btn-sm"
                    (click)="cancelHandson('handson-x')"
                  >
                    ハンズオンXをキャンセル
                  </button>
                }
              </div>
            </div>

            <!-- Workshop Y -->
            <div class="handson-item card" [class.cancelled]="store.slots()['handson-y'].isCancelled">
              <div class="item-top">
                <strong>ハンズオンY</strong>
                <span class="badge" [ngClass]="getHandsonStatusBadgeClass('handson-y')">
                  {{ getHandsonStatusLabel('handson-y') }}
                </span>
              </div>

              <div class="handson-details">
                <span>定員: {{ store.slots()['handson-y'].capacity }}名 (空き: {{ store.getSlotMetrics('handson-y').available }})</span>
              </div>

              <div class="handson-actions">
                @if (!getHandsonReg('handson-y')) {
                  <button
                    class="btn btn-primary btn-sm"
                    [disabled]="store.slots()['handson-y'].isCancelled"
                    (click)="applyHandson('handson-y')"
                  >
                    申し込む
                  </button>
                } @else {
                  <button
                    class="btn btn-outline-danger btn-sm"
                    (click)="cancelHandson('handson-y')"
                  >
                    ハンズオンYをキャンセル
                  </button>
                }
              </div>
            </div>
          </div>
        </div>
      }

      <!-- NOTIFICATIONS INBOX -->
      <div class="card notif-card">
        <div class="card-head">
          <div class="title-group">
            <span class="head-icon">🔔</span>
            <h5>受信通知一覧 ({{ getUserNotifications().length }}件)</h5>
          </div>
        </div>

        <div class="notif-list">
          @if (getUserNotifications().length === 0) {
            <p class="mini-text text-muted">通知はありません</p>
          } @else {
            @for (notif of getUserNotifications(); track notif.id) {
              <div class="notif-item" [class.unread]="!notif.isRead">
                <div class="notif-header">
                  <div class="notif-title-group">
                    <span class="notif-time">{{ notif.createdAt }}</span>
                    <strong>{{ notif.title }}</strong>
                  </div>
                  <div class="notif-status">
                    @if (!notif.isRead) {
                      <span class="badge badge-primary">未読</span>
                    }
                    @if (notif.isActioned) {
                      <span class="badge badge-success">回答済み</span>
                    }
                  </div>
                </div>

                <p class="notif-message">{{ notif.message }}</p>

                <div class="notif-footer">
                  @if (!notif.isRead) {
                    <button class="btn btn-secondary btn-sm" (click)="markRead(notif.id)">
                      既読にする
                    </button>
                  }
                  @if (notif.type === 'promotion_offer' && notif.offerId && !notif.isActioned) {
                    <button class="btn btn-success btn-sm" (click)="acceptOffer(notif.offerId)">
                      この案内を承諾する
                    </button>
                  }
                </div>
              </div>
            }
          }
        </div>
      </div>

      <!-- SWITCH METHOD MODAL -->
      @if (showSwitchModal()) {
        <div class="modal-backdrop" (click)="closeSwitchModal()">
          <div class="modal-content" (click)="$event.stopPropagation()">
            <h5>参加方法の変更 (現地 ⇄ オンライン)</h5>
            <p class="mini-text">
              空き席があり、キャンセル待ちの方を追い越さない場合のみ変更できます。確保できない場合は元の枠を維持します。
            </p>

            <div class="form-group">
              <label>変更先を選択:</label>
              <select [(ngModel)]="targetSwitchSlot">
                @if (mainReg()?.slotType !== 'onsite-general') {
                  <option value="onsite-general">現地一般枠 (空き: {{ store.getSlotMetrics('onsite-general').available }})</option>
                }
                @if (mainReg()?.slotType !== 'online') {
                  <option value="online">オンライン枠 (空き: {{ store.getSlotMetrics('online').available }})</option>
                }
              </select>
            </div>

            <div class="modal-actions">
              <button class="btn btn-secondary" (click)="closeSwitchModal()">キャンセル</button>
              <button class="btn btn-primary" (click)="confirmSwitchMethod()">変更を実行</button>
            </div>
          </div>
        </div>
      }
    </div>
  `,
  styles: [
    `
      .attendee-panel {
        display: flex;
        flex-direction: column;
        gap: 14px;
      }
      .user-header-bar {
        display: flex;
        justify-content: space-between;
        align-items: center;
        flex-wrap: wrap;
        gap: 12px;
        padding: 10px 16px;
        background: #f0fdf4;
        border-color: #bbf7d0;
      }
      .user-info {
        display: flex;
        align-items: center;
        gap: 14px;
        flex-wrap: wrap;
      }
      .user-selector {
        display: flex;
        align-items: center;
        gap: 8px;
        font-size: 0.85rem;
      }
      .current-user-tag {
        font-size: 0.85rem;
        display: flex;
        gap: 6px;
        align-items: center;
        color: #166534;
      }
      .card-head {
        display: flex;
        justify-content: space-between;
        align-items: center;
        margin-bottom: 12px;
      }
      .title-group {
        display: flex;
        align-items: center;
        gap: 8px;
      }
      .title-group h5 {
        font-size: 1rem;
        color: #1e293b;
      }
      .venue-info-box {
        background: #f8fafc;
        border: 1px solid var(--border);
        border-radius: 6px;
        padding: 8px 12px;
        margin-bottom: 12px;
      }
      .venue-line {
        font-size: 0.85rem;
        display: flex;
        gap: 8px;
      }
      .notice-alert {
        margin-top: 6px;
        padding: 6px 10px;
      }
      .reg-detail-grid {
        display: grid;
        grid-template-columns: repeat(auto-fill, minmax(180px, 1fr));
        gap: 10px;
        margin-bottom: 12px;
      }
      .detail-item {
        background: #fff;
        border: 1px solid var(--border);
        border-radius: 6px;
        padding: 8px 10px;
        display: flex;
        flex-direction: column;
        gap: 2px;
        font-size: 0.85rem;
      }
      .detail-item .label {
        font-size: 0.72rem;
        color: var(--text-muted);
      }
      .reg-actions-row {
        display: flex;
        gap: 10px;
        flex-wrap: wrap;
        align-items: center;
        padding-top: 8px;
        border-top: 1px solid var(--border);
      }
      .new-apply-box {
        padding: 10px 0;
      }
      .apply-buttons {
        display: flex;
        gap: 12px;
        flex-wrap: wrap;
        margin-top: 8px;
      }
      .offer-card {
        border-color: #f59e0b;
        background: #fffdf5;
      }
      .offer-head, .inv-head {
        display: flex;
        justify-content: space-between;
        align-items: center;
        margin-bottom: 8px;
      }
      .offer-desc, .inv-desc {
        font-size: 0.88rem;
        color: #334155;
        line-height: 1.5;
        margin-bottom: 12px;
      }
      .offer-actions, .inv-actions {
        display: flex;
        gap: 10px;
        flex-wrap: wrap;
        align-items: center;
      }
      .handson-grid {
        display: grid;
        grid-template-columns: 1fr 1fr;
        gap: 12px;
        margin-top: 10px;
      }
      .handson-item {
        display: flex;
        flex-direction: column;
        gap: 8px;
      }
      .handson-item.cancelled {
        opacity: 0.6;
        background: #fef2f2;
      }
      .item-top {
        display: flex;
        justify-content: space-between;
        align-items: center;
      }
      .handson-details {
        font-size: 0.8rem;
        color: var(--text-muted);
      }
      .notif-list {
        display: flex;
        flex-direction: column;
        gap: 10px;
        max-height: 360px;
        overflow-y: auto;
      }
      .notif-item {
        background: #f8fafc;
        border: 1px solid var(--border);
        border-radius: 8px;
        padding: 10px 12px;
        display: flex;
        flex-direction: column;
        gap: 6px;
      }
      .notif-item.unread {
        border-color: #93c5fd;
        background: #eff6ff;
      }
      .notif-header {
        display: flex;
        justify-content: space-between;
        align-items: center;
      }
      .notif-title-group {
        display: flex;
        align-items: center;
        gap: 8px;
        font-size: 0.85rem;
      }
      .notif-time {
        font-size: 0.72rem;
        color: var(--text-muted);
      }
      .notif-message {
        font-size: 0.82rem;
        color: #334155;
        line-height: 1.4;
      }
      .notif-footer {
        display: flex;
        gap: 8px;
        margin-top: 4px;
      }
    `,
  ],
})
export class AttendeePanelComponent {
  @Input() set userId(val: string) {
    if (val) this.activeUserId.set(val);
  }
  activeUserId = signal<string>('usr-c');

  actionMessage = signal<string>('');
  actionSuccess = signal<boolean>(true);

  showSwitchModal = signal<boolean>(false);
  targetSwitchSlot: MainSlotType = 'online';

  constructor(
    public store: MeetupStoreService,
    public codeService: CodeReferenceService
  ) {}

  getAttendees(): User[] {
    return this.store.users().filter((u) => !u.isStaff);
  }

  currentUser(): User | undefined {
    return this.store.getUser(this.activeUserId());
  }

  onUserChange(event: Event) {
    const target = event.target as HTMLSelectElement;
    this.activeUserId.set(target.value);
    this.actionMessage.set('');
  }

  mainReg(): MainRegistration | undefined {
    return this.store.mainRegistrations()[this.activeUserId()];
  }

  pendingOffer(): Offer | undefined {
    return this.store.getUserOffer(this.activeUserId());
  }

  pendingInvitation(): SpeakerInvitation | undefined {
    return this.store.invitations().find((i) => i.userId === this.activeUserId() && i.status === 'pending');
  }

  getUserNotifications(): AppNotification[] {
    return this.store.notifications().filter((n) => n.userId === this.activeUserId());
  }

  isMainOnsiteConfirmed(): boolean {
    const reg = this.mainReg();
    return !!reg && (reg.slotType === 'onsite-general' || reg.slotType === 'onsite-speaker') && reg.status === 'confirmed';
  }

  getHandsonReg(slotType: HandsonSlotType): HandsonRegistration | undefined {
    const list = this.store.handsonRegistrations()[this.activeUserId()] || [];
    return list.find((h) => h.slotType === slotType && h.status !== 'cancelled');
  }

  getHandsonStatusLabel(slotType: HandsonSlotType): string {
    const reg = this.getHandsonReg(slotType);
    if (!reg) return '未申込';
    if (reg.status === 'confirmed') return '確定';
    if (reg.status === 'waitlist') return `待ち ${reg.waitlistRank}位`;
    if (reg.status === 'offered') return '繰り上げ案内中';
    return reg.status;
  }

  getHandsonStatusBadgeClass(slotType: HandsonSlotType): string {
    const reg = this.getHandsonReg(slotType);
    if (!reg) return 'badge-neutral';
    if (reg.status === 'confirmed') return 'badge-success';
    if (reg.status === 'waitlist') return 'badge-warning';
    if (reg.status === 'offered') return 'badge-primary';
    return 'badge-neutral';
  }

  apply(slotType: MainSlotType) {
    const res = this.store.applyForMainSlot(this.activeUserId(), slotType);
    this.actionMessage.set(res.message);
    this.actionSuccess.set(res.success);
  }

  cancelMain() {
    if (confirm('本当に申込をキャンセルしますか？（現地枠の場合、紐づくハンズオンも自動解放されます）')) {
      const res = this.store.cancelMainRegistration(this.activeUserId());
      this.actionMessage.set(res.message);
      this.actionSuccess.set(res.success);
    }
  }

  acceptOffer(offerId: string) {
    const res = this.store.acceptOffer(this.activeUserId(), offerId);
    this.actionMessage.set(res.message);
    this.actionSuccess.set(res.success);
  }

  declineOffer(offerId: string) {
    const res = this.store.declineOffer(this.activeUserId(), offerId);
    this.actionMessage.set(res.message);
    this.actionSuccess.set(res.success);
  }

  acceptInvitation(invitationId: string) {
    const res = this.store.acceptSpeakerInvitation(this.activeUserId(), invitationId);
    this.actionMessage.set(res.message);
    this.actionSuccess.set(res.success);
  }

  applyHandson(slotType: HandsonSlotType) {
    const res = this.store.applyForHandson(this.activeUserId(), slotType);
    this.actionMessage.set(res.message);
    this.actionSuccess.set(res.success);
  }

  cancelHandson(slotType: HandsonSlotType) {
    const res = this.store.cancelHandsonOnly(this.activeUserId(), slotType);
    this.actionMessage.set(res.message);
    this.actionSuccess.set(res.success);
  }

  markRead(notifId: string) {
    this.store.markNotificationAsRead(notifId);
  }

  openSwitchMethodModal() {
    const reg = this.mainReg();
    this.targetSwitchSlot = reg?.slotType === 'onsite-general' ? 'online' : 'onsite-general';
    this.showSwitchModal.set(true);
  }

  closeSwitchModal() {
    this.showSwitchModal.set(false);
  }

  confirmSwitchMethod() {
    const res = this.store.switchMainSlot(this.activeUserId(), this.targetSwitchSlot);
    this.actionMessage.set(res.message);
    this.actionSuccess.set(res.success);
    this.closeSwitchModal();
  }

  getStatusBadgeClass(status: string): string {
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

  getStatusLabel(status: string, rank?: number): string {
    switch (status) {
      case 'confirmed':
        return '✓ 参加確定';
      case 'waitlist':
        return `⏳ キャンセル待ち (${rank || 1}位)`;
      case 'offered':
        return '⚡ 繰り上げ案内中 (取り置き中)';
      case 'lottery_applicant':
        return '🎲 抽選応募中 (結果待ち)';
      case 'cancelled':
        return 'キャンセル済み';
      case 'absent':
        return '欠席扱い';
      default:
        return status;
    }
  }

  getUserStatusSnippet(userId: string): string {
    const reg = this.store.mainRegistrations()[userId];
    if (!reg) return '未申込';
    if (reg.status === 'confirmed') return `${this.store.slots()[reg.slotType].name}確定`;
    if (reg.status === 'waitlist') return `待ち${reg.waitlistRank}位`;
    if (reg.status === 'offered') return '案内中';
    return reg.status;
  }
}
