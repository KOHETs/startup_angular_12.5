import { Desk, numberOf } from './model';

describe('勉強会の運営ルール', () => {
  let d: Desk;
  const offer = (p: string) =>
    d.s.notes.filter((n) => n.offer && n.p === p).at(-1)!.id;
  const cancel = (p: string) => d.cancel(d.main(p)!.id, p);
  beforeEach(() => {
    d = new Desk(Desk.create(), '運営 1');
  });
  it('期限ちょうどで旧通知を拒否し、Dだけが承諾できる', () => {
    cancel('A');
    const old = offer('C');
    d.advance(10);
    expect(() => d.respond('C', old, true)).toThrow();
    d.respond('D', offer('D'), true);
    expect(d.main('D')?.status).toBe('確定');
    expect(d.main('C')).toBeUndefined();
  });
  it('30分進めた途中の案内と失効を発生時刻で記録する', () => {
    d.apply('F', 'general');
    cancel('A');
    d.advance(30);
    expect(
      d.s.log.filter((l) => l.body.includes('繰り上げ案内')).map((l) => l.at),
    ).toEqual([1080, 1090, 1100]);
    expect(
      d.s.log.filter((l) => l.body.includes('解放（期限切れ')).map((l) => l.at),
    ).toEqual([1090, 1100, 1110]);
  });
  it('同じ人が並び直しても最初の案内は使えない', () => {
    cancel('A');
    const old = offer('C');
    d.respond('C', old, false);
    d.apply('C', 'general');
    d.respond('D', offer('D'), false);
    expect(() => d.respond('C', old, true)).toThrow();
    d.respond('C', offer('C'), true);
  });
  it('満席への変更で元の申込とハンズオンを維持する', () => {
    d.apply('F', 'online');
    expect(() => d.switchRoute('A', 'online')).toThrow();
    expect(d.main('A')?.slot).toBe('general');
    expect(d.rows('X')[0].p).toBe('A');
  });
  it('現地を離れた場合は一般席とハンズオンを解放する', () => {
    d.switchRoute('A', 'online');
    expect(d.main('A')?.slot).toBe('online');
    expect(d.main('C')?.status).toBe('回答待ち');
    expect(d.free('X')).toBe(1);
  });
  it('Xの承諾でYの取り置きを解放し次の参加者へ渡す', () => {
    d.capacity('general', 4);
    for (const p of ['C', 'D']) d.respond(p, offer(p), true);
    d.apply('C', 'X');
    d.apply('C', 'Y');
    d.apply('D', 'Y');
    for (const k of ['X', 'Y'] as const) {
      const e = d.rows(k)[0];
      d.cancel(e.id, e.p);
    }
    expect(d.rows('Y')[0].status).toBe('回答待ち');
    const xOffer = d.s.notes.find((n) => n.offer === d.rows('X')[0].id)!;
    d.respond('C', xOffer.id, true);
    expect(d.rows('X')[0].status).toBe('確定');
    expect(d.rows('Y')[0].p).toBe('D');
    expect(d.rows('Y')[0].status).toBe('回答待ち');
  });
  it('古い抽選を拒否し、再公開による通知の重複を防ぐ', () => {
    d = new Desk(Desk.create('lottery'), '運営 1');
    d.advance(10);
    const original = d.lottery();
    expect(d.lottery()).toEqual(original);
    d.s.seed = 'updated';
    expect(() => d.publish(JSON.stringify(original))).toThrow();
    const before = d.lottery();
    d.apply('F', 'general');
    expect(() => d.publish(JSON.stringify(before))).toThrow();
    const draw = JSON.stringify(d.lottery());
    d.publish(draw);
    const n = d.s.notes.length;
    d.publish(draw);
    expect(d.s.notes.length).toBe(n);
    const first = d.rows('general').find((e) => e.status === '待ち')!;
    d.transfer();
    expect(first.status).toBe('回答待ち');
  });
  it('同人数で人が入れ替わった開催変更を止める', () => {
    const before = JSON.stringify(d.impact('online'));
    cancel('D');
    d.apply('F', 'general');
    expect(() => d.change('online', '回線障害', before, 0)).toThrow();
    d.change('online', '回線障害', JSON.stringify(d.impact('online')), 0);
    expect(d.s.onlineOnly).toBeTrue();
    expect(d.main('E')?.status).toBe('確定');
    expect(d.main('B')).toBeUndefined();
    d.apply('B', 'online');
  });
  it('募集前の方式変更を往復しても確定席が重複しない', () => {
    d = new Desk(Desk.create('lottery'), '運営 1');
    d.setMode('先着');
    d.setMode('抽選');
    d.advance(10);
    d.apply('F', 'general');
    d.publish(JSON.stringify(d.lottery()));
    expect(d.occupied('general')).toBe(2);
  });
  it('対象者が同じでも公開済みの開催情報を古い下書きで上書きできない', () => {
    const before = JSON.stringify(d.impact('venue'));
    d.change('venue', '会場B', before, 0);
    d.change('venue', '会場C', before, 1);
    expect(() => d.change('venue', '会場B', before, 0)).toThrow();
  });
  it('会場変更を再公開しても通知しない', () => {
    const before = JSON.stringify(d.impact('venue'));
    d.change('venue', '新会場', before, 0);
    const n = d.s.notes.length;
    d.change('venue', '新会場', before, 0);
    expect(d.s.notes.length).toBe(n);
  });
  it('一括受付を最新状態で再実行し入力重複を識別する', () => {
    d.advance(70);
    const a = numberOf(d.main('A')!),
      b = numberOf(d.main('B')!),
      e = numberOf(d.main('E')!);
    const input = [a, b, e, '?', a].join('\n');
    expect(d.batch(input).map((x) => x.result)).toEqual([
      '受付可能',
      '受付可能',
      '対象外（オンライン・確定）',
      '不明',
      '入力内で重複',
    ]);
    d.batch(b, true);
    expect(d.batch(input, true).map((x) => x.result)).toEqual([
      '受付完了',
      '受付済み',
      '対象外（オンライン・確定）',
      '不明',
      '入力内で重複',
    ]);
    expect(d.batch(input, true)[0].result).toBe('受付済み');
    expect(() => cancel('A')).toThrow();
  });
  it('別スタッフの受付後は欠席扱いにできない', () => {
    d.advance(90);
    const e = d.main('A')!;
    d.actor = '運営 2';
    d.batch(numberOf(e), true);
    d.actor = '運営 1';
    expect(() => d.absent(e.id, '不在')).toThrow();
    expect(d.s.daySeats).toBe(0);
    d.undo(e.id, '読取誤り');
    d.absent(e.id, '不在');
    d.walkin('F');
    expect(d.main('F')?.checked).toBeTrue();
    expect(d.deskReason(e)).toContain('欠席');
    expect(() => d.walkin('A')).toThrow();
  });
  it('締切時刻で未回答・待ちを終了し確定席を保持する', () => {
    d.advance(55);
    cancel('A');
    expect(d.main('C')?.until).toBe(d.s.close);
    d.advance(5);
    expect(d.main('B')?.status).toBe('確定');
    expect(d.main('D')).toBeUndefined();
    expect(() => d.respond('C', offer('C'), true)).toThrow();
    expect(() => d.apply('F', 'online')).toThrow();
  });
  it('減員しても有効な招待は承諾可能で、重複申込は禁止する', () => {
    d.invite('F', 5);
    expect(() => d.apply('F', 'online')).toThrow();
    expect(() => d.transfer()).toThrow();
    d.capacity('guest', 0);
    d.respond('F', offer('F'), true);
    expect(d.occupied('guest')).toBe(1);
    d.advance(70);
    expect(d.deskReason(d.main('F'))).toBe('受付可能');
  });
  it('ハンズオン中止は本体を維持し影響した人に通知する', () => {
    d.stop('X');
    expect(d.main('A')?.status).toBe('確定');
    expect(d.rows('X')).toEqual([]);
    expect(d.s.notes.at(-1)?.body).toContain('中止');
    expect(() => d.apply('A', 'X')).toThrow();
  });
});
