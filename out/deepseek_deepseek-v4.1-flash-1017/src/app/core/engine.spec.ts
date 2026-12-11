import { describe, expect, it } from 'vitest';
import { EventEngine } from './engine';
import { Registration, RouteId } from './models';
import { createScenarioState, hhmm } from './seed';

function engine(scenario: 'demo' | 'lottery' | 'checkin' = 'demo'): EventEngine {
  return new EventEngine(createScenarioState(scenario));
}

function reg(engine: EventEngine, id: string): Registration {
  const found = engine.registrationById(id);
  if (!found) {
    throw new Error(`registration not found: ${id}`);
  }
  return found;
}

function activeRegs(engine: EventEngine, userId: string, routeId: RouteId): Registration[] {
  return engine
    .registrationsForUser(userId)
    .filter((r) => r.routeId === routeId && r.status !== 'ended');
}

function promotionsFor(engine: EventEngine, userId: string) {
  return engine.s.notifications.filter((n) => n.userId === userId && n.type === 'promotion');
}

describe('期限と繰り上げ', () => {
  it('案内期限ちょうどの承諾を拒否し、次の人へ案内する', () => {
    const e = engine();
    expect(e.cancelEventRegistration('A', 'V-1001', 'A').ok).toBe(true);

    const c = reg(e, 'V-1003');
    expect(c.status).toBe('offered');
    expect(c.offer?.expiresAt).toBe(hhmm(18, 10));
    const oldToken = c.offer?.token;

    const advanced = e.advanceTime(10, 'staff1');
    expect(advanced.ok).toBe(true);
    expect(e.s.now).toBe(hhmm(18, 10));

    const cAfter = reg(e, 'V-1003');
    expect(cAfter.status).toBe('ended');
    expect(cAfter.endReason).toBe('expired');

    const d = reg(e, 'V-1004');
    expect(d.status).toBe('offered');
    expect(d.offer?.offeredAt).toBe(hhmm(18, 10));

    const deadlineAcceptance = e.acceptOffer('C', oldToken ?? '', 'C');
    expect(deadlineAcceptance.ok).toBe(false);
    expect(deadlineAcceptance.message).toContain('期限');

    const dAcceptance = e.acceptOffer('D', d.offer?.token ?? '', 'D');
    expect(dAcceptance.ok).toBe(true);
    expect(reg(e, 'V-1004').status).toBe('confirmed');
  });

  it('10分進めるとCの期限切れ→D、30分一括ではC→D→Fと連続して繰り上げる', () => {
    const e = engine();

    expect(e.applyToRoute('F', 'venue_general', 'F').ok).toBe(true);
    const fReg = activeRegs(e, 'F', 'venue_general')[0];
    expect(fReg.status).toBe('waiting');

    expect(e.cancelEventRegistration('A', 'V-1001', 'A').ok).toBe(true);
    expect(reg(e, 'V-1003').status).toBe('offered');

    const advanced = e.advanceTime(30, 'staff1');
    expect(advanced.ok).toBe(true);
    expect(e.s.now).toBe(hhmm(18, 30));

    for (const id of ['V-1003', 'V-1004', fReg.id]) {
      const r = reg(e, id);
      expect(r.status).toBe('ended');
      expect(r.endReason).toBe('expired');
    }

    const cOffer = promotionsFor(e, 'C');
    const dOffer = promotionsFor(e, 'D');
    const fOffer = promotionsFor(e, 'F');
    expect(cOffer).toHaveLength(1);
    expect(cOffer[0].createdAt).toBe(hhmm(18, 0));
    expect(dOffer).toHaveLength(1);
    expect(dOffer[0].createdAt).toBe(hhmm(18, 10));
    expect(fOffer).toHaveLength(1);
    expect(fOffer[0].createdAt).toBe(hhmm(18, 20));
  });

  it('同じ人に新しい案内が出ても、古い通知トークンでは承諾できない', () => {
    const e = engine();
    expect(e.cancelEventRegistration('A', 'V-1001', 'A').ok).toBe(true);
    const c1 = reg(e, 'V-1003');
    const oldToken = c1.offer?.token ?? '';
    expect(e.advanceTime(10, 'staff1').ok).toBe(true);

    expect(e.applyToRoute('C', 'venue_general', 'C').ok).toBe(true);
    const d = reg(e, 'V-1004');
    expect(e.declineOffer('D', d.offer?.token ?? '', 'D').ok).toBe(true);

    const c2 = activeRegs(e, 'C', 'venue_general').find((r) => r.status === 'offered');
    expect(c2).toBeDefined();
    const newToken = c2?.offer?.token ?? '';
    expect(newToken).not.toBe(oldToken);

    const oldAttempt = e.acceptOffer('C', oldToken, 'C');
    expect(oldAttempt.ok).toBe(false);
    const newAttempt = e.acceptOffer('C', newToken, 'C');
    expect(newAttempt.ok).toBe(true);
  });
});

describe('参加方法変更とハンズオン', () => {
  it('変更先が満席なら元の申込を維持する', () => {
    const e = engine();
    expect(e.cancelEventRegistration('C', 'V-1003', 'C').ok).toBe(true);
    expect(e.cancelEventRegistration('D', 'V-1004', 'D').ok).toBe(true);

    const before = reg(e, 'O-1005');
    expect(before.status).toBe('confirmed');
    const result = e.changeMethod('E', 'venue_general', 'E');
    expect(result.ok).toBe(false);

    const after = reg(e, 'O-1005');
    expect(after.status).toBe('confirmed');
    expect(after.routeId).toBe('online');
    expect(e.activeEventRegistrations('E')).toHaveLength(1);
  });

  it('片方のハンズオンを確定すると、もう片方の待ちと取り置きを解放する', () => {
    const e = engine();
    const originalX = reg(e, 'X-1006');
    originalX.status = 'ended';
    originalX.endReason = 'cancelled';

    expect(e.setCapacity('hands_on_x', 0, 'staff1').ok).toBe(true);
    expect(e.setCapacity('hands_on_y', 0, 'staff1').ok).toBe(true);
    expect(e.applyHandsOn('A', 'hands_on_x', 'A').ok).toBe(true);
    expect(e.applyHandsOn('A', 'hands_on_y', 'A').ok).toBe(true);

    expect(e.setCapacity('hands_on_y', 2, 'staff1').ok).toBe(true);
    expect(e.setCapacity('hands_on_x', 1, 'staff1').ok).toBe(true);

    const offers = activeRegs(e, 'A', 'hands_on_x')
      .concat(activeRegs(e, 'A', 'hands_on_y'))
      .filter((r) => r.status === 'offered');
    expect(offers).toHaveLength(2);

    const xOffer = offers.find((r) => r.routeId === 'hands_on_x');
    const yReg = activeRegs(e, 'A', 'hands_on_y')[0];
    expect(xOffer?.offer).toBeDefined();

    const accepted = e.acceptOffer('A', xOffer?.offer?.token ?? '', 'A');
    expect(accepted.ok).toBe(true);
    expect(activeRegs(e, 'A', 'hands_on_x')[0].status).toBe('confirmed');
    expect(reg(e, yReg.id).status).toBe('ended');
    expect(reg(e, yReg.id).endReason).toBe('other_hands_on_confirmed');
  });
});

describe('古いプレビューの拒否', () => {
  it('応募者が変わった古い抽選プレビューは公開できない', () => {
    const e = engine('lottery');
    const preview = e.previewLottery('seed-2026', 2, 'staff1');
    expect(preview.ok).toBe(true);
    const key = preview.data?.key ?? '';

    expect(e.cancelEventRegistration('A', 'V-1001', 'A').ok).toBe(true);

    const oldPublish = e.publishLottery(key, 'staff1');
    expect(oldPublish.ok).toBe(false);
    expect(oldPublish.message).toContain('変わった');
    expect(e.route('venue_general').resultsPublished).toBe(false);
  });

  it('定員が変わった古い抽選プレビューは公開できない', () => {
    const e = engine('lottery');
    const preview = e.previewLottery('seed-2026', 2, 'staff1');
    expect(preview.ok).toBe(true);
    const key = preview.data?.key ?? '';

    expect(e.setCapacity('venue_general', 3, 'staff1').ok).toBe(true);

    const oldPublish = e.publishLottery(key, 'staff1');
    expect(oldPublish.ok).toBe(false);
    expect(oldPublish.message).toContain('定員');
  });

  it('抽選公開は同一keyの再公開で通知を二重にしない', () => {
    const e = engine('lottery');
    const preview = e.previewLottery('seed-2026', 2, 'staff1');
    const key = preview.data?.key ?? '';
    expect(e.publishLottery(key, 'staff1').ok).toBe(true);
    const before = e.s.notifications.filter((n) => n.type === 'lottery').length;

    const again = e.publishLottery(key, 'staff1');
    expect(again.ok).toBe(true);
    const after = e.s.notifications.filter((n) => n.type === 'lottery').length;
    expect(after).toBe(before);
    expect(e.route('venue_general').resultsPublished).toBe(true);
  });

  it('対象者が入れ替わった古い開催変更プレビューは拒否し、再プレビュー後は確定できる', () => {
    const e = engine();
    const preview = e.previewVenueOnline('staff1');
    expect(preview.ok).toBe(true);
    const oldKey = preview.data?.key ?? '';
    expect(preview.data?.general.map((p) => p.registrationId)).toContain('V-1001');

    expect(e.cancelEventRegistration('A', 'V-1001', 'A').ok).toBe(true);
    const rejected = e.confirmVenueOnline(oldKey, 'staff1');
    expect(rejected.ok).toBe(false);
    expect(rejected.message).toContain('変わった');
    expect(e.s.event.venueOnlineOnly).toBe(false);

    const current = e.computeVenueOnlinePreview();
    expect(current.general.map((p) => p.registrationId)).not.toContain('V-1001');

    const fresh = e.previewVenueOnline('staff1');
    expect(fresh.ok).toBe(true);
    const accepted = e.confirmVenueOnline(fresh.data?.key ?? '', 'staff1');
    expect(accepted.ok).toBe(true);
    expect(e.s.event.venueOnlineOnly).toBe(true);
    expect(reg(e, 'O-1005').status).toBe('confirmed');
  });
});

describe('受付・一括受付・欠席', () => {
  it('一括受付を再実行しても最新状態で再判定し、受付人数を増やさない', () => {
    const e = engine('checkin');
    expect(e.s.now).toBe(hhmm(19, 10));
    const text = 'V-1001\nV-1002\nV-1003\nV-1004\nV-1002\nV-9999';

    const preview = e.previewBulkCheckIn(text);
    expect(preview.find((r) => r.line === 'V-1001')?.status).toBe('checked_in');
    expect(preview.find((r) => r.line === 'V-1002')?.status).toBe('available');
    expect(preview.filter((r) => r.status === 'duplicate_input')).toHaveLength(1);
    expect(preview.find((r) => r.line === 'V-9999')?.status).toBe('not_found');

    const first = e.bulkCheckIn(text, 'staff1');
    expect(first.ok).toBe(true);
    expect(first.data?.filter((r) => r.status === 'available')).toHaveLength(3);

    const checkedInAfterFirst = e.s.registrations.filter((r) => r.checkedIn).length;
    expect(checkedInAfterFirst).toBe(4);
    const firstCheckedAt = reg(e, 'V-1002').checkedInAt;
    expect(firstCheckedAt).toBe(hhmm(19, 10));

    expect(e.advanceTime(1, 'staff1').ok).toBe(true);
    const second = e.bulkCheckIn(text, 'staff1');
    expect(second.ok).toBe(true);
    expect(second.data?.filter((r) => r.status === 'available')).toHaveLength(0);
    expect(second.data?.find((r) => r.line === 'V-1002')?.status).toBe('checked_in');

    const checkedInAfterSecond = e.s.registrations.filter((r) => r.checkedIn).length;
    expect(checkedInAfterSecond).toBe(4);
    expect(reg(e, 'V-1002').checkedInAt).toBe(firstCheckedAt);
  });

  it('受付と欠席扱いが競合したら欠席にできず、欠席後は復活できない', () => {
    const e = engine('checkin');
    expect(e.advanceTime(20, 'staff1').ok).toBe(true);
    expect(e.s.now).toBe(hhmm(19, 30));

    const b = reg(e, 'V-1002');
    const expectedCheckedIn = b.checkedIn;
    expect(expectedCheckedIn).toBe(false);
    expect(e.checkIn('V-1002', 'staff2').ok).toBe(true);

    const conflict = e.markNoShow('V-1002', '確認後に受付', 'staff1', expectedCheckedIn);
    expect(conflict.ok).toBe(false);
    expect(conflict.message).toContain('受付');
    expect(reg(e, 'V-1002').noShow).toBe(false);

    expect(e.markNoShow('V-1003', '無断欠席', 'staff1', false).ok).toBe(true);
    expect(e.dayOfSummary()).toEqual({ noShowCount: 1, used: 0, available: 1 });
    const walkIn = e.addDayOfWalkIn('飛び入り 一郎', 'staff1');
    expect(walkIn.ok).toBe(true);
    expect(e.dayOfSummary()).toEqual({ noShowCount: 1, used: 1, available: 0 });
    expect(e.checkIn('V-1003', 'staff1').ok).toBe(false);
    expect(e.addDayOfWalkIn('二番目の飛び入り', 'staff1').ok).toBe(false);
  });

  it('減員で超過しても既存の確定・取り置きを残し、追加の繰り上げを止める', () => {
    const e = engine();
    expect(e.cancelEventRegistration('A', 'V-1001', 'A').ok).toBe(true);
    expect(reg(e, 'V-1003').status).toBe('offered');

    expect(e.setCapacity('venue_general', 1, 'staff1').ok).toBe(true);
    expect(e.overage('venue_general')).toBe(1);
    expect(reg(e, 'V-1004').status).toBe('waiting');

    expect(e.acceptOffer('C', reg(e, 'V-1003').offer?.token ?? '', 'C').ok).toBe(true);
    expect(reg(e, 'V-1003').status).toBe('confirmed');
    expect(reg(e, 'V-1004').status).toBe('waiting');
    expect(e.overage('venue_general')).toBe(1);
  });
});
