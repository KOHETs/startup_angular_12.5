import { Component, inject, input } from '@angular/core';
import { UiPrefs } from './prefs';

/**
 * 「この操作はどのコードか」を画面から辿るためのチップ。
 * fn は "registration.ts › cancelBody" の形式。src/app/domain/ 配下のファイルと関数名を指す。
 */
@Component({
  selector: 'app-ref',
  template: `@if (prefs.showCode()) {
    <code class="ref" [title]="'src/app/domain/' + fn()">{{ fn() }}</code>
  }`,
})
export class RefTag {
  protected readonly prefs = inject(UiPrefs);
  readonly fn = input.required<string>();
}
