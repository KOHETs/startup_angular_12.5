import { TestBed } from '@angular/core/testing';
import { App } from './app';

describe('App(画面の起動スモークテスト)', () => {
  beforeEach(async () => {
    localStorage.clear();
    await TestBed.configureTestingModule({
      imports: [App],
    }).compileComponents();
  });

  it('アプリが起動し、ダッシュボードのフェーズと枠状況が描画される', async () => {
    const fixture = TestBed.createComponent(App);
    await fixture.whenStable();
    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelector('h1')?.textContent).toContain('技術勉強会');
    expect(el.textContent).toContain('募集中');
    expect(el.textContent).toContain('現地一般枠');
  });
});
