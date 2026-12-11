import { Component, computed, inject, signal } from '@angular/core';
import {
  acceptOffer,
  cancelEntry,
  declineOffer,
  joinBody,
  joinHandson,
  requeue,
  slotSummary,
  switchRoute,
} from './domain/engine';
import { fmt } from './domain/time';
import { Entry, Notification, Outcome, SlotId, SLOT_LABEL, State } from './domain/types';
import { Store } from './store';

export const STATUS_LABEL: Record<Entry['status'], string> = {
  confirmed: '確定',
  offered: '案内中（取り置き）',
  waiting: '待ち',
  lottery: '抽選応募中',
  cancelled: 'キャンセル',
  expired: '期限切れ・辞退',
  ended: '募集締切で終了',
  absent: '欠席扱い',
};

/**
 * 参加者画面。本人の申込・通知だけを表示し、操作は engine の関数を Store 経由で実行する。
 * 「表示時点」(shown) より後に状態が変わっていた場合、拒否理由と変更一覧を表示する。
 */
@Component({
  selector: 'app-participant-view',
  template: `
    <section class="panel">
      <header>
        <h2>参加者画面</h2>
        <code class="trace">participant-view.ts → engine.ts（joinBody / switchRoute / cancelEntry / acceptOffer / joinHandson）</code>
      </header>

      <label class="field">
        操作する参加者
        <select (change)="pick($event)">
          @for (p of participants(); track p.id) {
            <option [value]="p.id" [selected]="p.id === personId()">{{ p.id }}：{{ p.name }}</option>
          }
        </select>
      </label>
      <p class="muted">
        表示時点 v{{ shown() }} / 最新 v{{ store.state().version }}
        <button class="link" (click)="refresh()">表示を最新にする</button>
      </p>

      <h3>募集状況（全員共通）</h3>
      <table class="compact">
        <thead><tr><th>枠</th><th>定員</th><th>確定</th><th>案内中</th><th>待ち</th><th>空席</th></tr></thead>
        <tbody>
          @for (row of summary(); track row.slot) {
            <tr>
              <td>{{ row.label }}</td>
              <td>{{ row.capacity }}</td>
              <td>{{ row.confirmed }}</td>
              <td>{{ row.offered }}</td>
              <td>{{ row.waiting }}</td>
              <td>{{ row.suspended ? '中止' : row.free }}</td>
            </tr>
          }
        </tbody>
      </table>

      <h3>あなたの申込 <code class="trace">engine.ts: cancelEntry / requeue / switchRoute</code></h3>
      @for (e of mine(); track e.id) {
        <div class="row">
          <div>
            <strong>{{ e.id }}</strong> {{ slotLabel(e.slot) }}
            <span class="badge" [attr.data-status]="e.status">{{ statusLabel(e.status) }}</span>
            @if (e.status === 'offered' && e.offerDeadline !== undefined) {
              <span class="muted">回答期限 {{ time(e.offerDeadline) }}</span>
            }
            @if (e.checkedInAt !== undefined) {
              <span class="badge ok">受付済み</span>
            }
          </div>
          <div class="actions">
            @if (e.status === 'offered') {
              <button class="primary" (click)="acceptCurrent(e)">承諾</button>
              <button (click)="declineCurrent(e)">辞退</button>
            }
            @if (e.status === 'expired') {
              <button (click)="requeueEntry(e)">最後尾で並び直す</button>
            }
            @if (e.status === 'confirmed' && e.slot === 'online') {
              <button (click)="switchTo('onsite')">現地に切り替え</button>
            }
            @if (e.status === 'confirmed' && e.slot === 'onsite') {
              <button (click)="switchTo('online')">オンラインに切り替え</button>
            }
            @if (isLiveEntry(e)) {
              <button class="danger" (click)="cancel(e)">キャンセル</button>
            }
          </div>
        </div>
      } @empty {
        <p class="muted">申込はありません</p>
      }

      <h3>申込する <code class="trace">engine.ts: joinBody / joinHandson</code></h3>
      <div class="actions">
        @if (canJoinBody()) {
          <button (click)="join('onsite')">{{ onsiteLabel() }}</button>
          <button (click)="join('online')">オンラインに申込</button>
        } @else {
          <span class="muted">現地・オンラインは有効な申込が1つだけ持てます</span>
        }
      </div>
      @if (handsonOpen().length) {
        <div class="actions">
          @for (h of handsonOpen(); track h) {
            <button (click)="joinHands(h)">{{ slotLabel(h) }}に申込</button>
          }
        </div>
      } @else if (!onsiteConfirmed()) {
        <p class="muted">ハンズオンは現地の確定者だけが申し込めます</p>
      }

      <h3>通知 <code class="trace">engine.ts: notify / closeOfferNotices</code></h3>
      @for (n of notices(); track n.id) {
        <div class="notice" [class.unread]="!n.read">
          <div>{{ time(n.at) }}　{{ n.text }}</div>
          <div class="tags">
            <span>{{ n.read ? '既読' : '未読' }}</span>
            <span>{{ n.answered ? '回答済み' : '未回答' }}</span>
            @if (n.closed) { <span>案内終了</span> }
          </div>
          <div class="actions">
            @if (!n.read) {
              <button class="link" (click)="store.markRead(n.id)">既読にする</button>
            }
            @if (n.kind === 'offer' && !n.answered && n.entryId && n.offerId) {
              <button class="primary" (click)="acceptNotice(n)">承諾（{{ n.offerId }}）</button>
              <button (click)="declineNotice(n)">辞退（{{ n.offerId }}）</button>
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
  readonly store = inject(Store);
  readonly personId = signal('A');
  readonly shown = signal(this.store.state().version);

  readonly participants = computed(() => this.store.state().persons.filter((p) => p.role === 'participant'));
  readonly summary = computed(() => {
    const d = this.store.state();
    return (['onsite', 'online', 'hx', 'hy'] as SlotId[]).map((slot) => ({
      slot,
      label: SLOT_LABEL[slot],
      ...slotSummary(d, slot),
    }));
  });
  readonly mine = computed(() => this.store.state().entries.filter((e) => e.personId === this.personId()));
  readonly notices = computed<Notification[]>(() =>
    this.store.state().notifications.filter((n) => n.personId === this.personId()).slice().reverse(),
  );
  readonly hasActiveBody = computed(() =>
    this.mine().some((e) => (e.slot === 'onsite' || e.slot === 'online') && ['confirmed', 'offered', 'waiting', 'lottery'].includes(e.status)),
  );
  readonly canJoinBody = computed(() => !this.hasActiveBody());
  readonly onsiteConfirmed = computed(() => this.mine().some((e) => e.slot === 'onsite' && e.status === 'confirmed'));
  readonly onsiteLabel = computed(() => {
    const s = this.store.state();
    return s.settings.onsiteMode === 'lottery' && !s.settings.lotteryPublished ? '現地に抽選応募' : '現地に申込';
  });
  readonly handsonOpen = computed<Array<'hx' | 'hy'>>(() => {
    const d = this.store.state();
    if (!this.onsiteConfirmed() || d.clock >= d.settings.closeAt) return [];
    const hs = this.mine().filter((e) => e.slot === 'hx' || e.slot === 'hy');
    if (hs.some((e) => e.status === 'confirmed')) return [];
    return (['hx', 'hy'] as const).filter(
      (slot) => !d.slots[slot].suspended && !hs.some((e) => e.slot === slot && ['offered', 'waiting', 'confirmed'].includes(e.status)),
    );
  });

  readonly personName = computed(() => this.store.state().persons.find((p) => p.id === this.personId())?.name ?? '');

  slotLabel(slot: SlotId): string {
    return SLOT_LABEL[slot];
  }
  statusLabel(s: Entry['status']): string {
    return STATUS_LABEL[s];
  }
  time(t: number): string {
    return fmt(t);
  }
  isLiveEntry(e: Entry): boolean {
    return ['confirmed', 'offered', 'waiting', 'lottery'].includes(e.status) && e.checkedInAt === undefined;
  }

  pick(ev: Event): void {
    this.personId.set((ev.target as HTMLSelectElement).value);
    this.refresh();
  }

  refresh(): void {
    this.shown.set(this.store.state().version);
  }

  private act(fn: (s: State) => Outcome): void {
    const o = this.store.run(fn, this.shown());
    if (o.ok) this.shown.set(this.store.state().version);
  }

  join(slot: 'onsite' | 'online'): void {
    this.act((s) => joinBody(s, this.personId(), slot));
  }

  joinHands(slot: 'hx' | 'hy'): void {
    this.act((s) => joinHandson(s, this.personId(), slot));
  }

  cancel(e: Entry): void {
    this.act((s) => cancelEntry(s, e.id, this.personName()));
  }

  switchTo(to: 'onsite' | 'online'): void {
    this.act((s) => switchRoute(s, this.personId(), to));
  }

  requeueEntry(e: Entry): void {
    this.act((s) => requeue(s, e.id));
  }

  acceptCurrent(e: Entry): void {
    if (e.offerId) this.act((s) => acceptOffer(s, e.id, e.offerId!));
  }

  declineCurrent(e: Entry): void {
    if (e.offerId) this.act((s) => declineOffer(s, e.id, e.offerId!));
  }

  /** 通知に書かれた案内IDで承諾する。古い通知なら engine が拒否する */
  acceptNotice(n: Notification): void {
    if (n.entryId && n.offerId) this.act((s) => acceptOffer(s, n.entryId!, n.offerId!));
  }

  declineNotice(n: Notification): void {
    if (n.entryId && n.offerId) this.act((s) => declineOffer(s, n.entryId!, n.offerId!));
  }
}
