import { Component, computed, inject, input, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { AppStore } from '../state/app-store';
import { AppState, fmtTime, personName } from '../core/models';
import { absenceEligibility, offerViewsOf } from '../core/engine';

type StaleAction = 'offer' | 'venue-notice' | 'online-only' | 'absence';

const ACTION_LABELS: Record<StaleAction, string> = {
  offer: '案内を承諾する(参加者)',
  'venue-notice': '会場変更のお知らせを公開する(運営)',
  'online-only': '現地→オンラインのみへ確定する(運営)',
  absence: '欠席扱いにする(運営・当日)',
};

interface Armed {
  action: StaleAction;
  actorId: string;
  version: number;
  clock: number;
  token: string | null;
  personId: string | null;
  fingerprint: string | null;
  reason: string;
}

/**
 * 古い画面(別タブ・2つの操作パネル)からの操作を再現するパネル。
 * 「準備」でその時点の文脈(トークン/フィンガープリント/対象者)を確保し、
 * 「確定」の時点でエンジンが最新状態と突き合わせて拒否する。
 * 何が変わって拒否されたかは、準備以降の履歴で表示する。
 */
@Component({
  selector: 'app-stale-panel',
  imports: [FormsModule],
  template: `
    <div class="card">
      <h2>パネル{{ index() }} <span class="coderef">engine.ts › respondToOffer / publishVenueNotice / commitOnlineOnly / markAbsent</span></h2>
      <div class="stack">
        <div class="row">
          <select [(ngModel)]="action">
            @for (k of actionKeys; track k) { <option [value]="k">{{ ACTION_LABELS[k] }}</option> }
          </select>
          <select [(ngModel)]="actorId">
            @for (p of people(); track p.id) { <option [value]="p.id">{{ p.name }}</option> }
          </select>
        </div>
        @if (action() === 'absence' || action() === 'online-only') {
          <input type="text" [(ngModel)]="reason" placeholder="理由" />
        }
        <div class="row">
          <button class="btn" (click)="arm()" title="その時点の文脈(トークン・fingerprint・対象者)を確保">① 準備(古い画面を作る)</button>
          <button class="btn primary" [disabled]="!armed()" (click)="commit()" title="確定時点で最新状態と突き合わせ">② 確定(最新状態で判定)</button>
        </div>
      </div>

      @if (armed(); as a) {
        <p class="small" style="margin-top:8px">
          準備ずみ: {{ labelOf(a.action) }} / {{ name(a.actorId) }} / 状態バージョン v{{ a.version }} / 時刻 {{ fmt(a.clock) }}
          @if (a.token) { / 案内トークン <span class="mono">{{ a.token }}</span> }
          @if (a.personId) { / 対象 {{ name(a.personId) }} }
        </p>
      }

      @if (result(); as r) {
        <div [style.border]="'1px solid ' + (r.ok ? 'var(--ok)' : 'var(--bad)')" [style.border-radius]="'8px'" [style.padding]="'8px'" [style.margin-top]="'8px'">
          <b>{{ r.ok ? '✔ 受け付けられました' : '✘ 拒否されました' }}</b>
          <div class="small">{{ r.message }}</div>
        </div>
      }

      @if (armed() && changes().length > 0) {
        <div class="history-chain" style="margin-top:8px">
          <b class="small">準備後に変わったこと(履歴 {{ changes().length }}件):</b>
          <ul class="effects-list">
            @for (c of changes(); track c.id) { <li>{{ fmt(c.at) }} {{ c.title }}</li> }
          </ul>
        </div>
      }
    </div>
  `,
})
export class StalePanel {
  readonly store = inject(AppStore);
  readonly index = input.required<number>();

  readonly actionKeys: StaleAction[] = ['offer', 'venue-notice', 'online-only', 'absence'];
  readonly ACTION_LABELS = ACTION_LABELS;

  readonly action = signal<StaleAction>('offer');
  readonly actorId = signal('C');
  readonly reason = signal('来場確認が取れないため');
  readonly armed = signal<Armed | null>(null);
  readonly result = signal<{ ok: boolean; message: string } | null>(null);

  readonly people = computed(() => this.store.state().people);
  readonly changes = computed(() => {
    const a = this.armed();
    if (!a) return [];
    return this.store
      .state()
      .history.filter((h) => h.version >= a.version)
      .slice(-6);
  });

  labelOf(a: StaleAction): string {
    return ACTION_LABELS[a];
  }

  name(id: string): string {
    return personName(this.store.state(), id);
  }

  fmt(min: number): string {
    return fmtTime(min);
  }

  arm() {
    const s = this.store.state();
    const action = this.action();
    const actorId = this.action() === 'offer' ? this.actorId() : this.staffId(s);
    if (action === 'offer') {
      const offer = offerViewsOf(s, actorId).find((o) => o.valid);
      if (!offer) {
        this.result.set({ ok: false, message: '回答可能な案内がありません。90秒デモ(Aキャンセル→C/Dへの案内)を進めるか、時刻を進めてください' });
        return;
      }
      this.armed.set({ action, actorId, version: s.version, clock: s.clock, token: offer.token, personId: null, fingerprint: null, reason: '' });
    } else if (action === 'absence') {
      const target = s.applications.find(
        (a2) => a2.status === 'confirmed' && a2.slotId === 'onsite-general' && absenceEligibility(s, a2.personId).ok,
      );
      if (!target) {
        this.result.set({ ok: false, message: '欠席扱いにできる人がいません(受付開始後・当日枠の開放可能時刻以降に試してください)' });
        return;
      }
      this.armed.set({ action, actorId, version: s.version, clock: s.clock, token: null, personId: target.personId, fingerprint: null, reason: this.reason() });
    } else if (action === 'venue-notice') {
      if (!this.store.previewVenueNotice()) {
        this.result.set({ ok: false, message: 'プレビューを作成できませんでした' });
        return;
      }
      const pv = this.store.state().venueNoticePreview;
      this.armed.set({ action, actorId, version: this.store.state().version, clock: s.clock, token: null, personId: null, fingerprint: pv?.fingerprint ?? null, reason: '' });
    } else {
      if (!this.store.previewOnlineOnly()) {
        this.result.set({ ok: false, message: '影響プレビューを作成できませんでした(受付開始後や確定済みの場合は実行できません)' });
        return;
      }
      const pv = this.store.state().onlineOnlyPreview;
      this.armed.set({ action, actorId, version: this.store.state().version, clock: s.clock, token: null, personId: null, fingerprint: pv?.fingerprint ?? null, reason: this.reason() });
    }
    this.result.set(null);
  }

  commit() {
    const a = this.armed();
    if (!a) return;
    // ここでだけ actorId を切り替えて確定する(準備時の文脈は a に保持)
    const prevActor = this.store.actorId();
    this.store.setActor(a.actorId);
    let ok = false;
    if (a.action === 'offer') {
      ok = this.store.respond(a.token!, true);
    } else if (a.action === 'venue-notice') {
      ok = this.store.publishVenueNotice(a.fingerprint ?? undefined);
    } else if (a.action === 'online-only') {
      ok = this.store.commitOnlineOnly(a.reason, a.fingerprint ?? undefined);
    } else {
      ok = this.store.markAbsent(a.personId!, a.reason);
    }
    this.store.setActor(prevActor);
    const last = this.store.lastResult();
    this.result.set({ ok, message: last ? `${last.message}${ok ? '' : ''}` : (ok ? '受け付けました' : '拒否されました') });
    if (ok) {
      this.armed.set(null);
    }
  }

  private staffId(s: AppState): string {
    return s.people.find((p) => p.kind === 'staff')?.id ?? 'staff-1';
  }
}

@Component({
  selector: 'app-stale-demo',
  imports: [StalePanel],
  template: `
    <div class="banner">
      <span class="label">古い画面からの操作を再現します。</span>
      パネル①で「準備」→ パネル②(または別タブ)で状態を変える → パネル①で「確定」すると、
      確定時点の最新状態と突き合わせて拒否し、準備後に何が変わったかを表示します。
      このページを2つのタブで開けば、localStorage同期(storage.ts › onExternalChange)経由の別タブ競合も再現できます。
    </div>
    <div class="grid2">
      <app-stale-panel [index]="1" />
      <app-stale-panel [index]="2" />
    </div>
    <div class="card">
      <h3>試し方の例(受付デモプリセット)</h3>
      <ol class="small" style="margin:4px 0 0;padding-left:18px">
        <li>パネル①: 「欠席扱いにする」を準備(対象は未受付の現地確定者)</li>
        <li>パネル②: 同じ人を「運営・当日受付」タブでチェックイン</li>
        <li>パネル①: 確定 → 「受付済みのため欠席にできません」で拒否され、準備後の履歴が表示される</li>
      </ol>
      <h3 style="margin-top:8px">抽選・開催変更の例</h3>
      <ol class="small" style="margin:4px 0 0;padding-left:18px">
        <li>パネル①: 「現地→オンラインのみへ確定」を準備 → パネル②で誰かをキャンセル → 確定 → 対象が変わったため拒否</li>
        <li>パネル①: 「会場変更のお知らせを公開」を準備 → パネル②で誰かをキャンセル → 確定 → 再プレビューを求められる</li>
      </ol>
    </div>
  `,
})
export class StaleDemoView {}
