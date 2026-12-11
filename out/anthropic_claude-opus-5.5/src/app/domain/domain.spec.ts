import {
  CommandResult,
  EventState,
  acceptHold,
  admitWalkin,
  advanceTime,
  applyHandson,
  applyMain,
  bulkCheckIn,
  cancelEntry,
  cancelHandsonSession,
  checkIn,
  classifyBulk,
  confirmOnlineOnly,
  createScenario,
  declineHold,
  freeSeats,
  hhmm,
  invite,
  markAbsent,
  onsiteRosterCsv,
  overflow,
  previewAnnouncement,
  previewLottery,
  previewOnlineOnly,
  publishAnnouncement,
  publishLottery,
  restoreAbsent,
  searchCheckin,
  setCapacity,
  switchMode,
  transferReserved,
  waitlist,
} from './index';

type Outcome = { state: EventState; result: CommandResult<unknown> };

function ok(o: Outcome): EventState {
  if (!o.result.ok) throw new Error(`expected ok: ${o.result.message} ${o.result.details.join(' / ')}`);
  return o.state;
}
function ng(o: Outcome, pattern: RegExp, before: EventState): CommandResult<unknown> {
  expect(o.result.ok).toBe(false);
  expect(o.result.message + ' ' + o.result.details.join(' ')).toMatch(pattern);
  expect(o.state).toBe(before); // rejected commands never change anything
  return o.result;
}
const entry = (s: EventState, id: string) => s.entries.find((e) => e.id === id)!;
const byPerson = (s: EventState, personId: string, slot: string) =>
  s.entries.filter((e) => e.personId === personId && e.slot === slot).at(-1)!;
const offerNotice = (s: EventState, personId: string) => s.notices.filter((n) => n.personId === personId && n.ref).at(-1)!;

describe('90秒デモ: Aキャンセル → C案内 → 10分 → Cの古い案内は不可 → D承諾', () => {
  it('cascades through the waitlist and records the chain in one history entry', () => {
    let s = createScenario('standard');
    s = ok(cancelEntry(s, 'A', 'R-1'));
    const c = entry(s, 'R-3');
    expect(c.status).toBe('offered');
    expect(hhmm(c.hold!.expiresAt)).toBe('18:10');
    const cancelLog = s.log.at(-1)!;
    const chain = cancelLog.effects.map((e) => e.text).join('\n');
    expect(chain).toMatch(/現地一般枠: A .*キャンセル済み・1席解放/);
    expect(chain).toMatch(/ハンズオンX: A .*キャンセル済み・1席解放/);
    expect(chain).toMatch(/C 上田 千尋 へ通知/);

    const cNotice = offerNotice(s, 'C');
    s = ok(advanceTime(s, 'S1', 10));
    expect(entry(s, 'R-3').status).toBe('expired');
    expect(entry(s, 'R-4').status).toBe('offered');

    ng(acceptHold(s, 'C', cNotice.ref!.entryId, cNotice.ref!.holdId), /もう有効ではありません/, s);

    const dNotice = offerNotice(s, 'D');
    s = ok(acceptHold(s, 'D', dNotice.ref!.entryId, dNotice.ref!.holdId));
    expect(entry(s, 'R-4').status).toBe('confirmed');
    expect(s.notices.find((n) => n.id === dNotice.id)!.answered).toBe(true);
  });
});

describe('回答期限', () => {
  it('accepts one minute before the deadline', () => {
    let s = ok(cancelEntry(createScenario('standard'), 'A', 'R-1'));
    s = ok(advanceTime(s, 'S1', 9));
    const n = offerNotice(s, 'C');
    expect(ok(acceptHold(s, 'C', n.ref!.entryId, n.ref!.holdId)).entries.find((e) => e.id === 'R-3')!.status).toBe('confirmed');
  });

  it('rejects acceptance exactly at the deadline', () => {
    const s = ok(cancelEntry(createScenario('standard'), 'A', 'R-1'));
    const n = offerNotice(s, 'C');
    // Before the time loop runs, the hold is still "offered" but now === expiresAt.
    const atDeadline = structuredClone(s);
    atDeadline.now = entry(s, 'R-3').hold!.expiresAt;
    ng(acceptHold(atDeadline, 'C', n.ref!.entryId, n.ref!.holdId), /期限ちょうど/, atDeadline);
    // And through the normal path: advancing to 18:10 expires it first.
    const advanced = ok(advanceTime(s, 'S1', 10));
    ng(acceptHold(advanced, 'C', n.ref!.entryId, n.ref!.holdId), /もう有効ではありません/, advanced);
  });

  it('an old notice cannot accept a newer hold for the same person (re-joins go to the tail)', () => {
    let s = ok(cancelEntry(createScenario('standard'), 'A', 'R-1'));
    const first = offerNotice(s, 'C');
    s = ok(advanceTime(s, 'S1', 10)); // C expired, D offered
    s = ok(applyMain(s, 'C', 'general')); // C re-joins at the tail
    const cNew = byPerson(s, 'C', 'general');
    expect(cNew.status).toBe('waiting');
    s = ok(declineHold(s, 'D', offerNotice(s, 'D').ref!.entryId, offerNotice(s, 'D').ref!.holdId));
    const second = offerNotice(s, 'C');
    expect(second.ref!.holdId).not.toBe(first.ref!.holdId);
    ng(acceptHold(s, 'C', cNew.id, first.ref!.holdId), /古い通知からは承諾できません/, s);
    expect(ok(acceptHold(s, 'C', cNew.id, second.ref!.holdId)).entries.find((e) => e.id === cNew.id)!.status).toBe('confirmed');
  });
});

describe('30分進めた場合の連続繰り上げ', () => {
  it('processes each expiry at its own time, in order', () => {
    let s = createScenario('standard');
    s = ok(applyMain(s, 'F', 'general')); // 3rd in line
    s = ok(cancelEntry(s, 'A', 'R-1'));
    s = ok(advanceTime(s, 'S1', 30));
    expect(hhmm(s.now)).toBe('18:30');
    const effects = s.log.at(-1)!.effects;
    const offers = effects.filter((e) => e.text.startsWith('現地一般枠:') && e.text.includes('に繰り上げ案内')).map((e) => `${hhmm(e.at)} ${e.text.slice(0, 12)}`);
    expect(offers).toEqual(['18:10 現地一般枠: D 江口 ', '18:20 現地一般枠: F 加藤 ']);
    const expiries = effects.filter((e) => e.text.includes('期限切れ') && e.text.includes('現地一般枠:')).map((e) => hhmm(e.at));
    expect(expiries).toEqual(['18:10', '18:20', '18:30']);
    expect(waitlist(s, 'general')).toHaveLength(0);
    expect(freeSeats(s, 'general')).toBe(1);
  });

  it('stops promotions at the recruitment deadline and keeps confirmed seats', () => {
    let s = ok(cancelEntry(createScenario('standard'), 'A', 'R-1'));
    s = ok(advanceTime(s, 'S1', 5)); // 18:05: C holds until 18:10
    s = { ...s, schedule: { ...s.schedule, recruitEnd: 18 * 60 + 15 } };
    s = ok(advanceTime(s, 'S1', 30));
    expect(entry(s, 'R-3').status).toBe('expired');
    // D was offered at 18:10 with the hold capped at the 18:15 deadline; holds due at the deadline
    // are expired before the close runs, and no one is offered after it.
    expect(entry(s, 'R-4').status).toBe('expired');
    expect(s.entries.some((e) => e.status === 'offered' || e.status === 'waiting')).toBe(false);
    expect(entry(s, 'R-2').status).toBe('confirmed');
    expect(s.recruitClosed).toBe(true);
    ng(applyMain(s, 'F', 'online'), /募集締切/, s);
  });
});

describe('参加方法の変更', () => {
  it('keeps the original registration when the target is full', () => {
    let s = ok(applyMain(createScenario('standard'), 'F', 'online')); // online now 2/2
    const r = ng(switchMode(s, 'A', 'online'), /空きがありません/, s);
    expect(r.details).toContain('元の申込を維持しました');
    expect(entry(s, 'R-1').status).toBe('confirmed');
    expect(entry(s, 'HX-6').status).toBe('confirmed');
  });

  it('refuses to overtake people waiting for the target slot', () => {
    const s = createScenario('standard');
    ng(switchMode(s, 'E', 'general'), /待っている人が 2 人/, s);
  });

  it('leaving the venue releases hands-on and refills both slots', () => {
    let s = createScenario('standard');
    s = ok(switchMode(s, 'A', 'online'));
    expect(byPerson(s, 'A', 'online').status).toBe('confirmed');
    expect(entry(s, 'R-1').status).toBe('cancelled');
    expect(entry(s, 'HX-6').status).toBe('cancelled');
    expect(entry(s, 'R-3').status).toBe('offered');
  });

  it('one person cannot hold two main-event routes', () => {
    const s = createScenario('standard');
    ng(applyMain(s, 'C', 'online'), /すでに有効な申込/, s);
    ng(invite(s, 'S1', 'C', 30), /すでに有効な申込/, s);
  });
});

describe('ハンズオン', () => {
  it('confirming one session releases the other session’s hold and offers it to the next person', () => {
    let s = createScenario('standard');
    s = ok(setCapacity(s, 'S1', 'general', 4));
    for (const p of ['C', 'D']) {
      const n = offerNotice(s, p);
      s = ok(acceptHold(s, p, n.ref!.entryId, n.ref!.holdId));
    }
    s = ok(applyHandson(s, 'C', 'X'));
    s = ok(applyHandson(s, 'D', 'X'));
    s = ok(applyHandson(s, 'C', 'Y'));
    s = ok(setCapacity(s, 'S1', 'X', 2)); // C offered X
    s = ok(setCapacity(s, 'S1', 'Y', 2)); // C offered Y
    expect(byPerson(s, 'C', 'X').status).toBe('offered');
    expect(byPerson(s, 'C', 'Y').status).toBe('offered');
    const y = byPerson(s, 'C', 'Y');
    s = ok(acceptHold(s, 'C', y.id, y.hold!.id));
    expect(byPerson(s, 'C', 'Y').status).toBe('confirmed');
    expect(byPerson(s, 'C', 'X').status).toBe('cancelled');
    expect(byPerson(s, 'D', 'X').status).toBe('offered');
  });

  it('only onsite-confirmed people can apply', () => {
    const s = createScenario('standard');
    ng(applyHandson(s, 'E', 'X'), /現地参加が確定/, s);
  });

  it('cancelling a session ends it for everyone but keeps their main registration', () => {
    let s = ok(cancelHandsonSession(createScenario('standard'), 'S1', 'X', '講師急病'));
    expect(entry(s, 'HX-6').status).toBe('ended');
    expect(entry(s, 'R-1').status).toBe('confirmed');
    expect(s.notices.some((n) => n.personId === 'A' && n.title.includes('中止'))).toBe(true);
    ng(applyHandson(s, 'B', 'X'), /中止/, s);
  });
});

describe('定員変更', () => {
  it('shows overflow, keeps existing seats/holds, and stops new promotions until a seat frees', () => {
    let s = ok(cancelEntry(createScenario('standard'), 'A', 'R-1')); // C offered
    s = ok(setCapacity(s, 'S1', 'general', 1)); // B + C(hold) = 2 > 1
    expect(overflow(s, 'general')).toBe(1);
    const n = offerNotice(s, 'C');
    s = ok(acceptHold(s, 'C', n.ref!.entryId, n.ref!.holdId)); // existing hold still accepted
    s = ok(cancelEntry(s, 'B', 'R-2')); // back to 1/1 → no promotion
    expect(entry(s, 'R-4').status).toBe('waiting');
    expect(overflow(s, 'general')).toBe(0);
  });
});

describe('抽選', () => {
  it('is deterministic for the same applicants/seats/seed', () => {
    const s = createScenario('lottery');
    expect(previewLottery(s, 'abc')).toEqual(previewLottery(s, 'abc'));
    expect(previewLottery(s, 'abc').ranking).not.toEqual(previewLottery(s, 'xyz').ranking);
  });

  it('refuses an old preview after applicants or capacity change', () => {
    let s = createScenario('lottery');
    const old = previewLottery(s, 'abc');
    const afterApply = ok(applyMain(s, 'H', 'general'));
    ng(publishLottery(afterApply, 'S1', old), /応募者が増えた: R-101/, afterApply);
    const afterCap = ok(setCapacity(s, 'S1', 'general', 3));
    ng(publishLottery(afterCap, 'S1', old), /当選枠: 2 → 3/, afterCap);
    s = ok(publishLottery(s, 'S1', old));
    expect(s.lottery?.fingerprint).toBe(old.fingerprint);
  });

  it('publishing twice changes nothing and sends no extra notices', () => {
    const s0 = createScenario('lottery');
    const p = previewLottery(s0, 'abc');
    const s1 = ok(publishLottery(s0, 'S1', p));
    const s2 = ok(publishLottery(s1, 'S1', p));
    expect(s2.notices.length).toBe(s1.notices.length);
    expect(s2.entries).toEqual(s1.entries);
  });

  it('keeps lottery rank order after cancellations and reserved-seat transfers', () => {
    let s = createScenario('lottery');
    const p = previewLottery(s, 'abc');
    s = ok(publishLottery(s, 'S1', p));
    const [w1, , l1, l2] = p.ranking;
    s = ok(applyMain(s, 'H', 'general')); // joins after every ranked loser
    s = ok(cancelEntry(s, w1.personId, w1.entryId));
    expect(entry(s, l1.entryId).status).toBe('offered');
    s = ok(transferReserved(s, 'S1', 1));
    expect(entry(s, l2.entryId).status).toBe('offered');
    expect(byPerson(s, 'H', 'general').status).toBe('waiting');
  });
});

describe('現地開催の取りやめ', () => {
  it('rejects a stale preview even when the number of affected people is unchanged', () => {
    let s = createScenario('standard');
    const preview = previewOnlineOnly(s);
    s = ok(cancelEntry(s, 'D', 'R-4'));
    s = ok(applyMain(s, 'F', 'general'));
    expect(previewOnlineOnly(s).items.length).toBe(preview.items.length);
    const r = ng(confirmOnlineOnly(s, 'S1', preview, '会場の設備故障'), /影響対象が変わりました/, s);
    expect(r.details.join('\n')).toMatch(/新たに対象: F/);
    expect(r.details.join('\n')).toMatch(/対象から外れた\/変化: D/);
  });

  it('ends onsite entries, keeps online, notifies, and does not consume online seats', () => {
    let s = createScenario('standard');
    s = ok(confirmOnlineOnly(s, 'S1', previewOnlineOnly(s), '会場の設備故障'));
    expect(s.entries.filter((e) => e.slot !== 'online').every((e) => e.status === 'ended')).toBe(true);
    expect(entry(s, 'R-5').status).toBe('confirmed');
    expect(freeSeats(s, 'online')).toBe(1);
    expect(s.log.at(-1)!.reason).toBe('会場の設備故障');
    expect(new Set(s.notices.filter((n) => n.kind === 'cancelled').map((n) => n.personId))).toEqual(new Set(['A', 'B', 'C', 'D']));
    s = ok(applyMain(s, 'C', 'online'));
    expect(byPerson(s, 'C', 'online').status).toBe('confirmed');
  });
});

describe('会場変更のお知らせ', () => {
  it('does not duplicate notices when the same publish is repeated', () => {
    const s0 = createScenario('standard');
    const p = previewAnnouncement(s0);
    const s1 = ok(publishAnnouncement(s0, 'S1', p));
    const s2 = ok(publishAnnouncement(s1, 'S2', p));
    expect(s1.notices.filter((n) => n.kind === 'venue')).toHaveLength(4);
    expect(s2.notices.length).toBe(s1.notices.length);
  });
});

describe('当日受付', () => {
  it('double check-in does not change the count; ineligible people get a reason', () => {
    let s = createScenario('dayof');
    s = ok(checkIn(s, 'S1', 'R-2'));
    const count = s.entries.filter((e) => e.checkedInAt !== undefined).length;
    s = ok(checkIn(s, 'S2', 'R-2'));
    expect(s.entries.filter((e) => e.checkedInAt !== undefined).length).toBe(count);
    ng(checkIn(s, 'S1', 'R-5'), /オンライン参加/, s);
    ng(checkIn(s, 'S1', 'R-3'), /終了の申込/, s);
    ng(cancelEntry(s, 'B', 'R-2'), /受付済みのため本人からはキャンセルできません/, s);
  });

  it('name search returns both same-name people so staff choose by 申込番号', () => {
    const s = createScenario('dayof');
    expect(searchCheckin(s, '佐藤健').map((e) => e.id)).toEqual(['R-7', 'R-8']);
    expect(searchCheckin(s, 'r-7').map((e) => e.id)).toEqual(['R-7']);
  });

  it('bulk check-in classifies rows and re-judges against the latest state when re-run', () => {
    let s = createScenario('dayof');
    const text = 'R-2\nR-2\nR-5\nR-1\nR-999\nr-4\n';
    expect(classifyBulk(s, text).map((r) => r.kind)).toEqual(['ok', 'duplicate', 'ineligible', 'already', 'unknown', 'ok']);
    s = ok(checkIn(s, 'S2', 'R-4')); // another staff member, after the preview
    const first = bulkCheckIn(s, 'S1', text);
    s = ok(first);
    expect((first.result.value as { result: string }[]).map((r) => r.result)).toEqual([
      '受付しました',
      '入力内で重複: 同じ申込番号が上の行にあります',
      '対象外: オンライン参加のため現地受付の対象外です',
      expect.stringMatching(/^受付済み/),
      '不明: 該当する申込番号がありません',
      expect.stringMatching(/^受付済み/),
    ]);
    const again = bulkCheckIn(s, 'S1', text);
    expect(again.result.ok).toBe(true);
    expect((again.result.value as { kind: string }[]).filter((r) => r.kind === 'ok')).toHaveLength(0);
    expect(again.state.entries.filter((e) => e.checkedInAt !== undefined)).toHaveLength(3);
  });

  it('CSV lists every onsite confirmed person regardless of search', () => {
    const csv = onsiteRosterCsv(createScenario('dayof'));
    expect(csv.trim().split('\n')).toEqual([
      '申込番号,名前,枠,受付状態,受付時刻',
      'R-1,青木 葵,現地一般枠,受付済み,19:12',
      'R-2,伊藤 蓮,現地一般枠,未受付,',
      'R-4,江口 大和,現地一般枠,未受付,',
      'R-6,加藤 史子,登壇者・スタッフ枠,未受付,',
      'R-7,佐藤 健,現地一般枠,未受付,',
    ]);
  });
});

describe('受付と欠席扱いの競合', () => {
  it('cannot mark absent someone another staff member checked in after the dialog opened', () => {
    let s = createScenario('dayof');
    const selectedInDialog = ['R-2', 'R-4'];
    s = ok(checkIn(s, 'S2', 'R-2'));
    const r = ng(markAbsent(s, 'S1', selectedInDialog, '連絡なし'), /最新の状態と合わない/, s);
    expect(r.details.join()).toMatch(/伊藤 蓮（R-2）: 確認画面を開いた後に 19:31 に受付されました/);
    expect(entry(s, 'R-4').status).toBe('confirmed'); // nothing partially applied
  });

  it('a late original attendee cannot be restored over capacity once the walk-in seat is used', () => {
    let s = createScenario('dayof');
    ng(markAbsent(s, 'S1', ['R-6'], '連絡なし'), /対象外/, s); // speakers/staff are excluded
    s = ok(markAbsent(s, 'S1', ['R-4'], '連絡なし'));
    expect(entry(s, 'R-4').status).toBe('absent');
    s = ok(admitWalkin(s, 'S2', '飛び入り 太郎'));
    ng(admitWalkin(s, 'S2', 'もう一人'), /空きがありません/, s);
    ng(restoreAbsent(s, 'S1', 'R-4'), /定員を超えて復帰できません/, s);
    expect(waitlist(s, 'general')).toHaveLength(0); // the recruiting waitlist is not reopened
  });

  it('absence is not possible before the release time', () => {
    const s = { ...createScenario('dayof'), now: 19 * 60 + 20 };
    ng(markAbsent(s, 'S1', ['R-4'], '連絡なし'), /開放可能時刻/, s);
  });
});
