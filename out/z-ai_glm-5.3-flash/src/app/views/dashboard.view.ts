import { Component, computed, inject, input } from '@angular/core';
import { AppStore } from '../state/app-store';
import { DISPLAY_SLOT_ORDER } from '../core/fixtures';
import { SLOT_DEFS, SlotId, fmtTime } from '../core/models';
import { currentCapabilities, phaseLabel, phases, slotStats } from '../core/engine';

/**
 * ダッシュボード: 今のフェーズと「今できる操作」、枠ごとの残席を一覧する。
 * 残席の計算は engine.ts › slotStats (engine.ts:198 付近) をそのまま表示する。
 */
@Component({
  selector: 'app-dashboard',
  template: `
    <div class="banner">
      <div class="row">
        <span class="label">{{ phaseLabel() }}</span>
        <span class="badge info">デモ時刻 {{ clockText() }}</span>
      </div>
      <ul>
        @for (c of capabilities(); track c) { <li>{{ c }}</li> }
      </ul>
      <div class="small muted" style="margin-top:6px">
        締切: 募集締切 {{ deadline('recruitmentDeadline') }} / 受付開始 {{ deadline('receptionStart') }} /
        当日枠の開放可能 {{ deadline('daySlotReleaseTime') }} — 設定は fixtures.ts › DEFAULT_SETTINGS
      </div>
    </div>

    <div class="card">
      <h2>枠ごとの状況 <span class="coderef">engine.ts › slotStats</span></h2>
      <table>
        <thead>
          <tr>
            <th>枠</th><th class="num">定員</th><th class="num">確定</th><th class="num">取り置き</th>
            <th class="num">待ち</th><th class="num">残席</th><th class="num">超過</th><th>備考</th>
          </tr>
        </thead>
        <tbody>
          @for (row of rows(); track row.id) {
            <tr>
              <td>{{ row.name }}</td>
              <td class="num">{{ row.capacity }}</td>
              <td class="num">{{ row.confirmed }}</td>
              <td class="num">{{ row.holds }}</td>
              <td class="num">{{ row.waiting }}</td>
              <td class="num"><b>{{ row.remaining }}</b></td>
              <td class="num">@if (row.excess > 0) { <span class="badge bad">超過{{ row.excess }}</span> } @else { 0 }</td>
              <td class="small muted">{{ row.note }}</td>
            </tr>
          }
        </tbody>
      </table>
      <p class="hint">
        残席 = 定員 −(確定 + 有効な取り置き)。待ち・抽選応募は席を消費しません。
        欠席扱い(当日枠へ解放済み)の人も席を消費しません。
      </p>
    </div>

    <div class="grid2">
      <div class="card">
        <h2>90秒デモ(起動直後から試せます)</h2>
        <ol class="small" style="margin:4px 0 0;padding-left:18px">
          <li>「参加者」タブで <b>佐藤 花(A)</b> を選び<b>キャンセル</b> → 現地一般枠が1席空き、待ち先頭のCへ案内(期限18:10)</li>
          <li>ヘッダーで <b>+10分</b> → 18:10ちょうどにCの案内が期限切れ → Dへ新しい案内(期限18:20)</li>
          <li>Cに切り替えて古い通知の<b>承諾</b>を押す → 拒否される(理由表示)</li>
          <li>Dに切り替えて新しい案内を<b>承諾</b> → 確定</li>
        </ol>
        <div class="small muted" style="margin-top:6px">
          対応コード: engine.ts › cancelApplication / advanceTime / respondToOffer
        </div>
        <button class="btn" (click)="goParticipant()">参加者タブへ</button>
      </div>
      <div class="card">
        <h2>抽選・受付を試す初期データ</h2>
        <ul class="small" style="margin:4px 0 0;padding-left:18px">
          <li><b>抽選デモ</b>: ヘッダーの「抽選デモ」→ +5分 → C/D/F/H が申込 → 運営1でプレビュー(seed=42)→公開</li>
          <li><b>受付デモ</b>: ヘッダーの「受付デモ」→ 19:35開始。A・Bが未受付の現地確定者。DとFは同姓同名「山田 太郎」</li>
          <li>スタッフ2人の競合は「古い画面のデモ」タブの2パネルで再現できます</li>
        </ul>
        <div class="small muted" style="margin-top:6px">対応コード: fixtures.ts › buildPreset / lottery.ts › drawLottery / engine.ts › batchCheckIn</div>
      </div>
    </div>
  `,
})
export class DashboardView {
  readonly store = inject(AppStore);
  readonly goParticipant = input<() => void>();

  readonly rows = computed(() =>
    DISPLAY_SLOT_ORDER.map((id: SlotId) => {
      const st = slotStats(this.store.state(), id);
      const notes: string[] = [];
      if (id === 'onsite-general') {
        notes.push(this.store.state().generalMode === 'lottery' ? '抽選方式' : '先着方式');
        if (this.store.state().lotteryPublication) notes.push('抽選公開済み');
        else if (this.store.state().generalMode === 'lottery') notes.push(`応募${this.store.state().lotteryEntries.length}名(未公開)`);
      }
      if (id === 'onsite-speaker') notes.push('確保枠(招待制)');
      if (id === 'online') notes.push('先着固定');
      const hid = id === 'handson-x' || id === 'handson-y' ? id : null;
      if (hid && this.store.state().handsonCancelled[hid]) notes.push('中止済み');
      return { id, name: SLOT_DEFS[id].name, ...st, note: notes.join(' / ') };
    }),
  );

  readonly phaseLabel = computed(() => phaseLabel(this.store.state()));
  readonly capabilities = computed(() => currentCapabilities(this.store.state()));
  readonly clockText = computed(() => fmtTime(this.store.state().clock));
  readonly deadline = (key: 'recruitmentDeadline' | 'receptionStart' | 'daySlotReleaseTime') =>
    fmtTime(this.store.state().settings[key]);
}
