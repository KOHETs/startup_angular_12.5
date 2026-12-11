import { Component, computed, inject } from '@angular/core';
import { AppStore } from '../state/app-store';
import { fmtTime } from '../core/models';
import { CODE_MAP } from '../code-map';

/** 履歴(誰がいつ何をしたか+波及)と、画面→コード対応表 */
@Component({
  selector: 'app-history',
  template: `
    <div class="card">
      <h2>操作履歴 <span class="coderef">engine.ts › log(各操作が effects を積む)</span></h2>
      <p class="hint">新しい順。1件の操作が複数の枠・案内へどう波及したかを effects で追えます(例: 「Aのキャンセル → 現地枠の解放 → Cへの案内」)。</p>
      <table>
        <thead><tr><th>時刻</th><th>操作した人</th><th>内容</th><th>波及(effects)</th></tr></thead>
        <tbody>
          @for (h of entries(); track h.id) {
            <tr>
              <td class="num mono">{{ fmt(h.at) }}</td>
              <td class="small">{{ h.actorName }}</td>
              <td class="small"><b>{{ h.title }}</b><div class="mono small muted">{{ h.action }}</div></td>
              <td>
                <ul class="effects-list">
                  @for (e of h.effects; track e) { <li>{{ e }}</li> }
                </ul>
              </td>
            </tr>
          }
        </tbody>
      </table>
    </div>

    <div class="card">
      <h2>コード対応表(画面の挙動 → 実装)</h2>
      <table>
        <thead><tr><th>区分</th><th>画面の挙動</th><th>コード</th></tr></thead>
        <tbody>
          @for (r of codeMap; track r.code + r.behavior) {
            <tr>
              <td>{{ r.area }}</td>
              <td class="small">{{ r.behavior }}</td>
              <td class="mono small">{{ r.code }}</td>
            </tr>
          }
        </tbody>
      </table>
    </div>
  `,
})
export class HistoryView {
  readonly store = inject(AppStore);
  readonly codeMap = CODE_MAP;
  readonly entries = computed(() => [...this.store.state().history].reverse());
  fmt(min: number): string {
    return fmtTime(min);
  }
}
