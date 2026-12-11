import { Component, signal, computed, inject, OnInit } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { RouterOutlet } from '@angular/router';
import { EventService } from './core/services/event.service';
import { User, FrameType, Application, ApplicationStatus, Notification, OperationLog, VenueChangeNotice, UserId, NotificationType, OperationType } from './core/models';
import { ParticipantViewComponent } from './features/participant/participant-view.component';
import { StaffViewComponent } from './features/staff/staff-view.component';

@Component({
  imports: [CommonModule, FormsModule, RouterOutlet, ParticipantViewComponent, StaffViewComponent],
  selector: 'app-root',
  styleUrl: './app.scss',
  templateUrl: './app.html',
})
export class App implements OnInit {
  private eventService = inject(EventService);

  currentUser = this.eventService.currentUser;
  isStaff = this.eventService.isStaff;
  currentTime = this.eventService.currentTime;
  recruitmentActive = this.eventService.recruitmentActive;
  checkInActive = this.eventService.checkInActive;
  dayOfOnsiteReleaseActive = this.eventService.dayOfOnsiteReleaseActive;
  onsiteCancelled = this.eventService.onsiteCancelled;
  users = this.eventService.users;
  frames = this.eventService.frames;
  applications = this.eventService.applications;
  notifications = this.eventService.notifications;
  operationLogs = this.eventService.operationLogs;
  venueChangeNotices = this.eventService.venueChangeNotices;
  eventSettings = this.eventService.eventSettings;
  unreadCount = computed(() => this.eventService.getUnreadNotificationCount(this.eventService.currentUserId()));

  currentView = signal<'participant' | 'staff' | 'demo'>('participant');
  selectedUserId = signal<UserId>('A');
  showNotificationPanel = signal(false);
  showHistoryPanel = false;
  showTimeControl = signal(false);
  bulkCheckInInput = signal('');
  bulkCheckInPreview = signal<any[]>([]);
  showBulkCheckInModal = signal(false);
  venueChangeDraft = signal<{title: string, content: string, targetUserIds: UserId[]}>({title: '', content: '', targetUserIds: []});
  showVenueChangeModal = signal(false);
  previewVenueChangeNotice: VenueChangeNotice | null = null;
  showCancelOnsiteModal = signal(false);
  showNoShowModal = signal(false);
  noShowTargetApp: Application | null = null;
  noShowReason = signal('');
  showDayOfOnsiteAssignModal = signal(false);
  dayOfOnsiteTargetUserId: UserId | null = null;

  ngOnInit() {
    this.selectedUserId.set(this.eventService.currentUserId());
  }

  formatTime(ms: number): string {
    const date = new Date(ms);
    return `${date.getHours().toString().padStart(2, '0')}:${date.getMinutes().toString().padStart(2, '0')}`;
  }

  formatTimeFull(ms: number): string {
    const date = new Date(ms);
    return `${date.getMonth() + 1}/${date.getDate()} ${date.getHours().toString().padStart(2, '0')}:${date.getMinutes().toString().padStart(2, '0')}`;
  }

  getStatusLabel(status: ApplicationStatus): string {
    const labels: Record<ApplicationStatus, string> = {
      pending: '申込中',
      confirmed: '確定',
      waitlisted: 'キャンセル待ち',
      invited: '招待中',
      invitation_pending: '招待回答待ち',
      invitation_accepted: '招待承諾済み',
      invitation_declined: '招待辞退',
      invitation_expired: '招待期限切れ',
      cancelled: 'キャンセル',
      checked_in: '受付済み',
      no_show: '欠席扱い',
      promotion_pending: '繰り上げ案内中'
    };
    return labels[status] || status;
  }

  getStatusClass(status: ApplicationStatus): string {
    const classes: Record<ApplicationStatus, string> = {
      pending: 'status-pending',
      confirmed: 'status-confirmed',
      waitlisted: 'status-waitlisted',
      invited: 'status-invited',
      promotion_pending: 'status-promotion',
      cancelled: 'status-cancelled',
      checked_in: 'status-checked-in',
      no_show: 'status-no-show',
      invitation_pending: 'status-invitation',
      invitation_accepted: 'status-confirmed',
      invitation_declined: 'status-cancelled',
      invitation_expired: 'status-cancelled'
    };
    return classes[status] || '';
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

  getUserApplications(userId: UserId): Application[] {
    return this.eventService.getUserApplications(userId);
  }

  getUserActiveApplications(userId: UserId): Application[] {
    return this.getUserApplications(userId).filter(a =>
      ['confirmed', 'waitlisted', 'promotion_pending', 'invitation_pending', 'invitation_accepted'].includes(a.status)
    );
  }

  getFrameApplications(frameId: FrameType): Application[] {
    return this.applications().filter(a => a.frameId === frameId && a.status !== 'cancelled');
  }

  getFrameConfirmedCount(frameId: FrameType): number {
    return this.frames()[frameId]?.currentConfirmed || 0;
  }

  getFrameCapacity(frameId: FrameType): number {
    return this.frames()[frameId]?.capacity || 0;
  }

  getFrameWaitlist(frameId: FrameType) {
    return this.frames()[frameId]?.waitlist || [];
  }

  getFrameRemaining(frameId: FrameType): number {
    const frame = this.frames()[frameId];
    if (!frame) return 0;
    return Math.max(0, frame.capacity - frame.currentConfirmed);
  }

  getNotificationTypeLabel(type: NotificationType): string {
    const labels: Record<NotificationType, string> = {
      confirmed: '確定',
      lottery_result: '抽選結果',
      invitation: '招待',
      promotion: '繰り上げ案内',
      expiration: '期限切れ',
      venue_change: '会場変更',
      cancellation: '中止',
      hands_on_cancelled: 'ハンズオン中止',
      check_in: '受付',
      no_show: '欠席扱い'
    };
    return labels[type] || type;
  }

  getOperationLabel(op: OperationType): string {
    const labels: Record<OperationType, string> = {
      apply: '申込', cancel: 'キャンセル', switch_frame: '枠切替', lottery_preview: '抽選プレビュー',
      lottery_publish: '抽選公開', invite: '招待', invite_accept: '招待承諾', invite_decline: '招待辞退',
      promote: '繰上げ', promotion_expire: '繰上げ期限切れ', capacity_change: '定員変更',
      venue_change_draft: '会場変更下書き', venue_change_publish: '会場変更公開', cancel_onsite: '現地中止',
      check_in: '受付', check_in_cancel: '受付取消', bulk_check_in: '一括受付', mark_no_show: '欠席扱い',
      day_of_onsite_assign: '当日枠割当', reset_demo: 'デモリセット', time_advance: '時刻進行', cancellation: '中止'
    };
    return labels[op] || op;
  }

  getBulkCheckInStatusLabel(status: string): string {
    const labels: Record<string, string> = {
      check_in_ok: '受付可能',
      already_checked_in: '受付済み',
      not_eligible: '対象外',
      unknown: '不明',
      duplicate_in_input: '入力内で重複'
    };
    return labels[status] || status;
  }

  onUserSwitch(event: Event) {
    const select = event.target as HTMLSelectElement;
    const value = select.value as UserId;
    if (value) {
      this.switchUser(value);
    }
  }

  switchUser(userId: UserId) {
    this.eventService.setCurrentUser(userId);
    this.selectedUserId.set(userId);
    this.currentView.set(this.eventService.users().find(u => u.id === userId)?.role === 'staff' ? 'staff' : 'participant');
  }

  advanceTime(minutes: number) {
    this.eventService.advanceTime(minutes);
  }

  resetDemo() {
    this.eventService.resetDemo();
  }

  applyToFrame(frameId: FrameType) {
    try {
      this.eventService.applyToFrame(frameId);
    } catch (e: any) {
      alert(e.message);
    }
  }

  cancelApplication(appId: string) {
    if (confirm('キャンセルしますか？')) {
      try {
        this.eventService.cancelApplication(appId);
      } catch (e: any) {
        alert(e.message);
      }
    }
  }

  acceptPromotion(appId: string, token: string) {
    try {
      this.eventService.acceptPromotion(appId, token);
    } catch (e: any) {
      alert(e.message);
    }
  }

  declinePromotion(appId: string, token: string) {
    try {
      this.eventService.declinePromotion(appId, token);
    } catch (e: any) {
      alert(e.message);
    }
  }

  acceptInvitation(appId: string, token: string) {
    try {
      this.eventService.acceptInvitation(appId, token);
    } catch (e: any) {
      alert(e.message);
    }
  }

  declineInvitation(appId: string, token: string) {
    try {
      this.eventService.declineInvitation(appId, token);
    } catch (e: any) {
      alert(e.message);
    }
  }

  switchFrame(appId: string, newFrameId: FrameType) {
    try {
      this.eventService.switchFrame(newFrameId);
    } catch (e: any) {
      alert(e.message);
    }
  }

  setLotteryMode(isLottery: boolean) {
    try {
      this.eventService.setLotteryMode('onsite_general', isLottery);
    } catch (e: any) {
      alert(e.message);
    }
  }

  previewLottery(seed: number) {
    try {
      this.eventService.previewLottery(seed);
    } catch (e: any) {
      alert(e.message);
    }
  }

  publishLottery() {
    try {
      this.eventService.publishLottery();
    } catch (e: any) {
      alert(e.message);
    }
  }

  sendInvitation(userId: UserId) {
    try {
      this.eventService.sendInvitation(userId, 'onsite_speaker_staff', 60);
    } catch (e: any) {
      alert(e.message);
    }
  }

  moveSpeakerStaffToGeneral() {
    try {
      this.eventService.moveSpeakerStaffToGeneral(1);
    } catch (e: any) {
      alert(e.message);
    }
  }

  changeCapacity(frameId: FrameType, newCapacity: number) {
    try {
      this.eventService.changeCapacity(frameId, newCapacity);
    } catch (e: any) {
      alert(e.message);
    }
  }

  applyHandsOn(handsOnFrameId: 'hands_on_x' | 'hands_on_y') {
    try {
      this.eventService.applyHandsOn(handsOnFrameId);
    } catch (e: any) {
      alert(e.message);
    }
  }

  cancelHandsOn(handsOnFrameId: 'hands_on_x' | 'hands_on_y') {
    try {
      this.eventService.cancelHandsOn(handsOnFrameId);
    } catch (e: any) {
      alert(e.message);
    }
  }

  cancelHandsOnByStaff(handsOnFrameId: 'hands_on_x' | 'hands_on_y') {
    if (confirm('ハンズオンを中止しますか？確定者・待ち・回答待ち全員に通知されます。')) {
      try {
        this.eventService.cancelHandsOnByStaff(handsOnFrameId);
      } catch (e: any) {
        alert(e.message);
      }
    }
  }

  createVenueChangeDraft() {
    this.venueChangeDraft.set({title: '', content: '', targetUserIds: []});
    this.showVenueChangeModal.set(true);
  }

  saveVenueChangeDraft() {
    const draft = this.venueChangeDraft();
    if (!draft.title || !draft.content) {
      alert('タイトルと内容を入力してください');
      return;
    }
    try {
      this.eventService.createVenueChangeNotice(draft.title, draft.content, draft.targetUserIds);
      this.showVenueChangeModal.set(false);
    } catch (e: any) {
      alert(e.message);
    }
  }

  previewVenueChange(noticeId: string) {
    try {
      this.previewVenueChangeNotice = this.eventService.previewVenueChange(noticeId);
    } catch (e: any) {
      alert(e.message);
    }
  }

  publishVenueChange(noticeId: string) {
    if (confirm('公開しますか？参加者に通知されます。')) {
      try {
        this.eventService.publishVenueChange(noticeId);
        this.previewVenueChangeNotice = null;
      } catch (e: any) {
        alert(e.message);
      }
    }
  }

  showCancelOnsiteConfirm() {
    this.showCancelOnsiteModal.set(true);
  }

  cancelOnsiteEvent() {
    if (confirm('現地開催を中止しますか？この操作は取り消せません。')) {
      try {
        this.eventService.cancelOnsiteEvent();
        this.showCancelOnsiteModal.set(false);
      } catch (e: any) {
        alert(e.message);
      }
    }
  }

  checkIn(applicationNumber: string) {
    try {
      this.eventService.checkIn(applicationNumber);
    } catch (e: any) {
      alert(e.message);
    }
  }

  checkInByName(name: string) {
    try {
      this.eventService.checkInByName(name);
    } catch (e: any) {
      alert(e.message);
    }
  }

  cancelCheckIn(applicationNumber: string) {
    const reason = prompt('取り消し理由を入力してください:');
    if (reason) {
      try {
        this.eventService.cancelCheckIn(applicationNumber, reason);
      } catch (e: any) {
        alert(e.message);
      }
    }
  }

  showBulkCheckIn() {
    this.bulkCheckInInput.set('');
    this.bulkCheckInPreview.set([]);
    this.showBulkCheckInModal.set(true);
  }

  previewBulkCheckIn() {
    const numbers = this.bulkCheckInInput().split('\n').map(n => n.trim()).filter(n => n);
    try {
      this.bulkCheckInPreview.set(this.eventService.previewBulkCheckIn(numbers));
    } catch (e: any) {
      alert(e.message);
    }
  }

  executeBulkCheckIn() {
    const numbers = this.bulkCheckInInput().split('\n').map(n => n.trim()).filter(n => n);
    try {
      const results = this.eventService.executeBulkCheckIn(numbers);
      alert(results.map(r => `${r.lineNumber}行目: ${r.success ? '成功' : '失敗'} - ${r.reason}`).join('\n'));
      this.showBulkCheckInModal.set(false);
    } catch (e: any) {
      alert(e.message);
    }
  }

  exportCheckInCsv() {
    try {
      const csv = this.eventService.exportCheckInCsv();
      const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
      const link = document.createElement('a');
      link.href = URL.createObjectURL(blob);
      link.download = 'checkin-list.csv';
      link.click();
    } catch (e: any) {
      alert(e.message);
    }
  }

  openNoShowModal(app: Application) {
    this.noShowTargetApp = app;
    this.noShowReason.set('');
    this.showNoShowModal.set(true);
  }

  executeNoShow() {
    if (!this.noShowTargetApp || !this.noShowReason().trim()) {
      alert('理由を入力してください');
      return;
    }
    try {
      this.eventService.markNoShow(this.noShowTargetApp.id, this.noShowReason());
      this.showNoShowModal.set(false);
      this.noShowTargetApp = null;
    } catch (e: any) {
      alert(e.message);
    }
  }

  showDayOfOnsiteAssign(userId: UserId) {
    this.dayOfOnsiteTargetUserId = userId;
    this.showDayOfOnsiteAssignModal.set(true);
  }

  executeDayOfOnsiteAssign() {
    if (!this.dayOfOnsiteTargetUserId) return;
    try {
      this.eventService.assignDayOfOnsite(this.dayOfOnsiteTargetUserId);
      this.showDayOfOnsiteAssignModal.set(false);
      this.dayOfOnsiteTargetUserId = null;
    } catch (e: any) {
      alert(e.message);
    }
  }

  markNotificationRead(notificationId: string) {
    this.eventService.markNotificationRead(notificationId);
  }

  trackById(index: number, item: any): string {
    return item.id;
  }

  trackByUserId(index: number, item: User): string {
    return item.id;
  }

  trackByFrameId(index: number, item: FrameType): string {
    return item;
  }
}