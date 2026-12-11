import { Component } from '@angular/core';
import { CommonModule } from '@angular/common';
import { CodeReferenceService } from '../../core/services/code-reference.service';

@Component({
  selector: 'app-code-inspector',
  standalone: true,
  imports: [CommonModule],
  template: `
    @if (codeService.selectedItem(); as item) {
      <div class="modal-backdrop" (click)="codeService.closeReference()">
        <div class="modal-content" (click)="$event.stopPropagation()">
          <div class="inspector-header">
            <div class="title-row">
              <span class="badge badge-primary">コード対応インスペクター</span>
              <span class="badge" [ngClass]="getCategoryBadgeClass(item.category)">
                {{ getCategoryLabel(item.category) }}
              </span>
            </div>
            <h2>{{ item.title }}</h2>
          </div>

          <div class="section-box">
            <h4>💡 画面での再現操作 (Reproduction)</h4>
            <p class="desc-text">{{ item.operation }}</p>
          </div>

          <div class="section-box location-box">
            <h4>📍 コードの場所 (Code Location)</h4>
            <div class="code-path">
              <code>{{ item.filePath }}</code>
            </div>
            <div class="function-name">
              <span>関数・メソッド:</span>
              <strong>{{ item.functionName }}</strong>
            </div>
          </div>

          <div class="section-box">
            <h4>⚖️ その設計を選んだ理由 (Design Rationale)</h4>
            <p class="desc-text rationale-text">{{ item.designRationale }}</p>
          </div>

          <div class="section-box">
            <h4>💻 実装コード抜粋 (Implementation Snippet)</h4>
            <pre class="code-snippet"><code>{{ item.codeSnippet }}</code></pre>
          </div>

          <div class="modal-actions">
            <button class="btn btn-secondary" (click)="codeService.closeReference()">閉じる</button>
          </div>
        </div>
      </div>
    }
  `,
  styles: [
    `
      .inspector-header h2 {
        font-size: 1.25rem;
        margin-top: 8px;
        color: #0f172a;
      }
      .title-row {
        display: flex;
        gap: 8px;
        align-items: center;
      }
      .section-box {
        background: #f8fafc;
        border: 1px solid #e2e8f0;
        border-radius: 8px;
        padding: 12px 14px;
      }
      .section-box h4 {
        font-size: 0.85rem;
        color: #475569;
        margin-bottom: 6px;
        font-weight: 600;
      }
      .desc-text {
        font-size: 0.9rem;
        color: #1e293b;
        line-height: 1.6;
      }
      .rationale-text {
        color: #0f172a;
      }
      .location-box .code-path code {
        display: block;
        background: #1e293b;
        color: #38bdf8;
        padding: 6px 10px;
        border-radius: 6px;
        font-size: 0.82rem;
        word-break: break-all;
      }
      .function-name {
        margin-top: 8px;
        font-size: 0.85rem;
        display: flex;
        gap: 8px;
      }
      .code-snippet {
        background: #0f172a;
        color: #f1f5f9;
        padding: 12px;
        border-radius: 6px;
        overflow-x: auto;
        font-size: 0.82rem;
        line-height: 1.5;
        font-family: 'SFMono-Regular', Consolas, 'Liberation Mono', Menlo, monospace;
      }
      .modal-actions {
        display: flex;
        justify-content: flex-end;
        margin-top: 8px;
      }
    `,
  ],
})
export class CodeInspectorComponent {
  constructor(public codeService: CodeReferenceService) {}

  getCategoryBadgeClass(category: string): string {
    switch (category) {
      case 'cascade':
        return 'badge-purple';
      case 'stale_guard':
        return 'badge-danger';
      case 'seats':
        return 'badge-warning';
      case 'checkin':
        return 'badge-success';
      case 'time':
        return 'badge-primary';
      default:
        return 'badge-neutral';
    }
  }

  getCategoryLabel(category: string): string {
    switch (category) {
      case 'cascade':
        return '複数枠への波及';
      case 'stale_guard':
        return '古い操作の抑止';
      case 'seats':
        return '残席・超過数計算';
      case 'checkin':
        return '受付・一括・競合';
      case 'time':
        return '時間順序シミュレーション';
      case 'lottery':
        return '決定論的抽選';
      default:
        return category;
    }
  }
}
