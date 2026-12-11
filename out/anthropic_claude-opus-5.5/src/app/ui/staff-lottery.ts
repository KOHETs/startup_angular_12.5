import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { LotteryPreview, hhmm, previewLottery, publishLottery } from '../domain';
import { PanelContext } from '../state/panel-context';

@Component({
  selector: 'app-staff-lottery',
  imports: [FormsModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @let s = ctx.state();
    <section>
      <h3>抽選プレビュー <code class="src">lottery.ts › previewLottery</code></h3>
      @if (s.generalMode !== 'lottery') {
        <p class="muted">現地一般枠は先着です（「抽選プレビュー」デモデータで試せます）。</p>
      }
      <div class="row wrap">
        <label class="field">シード<input [(ngModel)]="seed" /></label>
        <button (click)="doPreview()">プレビュー</button>
      </div>
      @if (preview(); as p) {
        <p class="small">このプレビューの条件: <code>{{ p.fingerprint }}</code></p>
        <table>
          <thead><tr><th>順位</th><th>申込番号</th><th>人</th><th>結果</th></tr></thead>
          <tbody>
            @for (r of p.ranking; track r.entryId) {
              <tr><td>{{ r.rank }}</td><td>{{ r.entryId }}</td><td>{{ name(r.personId) }}</td>
                <td>{{ r.won ? '当選' : '落選・待ち ' + (r.rank - p.seats) + ' 番目' }}</td></tr>
            }
          </tbody>
        </table>
        <div class="row">
          <button (click)="publish(p)">このプレビューの内容で公開</button>
          <code class="src">lottery.ts › publishLottery</code>
        </div>
        <p class="muted small">プレビュー後に応募者・定員・シードが変わると公開を拒否します。公開済みの同じ結果を再公開しても通知は増えません。</p>
      }
    </section>
    @if (s.lottery; as l) {
      <section>
        <h3>公開済みの結果（{{ hhmm(l.at) }}・シード {{ l.seed }}）</h3>
        <ol class="small">
          @for (r of l.ranking; track r.entryId) {
            <li>{{ r.entryId }} {{ name(r.personId) }} — {{ r.won ? '当選' : '落選' }}</li>
          }
        </ol>
      </section>
    }
  `,
})
export class StaffLottery {
  protected readonly ctx = inject(PanelContext);
  protected readonly hhmm = hhmm;
  protected seed = 'study-2026';
  /** Held on purpose: it does not follow later state changes, so publishing it can go stale. */
  protected readonly preview = signal<LotteryPreview | null>(null);

  protected doPreview(): void {
    this.preview.set(previewLottery(this.ctx.state(), this.seed));
  }
  protected publish(p: LotteryPreview): void {
    this.ctx.run((s, id) => publishLottery(s, id, p));
  }
  protected name(personId: string): string {
    const p = this.ctx.state().people.find((x) => x.id === personId);
    return p ? `${p.id} ${p.name}` : personId;
  }
}
