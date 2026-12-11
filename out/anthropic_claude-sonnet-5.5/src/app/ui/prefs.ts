import { Injectable, signal } from '@angular/core';

/** 画面全体の表示設定。コード参照チップの表示切替など。 */
@Injectable({ providedIn: 'root' })
export class UiPrefs {
  readonly showCode = signal(true);
}
