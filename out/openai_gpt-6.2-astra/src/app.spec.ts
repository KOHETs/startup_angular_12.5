import { TestBed, ComponentFixture } from '@angular/core/testing';
import { provideZonelessChangeDetection } from '@angular/core';
import { App } from './app';
import { numberOf } from './model';

describe('運営・参加者画面と保存', () => {
  let fixture: ComponentFixture<App>, app: App;
  beforeEach(() => {
    localStorage.removeItem('meetbase-event-v1');
    TestBed.configureTestingModule({
      providers: [provideZonelessChangeDetection()],
    });
    fixture = TestBed.createComponent(App);
    app = fixture.componentInstance;
    fixture.detectChanges();
  });
  afterEach(() => localStorage.removeItem('meetbase-event-v1'));
  it('ロールを切り替えて90秒デモを再生し、最新の保存内容から復元する', async () => {
    expect(fixture.nativeElement.querySelector('h1').textContent).toContain(
      '運営ダッシュボード',
    );
    expect(app.totals).toEqual([2, 1, 2, 0]);
    app.identity('A');
    await app.cancel(app.mine[0].id);
    app.identity('C');
    const n = app.notices.find((n) => n.offer)!;
    await app.readNote(n.id);
    expect(app.notices.find((x) => x.id === n.id)?.answered).toBeUndefined();
    await app.advance(10);
    await app.reply(n.id, true);
    expect(app.msg).toContain('期限切れ');
    app.identity('D');
    await app.reply(app.notices.find((n) => n.offer)!.id, true);
    const restored = TestBed.createComponent(App).componentInstance;
    expect(restored.d.main('D')?.status).toBe('確定');
  });
  it('抽選デモでプレビューし、定員の往復変更を検出して再公開する', async () => {
    app.resetScene = 'lottery';
    await app.reset();
    expect(app.phase).toBe('募集開始前');
    await app.mode('先着');
    await app.mode('抽選');
    app.drawSeed = 'second';
    await app.seed();
    await app.advance(10);
    app.lottery();
    app.count = 3;
    await app.capacity();
    app.count = 2;
    await app.capacity();
    await app.publish();
    expect(app.problem).toBeTrue();
    app.lottery();
    await app.publish();
    expect(app.s.published).toBeTrue();
  });
  it('運営からの招待を参加者が承諾し、ハンズオン・参加方法を変更できる', async () => {
    await app.invite();
    app.identity('F');
    await app.reply(app.notices[0].id, true);
    await app.apply('X');
    expect(app.mine.length).toBe(2);
    await app.route('online');
    expect(app.mine.length).toBe(1);
    app.identity('運営 2');
    await app.transfer();
    await app.stop('Y');
    expect(app.s.stopped).toEqual(['Y']);
    app.kind = 'venue';
    app.value = '別館';
    app.impact();
    expect(app.recipients).toContain('F');
    await app.change();
    expect(app.s.venue).toBe('別館');
  });
  it('受付画面で同姓同名を番号で識別し、欠席枠へ当日参加者を入れる', async () => {
    app.resetScene = 'desk';
    await app.reset();
    app.query = '佐藤 葵';
    expect(app.search.length).toBe(2);
    const [a, b] = app.search;
    await app.check(a);
    app.reason = '確認誤り';
    await app.undo(a.id);
    app.bulk = [numberOf(a), numberOf(a)].join('\n');
    await app.batch(false);
    await app.batch(true);
    expect(app.batchRows.map((r) => r.result)).toEqual([
      '受付完了',
      '入力内で重複',
    ]);
    app.absence = b.id;
    await app.absent();
    await app.walkin();
    expect(app.d.main('F')?.checked).toBeTrue();
    const link = document.createElement('a');
    spyOn(link, 'click');
    const original = document.createElement.bind(document);
    spyOn(document, 'createElement').and.callFake((tag: string) =>
      tag === 'a' ? link : original(tag),
    );
    const create = spyOn(URL, 'createObjectURL').and.returnValue('blob:test');
    app.csv();
    const csv = await (create.calls.mostRecent().args[0] as Blob).text();
    expect(csv).toContain(numberOf(app.d.main('F')!));
    expect(csv).not.toContain(numberOf(b));
  });
  it('時刻設定と運営ナビの各ページを表示する', async () => {
    app.settings();
    app.clockDraft[1] = '19:05';
    await app.setTimes();
    expect(app.s.close).toBe(1145);
    for (const [page] of app.nav) {
      const name = page === '概要' ? 'ダッシュボード' : page;
      const button = Array.from(
        fixture.nativeElement.querySelectorAll(
          'aside button',
        ) as NodeListOf<HTMLButtonElement>,
      ).find((b) => b.textContent?.trim() === name)!;
      button.click();
      fixture.detectChanges();
      await fixture.whenStable();
      expect(fixture.nativeElement.querySelector('h1').textContent).toContain(
        page === '概要' ? '運営ダッシュボード' : page,
      );
    }
    const guide = Array.from(
      fixture.nativeElement.querySelectorAll(
        'aside button',
      ) as NodeListOf<HTMLButtonElement>,
    ).find((b) => b.textContent?.trim() === 'コードガイド')!;
    guide.click();
    fixture.detectChanges();
    await fixture.whenStable();
    expect(fixture.nativeElement.textContent).toContain('古い案内の承諾判定');
  });
});
