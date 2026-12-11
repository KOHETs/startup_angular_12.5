import { Component, computed, inject } from '@angular/core';
import { AppStore } from '../state/app-store';
import { HANDSON_SLOT_IDS, SLOT_DEFS, BodySlotId, HandsonSlotId, fmtTime } from '../core/models';
import {
  activeBodyApp,
  hasActiveBodyApplication,
  offerViewsOf,
  phases,
  slotStats,
  statusJa,
  waitlistOf,
} from '../core/engine';

/**
 * 参加者ビュー: 自分の申込・ハンズオン・案内(承諾/辞退)・アプリ内通知。
 * 申込: engine.ts › applyToSlot / キャンセル: cancelApplication / 変更: changeParticipation /
 * 案内回答: respondToOffer / ハンズオン: applyHandsOn・cancelHandsOn
 */
@Component({
  selector: 'app-participant',
  template: `
    <div class="grid2">
      <div>
        <div class="card">
          <h2>マイ申込 <span class="coderef">engine.ts › activeBodyApp</span></h2>
          @if (myApp(); as app) {
            <dl class="kv">
              <dt>枠</dt><dd>{{ slotName(app.slotId) }}</dd>
              <dt>状態</dt><dd><span class="badge" [class.ok]="app.status === 'confirmed'" [class.warn]="app.status === 'hold'">{{ statusLabel(app.status) }}</span>
                @if (app.status === 'waiting') { (待ち {{ waitPosition(app.slotId) }}番目) }
                @if (app.status === 'hold' && app.holdDeadline != null) { (回答期限 {{ fmt(app.holdDeadline) }}) }
              </dd>
              <dt>申込経路</dt><dd>{{ sourceLabel(app.source) }}</dd>
              @if (app.cancelledAt != null) { <dt>取消理由</dt><dd>{{ app.cancelReason }}</dd> }
            </dl>
            @if (checkedIn()) { <p class="small"><span class="badge ok">受付済み</span> {{ fmt(checkedIn()!) }} 受付ずみ。受付済みの本人キャンセルはできません。</p> }
            @if (absent()) { <p class="small"><span class="badge bad">欠席扱い</span> 運営に連絡してください。</p> }
            <div class="row" style="margin-top:8px">
              <button class="btn danger" (click)="store.cancelMyApplication()" [disabled]="checkedIn() != null"
                      title="engine.ts › cancelApplication (受付済みは不可)">この申込をキャンセル</button>
              @if (app.status === 'confirmed') {
                @for (to of changeTargets(); track to) {
                  <button class="btn" (click)="store.changeParticipation(to)" [disabled]="!canChange()"
                          [title]="'engine.ts › changeParticipation → ' + slotName(to)">
                    {{ slotName(to) }}へ変更
                  </button>
                }
              }
            </div>
            <p class="hint">変更は募集中・変更先に空きがあり待ちを追い越さない場合のみ。失敗時は元の枠を維持します。</p>
          } @else if (lotteryEntry()) {
            <p><span class="badge info">抽選応募中</span> 現地一般枠の抽選結果公開をお待ちください。</p>
            <button class="btn danger" (click)="store.cancelMyApplication()" title="engine.ts › cancelApplication">応募を取り消す</button>
          } @else {
            <p class="muted">有効な申込はありません。</p>
            <div class="row">
              <button class="btn primary" (click)="store.apply('onsite-general')" [disabled]="!canApply()"
                      title="engine.ts › applyToSlot">現地一般枠に申込</button>
              <button class="btn primary" (click)="store.apply('online')" [disabled]="!canApply()"
                      title="engine.ts › applyToSlot">オンライン枠に申込</button>
            </div>
            <p class="hint">オンラインは先着固定。現地一般枠は運営が選んだ方式(先着/抽選)に従います。</p>
          }
        </div>

        <div class="card">
          <h2>案内・招待への回答 <span class="coderef">engine.ts › respondToOffer</span></h2>
          @if (offers().length === 0) {
            <p class="muted">回答待ちの案内はありません。</p>
          }
          @for (o of offers(); track o.notifId) {
            <div class="stack" style="border:1px solid var(--line);border-radius:8px;padding:8px">
              <div class="row">
                <span class="badge" [class.warn]="o.kindLabel === '招待'">{{ o.kindLabel }}</span>
                <b>{{ o.slotLabel }}</b>
                @if (o.deadline != null) { <span class="small">期限 {{ fmt(o.deadline!) }}</span> }
                @if (o.valid) { <span class="badge ok">回答可能</span> } @else { <span class="badge bad">無効</span> }
              </div>
              <div class="small">{{ o.message }}</div>
              @if (!o.valid) { <div class="small" style="color:var(--bad)">理由: {{ o.invalidReason }} — 古い通知からは承諾できません</div> }
              <div class="row">
                <button class="btn primary small" [disabled]="!o.valid" (click)="store.respond(o.token, true)" title="engine.ts › respondToOffer(accept)">承諾</button>
                <button class="btn small" [disabled]="!o.valid" (click)="store.respond(o.token, false)" title="engine.ts › respondToOffer(decline)">辞退</button>
              </div>
            </div>
          }
        </div>
      </div>

      <div>
        <div class="card">
          <h2>ハンズオン(現地確定者のみ) <span class="coderef">engine.ts › applyHandsOn</span></h2>
          @if (!isOnsiteConfirmed()) {
            <p class="muted">現地確定の方だけが申し込めます。</p>
          }
          <table>
            <thead><tr><th>枠</th><th>状態</th><th>操作</th></tr></thead>
            <tbody>
              @for (id of handsonIds; track id) {
                <tr>
                  <td>{{ slotName(id) }} @if (cancelledHandson(id)) { <span class="badge bad">中止</span> }</td>
                  <td>
                    @if (myHandsonStatus(id); as st) { {{ st }} }
                    @else { <span class="muted small">未申込</span> }
                  </td>
                  <td>
                    @if (myHandsonStatus(id); as st) {
                      <button class="btn small" (click)="store.cancelHandsOn(id)" title="engine.ts › cancelHandsOn">キャンセル</button>
                    } @else {
                      <button class="btn small" [disabled]="!isOnsiteConfirmed() || cancelledHandson(id)" (click)="store.applyHandsOn(id)"
                              title="engine.ts › applyHandsOn">申込</button>
                    }
                  </td>
                </tr>
              }
            </tbody>
          </table>
          <p class="hint">X・Yの両方で待ち・案内を持てますが、確定できるのは片方です(片方確定でもう片方を解放し、次の人へ案内)。</p>
        </div>

        @if (venueNotice(); as notice) {
          <div class="card">
            <h2>運営からのお知らせ</h2>
            <b>{{ notice.title }}</b>
            <p class="small">{{ notice.body }}</p>
            <p class="hint">{{ fmt(notice.publishedAt) }} 公開(版{{ notice.revision }})</p>
          </div>
        }

        <div class="card">
          <h2>アプリ内通知 <span class="coderef">store.ts › markNotificationRead / engine.ts › notify</span></h2>
          <p class="hint">既読と回答済みは別に扱います。</p>
          <table>
            <thead><tr><th>種別</th><th>内容</th><th>時刻</th><th>状態</th><th></th></tr></thead>
            <tbody>
              @for (n of myNotifications(); track n.id) {
                <tr>
                  <td><span class="badge">{{ typeLabel(n.type) }}</span></td>
                  <td class="small">{{ n.message }}</td>
                  <td class="small num">{{ fmt(n.at) }}</td>
                  <td class="small">
                    @if (n.readAt != null) { <span class="badge">既読</span> } @else { <span class="badge warn">未読</span> }
                    @if (n.answeredAt != null) { <span class="badge ok">回答済み</span> }
                    @if (n.token != null && n.answeredAt == null) { <span class="badge info">↑案内パネルで回答</span> }
                  </td>
                  <td>
                    @if (n.readAt == null) {
                      <button class="btn small" (click)="store.markNotificationRead(n.id)">既読</button>
                    }
                  </td>
                </tr>
              }
            </tbody>
          </table>
        </div>
      </div>
    </div>
  `,
})
export class ParticipantView {
  readonly store = inject(AppStore);
  readonly handsonIds = HANDSON_SLOT_IDS;
  readonly statusLabel = statusJa;

  readonly myApp = computed(() => activeBodyApp(this.store.state(), this.store.actorId()) ?? null);
  readonly lotteryEntry = computed(() => this.store.state().lotteryEntries.some((e) => e.personId === this.store.actorId()));
  readonly offers = computed(() => offerViewsOf(this.store.state(), this.store.actorId()));
  readonly venueNotice = computed(() => this.store.state().venuePublication);
  readonly checkedIn = computed(() => {
    const r = this.store.state().reception[this.store.actorId()];
    return r?.checkedInAt != null && (r.revokedAt == null || r.revokedAt < r.checkedInAt) ? r.checkedInAt : null;
  });
  readonly absent = computed(() => this.store.state().reception[this.store.actorId()]?.absentAt != null);

  readonly canApply = computed(() => {
    const s = this.store.state();
    return !hasActiveBodyApplication(s, this.store.actorId()) && phases(s).recruiting;
  });

  readonly canChange = computed(() => phases(this.store.state()).recruiting && this.myApp()?.status === 'confirmed');
  readonly changeTargets = computed<BodySlotId[]>(() => {
    const app = this.myApp();
    if (!app || app.status !== 'confirmed') return [];
    return app.slotId === 'onsite-general' ? ['online'] : ['onsite-general'];
  });

  readonly isOnsiteConfirmed = computed(() => {
    const app = this.myApp();
    return app?.status === 'confirmed' && SLOT_DEFS[app.slotId].kind === 'onsite';
  });

  readonly myNotifications = computed(() =>
    this.store
      .state()
      .notifications.filter((n) => n.personId === this.store.actorId())
      .slice()
      .sort((a, b) => b.at - a.at),
  );

  waitPosition(slotId: BodySlotId): number {
    const app = this.myApp();
    if (!app) return 0;
    return waitlistOf(this.store.state(), slotId).findIndex((a) => a.id === app.id) + 1;
  }

  myHandsonStatus(id: HandsonSlotId): string | null {
    const h = this.store.state().handson.find((a) => a.personId === this.store.actorId() && a.slotId === id);
    return h && ['confirmed', 'waiting', 'hold'].includes(h.status) ? this.statusLabel(h.status) : null;
  }

  cancelledHandson(id: HandsonSlotId): boolean {
    return this.store.state().handsonCancelled[id];
  }

  slotName(id: string): string {
    return (SLOT_DEFS as Record<string, { name: string }>)[id]?.name ?? id;
  }

  fmt(min: number): string {
    return fmtTime(min);
  }

  typeLabel(t: string): string {
    const map: Record<string, string> = {
      confirmed: '確定', 'lottery-result': '抽選結果', invitation: '招待', promotion: '繰り上げ案内',
      expired: '期限切れ', 'venue-change': '会場変更', cancelled: 'キャンセル', 'hands-on': 'ハンズオン', info: '情報',
    };
    return map[t] ?? t;
  }

  sourceLabel(src: string): string {
    const map: Record<string, string> = { application: '通常申込', lottery: '抽選当選', invitation: '招待', 'day-slot': '当日受付枠' };
    return map[src] ?? src;
  }
}
