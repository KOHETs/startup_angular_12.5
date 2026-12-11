import { Component, computed, input } from '@angular/core';
import { CODE_FILE } from '../domain/views';

/** Small "where is this implemented" tag shown next to the control it explains. */
@Component({
  selector: 'app-code',
  template: `<code class="code-ref" title="この挙動を実装している場所"
    >src/app/domain/{{ file() }} › {{ fn() }}()</code
  >`,
})
export class CodeRef {
  readonly fn = input.required<string>();
  protected readonly file = computed(() => CODE_FILE[this.fn()] ?? 'engine.ts');
}
