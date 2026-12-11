import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { CommandResult } from '../domain';

/** Every operation result names the function that decided it, so the screen links to the code. */
@Component({
  selector: 'app-result-box',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (result(); as r) {
      <div class="result" [class.ok]="r.ok" [class.ng]="!r.ok" role="status">
        <strong>{{ r.ok ? '実行しました' : '実行できませんでした' }}:</strong> {{ r.message }}
        @if (r.details.length) {
          <ul>
            @for (d of r.details; track $index) {
              <li>{{ d }}</li>
            }
          </ul>
        }
        <code class="src">{{ r.code }}</code>
      </div>
    }
  `,
})
export class ResultBox {
  readonly result = input<CommandResult | null>(null);
}
