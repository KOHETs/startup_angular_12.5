import { ComponentFixture, TestBed } from '@angular/core/testing';
import { beforeEach, describe, expect, it } from 'vitest';
import { App } from './app';
import { EventStore } from './ui/store';

/** 画面操作（DOM）から 90 秒デモと主要な運営画面を通す。ドメインの細かい規則は domain/event.spec.ts 側。 */
describe('App（画面操作）', () => {
  let fixture: ComponentFixture<App>;
  let host: HTMLElement;
  let store: EventStore;

  const panel = (i: number) => host.querySelectorAll('app-panel')[i] as HTMLElement;
  const settle = async () => {
    await fixture.whenStable();
    fixture.detectChanges();
  };
  const click = async (el: Element | null | undefined) => {
    expect(el, 'クリック対象が見つからない').toBeTruthy();
    (el as HTMLElement).click();
    await settle();
  };
  const action = (root: ParentNode, name: string) => root.querySelector(`[data-action="${name}"]`);
  const pick = async (root: ParentNode, selector: string, value: string) => {
    const sel = root.querySelector(selector) as HTMLSelectElement;
    sel.value = value;
    sel.dispatchEvent(new Event('change'));
    await settle();
  };
  const tab = (root: ParentNode, label: string) => [...root.querySelectorAll('.tabs button')].find((b) => b.textContent?.includes(label));

  beforeEach(async () => {
    localStorage.clear();
    TestBed.configureTestingModule({});
    fixture = TestBed.createComponent(App);
    host = fixture.nativeElement;
    store = TestBed.inject(EventStore);
    await settle();
  });

  it('起動直後は 18:00 で、2つの操作パネル（A と C）が表示される', () => {
    expect(host.querySelector('[data-testid="now"]')?.textContent).toContain('18:00');
    expect(host.querySelectorAll('app-panel')).toHaveLength(2);
    expect(panel(0).textContent).toContain('A 田中 太郎');
    expect(panel(1).textContent).toContain('C 鈴木 花子');
    expect(host.textContent).toContain('募集中');
  });

  it('90秒デモ: Aがキャンセル → Cに案内 → 10分進める → Cの古い案内は承諾できない → Dが承諾', async () => {
    await click(action(panel(0), 'cancel'));
    expect(panel(1).textContent).toContain('承諾する (O-1)');

    await click(panel(1).querySelector('.freeze input')); // C の画面を固定
    await click(action(host, 'advance-10'));
    expect(host.querySelector('[data-testid="now"]')?.textContent).toContain('18:10');

    await click(action(panel(1), 'accept-O-1')); // 古い画面から承諾
    const feedback = panel(1).querySelector('.feedback')?.textContent ?? '';
    expect(feedback).toContain('できませんでした');
    expect(feedback).toContain('18:10');
    expect(feedback).toContain('この画面を開いた後に変わったこと');
    expect(store.state().entries.find((e) => e.personId === 'C' && e.slot === 'onsite')?.status).toBe('expired');

    await pick(panel(1), '.panel-head select', 'D');
    await click(panel(1).querySelector('.freeze input')); // 固定解除
    await click(action(panel(1), 'accept-O-2'));
    expect(store.state().entries.find((e) => e.personId === 'D' && e.slot === 'onsite')?.status).toBe('confirmed');
    expect(host.querySelector('.history')?.textContent).toContain('案内 O-1 が期限切れ');
  });

  it('運営パネル: 各タブが表示でき、定員変更が反映される', async () => {
    await pick(panel(1), '.panel-head select', 'S1');
    const staff = panel(1);
    expect(staff.textContent).toContain('日程');
    for (const label of ['抽選', '開催変更', '当日受付', '募集状況']) {
      await click(tab(staff, label));
    }
    const cap = staff.querySelector('tbody input.num') as HTMLInputElement; // 現地一般枠の定員
    cap.value = '4';
    await click(cap.parentElement?.querySelector('button'));
    expect(store.state().caps.onsite).toBe(4);
    expect(store.state().entries.filter((e) => e.slot === 'onsite' && e.status === 'offered')).toHaveLength(2);
  });

  it('受付開始後: 同姓同名は申込番号で選ぶ。欠席扱いの確認中に別スタッフが受付すると拒否される', async () => {
    store.reset('checkin');
    await settle();
    await pick(panel(0), '.panel-head select', 'S1');
    await pick(panel(1), '.panel-head select', 'S2');
    await click(tab(panel(0), '当日受付'));
    await click(tab(panel(1), '当日受付'));

    const search = panel(0).querySelector('input[placeholder^="申込番号"]') as HTMLInputElement;
    search.value = '田中';
    search.dispatchEvent(new Event('input'));
    await settle();
    expect(panel(0).textContent).toContain('申込番号で選んでください');

    await click(action(panel(1), 'absent-T-002')); // S2 が確認画面を開く
    await click(action(panel(0), 'checkin-T-002')); // S1 が先に受付
    (panel(1).querySelector('input[placeholder="理由（必須）"]') as HTMLInputElement).value = '未着';
    await click(action(panel(1), 'confirm-absent'));
    expect(panel(1).querySelector('.feedback')?.textContent).toContain('受付済みのため、欠席扱いにできません');
    expect(store.state().entries.find((e) => e.appNo === 'T-002')?.status).toBe('confirmed');
  });

  it('再読み込み相当（新しい EventStore）で状態が復元される', async () => {
    await click(action(panel(0), 'cancel'));
    const rev = store.state().rev;
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({});
    const restored = TestBed.inject(EventStore);
    expect(restored.state().rev).toBe(rev);
    expect(restored.state().entries.find((e) => e.personId === 'A' && e.slot === 'onsite')?.status).toBe('cancelled');
  });

  it('初期状態に戻すとデモデータに戻る', async () => {
    await click(action(host, 'advance-30'));
    expect(store.state().now).toBe(18 * 60 + 30);
    await click(action(host, 'reset'));
    expect(store.state().now).toBe(18 * 60);
    expect(store.state().rev).toBe(1);
  });
});
