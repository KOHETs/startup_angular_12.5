import { Component, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { MeetupStoreService } from '../../core/services/meetup-store.service';
import { CodeReferenceService } from '../../core/services/code-reference.service';
import { OrganizerPanelComponent } from '../organizer/organizer-panel.component';
import { AttendeePanelComponent } from '../attendee/attendee-panel.component';

@Component({
  selector: 'app-dual-panel',
  standalone: true,
  imports: [
    CommonModule,
    FormsModule,
    OrganizerPanelComponent,
    AttendeePanelComponent,
  ],
  template: `
    <div class="dual-panel-wrapper">
      <div class="dual-info-banner alert alert-info">
        <div class="banner-content">
          <strong>🪟 並列操作パネル (デュアルシミュレーター)</strong>
          <span class="banner-sub">
            2つの画面を左右に並べ、「一方の操作がもう一方へどう波及するか」「古い画面からの操作が最新状態でいかに正しく拒否されるか」をリアルタイムに検証できます。
          </span>
        </div>
        <button class="code-jump-btn" (click)="codeService.openReference('stale-guard')">
          🔍 排他制御・古い操作抑止コード
        </button>
      </div>

      <div class="panels-grid">
        <!-- LEFT PANEL -->
        <div class="panel-column card">
          <div class="panel-selector-bar">
            <span class="panel-tag left">◀ パネル 1</span>
            <div class="role-selector">
              <label>操作者:</label>
              <select [(ngModel)]="leftActorId">
                <optgroup label="運営スタッフ">
                  <option value="staff-1">運営スタッフ1 (主催・進行)</option>
                  <option value="staff-2">運営スタッフ2 (受付・進行)</option>
                </optgroup>
                <optgroup label="参加者">
                  @for (u of getAttendees(); track u.id) {
                    <option [value]="u.id">{{ u.name }} ({{ u.regNumber || u.id }})</option>
                  }
                </optgroup>
              </select>
            </div>
          </div>

          <div class="panel-content">
            @if (isStaff(leftActorId)) {
              <app-organizer-panel [staffId]="leftActorId" />
            } @else {
              <app-attendee-panel [userId]="leftActorId" />
            }
          </div>
        </div>

        <!-- RIGHT PANEL -->
        <div class="panel-column card">
          <div class="panel-selector-bar">
            <span class="panel-tag right">パネル 2 ▶</span>
            <div class="role-selector">
              <label>操作者:</label>
              <select [(ngModel)]="rightActorId">
                <optgroup label="運営スタッフ">
                  <option value="staff-1">運営スタッフ1 (主催・進行)</option>
                  <option value="staff-2">運営スタッフ2 (受付・進行)</option>
                </optgroup>
                <optgroup label="参加者">
                  @for (u of getAttendees(); track u.id) {
                    <option [value]="u.id">{{ u.name }} ({{ u.regNumber || u.id }})</option>
                  }
                </optgroup>
              </select>
            </div>
          </div>

          <div class="panel-content">
            @if (isStaff(rightActorId)) {
              <app-organizer-panel [staffId]="rightActorId" />
            } @else {
              <app-attendee-panel [userId]="rightActorId" />
            }
          </div>
        </div>
      </div>
    </div>
  `,
  styles: [
    `
      .dual-panel-wrapper {
        display: flex;
        flex-direction: column;
        gap: 12px;
      }
      .dual-info-banner {
        display: flex;
        justify-content: space-between;
        align-items: center;
        flex-wrap: wrap;
        gap: 8px;
        padding: 8px 14px;
      }
      .banner-content {
        display: flex;
        align-items: center;
        gap: 10px;
        flex-wrap: wrap;
      }
      .banner-sub {
        font-size: 0.8rem;
        color: #1e293b;
      }
      .panels-grid {
        display: grid;
        grid-template-columns: 1fr 1fr;
        gap: 16px;
      }
      @media (max-width: 1024px) {
        .panels-grid {
          grid-template-columns: 1fr;
        }
      }
      .panel-column {
        display: flex;
        flex-direction: column;
        gap: 10px;
        padding: 12px;
        background: #ffffff;
      }
      .panel-selector-bar {
        display: flex;
        justify-content: space-between;
        align-items: center;
        padding-bottom: 8px;
        border-bottom: 2px solid var(--border);
      }
      .panel-tag {
        font-size: 0.75rem;
        font-weight: 700;
        padding: 3px 8px;
        border-radius: 4px;
      }
      .panel-tag.left {
        background: #dbeafe;
        color: #1d4ed8;
      }
      .panel-tag.right {
        background: #fce7f3;
        color: #be185d;
      }
      .role-selector {
        display: flex;
        align-items: center;
        gap: 8px;
        font-size: 0.82rem;
      }
      .panel-content {
        min-height: 500px;
      }
    `,
  ],
})
export class DualPanelComponent {
  leftActorId: string = 'staff-1';
  rightActorId: string = 'usr-c';

  constructor(
    public store: MeetupStoreService,
    public codeService: CodeReferenceService
  ) {}

  getAttendees() {
    return this.store.users().filter((u) => !u.isStaff);
  }

  isStaff(id: string): boolean {
    return id.startsWith('staff-');
  }
}
