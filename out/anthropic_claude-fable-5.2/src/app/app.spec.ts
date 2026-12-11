import { ComponentFixture, TestBed } from '@angular/core/testing';
import { App } from './app';

describe('画面(90秒デモと古い画面)', () => {
  let fixture: ComponentFixture<App>;
  let root: HTMLElement;

  const panel = (n: number) => root.querySelector<HTMLElement>(`[data-testid="panel-${n}"]`)!;
  const button = (scope: HTMLElement, text: string) => {
    const found = [...scope.querySelectorAll('button')].find((b) => b.textContent!.includes(text));
    if (!found) throw new Error(`button not found: ${text}`);
    return found;
  };
  const click = async (scope: HTMLElement, text: string) => {
    button(scope, text).click();
    await fixture.whenStable();
  };
  const actAs = async (n: number, id: string) => {
    const select = panel(n).querySelector('select')!;
    select.value = id;
    select.dispatchEvent(new Event('change'));
    await fixture.whenStable();
  };
  const result = (n: number) => panel(n).querySelector('[data-testid="result"]')?.textContent ?? '';

  beforeEach(async () => {
    localStorage.clear();
    fixture = TestBed.createComponent(App);
    root = fixture.nativeElement;
    await fixture.whenStable();
  });

  it('Aキャンセル → Cに案内 → 10分進める → Cの古い案内は承諾できない → Dが承諾', async () => {
    await click(panel(1), '申込をキャンセルする');
    expect(result(1)).toContain('キャンセルしました');

    await actAs(1, 'C');
    expect(panel(1).textContent).toContain('現地一般枠に空きが出ました');
    expect(panel(1).textContent).toContain('18:10 より前に承諾');

    await click(root, '+10分');
    expect(root.querySelector('[data-testid="clock"]')!.textContent).toBe('18:10');
    expect(root.querySelector('[data-testid="advance-log"]')!.textContent).toContain('18:10');

    await click(panel(1), 'この古い通知から承諾を試す');
    expect(result(1)).toContain('操作できませんでした');
    expect(result(1)).toContain('期限切れ');

    await actAs(1, 'D');
    await click(panel(1), '承諾する');
    expect(panel(1).querySelector('[data-testid="my-entry"]')!.textContent).toContain('確定');
  });

  it('止めた(古い)画面からの承諾は、確定時の最新状態で拒否される', async () => {
    await click(panel(1), '申込をキャンセルする');
    await actAs(1, 'C');
    await click(panel(1), 'この画面を止める');
    await click(root, '+10分');

    // The frozen panel still offers the live-looking button.
    expect(panel(1).querySelector('[data-testid="frozen-note"]')).not.toBeNull();
    await click(panel(1), '承諾する');
    expect(result(1)).toContain('操作できませんでした');
    expect(result(1)).toContain('変わっていたこと');
  });

  it('運営パネルで、キャンセルから通知までの波及を履歴で追える', async () => {
    await click(panel(1), '申込をキャンセルする');
    await click(panel(2), '操作履歴');
    const first = panel(2).querySelector('[data-testid="history"] li')!.textContent!;
    expect(first).toContain('参加者A');
    expect(first).toContain('1席解放');
    expect(first).toContain('C 鈴木 葵 へ通知');
    expect(first).toContain('registration.ts › cancelEntry()');
  });
});
