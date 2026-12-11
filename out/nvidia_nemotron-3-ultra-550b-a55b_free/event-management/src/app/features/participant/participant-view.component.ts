import { Component, inject, computed, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { EventService } from '../../core/services/event.service';
import { UserId, FrameType, Application, ApplicationStatus } from '../../core/models';

@Component({
  selector: 'participant-view',
  standalone: true,
  imports: [CommonModule],
  template: `
    <div class="participant-view">
      <div class="section my-applications">
        <h2>自分の申込状況</h2>
        @for (app of myActiveApps(); track app.id) {
          <div class="application-card" [class]="'status-' + app.status">
            <div class="app-header">
              <span class="frame-name">{{ getFrameDisplayName(app.frameId) }}</span>
              <span class="status-badge" [class]="getStatusClass(app.status)">{{ getStatusLabel(app.status) }}</span>
            </div>
            <div class="app-details">
              <span>申込番号: {{ app.id }}</span>
              <span>申込時刻: {{ formatTimeFull(app.appliedAt) }}</span>
              @if (app.confirmedAt) {
                <span>確定時刻: {{ formatTimeFull(app.confirmedAt) }}</span>
              }
              @if (app.waitlistPosition) {
                <span>待ち順位: {{ app.waitlistPosition }}位</span>
              }
              @if (app.promotionExpiresAt) {
                <span class="promotion-deadline">承諾期限: {{ formatTimeFull(app.promotionExpiresAt) }}</span>
              }
              @if (app.invitationExpiresAt) {
                <span class="invitation-deadline">招待期限: {{ formatTimeFull(app.invitationExpiresAt) }}</span>
              }
            </div>
            <div class="app-actions">
              @if (app.status === 'confirmed' && recruitmentActive() && app.frameId !== 'day_of_onsite') {
                <button (click)="cancelApplication(app.id)" class="btn-cancel">キャンセル</button>
              }
              @if (app.status === 'waitlisted' && recruitmentActive()) {
                <button (click)="cancelApplication(app.id)" class="btn-cancel">待ち取り消し</button>
              }
              @if (app.status === 'promotion_pending' && app.promotionToken) {
                <button (click)="acceptPromotion(app.id, app.promotionToken!)" class="btn-accept">承諾</button>
                <button (click)="declinePromotion(app.id, app.promotionToken!)" class="btn-decline">辞退</button>
              }
              @if (app.status === 'invitation_pending' && app.invitationToken) {
                <button (click)="acceptInvitation(app.id, app.invitationToken!)" class="btn-accept">承諾</button>
                <button (click)="declineInvitation(app.id, app.invitationToken!)" class="btn-decline">辞退</button>
              }
              @if (recruitmentActive() && canSwitchFrame(app)) {
                <div class="switch-frame">
                  <label>参加方法変更: </label>
                  <select (change)="onFrameSwitch(app.id, $event)">
                    <option value="">選択してください</option>
                    @for (frameId of getSwitchableFrames(app.frameId); track frameId) {
                      @if (canSwitchToFrame(frameId)) {
                        <option [value]="frameId">{{ getFrameDisplayName(frameId) }} (残席: {{ getFrameRemaining(frameId) }})</option>
                      }
                    }
                  </select>
                </div>
              }
            </div>
          </div>
        } @empty {
          <p class="empty-state">有効な申込はありません</p>
        }
      </div>

      <div class="section available-frames">
        <h2>申込可能な枠</h2>
        @for (frameId of participantFrameIds; track frameId) {
          @if (canApplyToFrame(frameId)) {
            <div class="frame-card" [class.full]="getFrameRemaining(frameId) === 0">
              <div class="frame-header">
                <h3>{{ getFrameDisplayName(frameId) }}</h3>
                <span class="capacity">{{ getFrameConfirmedCount(frameId) }} / {{ getFrameCapacity(frameId) }}</span>
              </div>
              <div class="frame-info">
                @if (frameId === 'onsite_general') {
                  <span [class]="frames()['onsite_general']?.isLottery ? 'lottery-mode' : 'first-come-mode'">
                    {{ frames()['onsite_general']?.isLottery ? '抽選モード' : '先着順' }}
                  </span>
                  @if (frames()['onsite_general']?.isLottery && frames()['onsite_general']?.lotteryPublished) {
                    <span class="lottery-published">公開済み</span>
                  }
                }
                @if (frameId === 'hands_on_x' || frameId === 'hands_on_y') {
                  <span class="hands-on-note">現地一般枠確定者のみ申込可</span>
                }
              </div>
              <button (click)="applyToFrame(frameId)" [disabled]="getFrameRemaining(frameId) === 0 || !recruitmentActive()" class="btn-apply">
                {{ getFrameRemaining(frameId) > 0 ? '申込む' : 'キャンセル待ち登録' }}
              </button>
            </div>
          }
        }
      </div>

      <div class="section hands-on-section">
        <h2>ハンズオン申込</h2>
        @for (handsOnFrameId of handsOnFrameIds; track handsOnFrameId) {
          <div class="frame-card hands-on-card">
            <div class="frame-header">
              <h3>{{ getFrameDisplayName(handsOnFrameId) }}</h3>
              <span class="capacity">{{ getFrameConfirmedCount(handsOnFrameId) }} / {{ getFrameCapacity(handsOnFrameId) }}</span>
            </div>
            @if (hasOnsiteConfirmed()) {
              @if (!getActiveHandsOnApp(handsOnFrameId)) {
                <button (click)="applyHandsOn(handsOnFrameId)" [disabled]="getFrameRemaining(handsOnFrameId) === 0" class="btn-apply">
                  {{ getFrameRemaining(handsOnFrameId) > 0 ? '申込む' : 'キャンセル待ち登録' }}
                </button>
              } @else {
                <div class="app-status">
                  状態: {{ getStatusLabel(getActiveHandsOnApp(handsOnFrameId)!.status) }}
                  @if (getActiveHandsOnApp(handsOnFrameId)!.status === 'confirmed') {
                    <button (click)="cancelHandsOn(handsOnFrameId)" class="btn-cancel-small">キャンセル</button>
                  }
                  @if (getActiveHandsOnApp(handsOnFrameId)!.status === 'promotion_pending' && getActiveHandsOnApp(handsOnFrameId)!.promotionToken) {
                    <button (click)="acceptPromotion(getActiveHandsOnApp(handsOnFrameId)!.id, getActiveHandsOnApp(handsOnFrameId)!.promotionToken!)" class="btn-accept-small">承諾</button>
                    <button (click)="declinePromotion(getActiveHandsOnApp(handsOnFrameId)!.id, getActiveHandsOnApp(handsOnFrameId)!.promotionToken!)" class="btn-decline-small">辞退</button>
                  }
                </div>
              }
            } @else {
              <p class="hands-on-locked">現地一般枠の確定者のみ申込可能です</p>
            }
          </div>
        }
      </div>
    </div>
  `,
  styles: [`
    .participant-view { padding: 1rem; max-width: 800px; margin: 0 auto; }
    .section { margin-bottom: 2rem; }
    .section h2 { border-bottom: 2px solid #333; padding-bottom: 0.5rem; }
    .application-card { border: 1px solid #ddd; border-radius: 8px; padding: 1rem; margin-bottom: 1rem; background: white; }
    .application-card.status-confirmed { border-left: 4px solid #4caf50; }
    .application-card.status-waitlisted { border-left: 4px solid #ff9800; }
    .application-card.status-promotion_pending { border-left: 4px solid #2196f3; animation: pulse 2s infinite; }
    .application-card.status-invitation_pending { border-left: 4px solid #9c27b0; animation: pulse 2s infinite; }
    .application-card.status-cancelled { border-left: 4px solid #f44336; opacity: 0.6; }
    .application-card.status-no_show { border-left: 4px solid #9e9e9e; opacity: 0.6; }
    @keyframes pulse { 0%, 100% { box-shadow: 0 0 0 0 rgba(33, 150, 243, 0.4); } 50% { box-shadow: 0 0 0 10px rgba(33, 150, 243, 0); } }
    .app-header { display: flex; justify-content: space-between; align-items: center; margin-bottom: 0.5rem; }
    .frame-name { font-weight: bold; font-size: 1.1rem; }
    .status-badge { padding: 0.25rem 0.5rem; border-radius: 4px; font-size: 0.85rem; font-weight: bold; }
    .status-badge.status-confirmed { background: #e8f5e9; color: #2e7d32; }
    .status-badge.status-waitlisted { background: #fff3e0; color: #e65100; }
    .status-badge.status-promotion_pending { background: #e3f2fd; color: #1565c0; }
    .status-badge.status-invitation_pending { background: #f3e5f5; color: #6a1b9a; }
    .status-badge.status-cancelled { background: #ffebee; color: #c62828; }
    .status-badge.status-no_show { background: #eeeeee; color: #616161; }
    .app-details { display: flex; flex-wrap: wrap; gap: 1rem; font-size: 0.9rem; color: #666; margin-bottom: 0.5rem; }
    .promotion-deadline { color: #d32f2f; font-weight: bold; }
    .invitation-deadline { color: #6a1b9a; font-weight: bold; }
    .app-actions { display: flex; flex-wrap: wrap; gap: 0.5rem; }
    .switch-frame { display: flex; align-items: center; gap: 0.5rem; }
    .switch-frame select { padding: 0.25rem; }
    .frame-card { border: 1px solid #ddd; border-radius: 8px; padding: 1rem; margin-bottom: 1rem; background: #fafafa; }
    .frame-card.full { background: #fff3e0; }
    .frame-header { display: flex; justify-content: space-between; align-items: center; margin-bottom: 0.5rem; }
    .frame-header h3 { margin: 0; }
    .capacity { font-weight: bold; color: #333; }
    .frame-info { display: flex; flex-wrap: wrap; gap: 0.5rem; margin-bottom: 0.5rem; font-size: 0.9rem; }
    .lottery-mode { background: #e3f2fd; color: #1565c0; padding: 0.2rem 0.5rem; border-radius: 4px; }
    .first-come-mode { background: #e8f5e9; color: #2e7d32; padding: 0.2rem 0.5rem; border-radius: 4px; }
    .lottery-published { background: #fff3e0; color: #e65100; padding: 0.2rem 0.5rem; border-radius: 4px; }
    .hands-on-note { background: #f3e5f5; color: #6a1b9a; padding: 0.2rem 0.5rem; border-radius: 4px; }
    .btn-apply { width: 100%; padding: 0.5rem; background: #1976d2; color: white; border: none; border-radius: 4px; cursor: pointer; font-weight: bold; }
    .btn-apply:disabled { background: #90caf9; cursor: not-allowed; }
    .btn-cancel { background: #f44336; color: white; border: none; padding: 0.4rem 0.8rem; border-radius: 4px; cursor: pointer; }
    .btn-accept { background: #4caf50; color: white; border: none; padding: 0.4rem 0.8rem; border-radius: 4px; cursor: pointer; }
    .btn-decline { background: #ff9800; color: white; border: none; padding: 0.4rem 0.8rem; border-radius: 4px; cursor: pointer; }
    .btn-cancel-small, .btn-accept-small, .btn-decline-small { padding: 0.25rem 0.5rem; font-size: 0.8rem; }
    .empty-state { color: #999; text-align: center; padding: 2rem; }
    .app-status { display: flex; align-items: center; gap: 0.5rem; }
    .hands-on-locked { color: #999; font-style: italic; }
  `]
})
export class ParticipantViewComponent {
  eventService = inject(EventService);
  currentUser = this.eventService.currentUser;
  frames = this.eventService.frames;
  applications = this.eventService.applications;
  recruitmentActive = this.eventService.recruitmentActive;

  myActiveApps = computed(() => {
    const userId = this.currentUser()?.id;
    if (!userId) return [];
    return this.applications().filter(a =>
      a.userId === userId &&
      ['confirmed', 'waitlisted', 'promotion_pending', 'invitation_pending', 'invitation_accepted'].includes(a.status)
    );
  });

  participantFrameIds: FrameType[] = ['onsite_general', 'online'];
  handsOnFrameIds: ('hands_on_x' | 'hands_on_y')[] = ['hands_on_x', 'hands_on_y'];

  formatTimeFull(ms: number): string {
    const date = new Date(ms);
    return `${date.getMonth() + 1}/${date.getDate()} ${date.getHours().toString().padStart(2, '0')}:${date.getMinutes().toString().padStart(2, '0')}`;
  }

  getFrameDisplayName(frameId: FrameType): string {
    const names: Record<FrameType, string> = {
      onsite_general: '現地一般枠',
      onsite_speaker_staff: '現地登壇者・スタッフ枠',
      online: 'オンライン枠',
      hands_on_x: 'ハンズオンX',
      hands_on_y: 'ハンズオンY',
      day_of_onsite: '当日受付枠'
    };
    return names[frameId] || frameId;
  }

  getStatusLabel(status: ApplicationStatus): string {
    const labels: Record<ApplicationStatus, string> = {
      pending: '申込中', confirmed: '確定', waitlisted: 'キャンセル待ち', invited: '招待中',
      invitation_pending: '招待回答待ち', invitation_accepted: '招待承諾済み', invitation_declined: '招待辞退',
      invitation_expired: '招待期限切れ', cancelled: 'キャンセル', checked_in: '受付済み',
      no_show: '欠席扱い', promotion_pending: '繰り上げ案内中'
    };
    return labels[status] || status;
  }

  getStatusClass(status: ApplicationStatus): string {
    return `status-${status}`;
  }

  getFrameConfirmedCount(frameId: FrameType): number {
    return this.frames()[frameId as FrameType]?.currentConfirmed || 0;
  }

  getFrameCapacity(frameId: FrameType): number {
    return this.frames()[frameId as FrameType]?.capacity || 0;
  }

  getFrameRemaining(frameId: FrameType): number {
    const frame = this.frames()[frameId as FrameType];
    if (!frame) return 0;
    return Math.max(0, frame.capacity - frame.currentConfirmed);
  }

  canApplyToFrame(frameId: FrameType): boolean {
    const userId = this.currentUser()?.id;
    if (!userId) return false;
    if (this.hasActiveApplication(userId)) return false;
    if (frameId === 'hands_on_x' || frameId === 'hands_on_y') {
      return this.hasOnsiteConfirmed();
    }
    return this.recruitmentActive();
  }

  hasActiveApplication(userId: UserId): boolean {
    return this.applications().some(a =>
      a.userId === userId &&
      ['confirmed', 'waitlisted', 'promotion_pending', 'invitation_pending', 'invitation_accepted'].includes(a.status)
    );
  }

  hasOnsiteConfirmed(): boolean {
    const userId = this.currentUser()?.id;
    if (!userId) return false;
    return this.applications().some(a =>
      a.userId === userId && a.frameId === 'onsite_general' && a.status === 'confirmed'
    );
  }

  getActiveHandsOnApp(handsOnFrameId: 'hands_on_x' | 'hands_on_y'): Application | undefined {
    const userId = this.currentUser()?.id;
    if (!userId) return undefined;
    return this.applications().find(a =>
      a.userId === userId && a.frameId === handsOnFrameId &&
      ['confirmed', 'waitlisted', 'promotion_pending'].includes(a.status)
    );
  }

  canSwitchFrame(app: Application): boolean {
    return this.recruitmentActive() && app.status === 'confirmed';
  }

  getSwitchableFrames(currentFrameId: FrameType): FrameType[] {
    const frames: FrameType[] = ['onsite_general', 'online', 'hands_on_x', 'hands_on_y'];
    return frames.filter(f => f !== currentFrameId);
  }

  canSwitchToFrame(frameId: FrameType): boolean {
    const userId = this.currentUser()?.id;
    if (!userId) return false;
    const frame = this.frames()[frameId as FrameType];
    if (!frame) return false;
    if (frame.currentConfirmed >= frame.capacity) {
      const waitlist = frame.waitlist.filter(w => w.status === 'waiting' || w.status === 'promotion_pending');
      if (waitlist.length > 0 && waitlist[0].userId !== userId) return false;
    }
    return true;
  }

  applyToFrame(frameId: FrameType) {
    try { this.eventService.applyToFrame(frameId); } catch (e: any) { alert(e.message); }
  }

  cancelApplication(appId: string) {
    if (confirm('キャンセルしますか？')) {
      try { this.eventService.cancelApplication(appId); } catch (e: any) { alert(e.message); }
    }
  }

  acceptPromotion(appId: string, token: string) {
    try { this.eventService.acceptPromotion(appId, token); } catch (e: any) { alert(e.message); }
  }

  declinePromotion(appId: string, token: string) {
    try { this.eventService.declinePromotion(appId, token); } catch (e: any) { alert(e.message); }
  }

  acceptInvitation(appId: string, token: string) {
    try { this.eventService.acceptInvitation(appId, token); } catch (e: any) { alert(e.message); }
  }

  declineInvitation(appId: string, token: string) {
    try { this.eventService.declineInvitation(appId, token); } catch (e: any) { alert(e.message); }
  }

  switchFrame(appId: string, newFrameId: FrameType) {
    try { this.eventService.switchFrame(newFrameId); } catch (e: any) { alert(e.message); }
  }

  onFrameSwitch(appId: string, event: Event) {
    const select = event.target as HTMLSelectElement;
    const value = select.value as FrameType;
    if (value) {
      this.switchFrame(appId, value);
    }
  }

  applyHandsOn(handsOnFrameId: 'hands_on_x' | 'hands_on_y') {
    try { this.eventService.applyHandsOn(handsOnFrameId); } catch (e: any) { alert(e.message); }
  }

  cancelHandsOn(handsOnFrameId: 'hands_on_x' | 'hands_on_y') {
    try { this.eventService.cancelHandsOn(handsOnFrameId); } catch (e: any) { alert(e.message); }
  }
}