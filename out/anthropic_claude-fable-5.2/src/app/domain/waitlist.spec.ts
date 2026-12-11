import { at, hhmm } from './labels';
import { seatUsage } from './seats';
import { Desk } from './testing';

describe('デモデータ(標準シナリオ)', () => {
  it('18:00時点で、A・B確定/C・D待ち/E オンライン確定/X=A・Y=B/確保枠は未使用', () => {
    const d = new Desk();
    expect(hhmm(d.state.now)).toBe('18:00');
    expect([d.main('A')!.status, d.main('B')!.status]).toEqual(['confirmed', 'confirmed']);
    expect(d.queue('general')).toEqual(['C', 'D']);
    expect(d.main('E')).toMatchObject({ slot: 'online', status: 'confirmed' });
    expect(seatUsage(d.state, 'online')).toMatchObject({ capacity: 2, confirmed: 1, free: 1 });
    expect(seatUsage(d.state, 'reserved')).toMatchObject({ capacity: 1, confirmed: 0, held: 0 });
    expect(d.entry('H-0001')).toMatchObject({ personId: 'A', slot: 'hx', status: 'confirmed' });
    expect(d.entry('H-0002')).toMatchObject({ personId: 'B', slot: 'hy', status: 'confirmed' });
    for (const p of ['F', 'G', 'H']) expect(d.main(p)).toBeUndefined();
    const names = d.state.persons.map((p) => p.name);
    expect(names.filter((n) => n === names[0])).toHaveLength(2);
  });
});

describe('キャンセル待ちの繰り上げ', () => {
  it('90秒デモ: Aキャンセル→Cに案内→10分経過→Cの古い案内は承諾不可→Dが承諾', () => {
    const d = new Desk();
    expect(d.as('A', { type: 'cancelEntry', entryId: 'R-0001' }).ok).toBe(true);

    const offerC = d.pendingOffer('C')!;
    expect(hhmm(offerC.expiresAt)).toBe('18:10');
    expect(seatUsage(d.state, 'general')).toMatchObject({ confirmed: 1, held: 1, free: 0 });
    // Leaving on-site also released A's hands-on seat.
    expect(d.entry('H-0001')).toMatchObject({ status: 'ended', endReason: 'leftOnsite' });

    d.advance(10);
    const late = d.rejected(d.as('C', { type: 'respondOffer', offerId: offerC.id, accept: true }));
    expect(late.code).toBe('offer-expired');
    expect(d.main('C')).toBeUndefined();

    const offerD = d.pendingOffer('D')!;
    expect(hhmm(offerD.issuedAt)).toBe('18:10');
    expect(d.as('D', { type: 'respondOffer', offerId: offerD.id, accept: true }).ok).toBe(true);
    expect(d.main('D')).toMatchObject({ slot: 'general', status: 'confirmed' });
  });

  it('期限の1分前は承諾でき、期限ちょうどは承諾できない', () => {
    const early = new Desk();
    early.as('A', { type: 'cancelEntry', entryId: 'R-0001' });
    early.advance(9);
    expect(
      early.as('C', { type: 'respondOffer', offerId: early.pendingOffer('C')!.id, accept: true })
        .ok,
    ).toBe(true);

    const exact = new Desk();
    exact.as('A', { type: 'cancelEntry', entryId: 'R-0001' });
    const offer = exact.pendingOffer('C')!;
    exact.advance(10);
    expect(exact.state.now).toBe(offer.expiresAt);
    expect(
      exact.rejected(exact.as('C', { type: 'respondOffer', offerId: offer.id, accept: true })).code,
    ).toBe('offer-expired');
    expect(exact.main('C')).toBeUndefined();
  });

  it('承諾の判定自体が「期限ちょうど」を拒否する(時計処理に頼らない)', () => {
    const d = new Desk();
    d.as('A', { type: 'cancelEntry', entryId: 'R-0001' });
    const offer = d.pendingOffer('C')!;
    // Put the clock on the deadline without running the expiry event.
    d.state = { ...d.state, now: offer.expiresAt };
    const r = d.rejected(d.as('C', { type: 'respondOffer', offerId: offer.id, accept: true }));
    expect(r.code).toBe('offer-expired');
    expect(d.entry(offer.entryId).status).toBe('offered');
  });

  it('30分進めると、期限切れと次の案内が実際の発生時刻順に連続して起きる', () => {
    const d = new Desk();
    d.as('F', { type: 'applyMain', slot: 'general' });
    d.as('G', { type: 'applyMain', slot: 'general' });
    d.as('A', { type: 'cancelEntry', entryId: 'R-0001' });
    const before = d.state.history.length;

    d.advance(30);

    const offers = d.state.offers.map((o) => [
      o.personId,
      hhmm(o.issuedAt),
      hhmm(o.expiresAt),
      o.status,
    ]);
    expect(offers).toEqual([
      ['C', '18:00', '18:10', 'expired'],
      ['D', '18:10', '18:20', 'expired'],
      ['F', '18:20', '18:30', 'expired'],
      ['G', '18:30', '18:40', 'pending'],
    ]);
    const log = d.state.history.slice(before).map((op) => [hhmm(op.at), op.command]);
    expect(log).toEqual([
      ['18:10', 'expireOffer'],
      ['18:20', 'expireOffer'],
      ['18:30', 'expireOffer'],
      ['18:30', 'advanceTime'],
    ]);
    expect(
      d.state.notifications
        .filter((n) => n.kind === 'expired')
        .map((n) => [n.personId, hhmm(n.at)]),
    ).toEqual([
      ['C', '18:10'],
      ['D', '18:20'],
      ['F', '18:30'],
    ]);
    // One offer holds exactly one seat the whole time.
    expect(seatUsage(d.state, 'general')).toMatchObject({ confirmed: 1, held: 1, free: 0 });
  });

  it('辞退・期限切れの後に並び直すと最後尾。古い通知では新しい案内を承諾できない', () => {
    const d = new Desk();
    d.as('A', { type: 'cancelEntry', entryId: 'R-0001' });
    const oldOffer = d.pendingOffer('C')!;
    d.advance(10); // C expires, D is offered
    d.as('C', { type: 'applyMain', slot: 'general' });
    expect(d.queue('general')).toEqual(['C']);
    d.as('D', { type: 'respondOffer', offerId: d.pendingOffer('D')!.id, accept: false });

    const newOffer = d.pendingOffer('C')!;
    expect(newOffer.id).not.toBe(oldOffer.id);
    const r = d.rejected(d.as('C', { type: 'respondOffer', offerId: oldOffer.id, accept: true }));
    expect(r.code).toBe('offer-expired');
    expect(r.changes!.join()).toContain(newOffer.id);
    expect(d.main('C')!.status).toBe('offered');
    expect(d.as('C', { type: 'respondOffer', offerId: newOffer.id, accept: true }).ok).toBe(true);
  });

  it('案内の期限は「10分後」と「募集締切」の早い方', () => {
    const d = new Desk();
    d.advance(55);
    d.as('A', { type: 'cancelEntry', entryId: 'R-0001' });
    expect(hhmm(d.pendingOffer('C')!.expiresAt)).toBe('19:00');
  });

  it('満席の先着枠への申込は申込順で待ちに入り、空席は待っている人を優先する', () => {
    const d = new Desk();
    d.as('F', { type: 'applyMain', slot: 'general' });
    expect(d.queue('general')).toEqual(['C', 'D', 'F']);
    d.staff({ type: 'setCapacity', slot: 'general', capacity: 3 });
    // The new seat is held for C; a newcomer cannot take it.
    d.as('G', { type: 'applyMain', slot: 'general' });
    expect(d.main('G')!.status).toBe('waiting');
    expect(d.pendingOffer('C')).toBeDefined();
  });
});

describe('募集締切', () => {
  it('待ち・取り置きを終了し、確定者は維持。締切後は申込・変更・承諾ができない', () => {
    const d = new Desk();
    d.advance(55);
    d.as('A', { type: 'cancelEntry', entryId: 'R-0001' });
    const offer = d.pendingOffer('C')!;
    d.advance(5);

    expect(d.state.offers.find((o) => o.id === offer.id)!.status).toBe('closed');
    expect(d.main('C')).toBeUndefined();
    expect(d.main('D')).toBeUndefined();
    expect(d.main('B')!.status).toBe('confirmed');
    expect(d.main('E')!.status).toBe('confirmed');
    expect(d.notes('D')).toContain('募集締切: 現地一般枠の申込は終了しました');

    expect(
      d.rejected(d.as('C', { type: 'respondOffer', offerId: offer.id, accept: true })).code,
    ).toBe('offer-closed');
    expect(d.as('F', { type: 'applyMain', slot: 'online' }).ok).toBe(false);
    expect(d.as('E', { type: 'switchParticipation', to: 'general' }).ok).toBe(false);
    // A seat freed after the deadline is not offered to anyone.
    d.as('B', { type: 'cancelEntry', entryId: 'R-0002' });
    expect(d.state.offers.filter((o) => o.status === 'pending')).toHaveLength(0);
  });
});

describe('参加方法の変更', () => {
  it('満席(待ちあり)の現地への変更は拒否され、元のオンライン申込を維持する', () => {
    const d = new Desk();
    const before = d.main('E')!;
    const r = d.rejected(d.as('E', { type: 'switchParticipation', to: 'general' }));
    expect(r.message).toContain('元の申込');
    expect(d.main('E')).toEqual(before);
    expect(seatUsage(d.state, 'online').confirmed).toBe(1);
  });

  it('増えた席は待っている人のために取り置かれ、変更で追い越せない', () => {
    const d = new Desk();
    d.staff({ type: 'setCapacity', slot: 'general', capacity: 3 });
    expect(d.as('E', { type: 'switchParticipation', to: 'general' }).ok).toBe(false);
    expect(d.main('E')).toMatchObject({ slot: 'online', status: 'confirmed' });
    expect(d.pendingOffer('C')).toBeDefined();
  });

  it('定員超過中の枠へは変更できない', () => {
    const d = new Desk();
    d.staff({ type: 'setCapacity', slot: 'online', capacity: 1 });
    d.as('F', { type: 'applyMain', slot: 'online' }); // waits
    d.staff({ type: 'setCapacity', slot: 'online', capacity: 3 }); // F is offered, 1 seat still free
    d.as('G', { type: 'applyMain', slot: 'online' }); // takes the free seat directly
    d.staff({ type: 'setCapacity', slot: 'online', capacity: 2 }); // overflow 1
    expect(seatUsage(d.state, 'online')).toMatchObject({ overflow: 1, free: 0 });
    expect(d.as('A', { type: 'switchParticipation', to: 'online' }).ok).toBe(false);
    expect(d.main('A')).toMatchObject({ slot: 'general', status: 'confirmed' });
  });

  it('現地→オンラインに変えると、現地枠とハンズオン枠を解放して各枠で繰り上げる', () => {
    const d = new Desk();
    d.staff({ type: 'setCapacity', slot: 'general', capacity: 3 });
    d.as('C', { type: 'respondOffer', offerId: d.pendingOffer('C')!.id, accept: true });
    d.as('C', { type: 'applyHandson', slot: 'hx' }); // waits behind A

    expect(d.as('A', { type: 'switchParticipation', to: 'online' }).ok).toBe(true);
    expect(d.main('A')).toMatchObject({ slot: 'online', status: 'confirmed' });
    expect(d.entry('R-0001')).toMatchObject({ status: 'ended', endReason: 'switched' });
    expect(d.entry('H-0001')).toMatchObject({ status: 'ended', endReason: 'leftOnsite' });
    expect(d.pendingOffer('D', 'general')).toBeDefined();
    expect(d.pendingOffer('C', 'hx')).toBeDefined();
    // The whole ripple is one history record.
    const op = d.state.history[d.state.history.length - 1];
    expect(op.command).toBe('switchParticipation');
    expect(op.effects.map((e) => e.slot)).toEqual(
      expect.arrayContaining(['general', 'hx', 'online']),
    );
  });
});

describe('一人一申込', () => {
  it('現地・オンライン・招待のどのルートでも、有効な申込を二重に持てない', () => {
    const d = new Desk();
    expect(d.as('C', { type: 'applyMain', slot: 'online' }).ok).toBe(false); // waiting on-site
    expect(d.as('E', { type: 'applyMain', slot: 'general' }).ok).toBe(false); // confirmed online
    expect(d.staff({ type: 'invite', personId: 'A', minutes: 30 }).ok).toBe(false);
    d.staff({ type: 'invite', personId: 'F', minutes: 30 });
    expect(d.as('F', { type: 'applyMain', slot: 'online' }).ok).toBe(false); // seat on hold
    expect(d.state.entries.filter((e) => e.personId === 'F')).toHaveLength(1);
  });
});

describe('操作履歴', () => {
  it('「Aのキャンセル → 現地枠の解放 → Cへの通知」を1件の履歴で追える', () => {
    const d = new Desk();
    d.as('A', { type: 'cancelEntry', entryId: 'R-0001' });
    const op = d.state.history[d.state.history.length - 1];
    expect(op.actor).toEqual({ kind: 'participant', id: 'A' });
    expect(op.at).toBe(at('18:00'));
    const text = op.effects.map((e) => e.text);
    const released = text.findIndex((t) => t.includes('現地一般枠') && t.includes('1席解放'));
    const offered = text.findIndex((t) => t.includes('C 鈴木 葵') && t.includes('繰り上げ案内'));
    const notified = text.findIndex((t) => t.includes('C 鈴木 葵 へ通知'));
    expect(released).toBeGreaterThanOrEqual(0);
    expect(offered).toBeGreaterThan(released);
    expect(notified).toBeGreaterThan(offered);
  });

  it('拒否された操作は状態を変えず、理由つきで履歴に残る。入力の状態オブジェクトも変更しない', () => {
    const d = new Desk();
    const snapshot = JSON.stringify(d.state);
    const before = d.state;
    d.as('E', { type: 'switchParticipation', to: 'general' });
    expect(JSON.stringify(before)).toBe(snapshot);
    const op = d.state.history[d.state.history.length - 1];
    expect(op.outcome).toBe('rejected');
    expect(d.state.entries).toEqual(before.entries);
  });

  it('既読と回答済みは別: 既読にしても案内は回答待ちのまま', () => {
    const d = new Desk();
    d.as('A', { type: 'cancelEntry', entryId: 'R-0001' });
    const n = d.state.notifications.find((x) => x.personId === 'C' && x.offerId)!;
    d.as('C', { type: 'markRead', notificationId: n.id });
    expect(d.state.notifications.find((x) => x.id === n.id)!.readAt).toBeDefined();
    expect(d.pendingOffer('C')!.status).toBe('pending');
  });
});
