import { ChangeDetectionStrategy, Component, Input } from '@angular/core';

@Component({
  selector: 'app-code-ref',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <span class="code-ref" [title]="'実装: ' + file + ' › ' + symbol">
      <span class="code-ref-icon">&#123; &#125;</span>
      <span class="code-ref-file">{{ shortFile }}</span>
      <span class="code-ref-sep">›</span>
      <span class="code-ref-symbol">{{ symbol }}</span>
      @if (line) {
        <span class="code-ref-line">:{{ line }}</span>
      }
    </span>
  `,
})
export class CodeRefComponent {
  @Input({ required: true }) file = '';
  @Input({ required: true }) symbol = '';
  @Input() line?: number;

  get shortFile(): string {
    return this.file.replace(/^src\/app\//, '');
  }
}
