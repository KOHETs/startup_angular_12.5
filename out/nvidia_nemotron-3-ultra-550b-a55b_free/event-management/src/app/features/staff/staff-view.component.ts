import { Component, inject, computed, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { EventService } from '../../core/services/event.service';
import { UserId, FrameType, Application, ApplicationStatus, OperationLog, VenueChangeNotice, OperationType } from '../../core/models';

@Component({
  selector: 'staff-view',
  standalone: true,
  imports: [CommonModule, FormsModule],
  template: `
    <div class="staff-view">
      <div class="staff-tabs">
        <button (click)="activeTab.set('overview')" [class.active]="activeTab() === 'overview'">概要</button>
        <button (click)="activeTab.set('frames')" [class.active]="activeTab() === 'frames'">枠管理</button>
        <button (click)="activeTab.set('lottery')" [class.active]="activeTab() === 'lottery'">抽選</button>
        <button (click)="activeTab.set('invitations')" [class.active]="activeTab() === 'invitations'">招待</button>
        <button (click)="activeTab.set('hands-on')" [class.active]="activeTab() === 'hands-on'">ハンズオン</button>
        <button (click)="activeTab.set('venue')" [class.active]="activeTab() === 'venue'">会場変更</button>
        <button (click)="activeTab.set('checkin')" [class.active]="activeTab() === 'checkin'">受付</button>
        <button (click)="activeTab.set('day-of')" [class.active]="activeTab() === 'day-of'">当日対応</button>
        <button (click)="activeTab.set('history')" [class.active]="activeTab() === 'history'">履歴</button>
      </div>

      @if (activeTab() === 'overview') {
        <div class="tab-content">
          <h2>イベント概要</h2>
          <div class="overview-grid">
            <div class="overview-card">
              <h3>基本情報</h3>
              <dl>
                <dt>イベント名</dt><dd>{{ eventSettings().eventName }}</dd>
                <dt>開催日</dt><dd>{{ eventSettings().eventDate }}</dd>
                <dt>会場</dt><dd>{{ eventSettings().venue }}</dd>
                <dt>オンラインURL</dt><dd><a [href]="eventSettings().onlineUrl" target="_blank">{{ eventSettings().onlineUrl }}</a></dd>
                <dt>現地開催</dt><dd>{{ onsiteCancelled() ? '中止' : '開催' }}</dd>
              </dl>
            </div>
            <div class="overview-card">
              <h3>重要時刻</h3>
              <dl>
                <dt>募集開始</dt><dd>{{ formatTimeFull(eventSettings().recruitmentStartAt) }}</dd>
                <dt>募集締切</dt><dd>{{ formatTimeFull(eventSettings().recruitmentEndAt) }}</dd>
                <dt>受付開始</dt><dd>{{ formatTimeFull(eventSettings().checkInStartAt) }}</dd>
                <dt>当日枠開放</dt><dd>{{ formatTimeFull(eventSettings().dayOfOnsiteReleaseAt) }}</dd>
                <dt>現在時刻</dt><dd>{{ formatTimeFull(currentTime()) }}</dd>
              </dl>
            </div>
            <div class="overview-card">
              <h3>フェーズ状態</h3>
              <div class="phase-status">
                <div class="phase-item" [class.active]="recruitmentActive()">
                  <span class="phase-name">募集期間</span>
                  <span class="phase-state">{{ recruitmentActive() ? '進行中' : (currentTime() < eventSettings().recruitmentStartAt ? '前' : '終了') }}</span>
                </div>
                <div class="phase-item" [class.active]="checkInActive()">
                  <span class="phase-name">受付期間</span>
                  <span class="phase-state">{{ checkInActive() ? '進行中' : (currentTime() < eventSettings().checkInStartAt ? '前' : '終了') }}</span>
                </div>
                <div class="phase-item" [class.active]="dayOfOnsiteReleaseActive()">
                  <span class="phase-name">当日枠開放</span>
                  <span class="phase-state">{{ dayOfOnsiteReleaseActive() ? '可能' : '前' }}</span>
                </div>
              </div>
            </div>
            <div class="overview-card">
              <h3>枠別サマリー</h3>
              <table class="summary-table">
                <thead><tr><th>枠</th><th>定員</th><th>確定</th><th>待ち</th><th>残席</th><th>モード</th></tr></thead>
                <tbody>
                  @for (frameId of frameIds; track frameId) {
                    <tr>
                      <td>{{ getFrameDisplayName(frameId) }}</td>
                      <td>{{ getFrameCapacity(frameId) }}</td>
                      <td>{{ getFrameConfirmedCount(frameId) }}</td>
                      <td>{{ getFrameWaitlist(frameId).length }}</td>
                      <td>{{ getFrameRemaining(frameId) }}</td>
                      <td>
                        @if (frameId === 'onsite_general') {
                          <span [class]="frames()[frameId]?.isLottery ? 'lottery' : 'first-come'">
                            {{ frames()[frameId]?.isLottery ? '抽選' : '先着' }}
                            @if (frames()[frameId]?.lotteryPublished) { <span class="published">(公開済み)</span> }
                          </span>
                        } @else {
                          <span class="first-come">先着</span>
                        }
                      </td>
                    </tr>
                  }
                </tbody>
              </table>
            </div>
          </div>
        </div>
      }

      @if (activeTab() === 'frames') {
        <div class="tab-content">
          <h2>枠管理</h2>
          <div class="frames-grid">
            @for (frameId of frameIds; track frameId) {
              <div class="frame-management-card">
                <div class="frame-header">
                  <h3>{{ getFrameDisplayName(frameId) }}</h3>
                  <span class="capacity">{{ getFrameConfirmedCount(frameId) }} / {{ getFrameCapacity(frameId) }}</span>
                </div>
                <div class="frame-controls">
                  <div class="control-group">
                    <label>定員変更: </label>
                    <input type="number" [(ngModel)]="capacityInputs[frameId]" min="0" [value]="getFrameCapacity(frameId)">
                    <button (click)="changeCapacity(frameId)" class="btn-small">適用</button>
                  </div>
                  @if (frameId === 'onsite_general') {
                    <div class="control-group">
                      <label>
                        <input type="checkbox" [(ngModel)]="lotteryMode" [checked]="frames()['onsite_general']?.isLottery" (change)="setLotteryMode($event.target.checked)">
                        抽選モード
                      </label>
                      @if (frames()['onsite_general']?.isLottery && !frames()['onsite_general']?.lotteryPublished) {
                        <button (click)="previewLottery()" class="btn-small">プレビュー</button>
                        <button (click)="publishLottery()" class="btn-primary-small">公開</button>
                      }
                    </div>
                  }
                  @if (frameId === 'onsite_speaker_staff') {
                    <button (click)="moveToGeneral()" class="btn-small" [disabled]="getFrameConfirmedCount('onsite_speaker_staff') === 0">一般枠へ移管(1席)</button>
                  }
                </div>
                <div class="applications-list">
                  <h4>申込一覧</h4>
                  @for (app of getFrameApplications(frameId); track app.id) {
                    <div class="app-row" [class]="'status-' + app.status">
                      <span>{{ eventService.users().find(u => u.id === app.userId)?.name || app.userId }}</span>
                      <span class="status">{{ getStatusLabel(app.status) }}</span>
                      <span class="app-id">{{ app.id }}</span>
                      @if (app.waitlistPosition) { <span class="waitlist-pos">{{ app.waitlistPosition }}位</span> }
                      @if (app.promotionExpiresAt) { <span class="deadline">期限: {{ formatTime(app.promotionExpiresAt) }}</span> }
                      @if (app.invitationExpiresAt) { <span class="deadline">招待期限: {{ formatTime(app.invitationExpiresAt) }}</span> }
                    </div>
                  } @empty { <p class="empty">申込なし</p> }
                </div>
                <div class="waitlist-section">
                  <h4>キャンセル待ち</h4>
                  @for (entry of getFrameWaitlist(frameId); track entry.userId) {
                    <div class="waitlist-entry" [class]="entry.status">
                      <span>{{ eventService.users().find(u => u.id === entry.userId)?.name || entry.userId }}</span>
                      <span class="waitlist-status">{{ getWaitlistStatusLabel(entry.status) }}</span>
                      @if (entry.promotionExpiresAt) { <span class="deadline">期限: {{ formatTime(entry.promotionExpiresAt) }}</span> }
                    </div>
                  } @empty { <p class="empty">待ちなし</p> }
                </div>
              </div>
            }
          </div>
        </div>
      }

      @if (activeTab() === 'lottery') {
        <div class="tab-content">
          <h2>抽選管理</h2>
          <div class="lottery-section">
            <div class="lottery-settings">
              <h3>設定</h3>
              <div class="control-group">
                <label>
                  <input type="checkbox" [(ngModel)]="isLottery" [checked]="frames()['onsite_general']?.isLottery" (change)="setLotteryMode($event.target.checked)">
                  抽選モードを有効にする
                </label>
              </div>
              @if (isLottery) {
                <div class="control-group">
                  <label>シード値: </label>
                  <input type="number" [(ngModel)]="lotterySeed" min="0" placeholder="ランダムシード">
                  <button (click)="previewLottery()" class="btn-small">プレビュー実行</button>
                </div>
                @if (lotteryPreview()) {
                  <div class="lottery-preview">
                    <h4>プレビュー結果 (シード: {{ lotteryPreview()!.seed }})</h4>
                    <div class="preview-results">
                      <div class="winners">
                        <h5>当選者 ({{ lotteryPreview()!.winners.length }})</h5>
                        <ul>
                          @for (userId of lotteryPreview()!.winners; track userId) {
                            <li>{{ eventService.users().find(u => u.id === userId)?.name || userId }} ({{ userId }})</li>
                          }
                        </ul>
                      </div>
                      <div class="waitlist">
                        <h5>落選・待ち順位 ({{ lotteryPreview()!.waitlist.length }})</h5>
                        <ol>
                          @for (userId of lotteryPreview()!.waitlist; track userId; let i = $index) {
                            <li>{{ i + 1 }}位: {{ eventService.users().find(u => u.id === userId)?.name || userId }} ({{ userId }})</li>
                          }
                        </ol>
                      </div>
                    </div>
                    <button (click)="publishLottery()" class="btn-publish" [disabled]="frames()['onsite_general']?.lotteryPublished">抽選結果を公開</button>
                  </div>
                }
                @if (frames()['onsite_general']?.lotteryPublished) {
                  <div class="lottery-published">
                    <h4>公開済み</h4>
                    <p>抽選結果は公開済みです。再公開はできません。</p>
                  </div>
                }
              }
            </div>
            <div class="lottery-history">
              <h3>プレビュー履歴</h3>
              @for (preview of lotteryPreviews(); track preview.generatedAt) {
                <div class="history-item">
                  <span>シード: {{ preview.seed }}</span>
                  <span>時刻: {{ formatTimeFull(preview.generatedAt) }}</span>
                  <span>応募者: {{ preview.applicants.length }}名</span>
                  <span>当選: {{ preview.winners.length }}名</span>
                </div>
              } @empty { <p class="empty">プレビュー履歴なし</p> }
            </div>
          </div>
        </div>
      }

      @if (activeTab() === 'invitations') {
        <div class="tab-content">
          <h2>招待管理</h2>
          <div class="invitations-grid">
            <div class="invite-section">
              <h3>登壇者・スタッフ枠への招待</h3>
              <p>確保枠: {{ getFrameCapacity('onsite_speaker_staff') }} / 使用中: {{ getFrameConfirmedCount('onsite_speaker_staff') }} / 残り: {{ getFrameRemaining('onsite_speaker_staff') }}</p>
              <div class="user-list">
                @for (user of participantUsers(); track user.id) {
                  @if (!hasActiveApplication(user.id)) {
                    <div class="user-invite-row">
                      <span>{{ user.name }} ({{ user.id }})</span>
                      <button (click)="sendInvitation(user.id)" class="btn-invite" [disabled]="getFrameRemaining('onsite_speaker_staff') === 0">招待</button>
                    </div>
                  }
                }
              </div>
            </div>
            <div class="invite-section">
              <h3>招待一覧</h3>
              @for (inv of invitations(); track inv.id) {
                <div class="invitation-card" [class]="'status-' + inv.status">
                  <div class="inv-header">
                    <span>{{ eventService.users().find(u => u.id === inv.userId)?.name || inv.userId }}</span>
                    <span class="status">{{ getInvitationStatusLabel(inv.status) }}</span>
                  </div>
                  <div class="inv-details">
                    <span>招待時刻: {{ formatTimeFull(inv.invitedAt) }}</span>
                    <span>期限: {{ formatTimeFull(inv.expiresAt) }}</span>
                    @if (inv.acceptedAt) { <span>承諾: {{ formatTimeFull(inv.acceptedAt) }}</span> }
                    @if (inv.declinedAt) { <span>辞退: {{ formatTimeFull(inv.declinedAt) }}</span> }
                  </div>
                </div>
              } @empty { <p class="empty">招待なし</p> }
            </div>
          </div>
        </div>
      }

      @if (activeTab() === 'hands-on') {
        <div class="tab-content">
          <h2>ハンズオン管理</h2>
          <div class="hands-on-grid">
            @for (frameId of handsOnFrameIds; track frameId) {
              <div class="hands-on-card">
                <div class="frame-header">
                  <h3>{{ getFrameDisplayName(frameId) }}</h3>
                  <span class="capacity">{{ getFrameConfirmedCount(frameId) }} / {{ getFrameCapacity(frameId) }}</span>
                </div>
                <div class="frame-controls">
                  <div class="control-group">
                    <label>定員: </label>
                    <input type="number" [(ngModel)]="handsOnCapacityInputs[frameId]" min="0">
                    <button (click)="changeHandsOnCapacity(frameId)" class="btn-small">適用</button>
                  </div>
                  <button (click)="cancelHandsOn(frameId)" class="btn-danger-small" [disabled]="getFrameConfirmedCount(frameId) === 0 && getFrameWaitlist(frameId).length === 0">中止</button>
                </div>
                <div class="applications-list">
                  <h4>確定者</h4>
                  @for (app of getConfirmedApps(frameId); track app.id) {
                    <div class="app-row confirmed">
                      <span>{{ eventService.users().find(u => u.id === app.userId)?.name || app.userId }}</span>
                      <span class="app-id">{{ app.id }}</span>
                    </div>
                  } @empty { <p class="empty">なし</p> }
                </div>
                <div class="waitlist-section">
                  <h4>キャンセル待ち</h4>
                  @for (entry of getFrameWaitlist(frameId); track entry.userId) {
                    <div class="waitlist-entry" [class]="entry.status">
                      <span>{{ eventService.users().find(u => u.id === entry.userId)?.name || entry.userId }}</span>
                      <span class="waitlist-status">{{ getWaitlistStatusLabel(entry.status) }}</span>
                      @if (entry.promotionExpiresAt) { <span class="deadline">期限: {{ formatTime(entry.promotionExpiresAt) }}</span> }
                    </div>
                  } @empty { <p class="empty">待ちなし</p> }
                </div>
              </div>
            }
          </div>
        </div>
      }

      @if (activeTab() === 'venue') {
        <div class="tab-content">
          <h2>会場変更お知らせ</h2>
          <div class="venue-section">
            <div class="create-notice">
              <h3>新規作成</h3>
              <div class="form-group">
                <label>タイトル</label>
                <input [(ngModel)]="draftTitle" placeholder="例: 会場変更のお知らせ">
              </div>
              <div class="form-group">
                <label>内容</label>
                <textarea [(ngModel)]="draftContent" rows="4" placeholder="会場が以下に変更になりました..."></textarea>
              </div>
              <div class="form-group">
                <label>通知対象</label>
                <div class="user-checkboxes">
                  @for (user of participantUsers(); track user.id) {
                    <label>
                      <input type="checkbox" [checked]="draftTargetUsers.includes(user.id)" (change)="$event.target.checked ? draftTargetUsers.push(user.id) : draftTargetUsers.splice(draftTargetUsers.indexOf(user.id), 1)">
                      {{ user.name }} ({{ user.id }})
                    </label>
                  }
                </div>
              </div>
              <button (click)="createNotice()" class="btn-primary">下書き保存</button>
            </div>
            <div class="notices-list">
              <h3>お知らせ一覧</h3>
              @for (notice of venueChangeNotices(); track notice.id) {
                <div class="notice-card" [class.draft]="notice.draft" [class.published]="notice.publishedAt">
                  <div class="notice-header">
                    <h4>{{ notice.title }}</h4>
                    <span class="notice-status" [class]="notice.draft ? 'draft' : 'published'">{{ notice.draft ? '下書き' : '公開済み' }}</span>
                  </div>
                  <div class="notice-content">{{ notice.content }}</div>
                  <div class="notice-meta">
                    <span>対象: {{ notice.targetUserIds.length }}名</span>
                    <span>影響申込: {{ notice.affectedApplications.length }}件</span>
                    @if (notice.previewGeneratedAt) { <span>プレビュー: {{ formatTimeFull(notice.previewGeneratedAt) }}</span> }
                    @if (notice.publishedAt) { <span>公開: {{ formatTimeFull(notice.publishedAt) }}</span> }
                  </div>
                  <div class="notice-actions">
                    @if (notice.draft) {
                      <button (click)="previewNotice(notice.id)" class="btn-small">プレビュー</button>
                      <button (click)="publishNotice(notice.id)" class="btn-primary-small" [disabled]="!notice.previewGeneratedAt">公開</button>
                    }
                  </div>
                </div>
              } @empty { <p class="empty">お知らせなし</p> }
            </div>
          </div>
        </div>
      }

      @if (activeTab() === 'checkin') {
        <div class="tab-content">
          <h2>受付管理</h2>
          <div class="checkin-section">
            <div class="single-checkin">
              <h3>個別受付</h3>
              <div class="control-group">
                <input type="text" [(ngModel)]="checkinAppNumber" placeholder="申込番号">
                <button (click)="checkIn()" class="btn-primary-small">受付</button>
              </div>
              <div class="control-group">
                <input type="text" [(ngModel)]="checkinName" placeholder="名前 (同姓同名の場合は申込番号を使用)">
                <button (click)="checkInByName()" class="btn-primary-small">名前で受付</button>
              </div>
            </div>
            <div class="bulk-checkin">
              <h3>一括受付</h3>
              <button (click)="showBulkCheckIn()" class="btn-primary">一括受付画面を開く</button>
            </div>
            <div class="export-section">
              <h3>受付名簿出力</h3>
              <button (click)="exportCsv()" class="btn-secondary">CSV出力</button>
            </div>
            <div class="checkin-list">
              <h3>現地確定者一覧</h3>
              <table class="checkin-table">
                <thead><tr><th>申込番号</th><th>名前</th><th>枠</th><th>受付状態</th><th>受付時刻</th><th>操作</th></tr></thead>
                <tbody>
                  @for (app of onsiteConfirmedApps(); track app.id) {
                    <tr>
                      <td>{{ app.id }}</td>
                      <td>{{ eventService.users().find(u => u.id === app.userId)?.name || app.userId }}</td>
                      <td>{{ getFrameDisplayName(app.frameId) }}</td>
                      <td><span class="checkin-status" [class]="app.checkInStatus">{{ app.checkInStatus === 'checked_in' ? '受付済み' : '未受付' }}</span></td>
                      <td>{{ app.checkedInAt ? formatTimeFull(app.checkedInAt) : '-' }}</td>
                      <td>
                        @if (app.checkInStatus !== 'checked_in') {
                          <button (click)="checkInById(app.id)" class="btn-small">受付</button>
                        } @else {
                          <button (click)="cancelCheckIn(app.id)" class="btn-danger-small">取り消し</button>
                        }
                      </td>
                    </tr>
                  }
                </tbody>
              </table>
            </div>
          </div>
        </div>
      }

      @if (activeTab() === 'day-of') {
        <div class="tab-content">
          <h2>当日対応</h2>
          <div class="day-of-section">
            <div class="no-show-section">
              <h3>欠席扱い (当日枠開放可能時刻以降)</h3>
              <p class="status">現在: {{ dayOfOnsiteReleaseActive() ? '開放可能' : '開放前' }} (開放時刻: {{ formatTimeFull(eventSettings().dayOfOnsiteReleaseAt) }})</p>
              <div class="no-show-targets">
                @for (app of noShowTargets(); track app.id) {
                  <div class="target-card">
                    <div class="target-info">
                      <span class="name">{{ eventService.users().find(u => u.id === app.userId)?.name || app.userId }}</span>
                      <span class="app-id">{{ app.id }}</span>
                    </div>
                    <button (click)="showNoShow(app)" class="btn-danger" [disabled]="!dayOfOnsiteReleaseActive()">欠席扱い</button>
                  </div>
                } @empty { <p class="empty">対象者なし</p> }
              </div>
            </div>
            <div class="day-of-assign-section">
              <h3>当日受付枠への割り当て</h3>
              <p>当日受付枠: {{ getFrameConfirmedCount('day_of_onsite') }} / {{ getFrameCapacity('day_of_onsite') }} (残席: {{ getFrameRemaining('day_of_onsite') }})</p>
              <div class="assign-targets">
                @for (user of unregisteredParticipants(); track user.id) {
                  <div class="assign-card">
                    <span>{{ user.name }} ({{ user.id }})</span>
                    <button (click)="assignDayOfOnsite(user.id)" class="btn-primary-small" [disabled]="getFrameRemaining('day_of_onsite') === 0 || !dayOfOnsiteReleaseActive()">確定・受付</button>
                  </div>
                } @empty { <p class="empty">未申込の参加者なし</p> }
              </div>
            </div>
          </div>
        </div>
      }

      @if (activeTab() === 'history') {
        <div class="tab-content">
          <h2>操作履歴</h2>
          <div class="history-filters">
            <input type="text" [(ngModel)]="filterText" placeholder="キーワードで絞り込み" class="filter-input">
            <select [(ngModel)]="filterOperation" class="filter-select">
              <option value="">全操作</option>
              @for (op of operationTypes; track op) { <option [value]="op">{{ getOperationLabel(op) }}</option> }
            </select>
          </div>
          <div class="history-list">
            @for (log of filteredLogs(); track log.id) {
              <div class="history-item">
                <div class="history-meta">
                  <span class="history-time">{{ formatTimeFull(log.timestamp) }}</span>
                  <span class="history-operator">{{ log.operatorName }} ({{ log.operatorId }})</span>
                  <span class="history-operation">{{ getOperationLabel(log.operation) }}</span>
                </div>
                <div class="history-details">{{ log.details }}</div>
                @if (log.affectedFrames.length > 0) {
                  <div class="history-affected">影響枠: {{ log.affectedFrames.map(f => getFrameDisplayName(f)).join(', ') }}</div>
                }
                @if (log.affectedUsers.length > 0) {
                  <div class="history-affected">影響ユーザー: {{ log.affectedUsers.map(u => eventService.users().find(user => user.id === u)?.name || u).join(', ') }}</div>
                }
              </div>
            } @empty { <div class="empty-state">履歴なし</div> }
          </div>
        </div>
      }
    </div>
  `,
  styles: [`
    .staff-view { padding: 1rem; max-width: 1200px; margin: 0 auto; }
    .staff-tabs { display: flex; flex-wrap: wrap; gap: 0.5rem; margin-bottom: 1rem; border-bottom: 2px solid #333; padding-bottom: 0.5rem; }
    .staff-tabs button { padding: 0.5rem 1rem; background: #f5f5f5; border: 1px solid #ddd; border-bottom: none; border-radius: 4px 4px 0 0; cursor: pointer; }
    .staff-tabs button.active { background: #1976d2; color: white; border-color: #1976d2; }
    .staff-tabs button:hover:not(.active) { background: #e0e0e0; }
    .tab-content { padding: 1rem 0; }
    .overview-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(300px, 1fr)); gap: 1rem; }
    .overview-card { background: #fafafa; border: 1px solid #ddd; border-radius: 8px; padding: 1rem; }
    .overview-card h3 { margin-top: 0; border-bottom: 1px solid #ddd; padding-bottom: 0.5rem; }
    dl { display: grid; grid-template-columns: 120px 1fr; gap: 0.5rem 1rem; margin: 0; }
    dt { font-weight: bold; color: #666; }
    dd { margin: 0; }
    .phase-status { display: flex; flex-direction: column; gap: 0.5rem; }
    .phase-item { display: flex; justify-content: space-between; padding: 0.5rem; background: white; border-radius: 4px; }
    .phase-item.active { background: #e3f2fd; border: 1px solid #1976d2; }
    .summary-table { width: 100%; border-collapse: collapse; font-size: 0.9rem; }
    .summary-table th, .summary-table td { padding: 0.5rem; border: 1px solid #ddd; text-align: center; }
    .summary-table th { background: #f5f5f5; }
    .lottery { background: #e3f2fd; color: #1565c0; padding: 0.2rem 0.5rem; border-radius: 4px; }
    .first-come { background: #e8f5e9; color: #2e7d32; padding: 0.2rem 0.5rem; border-radius: 4px; }
    .published { font-size: 0.8rem; color: #e65100; margin-left: 0.5rem; }
    .frames-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(400px, 1fr)); gap: 1rem; }
    .frame-management-card { background: #fafafa; border: 1px solid #ddd; border-radius: 8px; padding: 1rem; }
    .frame-header { display: flex; justify-content: space-between; align-items: center; margin-bottom: 1rem; }
    .frame-header h3 { margin: 0; }
    .capacity { font-weight: bold; font-size: 1.1rem; }
    .frame-controls { display: flex; flex-direction: column; gap: 0.5rem; margin-bottom: 1rem; padding: 1rem; background: white; border-radius: 4px; }
    .control-group { display: flex; align-items: center; gap: 0.5rem; flex-wrap: wrap; }
    .control-group label { display: flex; align-items: center; gap: 0.5rem; }
    .btn-small { padding: 0.3rem 0.6rem; background: #1976d2; color: white; border: none; border-radius: 4px; cursor: pointer; font-size: 0.85rem; }
    .btn-primary-small { background: #4caf50; }
    .applications-list h4, .waitlist-section h4 { margin: 1rem 0 0.5rem; font-size: 0.95rem; }
    .app-row { display: flex; align-items: center; gap: 0.5rem; padding: 0.5rem; background: white; border: 1px solid #ddd; border-radius: 4px; margin-bottom: 0.3rem; font-size: 0.9rem; }
    .app-row.status-confirmed { border-left: 3px solid #4caf50; }
    .app-row.status-waitlisted { border-left: 3px solid #ff9800; }
    .app-row.status-promotion_pending { border-left: 3px solid #2196f3; }
    .app-row.status-invitation_pending { border-left: 3px solid #9c27b0; }
    .status { font-weight: bold; font-size: 0.8rem; padding: 0.1rem 0.4rem; border-radius: 3px; }
    .status.confirmed { background: #e8f5e9; color: #2e7d32; }
    .status.waitlisted { background: #fff3e0; color: #e65100; }
    .status.promotion_pending { background: #e3f2fd; color: #1565c0; }
    .status.invitation_pending { background: #f3e5f5; color: #6a1b9a; }
    .status.cancelled { background: #ffebee; color: #c62828; }
    .app-id { font-family: monospace; font-size: 0.75rem; color: #666; }
    .waitlist-pos { color: #ff9800; font-weight: bold; }
    .deadline { color: #d32f2f; font-size: 0.8rem; }
    .waitlist-entry { display: flex; align-items: center; gap: 0.5rem; padding: 0.4rem; background: white; border: 1px solid #ddd; border-radius: 4px; margin-bottom: 0.3rem; font-size: 0.9rem; }
    .waitlist-entry.waiting { border-left: 3px solid #ff9800; }
    .waitlist-entry.promotion_pending { border-left: 3px solid #2196f3; }
    .waitlist-entry.expired { border-left: 3px solid #9e9e9e; opacity: 0.6; }
    .waitlist-status { font-size: 0.8rem; padding: 0.1rem 0.4rem; border-radius: 3px; }
    .waitlist-status.waiting { background: #fff3e0; color: #e65100; }
    .waitlist-status.promotion_pending { background: #e3f2fd; color: #1565c0; }
    .waitlist-status.expired { background: #eeeeee; color: #616161; }
    .empty { color: #999; font-style: italic; }
    .lottery-section { display: grid; grid-template-columns: 1fr 1fr; gap: 1rem; }
    .lottery-settings { background: #fafafa; border: 1px solid #ddd; border-radius: 8px; padding: 1rem; }
    .lottery-preview { margin-top: 1rem; padding: 1rem; background: #e3f2fd; border-radius: 4px; }
    .preview-results { display: grid; grid-template-columns: 1fr 1fr; gap: 1rem; }
    .winners h5 { color: #2e7d32; margin-top: 0; }
    .waitlist h5 { color: #e65100; margin-top: 0; }
    .winners ul, .waitlist ol { margin: 0; padding-left: 1.5rem; }
    .btn-publish { width: 100%; padding: 0.5rem; background: #4caf50; color: white; border: none; border-radius: 4px; cursor: pointer; font-weight: bold; }
    .btn-publish:disabled { background: #90caf9; cursor: not-allowed; }
    .lottery-published { margin-top: 1rem; padding: 1rem; background: #e8f5e9; border-radius: 4px; }
    .lottery-history { background: #fafafa; border: 1px solid #ddd; border-radius: 8px; padding: 1rem; }
    .history-item { display: flex; gap: 1rem; padding: 0.5rem; background: white; border: 1px solid #ddd; border-radius: 4px; margin-bottom: 0.5rem; font-size: 0.9rem; }
    .invitations-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 1rem; }
    .invite-section { background: #fafafa; border: 1px solid #ddd; border-radius: 8px; padding: 1rem; }
    .user-list { display: flex; flex-direction: column; gap: 0.5rem; }
    .user-invite-row { display: flex; justify-content: space-between; align-items: center; padding: 0.5rem; background: white; border: 1px solid #ddd; border-radius: 4px; }
    .btn-invite { padding: 0.3rem 0.6rem; background: #9c27b0; color: white; border: none; border-radius: 4px; cursor: pointer; }
    .btn-invite:disabled { background: #ce93d8; cursor: not-allowed; }
    .invitation-card { border: 1px solid #ddd; border-radius: 4px; padding: 1rem; margin-bottom: 0.5rem; background: white; }
    .invitation-card.status-pending { border-left: 4px solid #9c27b0; }
    .invitation-card.status-accepted { border-left: 4px solid #4caf50; }
    .invitation-card.status-declined { border-left: 4px solid #ff9800; }
    .invitation-card.status-expired { border-left: 4px solid #9e9e9e; opacity: 0.6; }
    .inv-header { display: flex; justify-content: space-between; margin-bottom: 0.5rem; }
    .inv-details { display: flex; flex-wrap: wrap; gap: 1rem; font-size: 0.85rem; color: #666; }
    .hands-on-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 1rem; }
    .hands-on-card { background: #fafafa; border: 1px solid #ddd; border-radius: 8px; padding: 1rem; }
    .btn-danger-small { background: #f44336; }
    .venue-section { display: grid; grid-template-columns: 1fr 1fr; gap: 1rem; }
    .create-notice { background: #fafafa; border: 1px solid #ddd; border-radius: 8px; padding: 1rem; }
    .form-group { margin-bottom: 1rem; }
    .form-group label { display: block; margin-bottom: 0.3rem; font-weight: bold; }
    .form-group input, .form-group textarea { width: 100%; padding: 0.5rem; border: 1px solid #ddd; border-radius: 4px; }
    .user-checkboxes { display: flex; flex-wrap: wrap; gap: 0.5rem; }
    .user-checkboxes label { display: flex; align-items: center; gap: 0.3rem; font-weight: normal; cursor: pointer; }
    .btn-primary { width: 100%; padding: 0.5rem; background: #1976d2; color: white; border: none; border-radius: 4px; cursor: pointer; font-weight: bold; }
    .notices-list { background: #fafafa; border: 1px solid #ddd; border-radius: 8px; padding: 1rem; }
    .notice-card { border: 1px solid #ddd; border-radius: 4px; padding: 1rem; margin-bottom: 1rem; background: white; }
    .notice-card.draft { border-left: 4px solid #ff9800; }
    .notice-card.published { border-left: 4px solid #4caf50; }
    .notice-header { display: flex; justify-content: space-between; align-items: center; margin-bottom: 0.5rem; }
    .notice-status { padding: 0.2rem 0.5rem; border-radius: 4px; font-size: 0.85rem; font-weight: bold; }
    .notice-status.draft { background: #fff3e0; color: #e65100; }
    .notice-status.published { background: #e8f5e9; color: #2e7d32; }
    .notice-content { margin-bottom: 0.5rem; white-space: pre-wrap; }
    .notice-meta { display: flex; flex-wrap: wrap; gap: 1rem; font-size: 0.85rem; color: #666; margin-bottom: 0.5rem; }
    .notice-actions { display: flex; gap: 0.5rem; }
    .checkin-section { display: flex; flex-direction: column; gap: 1.5rem; }
    .single-checkin, .bulk-checkin, .export-section { background: #fafafa; border: 1px solid #ddd; border-radius: 8px; padding: 1rem; }
    .control-group { display: flex; gap: 0.5rem; margin-bottom: 0.5rem; }
    .control-group input { flex: 1; padding: 0.5rem; border: 1px solid #ddd; border-radius: 4px; }
    .btn-primary-small { padding: 0.5rem 1rem; background: #1976d2; color: white; border: none; border-radius: 4px; cursor: pointer; }
    .btn-primary { padding: 0.5rem 1rem; background: #4caf50; color: white; border: none; border-radius: 4px; cursor: pointer; font-weight: bold; }
    .btn-secondary { padding: 0.5rem 1rem; background: #607d8b; color: white; border: none; border-radius: 4px; cursor: pointer; }
    .checkin-list { background: #fafafa; border: 1px solid #ddd; border-radius: 8px; padding: 1rem; }
    .checkin-table { width: 100%; border-collapse: collapse; font-size: 0.9rem; }
    .checkin-table th, .checkin-table td { padding: 0.5rem; border: 1px solid #ddd; text-align: center; }
    .checkin-table th { background: #f5f5f5; }
    .checkin-status { padding: 0.2rem 0.5rem; border-radius: 4px; font-size: 0.85rem; font-weight: bold; }
    .checkin-status.checked_in { background: #e8f5e9; color: #2e7d32; }
    .checkin-status.not_checked_in { background: #fff3e0; color: #e65100; }
    .day-of-section { display: flex; flex-direction: column; gap: 1.5rem; }
    .no-show-section, .day-of-assign-section { background: #fafafa; border: 1px solid #ddd; border-radius: 8px; padding: 1rem; }
    .status { margin-bottom: 1rem; padding: 0.5rem; background: white; border-radius: 4px; }
    .no-show-targets, .assign-targets { display: flex; flex-direction: column; gap: 0.5rem; }
    .target-card, .assign-card { display: flex; justify-content: space-between; align-items: center; padding: 0.5rem; background: white; border: 1px solid #ddd; border-radius: 4px; }
    .target-info { display: flex; flex-direction: column; gap: 0.2rem; }
    .name { font-weight: bold; }
    .app-id { font-family: monospace; font-size: 0.8rem; color: #666; }
    .btn-danger { padding: 0.4rem 0.8rem; background: #f44336; color: white; border: none; border-radius: 4px; cursor: pointer; }
    .btn-danger:disabled { background: #ef9a9a; cursor: not-allowed; }
    .history-filters { display: flex; gap: 1rem; margin-bottom: 1rem; }
    .filter-input { flex: 1; padding: 0.5rem; border: 1px solid #ddd; border-radius: 4px; }
    .filter-select { padding: 0.5rem; border: 1px solid #ddd; border-radius: 4px; }
    .history-list { max-height: 600px; overflow-y: auto; }
    .history-meta { display: flex; flex-wrap: wrap; gap: 1rem; margin-bottom: 0.5rem; font-size: 0.9rem; }
    .history-time { color: #666; }
    .history-operator { font-weight: bold; }
    .history-operation { background: #e3f2fd; color: #1565c0; padding: 0.1rem 0.5rem; border-radius: 3px; font-size: 0.8rem; }
    .history-details { margin-bottom: 0.5rem; }
    .history-affected { font-size: 0.85rem; color: #666; }
    @media (max-width: 768px) {
      .lottery-section, .invitations-grid, .hands-on-grid, .venue-section, .frames-grid { grid-template-columns: 1fr; }
    }
  `]
})
export class StaffViewComponent {
  activeTab = signal<'overview' | 'frames' | 'lottery' | 'invitations' | 'hands-on' | 'venue' | 'checkin' | 'day-of' | 'history'>('overview');
  eventService = inject(EventService);

  // Overview
  eventSettings = this.eventService.eventSettings;
  currentTime = this.eventService.currentTime;
  frames = this.eventService.frames;
  recruitmentActive = this.eventService.recruitmentActive;
  checkInActive = this.eventService.checkInActive;
  dayOfOnsiteReleaseActive = this.eventService.dayOfOnsiteReleaseActive;
  onsiteCancelled = this.eventService.onsiteCancelled;
  frameIds: FrameType[] = ['onsite_general', 'onsite_speaker_staff', 'online', 'hands_on_x', 'hands_on_y', 'day_of_onsite'];
  handsOnFrameIds: ('hands_on_x' | 'hands_on_y')[] = ['hands_on_x', 'hands_on_y'];

  // Frames
  capacityInputs: Record<FrameType, number> = {} as Record<FrameType, number>;
  lotteryMode = false;

  // Lottery
  lotteryPreviews = this.eventService.lotteryPreviews;
  isLottery = false;
  lotterySeed = 0;
  lotteryPreview = computed(() => this.frames()['onsite_general']?.lotteryPreview);

  // Invitations
  invitations = this.eventService.invitations;

  // Hands-on
  handsOnCapacityInputs: Record<string, number> = { hands_on_x: 1, hands_on_y: 1 };

  // Venue
  venueChangeNotices = this.eventService.venueChangeNotices;
  draftTitle = '';
  draftContent = '';
  draftTargetUsers: UserId[] = [];

  // Checkin
  checkinAppNumber = '';
  checkinName = '';

  // History
  operationLogs = this.eventService.operationLogs;
  filterText = '';
  filterOperation = '';
  operationTypes: OperationType[] = ['apply', 'cancel', 'switch_frame', 'lottery_preview', 'lottery_publish', 'invite', 'invite_accept', 'invite_decline', 'promote', 'promotion_expire', 'capacity_change', 'venue_change_draft', 'venue_change_publish', 'cancel_onsite', 'check_in', 'check_in_cancel', 'bulk_check_in', 'mark_no_show', 'day_of_onsite_assign', 'reset_demo', 'time_advance', 'cancellation'];

  constructor() {
    this.frameIds.forEach(id => this.capacityInputs[id] = this.getFrameCapacity(id));
    this.lotteryMode = this.frames()['onsite_general']?.isLottery || false;
    this.handsOnCapacityInputs['hands_on_x'] = this.getFrameCapacity('hands_on_x');
    this.handsOnCapacityInputs['hands_on_y'] = this.getFrameCapacity('hands_on_y');
  }

  // Common methods
  formatTimeFull(ms: number): string {
    const date = new Date(ms);
    return `${date.getMonth() + 1}/${date.getDate()} ${date.getHours().toString().padStart(2, '0')}:${date.getMinutes().toString().padStart(2, '0')}`;
  }

  formatTime(ms: number): string {
    const date = new Date(ms);
    return `${date.getHours().toString().padStart(2, '0')}:${date.getMinutes().toString().padStart(2, '0')}`;
  }

  getFrameDisplayName(frameId: FrameType): string {
    const names: Record<FrameType, string> = {
      onsite_general: '現地一般枠', onsite_speaker_staff: '現地登壇者・スタッフ枠',
      online: 'オンライン枠', hands_on_x: 'ハンズオンX', hands_on_y: 'ハンズオンY', day_of_onsite: '当日受付枠'
    };
    return names[frameId] || frameId;
  }

  getFrameConfirmedCount(frameId: FrameType): number { return this.frames()[frameId as FrameType]?.currentConfirmed || 0; }
  getFrameCapacity(frameId: FrameType): number { return this.frames()[frameId as FrameType]?.capacity || 0; }
  getFrameWaitlist(frameId: FrameType) { return this.frames()[frameId as FrameType]?.waitlist || []; }
  getFrameRemaining(frameId: FrameType): number {
    const frame = this.frames()[frameId as FrameType]; if (!frame) return 0;
    return Math.max(0, frame.capacity - frame.currentConfirmed);
  }
  getFrameApplications(frameId: FrameType) {
    return this.eventService.applications().filter(a => a.frameId === frameId && a.status !== 'cancelled');
  }
  getConfirmedApps(frameId: string) {
    return this.eventService.applications().filter(a => a.frameId === frameId && a.status === 'confirmed');
  }

  getStatusLabel(status: ApplicationStatus): string {
    const labels: Record<ApplicationStatus, string> = {
      pending: '申込中', confirmed: '確定', waitlisted: '待ち', invited: '招待中',
      invitation_pending: '招待待ち', invitation_accepted: '招待承諾', invitation_declined: '招待辞退',
      invitation_expired: '招待切れ', cancelled: '取消', checked_in: '受付済', no_show: '欠席',
      promotion_pending: '繰上中'
    };
    return labels[status] || status;
  }

  getWaitlistStatusLabel(status: string): string {
    const labels: Record<string, string> = { waiting: '待機中', promotion_pending: '繰上案内中', expired: '期限切れ' };
    return labels[status] || status;
  }

  getInvitationStatusLabel(status: string): string {
    const labels: Record<string, string> = { pending: '回答待ち', accepted: '承諾済み', declined: '辞退', expired: '期限切れ' };
    return labels[status] || status;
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

  // Frames methods
  changeCapacity(frameId: FrameType) {
    try { this.eventService.changeCapacity(frameId, this.capacityInputs[frameId]); } catch (e: any) { alert(e.message); }
  }

  setLotteryMode(isLottery: boolean) {
    try { this.eventService.setLotteryMode('onsite_general', isLottery); this.lotteryMode = isLottery; } catch (e: any) { alert(e.message); }
  }

  previewLottery() {
    const seed = Math.floor(Math.random() * 1000000);
    try { this.eventService.previewLottery(seed); } catch (e: any) { alert(e.message); }
  }

  publishLottery() {
    try { this.eventService.publishLottery(); } catch (e: any) { alert(e.message); }
  }

  moveToGeneral() {
    try { this.eventService.moveSpeakerStaffToGeneral(1); } catch (e: any) { alert(e.message); }
  }

  // Lottery methods
  ngOnInit() { this.isLottery = this.frames()['onsite_general']?.isLottery || false; }

  // Invitations methods
  participantUsers = computed(() => this.eventService.users().filter(u => u.role === 'participant'));

  hasActiveApplication(userId: UserId): boolean {
    return this.eventService.applications().some(a =>
      a.userId === userId && ['confirmed', 'waitlisted', 'promotion_pending', 'invitation_pending', 'invitation_accepted'].includes(a.status)
    );
  }

  sendInvitation(userId: UserId) {
    try { this.eventService.sendInvitation(userId, 'onsite_speaker_staff', 60); } catch (e: any) { alert(e.message); }
  }

  // Hands-on methods
  changeHandsOnCapacity(frameId: string) {
    try { this.eventService.changeCapacity(frameId as FrameType, this.handsOnCapacityInputs[frameId]); } catch (e: any) { alert(e.message); }
  }

  cancelHandsOn(frameId: string) {
    if (confirm('ハンズオンを中止しますか？確定者・待ち・回答待ち全員に通知されます。')) {
      try { this.eventService.cancelHandsOnByStaff(frameId as 'hands_on_x' | 'hands_on_y'); } catch (e: any) { alert(e.message); }
    }
  }

  // Venue methods
  createNotice() {
    if (!this.draftTitle || !this.draftContent) { alert('タイトルと内容を入力してください'); return; }
    try { this.eventService.createVenueChangeNotice(this.draftTitle, this.draftContent, this.draftTargetUsers); this.draftTitle = ''; this.draftContent = ''; this.draftTargetUsers = []; } catch (e: any) { alert(e.message); }
  }

  previewNotice(noticeId: string) {
    try { this.eventService.previewVenueChange(noticeId); } catch (e: any) { alert(e.message); }
  }

  publishNotice(noticeId: string) {
    if (confirm('公開しますか？参加者に通知されます。')) {
      try { this.eventService.publishVenueChange(noticeId); } catch (e: any) { alert(e.message); }
    }
  }

  // Checkin methods
  onsiteConfirmedApps = computed(() =>
    this.eventService.applications().filter(a =>
      (a.frameId === 'onsite_general' || a.frameId === 'onsite_speaker_staff' || a.frameId === 'day_of_onsite') &&
      a.status === 'confirmed'
    )
  );

  checkIn() {
    if (!this.checkinAppNumber.trim()) { alert('申込番号を入力してください'); return; }
    try { this.eventService.checkIn(this.checkinAppNumber.trim()); this.checkinAppNumber = ''; } catch (e: any) { alert(e.message); }
  }

  checkInById(appId: string) {
    try { this.eventService.checkIn(appId); } catch (e: any) { alert(e.message); }
  }

  checkInByName() {
    if (!this.checkinName.trim()) { alert('名前を入力してください'); return; }
    try { this.eventService.checkInByName(this.checkinName.trim()); this.checkinName = ''; } catch (e: any) { alert(e.message); }
  }

  cancelCheckIn(appId: string) {
    const reason = prompt('取り消し理由を入力してください:');
    if (reason) { try { this.eventService.cancelCheckIn(appId, reason); } catch (e: any) { alert(e.message); } }
  }

  showBulkCheckIn() {
    (window as any).showBulkCheckInModal?.();
  }

  exportCsv() {
    try { this.eventService.exportCheckInCsv(); } catch (e: any) { alert(e.message); }
  }

  // Day-of methods
  noShowTargets = computed(() =>
    this.eventService.applications().filter(a =>
      a.frameId === 'onsite_general' && a.status === 'confirmed' && a.checkInStatus !== 'checked_in' && !a.noShowMarkedAt
    )
  );

  unregisteredParticipants = computed(() => {
    const registeredIds = new Set(this.eventService.applications()
      .filter(a => a.status === 'confirmed' || a.status === 'waitlisted' || a.status === 'promotion_pending')
      .map(a => a.userId));
    return this.eventService.users().filter(u => u.role === 'participant' && !registeredIds.has(u.id));
  });

  showNoShow(app: any) {
    (window as any).openNoShowModal?.(app);
  }

  assignDayOfOnsite(userId: UserId) {
    try { this.eventService.assignDayOfOnsite(userId); } catch (e: any) { alert(e.message); }
  }

  // History methods
  filteredLogs = computed(() =>
    this.operationLogs().filter(log => {
      if (this.filterText && !log.details.includes(this.filterText) && !log.operatorName.includes(this.filterText)) return false;
      if (this.filterOperation && log.operation !== this.filterOperation) return false;
      return true;
    })
  );
}