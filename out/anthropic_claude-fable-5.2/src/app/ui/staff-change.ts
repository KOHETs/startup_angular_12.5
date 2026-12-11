import { Component, computed, inject, signal } from '@angular/core';
import { SLOT_LABEL, hhmm, parseHhmm, statusLabel } from '../domain/labels';
import { Entry, personTag } from '../domain/model';
import {
  OnlineOnlyImpact,
  noticeTargets,
  onlineOnlyBlock,
  onlineOnlyImpact,
} from '../domain/staff';
import { PanelContext } from '../state/panel-context';
import { CodeRef } from './code-ref';

@Component({
  selector: 'app-staff-change',
  imports: [CodeRef],
  templateUrl: './staff-change.html',
})
export class StaffChange {
  protected readonly ctx = inject(PanelContext);
  private readonly s = this.ctx.view;
  protected readonly hhmm = hhmm;

  // ---- schedule
  protected readonly schedule = computed(() => {
    const { openAt, closeAt, checkinAt, walkinAt } = this.s().schedule;
    return {
      openAt: hhmm(openAt),
      closeAt: hhmm(closeAt),
      checkinAt: hhmm(checkinAt),
      walkinAt: hhmm(walkinAt),
    };
  });
  protected readonly scheduleError = signal('');

  protected saveSchedule(open: string, close: string, checkin: string, walkin: string): void {
    const [openAt, closeAt, checkinAt, walkinAt] = [open, close, checkin, walkin].map(parseHhmm);
    if (openAt === null || closeAt === null || checkinAt === null || walkinAt === null) {
      this.scheduleError.set('時刻は HH:MM の形式で入力してください');
      return;
    }
    this.scheduleError.set('');
    this.ctx.run({ type: 'setSchedule', schedule: { openAt, closeAt, checkinAt, walkinAt } });
  }

  // ---- venue notice
  protected readonly draft = computed(() => this.s().noticeDraft);
  protected readonly draftPublished = computed(() =>
    this.s().notices.some((n) => n.rev === this.draft().rev),
  );
  protected readonly targets = computed(() => this.tags(noticeTargets(this.s())));
  protected readonly notices = computed(() => [...this.s().notices].reverse());

  protected saveDraft(venue: string, message: string): void {
    this.ctx.run({ type: 'saveNoticeDraft', venue, message });
  }

  protected publishNotice(): void {
    // The revision this panel is showing, which may be older than the stored draft.
    this.ctx.run({ type: 'publishNotice', draftRev: this.draft().rev });
  }

  // ---- online only
  protected readonly onlineOnly = computed(() => this.s().onlineOnly);
  protected readonly onlineBlock = computed(() => onlineOnlyBlock(this.s()));
  /** The impact the staff member has actually been shown; confirmation is bound to it. */
  protected readonly impact = signal<{
    impact: OnlineOnlyImpact;
    shownAt: string;
    changed: boolean;
  } | null>(null);
  protected readonly impactGroups = computed(() => {
    const i = this.impact()?.impact;
    if (!i) return [];
    return [
      { label: '現地確定者', list: this.tags(i.confirmed) },
      { label: '待ち・抽選応募', list: this.tags(i.waiting) },
      { label: '回答待ち(繰り上げ案内)', list: this.tags(i.awaiting) },
      { label: '招待(未回答)', list: this.tags(i.invites) },
      { label: 'ハンズオン', list: this.tags(i.handson) },
      { label: '通知対象', list: i.notifyPersonIds.map((id) => personTag(this.s(), id)) },
    ];
  });

  protected previewImpact(): void {
    const s = this.s();
    this.impact.set({ impact: onlineOnlyImpact(s), shownAt: hhmm(s.now), changed: false });
  }

  protected confirmOnlineOnly(reason: string): void {
    const shown = this.impact();
    if (!shown) return;
    const r = this.ctx.run({ type: 'confirmOnlineOnly', expectedKeys: shown.impact.keys, reason });
    if (r.ok) {
      this.impact.set(null);
    } else if (r.code === 'stale-preview') {
      // Show the new targets from the live state; the staff member must press confirm
      // again, now for this list.
      const live = this.ctx.live();
      this.impact.set({ impact: onlineOnlyImpact(live), shownAt: hhmm(live.now), changed: true });
    }
  }

  private tags(entries: Entry[]): string[] {
    const s = this.s();
    return entries.map(
      (e) => `${personTag(s, e.personId)}(${SLOT_LABEL[e.slot]}・${statusLabel(e)})`,
    );
  }
}
