import { Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { AppStore } from '../state/app-store';
import { fmtTime, personName } from '../core/models';
import { phases, venueNoticePreviewOf } from '../core/engine';

/**
 * 運営・開催変更タブ。
 * 会場変更のお知らせ: saveVenueDraft / previewVenueNotice / publishVenueNotice
 * 現地→オンラインのみ: previewOnlineOnly / commitOnlineOnly
 */
@Component({
  selector: 'app-venue',
  imports: [FormsModule],
  template: `
    @if (!store.isStaff()) {
      <div class="banner"><span class="label">運営スタッフに切り替えて操作してください。</span> 現在: {{ store.actor()?.name }}</div>
    }

    <div class="grid2">
      <div class="card">
        <h2>会場変更のお知らせ <span class="coderef">engine.ts › saveVenueDraft / previewVenueNotice / publishVenueNotice</span></h2>
        <div class="stack">
          <input type="text" [(ngModel)]="draftTitle" placeholder="タイトル" />
          <textarea rows="4" [(ngModel)]="draftBody" placeholder="参加者に見える本文"></textarea>
          <div class="row">
            <button class="btn" (click)="store.saveVenueDraft(draftTitle(), draftBody())" [disabled]="!store.isStaff()" title="engine.ts › saveVenueDraft">下書き保存</button>
            <button class="btn" (click)="store.previewVenueNotice()" [disabled]="!store.isStaff()" title="engine.ts › previewVenueNotice">プレビュー(対象を確認)</button>
            <button class="btn primary" (click)="store.publishVenueNotice()" [disabled]="!store.isStaff() || !s().venueNoticePreview" title="engine.ts › publishVenueNotice">公開して通知</button>
          </div>
        </div>

        @if (preview(); as pv) {
          <hr class="soft" />
          <p class="small"><b>プレビュー(参加者に見える内容)</b> 版{{ pv.revision }}</p>
          <div class="small" style="border:1px dashed var(--line);border-radius:6px;padding:8px">
            <b>{{ s().venueDraft.title }}</b><br />{{ s().venueDraft.body }}
          </div>
          <p class="small">通知対象({{ pv.targetIds.length }}名):
            @for (id of pv.targetIds; track id) { <span class="badge">{{ name(id) }}</span> }
          </p>
          <p class="hint mono">fingerprint={{ pv.fingerprint }} — プレビュー後に申込状況が変わると公開は拒否され、再プレビューが必要です。</p>
        }

        @if (s().venuePublication; as pub) {
          <hr class="soft" />
          <p class="small"><span class="badge ok">公開済み</span> 版{{ pub.revision }} / {{ fmt(pub.publishedAt) }} / 対象{{ pub.targetIds.length }}名へ通知済み</p>
        }
      </div>

      <div class="card">
        <h2>現地開催の取りやめ(オンラインのみへ) <span class="coderef">engine.ts › previewOnlineOnly / commitOnlineOnly</span></h2>
        <p class="hint">受付開始({{ fmt(s().settings.receptionStart) }})前のみ実行できます。現在: {{ ph().receptionOpen ? '受付開始済み(不可)' : '実行可能' }}</p>

        @if (s().onlineOnlyCommit; as commit) {
          <p><span class="badge bad">確定済み</span> {{ fmt(commit.at) }} — 理由: {{ commit.reason }}</p>
          <p class="small">対象{{ commit.affectedIds.length }}名の現地申込・ハンズオン・案内を終了し、履歴に理由を残しました。既存のオンライン確定者と待ち順は維持されています。</p>
        } @else {
          <div class="row">
            <button class="btn" (click)="store.previewOnlineOnly()" [disabled]="!store.isStaff() || ph().receptionOpen" title="engine.ts › previewOnlineOnly">影響をプレビュー</button>
            <input type="text" style="flex:1" [(ngModel)]="switchReason" placeholder="理由(例: 会場が使えなくなったため)" />
            <button class="btn danger" (click)="store.commitOnlineOnly(switchReason())" [disabled]="!store.isStaff() || !s().onlineOnlyPreview" title="engine.ts › commitOnlineOnly">確定(通知まで実施)</button>
          </div>

          @if (s().onlineOnlyPreview; as pv) {
            <hr class="soft" />
            <p class="small"><b>影響プレビュー</b>({{ fmt(pv.createdAt) }}時点)</p>
            <table>
              <thead><tr><th>区分</th><th>対象</th></tr></thead>
              <tbody>
                <tr><td>現地確定</td><td>@if (pv.summary.confirmedIds.length === 0) { <span class="muted">なし</span> } @for (id of pv.summary.confirmedIds; track id) { <span class="badge">{{ name(id) }}</span> }</td></tr>
                <tr><td>待ち</td><td>@if (pv.summary.waitingIds.length === 0) { <span class="muted">なし</span> } @for (id of pv.summary.waitingIds; track id) { <span class="badge">{{ name(id) }}</span> }</td></tr>
                <tr><td>回答待ち(案内)</td><td>@if (pv.summary.holdIds.length === 0) { <span class="muted">なし</span> } @for (id of pv.summary.holdIds; track id) { <span class="badge">{{ name(id) }}</span> }</td></tr>
                <tr><td>招待</td><td>@if (pv.summary.invitationIds.length === 0) { <span class="muted">なし</span> } @for (id of pv.summary.invitationIds; track id) { <span class="badge">{{ name(id) }}</span> }</td></tr>
                <tr><td>ハンズオン</td><td>@if (pv.summary.handsonIds.length === 0) { <span class="muted">なし</span> } @for (id of pv.summary.handsonIds; track id) { <span class="badge">{{ name(id) }}</span> }</td></tr>
                <tr><td>抽選応募</td><td>@if (pv.summary.lotteryEntryIds.length === 0) { <span class="muted">なし</span> } @for (id of pv.summary.lotteryEntryIds; track id) { <span class="badge">{{ name(id) }}</span> }</td></tr>
                <tr><td><b>通知対象 合計</b></td><td><b>{{ pv.summary.targetIds.length }}名</b></td></tr>
              </tbody>
            </table>
            <p class="hint mono">fingerprint={{ pv.fingerprint }} — 確定時に対象が入れ替わっていたら拒否されます(人数が同じでも再確認が必要)。</p>
          }
        }
      </div>
    </div>
  `,
})
export class VenueView {
  readonly store = inject(AppStore);
  readonly draftTitle = signal(this.store.state().venueDraft.title);
  readonly draftBody = signal(this.store.state().venueDraft.body);
  readonly switchReason = signal('会場の使用が不可能になったため');

  readonly s = computed(() => this.store.state());
  readonly ph = computed(() => phases(this.s()));
  readonly preview = computed(() => venueNoticePreviewOf(this.s()));

  name(id: string): string {
    return personName(this.s(), id);
  }

  fmt(min: number): string {
    return fmtTime(min);
  }
}
