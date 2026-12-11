import { hhmm } from './labels';
import { drawOrder, previewLottery } from './lottery';
import { AppState } from './model';
import { createScenario } from './scenarios';
import { seatUsage } from './seats';
import { noticeTargets, onlineOnlyImpact } from './staff';
import { Desk } from './testing';

describe('抽選', () => {
  it('同じ応募者・定員・シードなら、入力順に関係なく同じ結果になる', () => {
    const ids = ['R-0001', 'R-0002', 'R-0003', 'R-0004', 'R-0005'];
    const a = drawOrder(ids, 'seed-1');
    expect(drawOrder([...ids].reverse(), 'seed-1')).toEqual(a);
    expect(previewLottery(createScenario('lottery'))).toEqual(
      previewLottery(createScenario('lottery')),
    );
    expect([...a].sort()).toEqual(ids);
    const others = ['seed-2', 'seed-3', 'seed-4', 'seed-5'].map((s) => drawOrder(ids, s).join());
    expect(others.some((o) => o !== a.join())).toBe(true);
  });

  it('応募者・定員・シードのどれかが変わった後は、古いプレビューを公開できない', () => {
    const cases: [string, (d: Desk) => void, string][] = [
      ['応募者', (d) => d.as('G', { type: 'applyMain', slot: 'general' }), '応募者に追加'],
      ['応募者', (d) => d.as('A', { type: 'cancelEntry', entryId: 'R-0001' }), '応募者から外れた'],
      [
        '定員',
        (d) => d.staff({ type: 'setCapacity', slot: 'general', capacity: 3 }, 'S2'),
        '当選数',
      ],
      ['シード', (d) => d.staff({ type: 'setLotterySeed', seed: 'other' }, 'S2'), 'シード'],
    ];
    for (const [, change, expected] of cases) {
      const d = new Desk('lottery');
      const preview = previewLottery(d.state).token;
      change(d);
      const r = d.rejected(d.staff({ type: 'publishLottery', preview }));
      expect(r.code).toBe('stale-preview');
      expect(r.changes!.join()).toContain(expected);
      expect(d.state.lottery.published).toBeUndefined();
      expect(
        d.state.entries.filter((e) => e.status === 'confirmed' && e.slot === 'general'),
      ).toHaveLength(0);
      // A fresh preview of the new input can be published.
      expect(d.staff({ type: 'publishLottery', preview: previewLottery(d.state).token }).ok).toBe(
        true,
      );
    }
  });

  it('公開で当選者を確定、落選者を抽選順位順の待ちにする。再公開しても結果と通知は増えない', () => {
    const d = new Desk('lottery');
    const preview = previewLottery(d.state);
    expect(d.staff({ type: 'publishLottery', preview: preview.token }).ok).toBe(true);

    const person = (id: string) => d.entry(id).personId;
    const winners = preview.order.slice(0, 2).map(person);
    const losers = preview.order.slice(2).map(person);
    for (const w of winners) expect(d.main(w)!.status).toBe('confirmed');
    expect(d.queue('general')).toEqual(losers);

    const snapshot = JSON.stringify([d.state.entries, d.state.notifications]);
    const again = d.staff({ type: 'publishLottery', preview: preview.token }, 'S2');
    expect(again).toMatchObject({ ok: true, noop: true });
    expect(JSON.stringify([d.state.entries, d.state.notifications])).toBe(snapshot);
    expect(d.state.notifications.filter((n) => n.kind === 'lotteryResult')).toHaveLength(5);
  });

  it('公開後のキャンセル・増枠・移管でも抽選順位の順に案内し、後からの申込は最後尾', () => {
    const d = new Desk('lottery');
    const preview = previewLottery(d.state);
    d.staff({ type: 'publishLottery', preview: preview.token });
    const person = (id: string) => d.entry(id).personId;
    const [w1] = preview.order.slice(0, 2).map(person);
    const [l1, l2, l3] = preview.order.slice(2).map(person);

    d.as('G', { type: 'applyMain', slot: 'general' });
    expect(d.queue('general')).toEqual([l1, l2, l3, 'G']);

    d.as(w1, { type: 'cancelEntry', entryId: d.main(w1)!.id });
    expect(d.pendingOffer(l1)).toBeDefined();
    d.staff({ type: 'setCapacity', slot: 'general', capacity: 3 });
    expect(d.pendingOffer(l2)).toBeDefined();
    d.staff({ type: 'transferReserved', count: 1 });
    expect(d.pendingOffer(l3)).toBeDefined();
    expect(d.queue('general')).toEqual(['G']);
  });

  it('結果公開前は抽選枠へ切り替えられず、方式は募集開始後に変更できない', () => {
    const d = new Desk('lottery');
    expect(d.as('E', { type: 'switchParticipation', to: 'general' }).ok).toBe(false);
    expect(d.staff({ type: 'setGeneralMode', mode: 'fcfs' }).ok).toBe(false);
    const pre = new Desk('preopen');
    expect(pre.staff({ type: 'setGeneralMode', mode: 'lottery' }).ok).toBe(true);
    expect(pre.as('A', { type: 'applyMain', slot: 'general' }).ok).toBe(false);
    pre.advance(30);
    expect(pre.as('A', { type: 'applyMain', slot: 'general' }).ok).toBe(true);
    expect(pre.main('A')!.status).toBe('applied');
  });
});

describe('登壇者・スタッフの招待と確保枠', () => {
  it('招待は承諾まで席を取り置き、辞退・期限切れで解放する', () => {
    const d = new Desk();
    d.staff({ type: 'invite', personId: 'G', minutes: 20 });
    expect(seatUsage(d.state, 'reserved')).toMatchObject({ held: 1, free: 0 });
    expect(d.staff({ type: 'invite', personId: 'H', minutes: 20 }).ok).toBe(false);
    expect(d.staff({ type: 'transferReserved', count: 1 }).ok).toBe(false);

    d.advance(20);
    expect(seatUsage(d.state, 'reserved')).toMatchObject({ held: 0, free: 1 });
    expect(d.notes('G')).toContain('登壇者・スタッフ枠の案内は期限切れになりました');

    d.staff({ type: 'invite', personId: 'H', minutes: 20 });
    d.as('H', { type: 'respondOffer', offerId: d.pendingOffer('H')!.id, accept: true });
    expect(d.main('H')).toMatchObject({ slot: 'reserved', status: 'confirmed' });
  });

  it('未使用の確保枠を一般枠へ移すと、先着の待ち順で案内する', () => {
    const d = new Desk();
    expect(d.staff({ type: 'transferReserved', count: 1 }).ok).toBe(true);
    expect(d.state.slots.reserved.capacity).toBe(0);
    expect(d.state.slots.general.capacity).toBe(3);
    expect(d.pendingOffer('C')).toBeDefined();
    expect(d.queue('general')).toEqual(['D']);
  });
});

describe('ハンズオン', () => {
  /** C and D become on-site confirmed; C waits for X and Y, D waits for Y behind C. */
  function bothWaiting(): Desk {
    const d = new Desk();
    d.staff({ type: 'setCapacity', slot: 'general', capacity: 4 });
    for (const p of ['C', 'D'])
      d.as(p, { type: 'respondOffer', offerId: d.pendingOffer(p)!.id, accept: true });
    d.as('C', { type: 'applyHandson', slot: 'hx' });
    d.as('C', { type: 'applyHandson', slot: 'hy' });
    d.as('D', { type: 'applyHandson', slot: 'hy' });
    return d;
  }

  it('現地確定者だけが申し込める', () => {
    const d = new Desk();
    expect(d.as('E', { type: 'applyHandson', slot: 'hx' }).ok).toBe(false); // online
    expect(d.as('C', { type: 'applyHandson', slot: 'hx' }).ok).toBe(false); // waiting
    expect(d.as('A', { type: 'applyHandson', slot: 'hy' }).ok).toBe(false); // X already confirmed
  });

  it('X・Y両方で案内を受けられるが、片方を確定するともう片方の取り置きを解放して次の人に案内する', () => {
    const d = bothWaiting();
    d.as('A', { type: 'cancelEntry', entryId: 'H-0001' });
    d.as('B', { type: 'cancelEntry', entryId: 'H-0002' });
    const x = d.pendingOffer('C', 'hx')!;
    const y = d.pendingOffer('C', 'hy')!;
    expect(x && y).toBeTruthy();
    expect(d.pendingOffer('D', 'hy')).toBeUndefined();
    // Cancelling only the hands-on keeps the event registration.
    expect(d.main('A')).toMatchObject({ slot: 'general', status: 'confirmed' });

    expect(d.as('C', { type: 'respondOffer', offerId: x.id, accept: true }).ok).toBe(true);

    expect(
      d.state.entries.filter(
        (e) => e.personId === 'C' && e.status === 'confirmed' && e.slot !== 'general',
      ),
    ).toHaveLength(1);
    expect(d.state.offers.find((o) => o.id === y.id)!.status).toBe('closed');
    expect(d.entry(y.entryId)).toMatchObject({
      status: 'ended',
      endReason: 'otherHandsonConfirmed',
    });
    expect(d.pendingOffer('D', 'hy')).toBeDefined();
    expect(d.rejected(d.as('C', { type: 'respondOffer', offerId: y.id, accept: true })).code).toBe(
      'offer-closed',
    );
  });

  it('中止すると確定・待ち・回答待ちの全員に通知し、以後の操作を止める。本体の申込は維持する', () => {
    const d = bothWaiting();
    d.as('B', { type: 'cancelEntry', entryId: 'H-0002' }); // C is offered Y, D waits
    d.as('B', { type: 'applyHandson', slot: 'hy' }); // B waits behind D
    const offer = d.pendingOffer('C', 'hy')!;

    expect(d.staff({ type: 'cancelHandson', slot: 'hy', reason: '講師都合' }).ok).toBe(true);

    for (const p of ['B', 'C', 'D']) {
      expect(d.notes(p)).toContain('ハンズオンYは中止になりました');
      expect(d.main(p)!.status).toBe('confirmed');
    }
    expect(d.state.entries.filter((e) => e.slot === 'hy' && e.status !== 'ended')).toHaveLength(0);
    expect(d.as('C', { type: 'respondOffer', offerId: offer.id, accept: true }).ok).toBe(false);
    expect(d.as('B', { type: 'applyHandson', slot: 'hy' }).ok).toBe(false);
    // X is untouched until it is cancelled itself; then its confirmed person is told too.
    expect(d.entry('H-0001').status).toBe('confirmed');
    d.staff({ type: 'cancelHandson', slot: 'hx', reason: '講師都合' });
    expect(d.notes('A')).toContain('ハンズオンXは中止になりました');
    expect(d.main('A')!.status).toBe('confirmed');
  });
});

describe('定員変更', () => {
  it('減員で超過しても確定と取り置きは残り、超過数を出して新規確定と繰り上げを止める。取り置きの承諾はできる', () => {
    const d = new Desk();
    d.staff({ type: 'setCapacity', slot: 'general', capacity: 3 }); // C offered
    const offer = d.pendingOffer('C')!;
    d.staff({ type: 'setCapacity', slot: 'general', capacity: 1 });

    expect(seatUsage(d.state, 'general')).toMatchObject({
      capacity: 1,
      confirmed: 2,
      held: 1,
      overflow: 2,
      free: 0,
    });
    d.as('A', { type: 'cancelEntry', entryId: 'R-0001' });
    expect(seatUsage(d.state, 'general').overflow).toBe(1);
    expect(d.pendingOffer('D')).toBeUndefined();

    expect(d.as('C', { type: 'respondOffer', offerId: offer.id, accept: true }).ok).toBe(true);
    expect(d.main('C')!.status).toBe('confirmed');

    // Promotions resume only once a seat is really free.
    d.staff({ type: 'setCapacity', slot: 'general', capacity: 3 });
    expect(d.pendingOffer('D')).toBeDefined();
  });
});

describe('会場変更のお知らせ', () => {
  it('下書きは公開まで反映されず、公開は現地の対象者に1回だけ通知する', () => {
    const d = new Desk();
    const venueBefore = d.state.venue;
    d.staff({
      type: 'saveNoticeDraft',
      venue: '新宿カンファレンスルームB',
      message: '入口は2階です',
    });
    expect(d.state.venue).toBe(venueBefore);
    expect(noticeTargets(d.state).map((e) => e.personId)).toEqual(['A', 'B', 'C', 'D']);

    const rev = d.state.noticeDraft.rev;
    expect(d.staff({ type: 'publishNotice', draftRev: rev }).ok).toBe(true);
    expect(d.staff({ type: 'publishNotice', draftRev: rev }, 'S2')).toMatchObject({
      ok: true,
      noop: true,
    });

    expect(d.state.venue).toBe('新宿カンファレンスルームB');
    expect(d.state.notices).toHaveLength(1);
    const sent = d.state.notifications
      .filter((n) => n.kind === 'venueChange')
      .map((n) => n.personId);
    expect(sent).toEqual(['A', 'B', 'C', 'D']);
  });

  it('プレビュー後に別のスタッフが下書きを書き換えたら、古い版は公開できない', () => {
    const d = new Desk();
    d.staff({ type: 'saveNoticeDraft', venue: '会場1', message: '' });
    const seen = d.state.noticeDraft.rev;
    d.staff({ type: 'saveNoticeDraft', venue: '会場2', message: '' }, 'S2');
    expect(d.rejected(d.staff({ type: 'publishNotice', draftRev: seen })).code).toBe(
      'stale-preview',
    );
    expect(d.state.notices).toHaveLength(0);
  });
});

describe('オンラインのみへの切り替え', () => {
  const groups = (s: AppState) => {
    const i = onlineOnlyImpact(s);
    return [
      i.confirmed.length,
      i.waiting.length,
      i.awaiting.length,
      i.invites.length,
      i.handson.length,
    ];
  };

  it('プレビュー後に対象者が入れ替わると、人数が同じでも再確認を求める', () => {
    const d = new Desk();
    const seen = onlineOnlyImpact(d.state);
    const countsBefore = groups(d.state);
    d.as('C', { type: 'cancelEntry', entryId: 'R-0003' });
    d.as('F', { type: 'applyMain', slot: 'general' });
    expect(groups(d.state)).toEqual(countsBefore);

    const r = d.rejected(
      d.staff({ type: 'confirmOnlineOnly', expectedKeys: seen.keys, reason: '会場の設備故障' }),
    );
    expect(r.code).toBe('stale-preview');
    expect(r.changes!.join()).toContain('F 伊藤 陽菜');
    expect(d.state.onlineOnly).toBeUndefined();
    expect(d.main('A')!.status).toBe('confirmed');

    const fresh = onlineOnlyImpact(d.state);
    expect(
      d.staff({ type: 'confirmOnlineOnly', expectedKeys: fresh.keys, reason: '会場の設備故障' }).ok,
    ).toBe(true);
  });

  it('現地の申込・ハンズオン・案内・招待を終了して通知し、オンラインの確定と枠は変えない', () => {
    const d = new Desk();
    d.staff({ type: 'invite', personId: 'G', minutes: 30 });
    d.as('F', { type: 'applyMain', slot: 'online' });
    d.as('H', { type: 'applyMain', slot: 'online' }); // online is full: H waits
    const online = JSON.stringify(d.state.entries.filter((e) => e.slot === 'online'));
    const impact = onlineOnlyImpact(d.state);
    expect(impact.notifyPersonIds).toEqual(['A', 'B', 'C', 'D', 'G']);
    expect(groups(d.state)).toEqual([2, 2, 0, 1, 2]);

    d.staff({ type: 'confirmOnlineOnly', expectedKeys: impact.keys, reason: '会場の設備故障' });

    expect(d.state.entries.filter((e) => e.slot !== 'online' && e.status !== 'ended')).toHaveLength(
      0,
    );
    expect(d.state.offers.filter((o) => o.status === 'pending')).toHaveLength(0);
    expect(JSON.stringify(d.state.entries.filter((e) => e.slot === 'online'))).toBe(online);
    expect(d.queue('online')).toEqual(['H']);
    for (const p of impact.notifyPersonIds) {
      expect(d.notes(p)).toContain('現地開催は取りやめになりました(オンラインのみ)');
    }
    const op = d.state.history[d.state.history.length - 1];
    expect(op.effects[0].text).toContain('会場の設備故障');

    // Affected people may apply online themselves; nothing was reserved for them.
    expect(d.as('A', { type: 'applyMain', slot: 'online' }).ok).toBe(true);
    expect(d.queue('online')).toEqual(['H', 'A']);
    expect(d.as('B', { type: 'applyMain', slot: 'general' }).ok).toBe(false);
    expect(d.as('B', { type: 'applyHandson', slot: 'hy' }).ok).toBe(false);
  });

  it('受付開始後は切り替えられない', () => {
    const d = new Desk();
    const keys = onlineOnlyImpact(d.state).keys;
    d.advance(70);
    expect(hhmm(d.state.now)).toBe('19:10');
    expect(d.staff({ type: 'confirmOnlineOnly', expectedKeys: keys, reason: 'x' }).ok).toBe(false);
  });
});
