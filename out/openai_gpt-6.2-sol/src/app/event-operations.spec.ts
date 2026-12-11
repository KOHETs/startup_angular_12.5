import { execute, venuePreview } from './event-operations';
import { bulkPreview, daySeats, lotteryPreview, mainEntry, onlinePreview, queue, seats } from './event-queries';
import { createState, type Person, type State, type Track } from './event-state';

function entry(state: State, person: Person, track: Track) {
  return state.entries.find(item => item.person === person && item.track === track)!;
}
const tick = (s: State, minutes: 1 | 10 | 30) => execute(s, 'staff1', { kind: 'advance', minutes });
const cancel = (s: State, person: Person, track: Track) => execute(s, person, { kind: 'cancel', id: entry(s, person, track).id });
const apply = (s: State, person: Person, track: Exclude<Track, 'reserved'>) => execute(s, person, { kind: 'apply', track });
const capacity = (s: State, track: Track, count: number) => execute(s, 'staff1', { kind: 'capacity', track, count });
const respond = (s: State, person: Person, track: Track, accept = true) =>
  execute(s, person, { kind: 'respond', id: entry(s, person, track).offer!.id, accept });

describe('Meetup Desk の申込と募集', () => {
  it('期限ちょうどに承諾できず次の人に案内が届く（90秒デモ）', () => {
    const s = createState();
    cancel(s, 'A', 'onsite');
    const original = entry(s, 'C', 'onsite').offer!;
    expect(original.deadline).toBe(1090);
    expect(entry(s, 'A', 'x').status).toBe('ended');
    expect(s.history[0].changes.join(' ')).toContain('C 田中 凛へ通知「繰り上げ案内」');
    tick(s, 10);
    expect(() => execute(s, 'C', { kind: 'respond', id: original.id, accept: true })).toThrowError(/期限切れ/);
    expect(entry(s, 'C', 'onsite').status).toBe('ended');
    expect(entry(s, 'D', 'onsite').offer!.deadline).toBe(1100);
    respond(s, 'D', 'onsite');
    expect(entry(s, 'D', 'onsite').status).toBe('confirmed');
  });

  it('30分のジャンプで各案内が実際の発生時刻順に期限切れになる', () => {
    const s = createState();
    for (const person of ['F', 'G', 'H'] as const) apply(s, person, 'onsite');
    cancel(s, 'A', 'onsite');
    tick(s, 30);
    expect(s.notices.filter(item => item.offer).map(item => [item.person, item.time, item.offer!.deadline]))
      .toEqual([['C', 1080, 1090], ['D', 1090, 1100], ['F', 1100, 1110], ['G', 1110, 1120]]);
    expect(s.history.filter(item => item.actor === 'system').map(item => item.time)).toEqual([1090, 1100, 1110]);
    expect(seats(s, 'onsite').held).toBe(1);
    expect(queue(s, 'onsite').map(item => item.person)).toEqual(['H']);
  });

  it('募集締切で案内と待ちを終了して確定者を維持する', () => {
    const s = createState();
    tick(s, 30);
    tick(s, 10);
    tick(s, 10);
    tick(s, 1);
    cancel(s, 'A', 'onsite');
    expect(entry(s, 'C', 'onsite').offer!.deadline).toBe(1140);
    tick(s, 10);
    expect(entry(s, 'C', 'onsite').status).toBe('ended');
    expect(entry(s, 'D', 'onsite').status).toBe('ended');
    expect(entry(s, 'B', 'onsite').status).toBe('confirmed');
    expect(() => apply(s, 'F', 'online')).toThrowError(/募集時間外/);
    expect(() => execute(s, 'B', { kind: 'switch', track: 'online' })).toThrowError(/募集締切/);
  });

  it('満席への変更で元の確定とハンズオンを維持する', () => {
    const s = createState();
    apply(s, 'F', 'online');
    expect(() => execute(s, 'A', { kind: 'switch', track: 'online' })).toThrowError(/元の申込/);
    expect(mainEntry(s, 'A')?.track).toBe('onsite');
    expect(entry(s, 'A', 'x').status).toBe('confirmed');
  });

  it('現地からの変更で現地席とハンズオンを解放する', () => {
    const s = createState();
    execute(s, 'A', { kind: 'switch', track: 'online' });
    expect(mainEntry(s, 'A')?.track).toBe('online');
    expect(entry(s, 'A', 'x').status).toBe('ended');
    expect(entry(s, 'C', 'onsite').status).toBe('offered');
  });

  it('片方のハンズオン確定で別枠の取り置きを解放して次の人へ案内する', () => {
    const s = createState();
    capacity(s, 'onsite', 4);
    respond(s, 'C', 'onsite');
    respond(s, 'D', 'onsite');
    apply(s, 'C', 'x');
    apply(s, 'C', 'y');
    apply(s, 'D', 'y');
    cancel(s, 'A', 'x');
    cancel(s, 'B', 'y');
    expect(entry(s, 'C', 'x').status).toBe('offered');
    expect(entry(s, 'C', 'y').status).toBe('offered');
    respond(s, 'C', 'x');
    expect(entry(s, 'C', 'y').status).toBe('ended');
    expect(entry(s, 'D', 'y').status).toBe('offered');
    expect(mainEntry(s, 'C')?.status).toBe('confirmed');
    execute(s, 'staff1', { kind: 'stop', track: 'y' });
    expect(entry(s, 'D', 'y').status).toBe('ended');
    expect(() => apply(s, 'D', 'y')).toThrowError(/中止/);
    expect(s.notices.some(item => item.person === 'D' && item.title === 'ハンズオン中止')).toBeTrue();
  });

  it('期限切れの古い案内を後日届く案内の承諾に使用できない', () => {
    const s = createState();
    cancel(s, 'A', 'onsite');
    const old = entry(s, 'C', 'onsite').offer!.id;
    tick(s, 10);
    apply(s, 'C', 'onsite');
    respond(s, 'D', 'onsite', false);
    const newer = mainEntry(s, 'C')!.offer!.id;
    expect(newer).not.toBe(old);
    expect(() => execute(s, 'C', { kind: 'respond', id: old, accept: true })).toThrowError(/期限切れ/);
    expect(mainEntry(s, 'C')!.offer!.id).toBe(newer);
  });

  it('招待と一般申込を排他にし、空いた確保席の移管で待ち先頭へ案内する', () => {
    const s = createState();
    execute(s, 'staff1', { kind: 'invite', person: 'F', minutes: 5 });
    expect(() => apply(s, 'F', 'online')).toThrowError(/有効な/);
    expect(() => execute(s, 'staff1', { kind: 'transfer', count: 1 })).toThrowError(/未使用/);
    const invitation = s.notices[0];
    execute(s, 'F', { kind: 'read', id: invitation.id });
    expect(invitation.read).toBeTrue();
    expect(invitation.answer).toBeUndefined();
    respond(s, 'F', 'reserved', false);
    expect(invitation.answer).toBe('辞退');
    execute(s, 'staff1', { kind: 'transfer', count: 1 });
    expect(entry(s, 'C', 'onsite').status).toBe('offered');
  });

  it('減員で超過していても既存の取り置きは承諾できる', () => {
    const s = createState();
    cancel(s, 'A', 'onsite');
    capacity(s, 'onsite', 0);
    expect(seats(s, 'onsite')).toEqual({ confirmed: 1, free: 0, excess: 2, held: 1 });
    respond(s, 'C', 'onsite');
    expect(seats(s, 'onsite')).toEqual({ confirmed: 2, free: 0, excess: 2, held: 0 });
    expect(entry(s, 'D', 'onsite').status).toBe('waiting');
  });
});

describe('抽選・開催変更', () => {
  it('募集開始の前だけ募集方式を設定できる', () => {
    const s = createState('setup');
    execute(s, 'staff1', { kind: 'mode', mode: 'lottery' });
    tick(s, 10);
    expect(s.mode).toBe('lottery');
    expect(() => execute(s, 'staff1', { kind: 'mode', mode: 'first' })).toThrowError(/募集開始後/);
  });

  it('抽選プレビューは再現可能で、応募者・定員・シードが変われば公開を拒否する', () => {
    const s = createState('lottery');
    let old = lotteryPreview(s);
    expect(lotteryPreview(s)).toEqual(old);
    const publish = () => execute(s, 'staff1', { kind: 'lottery', token: old.token });
    apply(s, 'F', 'onsite');
    expect(publish).toThrowError(/応募者・定員・シード/);
    old = lotteryPreview(s);
    capacity(s, 'onsite', 3);
    expect(publish).toThrowError(/応募者・定員・シード/);
    old = lotteryPreview(s);
    execute(s, 'staff1', { kind: 'seed', seed: 900 });
    expect(publish).toThrowError(/応募者・定員・シード/);
    old = lotteryPreview(s);
    publish();
    const notifications = s.notices.length;
    publish();
    expect(s.notices.length).toBe(notifications);
    const [first, second] = old.rows.filter(row => row.result === '待ち');
    const winner = old.rows.find(row => row.result === '当選')!;
    cancel(s, winner.person, 'onsite');
    expect(mainEntry(s, first.person)?.status).toBe('offered');
    capacity(s, 'onsite', 4);
    expect(mainEntry(s, second.person)?.status).toBe('offered');
  });

  it('オンライン化を対象人数が同じでも対象者の入れ替わり時は拒否する', () => {
    const s = createState();
    apply(s, 'F', 'online');
    apply(s, 'H', 'online');
    const old = onlinePreview(s);
    cancel(s, 'D', 'onsite');
    apply(s, 'G', 'onsite');
    expect(onlinePreview(s).recipients.length).toBe(old.recipients.length);
    expect(() => execute(s, 'staff1', { kind: 'onlineOnly', token: old.token, reason: '会場都合' }))
      .toThrowError(/対象の申込が変わりました/);
    execute(s, 'staff1', { kind: 'onlineOnly', token: onlinePreview(s).token, reason: '会場都合' });
    expect(mainEntry(s, 'A')).toBeUndefined();
    expect(mainEntry(s, 'F')?.status).toBe('confirmed');
    expect(queue(s, 'online').map(item => item.person)).toEqual(['H']);
    apply(s, 'A', 'online');
    expect(queue(s, 'online').map(item => item.person)).toEqual(['H', 'A']);
    expect(s.history.some(item => item.action.includes('会場都合'))).toBeTrue();
  });

  it('会場を変えて元と同じ下書きに戻しても古いプレビューから公開できない', () => {
    const s = createState();
    const draft = (text: string) => execute(s, 'staff1', { kind: 'draft', text });
    draft('別館 2F');
    const old = venuePreview(s);
    draft('本館 4F');
    execute(s, 'staff2', { kind: 'venue', token: venuePreview(s).token });
    draft('別館 2F');
    expect(() => execute(s, 'staff1', { kind: 'venue', token: old.token })).toThrowError(/プレビュー/);
    expect(s.venue).toBe('本館 4F');
  });

  it('会場変更の内容と対象をプレビューして公開し、繰り返し公開で通知を増やさない', () => {
    const s = createState();
    execute(s, 'staff1', { kind: 'draft', text: '別館 2F' });
    const preview = venuePreview(s);
    const publish = () => execute(s, 'staff1', { kind: 'venue', token: preview.token });
    expect(preview.recipients).toEqual(['A', 'B', 'C', 'D']);
    const old = s.venue;
    expect(old).not.toBe(preview.text);
    publish();
    publish();
    expect(s.venue).toBe('別館 2F');
    expect(s.notices.filter(item => item.title === '会場変更').length).toBe(4);
  });
});

describe('当日受付', () => {
  it('一括受付の実行時に再判定し、同じ入力の再実行で人数を増やさない', () => {
    const s = createState('desk');
    const f = entry(s, 'F', 'onsite');
    const g = entry(s, 'G', 'onsite');
    const online = entry(s, 'E', 'online');
    const text = `${f.id}\n${g.id}\n${g.id}\n${online.id}\nOTHER`;
    expect(bulkPreview(s, text).map(row => row.status)).toEqual(['受付可能', '受付可能', '入力内で重複', '対象外', '不明']);
    execute(s, 'staff2', { kind: 'check', id: f.id });
    expect(execute(s, 'staff1', { kind: 'bulk', text }).rows?.map(row => row.status))
      .toEqual(['受付済み', '受付完了', '入力内で重複', '対象外', '不明']);
    expect(execute(s, 'staff1', { kind: 'bulk', text }).rows?.map(row => row.status))
      .toEqual(['受付済み', '受付済み', '入力内で重複', '対象外', '不明']);
    expect(s.entries.filter(item => item.checked).length).toBe(2);
  });

  it('別のスタッフが受付した後は古い確認から欠席扱いにできない', () => {
    const s = createState('desk');
    const id = entry(s, 'F', 'onsite').id;
    const absent = { kind: 'absent', id, reason: '呼び出し済み' } as const;
    execute(s, 'staff2', { kind: 'check', id });
    expect(() => execute(s, 'staff1', absent)).toThrowError(/すでに受付済み/);
    expect(daySeats(s)).toBe(0);
    expect(() => execute(s, 'F', { kind: 'cancel', id })).toThrowError(/受付済み/);
    execute(s, 'staff2', { kind: 'undo', id, reason: '対象を取り違え' });
    execute(s, 'staff1', absent);
    expect(daySeats(s)).toBe(1);
    execute(s, 'staff1', { kind: 'walkIn', person: 'H' });
    expect(entry(s, 'H', 'onsite').checked).toBeTrue();
    expect(() => execute(s, 'staff2', { kind: 'check', id })).toThrowError(/欠席扱い済み/);
    expect(daySeats(s)).toBe(0);
    expect(seats(s, 'onsite').confirmed).toBe(2);
  });
});
