import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import {
  ACTIVE,
  Entry,
  EventState,
  Notice,
  STATUS_LABEL,
  acceptHold,
  applyHandson,
  applyMain,
  cancelEntry,
  declineHold,
  hhmm,
  markNoticeRead,
  switchMode,
} from '../domain';
import { PanelContext } from '../state/panel-context';

type ApplyTarget = 'general' | 'online' | 'X' | 'Y';

@Component({
  selector: 'app-participant-view',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @let s = ctx.state();
    @if (s.onsiteCancelled) {
      <div class="banner warn">現地開催は {{ hhmm(s.onsiteCancelled.at) }} に中止になりました（理由: {{ s.onsiteCancelled.reason }}）</div>
    }
    @if (s.announcement.published; as a) {
      <div class="banner">📢 お知らせ（{{ hhmm(a.at) }} 公開・第{{ a.revision }}版）: {{ a.text }}</div>
    }

    <section>
      <h3>自分の申込 <code class="src">src/app/ui/participant-view.ts</code></h3>
      @if (myEntries().length === 0) {
        <p class="muted">申込はありません</p>
      } @else {
        <table>
          <thead><tr><th>申込番号</th><th>枠</th><th>状態</th><th>操作</th></tr></thead>
          <tbody>
            @for (e of myEntries(); track e.id) {
              <tr [class.inactive]="!isActive(e)">
                <td>{{ e.id }}</td>
                <td>{{ s.slots[e.slot].label }}</td>
                <td>
                  {{ label(e) }}
                  @if (e.hold) { <span class="muted">（{{ hhmm(e.hold.expiresAt) }} まで）</span> }
                  @if (e.checkedInAt !== undefined) { <span class="tag ok">受付済 {{ hhmm(e.checkedInAt) }}</span> }
                  @if (e.lotteryRank) { <span class="muted">抽選順位 {{ e.lotteryRank }}</span> }
                </td>
                <td class="actions">
                  @if (e.hold) {
                    <button (click)="accept(e.id, e.hold.id)">承諾</button>
                    <button class="secondary" (click)="decline(e.id, e.hold.id)">辞退</button>
                  }
                  @if (isActive(e)) {
                    <button class="danger" (click)="cancel(e.id)">キャンセル</button>
                  }
                  @if (e.status === 'confirmed' && e.slot === 'general') {
                    <button class="secondary" (click)="switchTo('online')">オンラインへ変更</button>
                  }
                  @if (e.status === 'confirmed' && e.slot === 'online') {
                    <button class="secondary" (click)="switchTo('general')">現地へ変更</button>
                  }
                </td>
              </tr>
            }
          </tbody>
        </table>
      }
    </section>

    <section>
      <h3>申し込む <code class="src">registration.ts › applyMain / applyHandson</code></h3>
      <p class="muted small">ボタンの下は「いま押したらどうなるか」を同じ関数で試算した結果です。</p>
      <div class="apply-grid">
        @for (a of applyOptions(); track a.target) {
          <div class="apply-card">
            <button [disabled]="!a.ok" (click)="apply(a.target)">{{ a.label }}</button>
            <div class="small" [class.muted]="a.ok" [class.ng-text]="!a.ok">{{ a.hint }}</div>
          </div>
        }
      </div>
    </section>

    <section>
      <h3>通知（未読 {{ unread() }}） <code class="src">types.ts › Notice（read と answered は別）</code></h3>
      @for (n of myNotices(); track n.id) {
        <div class="notice" [class.unread]="!n.read">
          <div>
            <span class="time">{{ hhmm(n.at) }}</span>
            <strong>{{ n.title }}</strong>
            <span class="tag">{{ n.read ? '既読' : '未読' }}</span>
            @if (n.ref) { <span class="tag" [class.ok]="n.answered">{{ n.answered ? '回答済み' : '未回答' }}</span> }
          </div>
          <div class="small">{{ n.body }}</div>
          <div class="actions">
            @if (!n.read) { <button class="link" (click)="read(n)">既読にする</button> }
            @if (n.ref) {
              <button (click)="accept(n.ref.entryId, n.ref.holdId)">この通知から承諾</button>
              <button class="secondary" (click)="decline(n.ref.entryId, n.ref.holdId)">辞退</button>
              <span class="muted small">案内ID {{ n.ref.holdId }}</span>
            }
          </div>
        </div>
      } @empty {
        <p class="muted">通知はありません</p>
      }
    </section>
  `,
})
export class ParticipantView {
  protected readonly ctx = inject(PanelContext);
  protected readonly hhmm = hhmm;

  protected readonly myEntries = computed(() => {
    const id = this.ctx.actorId();
    return this.ctx
      .state()
      .entries.filter((e) => e.personId === id)
      .sort((a, b) => Number(this.isActive(b)) - Number(this.isActive(a)));
  });

  protected readonly myNotices = computed(() =>
    this.ctx
      .state()
      .notices.filter((n) => n.personId === this.ctx.actorId())
      .slice()
      .reverse(),
  );
  protected readonly unread = computed(() => this.myNotices().filter((n) => !n.read).length);

  /** Dry-runs each apply command on the current state to explain why a button is disabled. */
  protected readonly applyOptions = computed(() => {
    const s = this.ctx.state();
    const id = this.ctx.actorId();
    const opts: { target: ApplyTarget; label: string }[] = [
      { target: 'general', label: s.generalMode === 'lottery' && !s.lottery ? '現地一般枠（抽選に応募）' : '現地一般枠' },
      { target: 'online', label: 'オンライン枠' },
      { target: 'X', label: 'ハンズオンX' },
      { target: 'Y', label: 'ハンズオンY' },
    ];
    return opts.map((o) => {
      const r = this.command(o.target)(s, id).result;
      return { ...o, ok: r.ok, hint: r.ok ? `→ ${r.message}` : r.message };
    });
  });

  protected isActive(e: Entry): boolean {
    return ACTIVE.includes(e.status);
  }

  protected label(e: Entry): string {
    return e.status === 'cancelled' && e.note ? `${STATUS_LABEL[e.status]}（${e.note}）` : STATUS_LABEL[e.status];
  }

  private command(target: ApplyTarget) {
    return (s: EventState, id: string) =>
      target === 'X' || target === 'Y' ? applyHandson(s, id, target) : applyMain(s, id, target);
  }

  protected apply(target: ApplyTarget): void {
    this.ctx.run(this.command(target));
  }
  protected cancel(entryId: string): void {
    this.ctx.run((s, id) => cancelEntry(s, id, entryId));
  }
  protected accept(entryId: string, holdId: string): void {
    this.ctx.run((s, id) => acceptHold(s, id, entryId, holdId));
  }
  protected decline(entryId: string, holdId: string): void {
    this.ctx.run((s, id) => declineHold(s, id, entryId, holdId));
  }
  protected switchTo(target: 'general' | 'online'): void {
    this.ctx.run((s, id) => switchMode(s, id, target));
  }
  protected read(n: Notice): void {
    this.ctx.update((s, id) => markNoticeRead(s, id, n.id));
  }
}
