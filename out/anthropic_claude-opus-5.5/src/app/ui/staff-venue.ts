import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import {
  AnnouncementPreview,
  OnlineOnlyPreview,
  STATUS_LABEL,
  confirmOnlineOnly,
  hhmm,
  previewAnnouncement,
  previewOnlineOnly,
  publishAnnouncement,
  saveAnnouncementDraft,
} from '../domain';
import { PanelContext } from '../state/panel-context';

@Component({
  selector: 'app-staff-venue',
  imports: [FormsModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @let s = ctx.state();
    <section>
      <h3>会場変更のお知らせ <code class="src">venue.ts › previewAnnouncement / publishAnnouncement</code></h3>
      <textarea rows="3" [(ngModel)]="draft"></textarea>
      <div class="row">
        <button class="secondary" (click)="saveDraft()">下書き保存</button>
        <button (click)="previewNotice()">参加者に見える内容をプレビュー</button>
      </div>
      @if (notice(); as p) {
        <div class="preview">
          <div class="banner">📢 お知らせ: {{ p.text }}</div>
          <p class="small">通知対象（{{ p.recipients.length }}人）: {{ names(p.recipients) }}</p>
          <button (click)="publishNotice(p)">このプレビューの内容で公開</button>
        </div>
      }
      @if (s.announcement.published; as a) {
        <p class="small muted">公開中: 第{{ a.revision }}版（{{ hhmm(a.at) }}）</p>
      }
    </section>

    <section>
      <h3>現地開催を取りやめてオンラインのみにする <code class="src">venue.ts › previewOnlineOnly / confirmOnlineOnly</code></h3>
      @if (s.onsiteCancelled) {
        <p class="banner warn">{{ hhmm(s.onsiteCancelled.at) }} に変更済み（{{ s.onsiteCancelled.reason }}）</p>
      } @else {
        <button (click)="previewImpact()">影響を確認する</button>
        @if (impact(); as p) {
          <div class="preview">
            <p class="small">確認画面を開いた時点の対象（{{ p.items.length }}件・通知 {{ p.recipients.length }}人: {{ names(p.recipients) }}）。オンライン確定者と待ち順は変わりません。</p>
            @for (g of groups(); track g.title) {
              <h4>{{ g.title }}（{{ g.items.length }}）</h4>
              <ul class="small">
                @for (i of g.items; track i.key) {
                  <li>{{ name(i.personId) }} — {{ s.slots[i.slot].label }} {{ i.entryId }}（{{ statusLabel[i.status] }}）</li>
                } @empty { <li class="muted">なし</li> }
              </ul>
            }
            <div class="row wrap">
              <label class="field">理由<input [(ngModel)]="reason" placeholder="例: 会場の設備故障" /></label>
              <button class="danger" (click)="confirm(p)">この対象で確定</button>
            </div>
          </div>
        }
      }
    </section>
  `,
})
export class StaffVenue {
  protected readonly ctx = inject(PanelContext);
  protected readonly hhmm = hhmm;
  protected readonly statusLabel = STATUS_LABEL as Record<string, string>;
  protected draft = this.ctx.state().announcement.draft;
  protected reason = '';
  protected readonly notice = signal<AnnouncementPreview | null>(null);
  /** Snapshot taken when the dialog opens; confirming compares it with the latest state. */
  protected readonly impact = signal<OnlineOnlyPreview | null>(null);

  protected readonly groups = computed(() => {
    const items = this.impact()?.items ?? [];
    const onsite = items.filter((i) => i.slot === 'general' || i.slot === 'reserved');
    return [
      { title: '現地確定者', items: onsite.filter((i) => i.status === 'confirmed') },
      { title: '待ち・回答待ち・抽選応募', items: onsite.filter((i) => ['waiting', 'offered', 'applied'].includes(i.status)) },
      { title: '招待（回答待ち）', items: onsite.filter((i) => i.status === 'invited') },
      { title: 'ハンズオン', items: items.filter((i) => i.slot === 'X' || i.slot === 'Y') },
    ];
  });

  protected saveDraft(): void {
    this.ctx.run((s, id) => saveAnnouncementDraft(s, id, this.draft));
  }
  protected previewNotice(): void {
    const r = this.ctx.run((s, id) => saveAnnouncementDraft(s, id, this.draft));
    if (r.ok) this.notice.set(previewAnnouncement(this.ctx.state()));
  }
  protected publishNotice(p: AnnouncementPreview): void {
    this.ctx.run((s, id) => publishAnnouncement(s, id, p));
  }
  protected previewImpact(): void {
    this.impact.set(previewOnlineOnly(this.ctx.state()));
  }
  protected confirm(p: OnlineOnlyPreview): void {
    const r = this.ctx.run((s, id) => confirmOnlineOnly(s, id, p, this.reason));
    // Stale: show the new targets so the operator re-confirms what will actually change.
    if (!r.ok && r.message.includes('影響対象が変わりました')) this.impact.set(previewOnlineOnly(this.ctx.state()));
    if (r.ok) this.impact.set(null);
  }
  protected name(personId: string): string {
    const p = this.ctx.state().people.find((x) => x.id === personId);
    return p ? `${p.id} ${p.name}` : personId;
  }
  protected names(ids: string[]): string {
    return ids.map((i) => this.name(i)).join('、') || 'なし';
  }
}
