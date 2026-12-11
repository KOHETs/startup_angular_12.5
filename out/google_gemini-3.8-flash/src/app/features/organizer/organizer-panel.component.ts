import { Component, Input, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { MeetupStoreService } from '../../core/services/meetup-store.service';
import { CodeReferenceService } from '../../core/services/code-reference.service';
import { SlotsManagementComponent } from './slots-management.component';
import { LotteryManagerComponent } from './lottery-manager.component';
import { InvitationManagerComponent } from './invitation-manager.component';
import { EventChangeModalComponent } from './event-change-modal.component';
import { CheckinManagerComponent } from './checkin-manager.component';
import { AuditLogComponent } from '../audit-log/audit-log.component';

type OrganizerTab = 'slots' | 'lottery' | 'invitations' | 'event-change' | 'checkin' | 'audit';

@Component({
  selector: 'app-organizer-panel',
  standalone: true,
  imports: [
    CommonModule,
    SlotsManagementComponent,
    LotteryManagerComponent,
    InvitationManagerComponent,
    EventChangeModalComponent,
    CheckinManagerComponent,
    AuditLogComponent,
  ],
  template: `
    <div class="organizer-panel">
      <!-- Staff Header -->
      <div class="staff-header-bar card">
        <div class="staff-info">
          <div class="role-badge">
            <span class="badge badge-purple">運営スタッフ操作画面</span>
          </div>
          <div class="staff-selector">
            <label>操作スタッフ切替:</label>
            <select [value]="activeStaffId()" (change)="onStaffChange($event)">
              <option value="staff-1">運営スタッフ1 (主催・進行)</option>
              <option value="staff-2">運営スタッフ2 (受付・進行)</option>
            </select>
          </div>
        </div>

        <div class="active-staff-badge">
          <span>ログイン中:</span>
          <strong>{{ getStaffName() }}</strong>
        </div>
      </div>

      <!-- Navigation Tabs -->
      <div class="tabs-nav card">
        <button
          class="tab-btn"
          [class.active]="currentTab() === 'slots'"
          (click)="currentTab.set('slots')"
        >
          📊 枠・募集状況
        </button>

        <button
          class="tab-btn"
          [class.active]="currentTab() === 'lottery'"
          (click)="currentTab.set('lottery')"
        >
          🎲 先着・抽選管理
        </button>

        <button
          class="tab-btn"
          [class.active]="currentTab() === 'invitations'"
          (click)="currentTab.set('invitations')"
        >
          ✉️ 登壇者招待
        </button>

        <button
          class="tab-btn"
          [class.active]="currentTab() === 'event-change'"
          (click)="currentTab.set('event-change')"
        >
          📢 開催変更プレビュー
        </button>

        <button
          class="tab-btn"
          [class.active]="currentTab() === 'checkin'"
          (click)="currentTab.set('checkin')"
        >
          ✅ 当日受付・一括・欠席
        </button>

        <button
          class="tab-btn"
          [class.active]="currentTab() === 'audit'"
          (click)="currentTab.set('audit')"
        >
          📜 操作履歴 (Audit)
        </button>
      </div>

      <!-- Tab Content Area -->
      <div class="tab-content">
        @switch (currentTab()) {
          @case ('slots') {
            <app-slots-management [staffId]="activeStaffId()" />
          }
          @case ('lottery') {
            <app-lottery-manager [staffId]="activeStaffId()" />
          }
          @case ('invitations') {
            <app-invitation-manager [staffId]="activeStaffId()" />
          }
          @case ('event-change') {
            <app-event-change-modal [staffId]="activeStaffId()" />
          }
          @case ('checkin') {
            <app-checkin-manager [staffId]="activeStaffId()" />
          }
          @case ('audit') {
            <app-audit-log />
          }
        }
      </div>
    </div>
  `,
  styles: [
    `
      .organizer-panel {
        display: flex;
        flex-direction: column;
        gap: 14px;
      }
      .staff-header-bar {
        display: flex;
        justify-content: space-between;
        align-items: center;
        flex-wrap: wrap;
        gap: 12px;
        padding: 10px 16px;
        background: #faf5ff;
        border-color: #e9d5ff;
      }
      .staff-info {
        display: flex;
        align-items: center;
        gap: 16px;
        flex-wrap: wrap;
      }
      .staff-selector {
        display: flex;
        align-items: center;
        gap: 8px;
        font-size: 0.85rem;
      }
      .active-staff-badge {
        font-size: 0.85rem;
        display: flex;
        gap: 6px;
        color: #581c87;
      }
      .tabs-nav {
        display: flex;
        gap: 8px;
        overflow-x: auto;
        padding: 6px 10px;
      }
      .tab-btn {
        padding: 8px 14px;
        border-radius: 6px;
        font-size: 0.85rem;
        font-weight: 600;
        color: #475569;
        white-space: nowrap;
        background: #f8fafc;
        border: 1px solid var(--border);
      }
      .tab-btn.active {
        background: var(--purple);
        color: #fff;
        border-color: var(--purple);
      }
      .tab-content {
        min-height: 400px;
      }
    `,
  ],
})
export class OrganizerPanelComponent {
  @Input() set staffId(val: string) {
    if (val) this.activeStaffId.set(val);
  }
  activeStaffId = signal<string>('staff-1');
  currentTab = signal<OrganizerTab>('slots');

  constructor(
    public store: MeetupStoreService,
    public codeService: CodeReferenceService
  ) {}

  onStaffChange(event: Event) {
    const target = event.target as HTMLSelectElement;
    this.activeStaffId.set(target.value);
  }

  getStaffName(): string {
    const user = this.store.getUser(this.activeStaffId());
    return user?.name || this.activeStaffId();
  }
}
