import { describe, expect, it } from 'vitest';
import {
  acceptOffer,
  advanceBy,
  applyBody,
  applyHandsOn,
  buildRosterCsv,
  cancelBody,
  cancelHandsOnEntry,
  cancelHandsOnSlot,
  checkIn,
  classifyBulk,
  computeLottery,
  confirmOnlineOnly,
  createState,
  declineOffer,
  EntryStatus,
  EventState,
  executeBulk,
  freeSeats,
  generateLotteryPreview,
  hm,
  inviteStaff,
  markAbsent,
  noticeFingerprint,
  overflow,
  PersonId,
  previewOnlineOnly,
  publishLottery,
  publishNotice,
  Result,
  saveNoticeDraft,
  searchRoster,
  setCapacity,
  setOnsiteMode,
  setSchedule,
  setSeed,
  SlotId,
  switchRoute,
  transferStaffToGeneral,
  undoCheckIn,
  walkinRegister,
} from './index';

function must<T>(r: Result<T>): T {
  if (!r.ok) throw new Error(`expected ok but got ${r.code}: ${r.message}`);
  return r.data;
}
function fail(r: Result<unknown>, code: string): Extract<Result<unknown>, { ok: false }> {
  if (r.ok) throw new Error(`expected ${code} but succeeded`);
  expect(r.code).toBe(code);
  return r;
}
/** その人・その枠の最新の申込の状態 */
const statusOf = (s: EventState, p: PersonId, slot: SlotId): EntryStatus | undefined => s.entries.filter((e) => e.personId === p && e.slot === slot).at(-1)?.status;
const currentOffer = (s: EventState, p: PersonId, slot: SlotId): string => {
  const e = s.entries.filter((x) => x.personId === p && x.slot === slot && x.status === 'offered').at(-1);
  if (!e?.offerId) throw new Error(`no open offer for ${p}/${slot}`);
  return e.offerId;
};
const queue = (s: EventState, slot: SlotId): string =>
  s.entries
    .filter((e) => e.slot === slot && e.status === 'waiting')
    .sort((a, b) => a.rank - b.rank)
    .map((e) => e.personId)
    .join('');

describe('デモデータ', () => {
  it('既定の初期状態が仕様どおり', () => {
    const s = createState();
    expect(s.now).toBe(hm(18));
    expect([s.config.closeAt, s.config.checkinAt, s.config.walkinAt]).toEqual([hm(19), hm(19, 10), hm(19, 30)]);
    expect(s.caps).toEqual({ onsite: 2, staff: 1, online: 2, hx: 1, hy: 1 });
    expect(statusOf(s, 'A', 'onsite')).toBe('confirmed');
    expect(statusOf(s, 'B', 'onsite')).toBe('confirmed');
    expect(queue(s, 'onsite')).toBe('CD');
    expect(statusOf(s, 'E', 'online')).toBe('confirmed');
    expect(statusOf(s, 'A', 'hx')).toBe('confirmed');
    expect(statusOf(s, 'B', 'hy')).toBe('confirmed');
    expect(s.entries.some((e) => ['F', 'G', 'H'].includes(e.personId))).toBe(false);
  });

  it('状態は JSON で往復できる（再読み込み後の復元）', () => {
    const s = createState();
    must(cancelBody(s, { personId: 'A' }));
    const restored = JSON.parse(JSON.stringify(s)) as EventState;
    expect(restored).toEqual(s);
    // 復元した状態でも続きの操作ができる
    must(acceptOffer(restored, { personId: 'C', offerId: currentOffer(restored, 'C', 'onsite') }));
  });
});

describe('先着・キャンセル待ち・案内', () => {
  it('Aのキャンセル → Cに案内 → 10分進める → Cの古い案内は承諾できない → Dが承諾（90秒デモ）', () => {
    const s = createState();
    must(cancelBody(s, { personId: 'A' }));
    const o1 = currentOffer(s, 'C', 'onsite');
    expect(s.offers[o1].expiresAt).toBe(hm(18, 10)); // 案内から10分後
    expect(statusOf(s, 'A', 'hx')).toBe('released'); // 現地を離れたのでハンズオンも解放
    const seenRev = s.rev;

    must(advanceBy(s, { minutes: 10 }));
    expect(statusOf(s, 'C', 'onsite')).toBe('expired');
    const stale = fail(acceptOffer(s, { personId: 'C', offerId: o1, seenRev }), 'offer-expired');
    expect(stale.message).toContain('18:10');
    expect(stale.changes.join('\n')).toContain('期限切れ');

    must(acceptOffer(s, { personId: 'D', offerId: currentOffer(s, 'D', 'onsite') }));
    expect(statusOf(s, 'D', 'onsite')).toBe('confirmed');
  });

  it('期限ちょうど(18:10)の承諾は受け付けず、直前(18:09)は受け付ける', () => {
    const early = createState();
    must(cancelBody(early, { personId: 'A' }));
    const o = currentOffer(early, 'C', 'onsite');
    must(advanceBy(early, { minutes: 9 }));
    must(acceptOffer(early, { personId: 'C', offerId: o }));

    const exact = createState();
    must(cancelBody(exact, { personId: 'A' }));
    const o2 = currentOffer(exact, 'C', 'onsite');
    must(advanceBy(exact, { minutes: 10 }));
    fail(acceptOffer(exact, { personId: 'C', offerId: o2 }), 'offer-expired');

    // 時計イベントを経ずに now == expiresAt になっていても、承諾の検証で弾く
    const raw = createState();
    must(cancelBody(raw, { personId: 'A' }));
    const o3 = currentOffer(raw, 'C', 'onsite');
    raw.now = raw.offers[o3].expiresAt;
    fail(acceptOffer(raw, { personId: 'C', offerId: o3 }), 'offer-expired');
    expect(statusOf(raw, 'C', 'onsite')).toBe('offered'); // 失敗しても状態は変わらない
  });

  it('30分進めると連続繰り上げが実際の発生時刻順に反映される', () => {
    const s = createState();
    must(applyBody(s, { personId: 'F', route: 'onsite' })); // 待ち3番目
    must(cancelBody(s, { personId: 'A' }));
    const before = s.history.length;
    must(advanceBy(s, { minutes: 30 }));
    const timeline = s.history.slice(before).map((h) => `${h.at}:${h.action}`);
    expect(timeline[0]).toContain('デモ時刻を 30 分進める');
    expect(statusOf(s, 'C', 'onsite')).toBe('expired');
    expect(statusOf(s, 'D', 'onsite')).toBe('expired');
    expect(statusOf(s, 'F', 'onsite')).toBe('expired');
    const events = s.history.slice(before + 1);
    expect(events.map((h) => h.at)).toEqual([...events.map((h) => h.at)].sort((a, b) => a - b));
    // C の期限切れ(18:10)で D へ、D の期限切れ(18:20)で F へ、F の期限切れ(18:30)で空席に戻る
    expect(events.map((h) => [h.at, h.action.match(/O-\d/)?.[0], h.steps.join('|').includes('繰り上げ案内')] as const)).toEqual([
      [hm(18, 10), 'O-1', true],
      [hm(18, 20), 'O-2', true],
      [hm(18, 30), 'O-3', false],
    ]);
    expect(freeSeats(s, 'onsite')).toBe(1);
    expect(s.now).toBe(hm(18, 30));
  });

  it('同じ人が新しい案内を受けても、古い通知では承諾できない', () => {
    const s = createState();
    must(cancelBody(s, { personId: 'A' }));
    const old = currentOffer(s, 'C', 'onsite'); // O-1
    must(advanceBy(s, { minutes: 10 })); // C 期限切れ、D に O-2
    must(applyBody(s, { personId: 'C', route: 'onsite' })); // 並び直し: 満席なので待ち（最後尾）
    expect(queue(s, 'onsite')).toBe('C');
    must(declineOffer(s, { personId: 'D', offerId: currentOffer(s, 'D', 'onsite') })); // 空席 → C に新しい案内
    const fresh = currentOffer(s, 'C', 'onsite');
    expect(fresh).not.toBe(old);
    const r = fail(acceptOffer(s, { personId: 'C', offerId: old }), 'offer-expired');
    expect(r.message).toContain(fresh); // 現在有効な案内を教える
    must(acceptOffer(s, { personId: 'C', offerId: fresh }));
  });

  it('空席があっても待っている人が優先され、新規申込は待ちに入る', () => {
    const s = createState();
    must(cancelBody(s, { personId: 'A' })); // C に取り置き中（席は埋まっている扱い）
    const r = must(applyBody(s, { personId: 'F', route: 'onsite' }));
    expect(r.status).toBe('waiting');
    expect(queue(s, 'onsite')).toBe('DF');
  });

  it('一人が複数ルートで有効な申込を同時に持てない（待ち・抽選応募・取り置き・招待も含む）', () => {
    const s = createState();
    fail(applyBody(s, { personId: 'C', route: 'online' }), 'duplicate-application'); // C は現地で待ち
    fail(applyBody(s, { personId: 'E', route: 'onsite' }), 'duplicate-application'); // E はオンライン確定
    fail(inviteStaff(s, { actor: 'S1', personId: 'A' }), 'duplicate-application');
    must(cancelBody(s, { personId: 'A' }));
    fail(applyBody(s, { personId: 'C', route: 'online' }), 'duplicate-application'); // 取り置き中
    must(advanceBy(s, { minutes: 1 }));
    must(inviteStaff(s, { actor: 'S1', personId: 'F' }));
    fail(applyBody(s, { personId: 'F', route: 'online' }), 'duplicate-application'); // 招待の取り置き中

    const lottery = createState('lottery');
    fail(applyBody(lottery, { personId: 'A', route: 'online' }), 'duplicate-application'); // 抽選応募中
  });

  it('募集締切で待ち・取り置きは終了し、確定者は維持。未回答の案内は承諾できない', () => {
    const s = createState();
    must(cancelBody(s, { personId: 'A' }));
    const o = currentOffer(s, 'C', 'onsite');
    must(advanceBy(s, { minutes: 55 })); // 18:55: C 期限切れ→D 案内(18:10)…→締切 19:00 の手前
    must(advanceBy(s, { minutes: 5 })); // 19:00 締切
    expect(statusOf(s, 'B', 'onsite')).toBe('confirmed');
    expect(statusOf(s, 'E', 'online')).toBe('confirmed');
    expect(s.entries.filter((e) => e.status === 'waiting' || e.status === 'offered')).toHaveLength(0);
    fail(applyBody(s, { personId: 'F', route: 'online' }), 'not-open');
    fail(acceptOffer(s, { personId: 'C', offerId: o }), 'offer-expired');
  });

  it('案内の期限は「案内から10分後」と「募集締切」の早い方', () => {
    const s = createState();
    s.now = hm(18, 55);
    must(cancelBody(s, { personId: 'A' }));
    expect(s.offers[currentOffer(s, 'C', 'onsite')].expiresAt).toBe(hm(19)); // 19:05 ではなく 19:00
  });
});

describe('参加方法の変更', () => {
  it('満席の現地へ変更しようとしても、元のオンライン申込を維持する', () => {
    const s = createState();
    const before = JSON.stringify(s);
    fail(switchRoute(s, { personId: 'E', to: 'onsite' }), 'target-full');
    expect(JSON.stringify(s)).toBe(before); // 一切変更されない
    expect(statusOf(s, 'E', 'online')).toBe('confirmed');
    expect(s.entries.filter((e) => e.personId === 'E')).toHaveLength(1);
  });

  it('変更先の席が取り置き中で埋まっていれば変更できない（待っている人を追い越さない）', () => {
    const s = createState();
    must(applyBody(s, { personId: 'F', route: 'online' })); // 2/2
    must(applyBody(s, { personId: 'G', route: 'online' })); // 待ち
    must(cancelBody(s, { personId: 'E' })); // 空席 → G へ取り置き
    expect(statusOf(s, 'G', 'online')).toBe('offered');
    fail(switchRoute(s, { personId: 'A', to: 'online' }), 'target-full');
    expect(statusOf(s, 'A', 'onsite')).toBe('confirmed'); // 元の申込を維持
  });

  it('現地→オンラインに変更すると、現地席・ハンズオンを解放して次の人に案内する', () => {
    const s = createState();
    must(switchRoute(s, { personId: 'A', to: 'online' }));
    expect(statusOf(s, 'A', 'online')).toBe('confirmed');
    expect(statusOf(s, 'A', 'onsite')).toBe('released');
    expect(statusOf(s, 'A', 'hx')).toBe('released');
    expect(statusOf(s, 'C', 'onsite')).toBe('offered');
    expect(s.entries.find((e) => e.personId === 'A' && e.slot === 'online')?.appNo).toBe('T-001'); // 申込番号は引き継ぐ
  });

  it('抽選枠への切り替えは結果公開後に限る', () => {
    const s = createState('lottery');
    fail(switchRoute(s, { personId: 'E', to: 'onsite' }), 'lottery-not-published');
  });
});

describe('ハンズオン', () => {
  /** 現地を4席にして C,D も確定させ、X/Y 両方に待たせた状態 */
  function crowded(): EventState {
    const s = createState();
    must(setCapacity(s, { actor: 'S1', slot: 'onsite', cap: 4 }));
    must(acceptOffer(s, { personId: 'C', offerId: currentOffer(s, 'C', 'onsite') }));
    must(acceptOffer(s, { personId: 'D', offerId: currentOffer(s, 'D', 'onsite') }));
    must(applyHandsOn(s, { personId: 'C', slot: 'hx' }));
    must(applyHandsOn(s, { personId: 'C', slot: 'hy' }));
    must(applyHandsOn(s, { personId: 'D', slot: 'hy' }));
    return s;
  }

  it('現地確定者だけが申し込める', () => {
    const s = createState();
    fail(applyHandsOn(s, { personId: 'E', slot: 'hx' }), 'not-onsite-confirmed'); // オンライン
    fail(applyHandsOn(s, { personId: 'F', slot: 'hx' }), 'not-onsite-confirmed'); // 未申込
    fail(applyHandsOn(s, { personId: 'C', slot: 'hx' }), 'not-onsite-confirmed'); // 待ち
  });

  it('片方のハンズオンが確定すると、別枠の待ち・取り置きを解放して次の人へ案内する', () => {
    const s = crowded();
    expect(queue(s, 'hx')).toBe('C');
    expect(queue(s, 'hy')).toBe('CD');
    must(cancelHandsOnEntry(s, { personId: 'A', slot: 'hx' })); // C に X の案内
    must(cancelHandsOnEntry(s, { personId: 'B', slot: 'hy' })); // C に Y の案内（両方で案内を受けられる）
    const ox = currentOffer(s, 'C', 'hx');
    const oy = currentOffer(s, 'C', 'hy');
    must(acceptOffer(s, { personId: 'C', offerId: ox })); // X を確定
    expect(statusOf(s, 'C', 'hx')).toBe('confirmed');
    expect(statusOf(s, 'C', 'hy')).toBe('released'); // Y の取り置きを解放
    expect(s.offers[oy].status).toBe('voided');
    expect(statusOf(s, 'D', 'hy')).toBe('offered'); // 次の人（D）へ案内
    fail(acceptOffer(s, { personId: 'C', offerId: oy }), 'offer-voided'); // Y の古い案内は承諾不可
    fail(applyHandsOn(s, { personId: 'C', slot: 'hy' }), 'already-confirmed-other');
  });

  it('現地を離れるとハンズオンの確定・待ち・取り置きも解放される', () => {
    const s = crowded();
    must(cancelBody(s, { personId: 'C' }));
    expect(s.entries.filter((e) => e.personId === 'C' && (e.slot === 'hx' || e.slot === 'hy')).every((e) => e.status === 'released')).toBe(true);
  });

  it('ハンズオンだけキャンセルしても本体の申込は維持される', () => {
    const s = createState();
    must(cancelHandsOnEntry(s, { personId: 'A', slot: 'hx' }));
    expect(statusOf(s, 'A', 'onsite')).toBe('confirmed');
    expect(statusOf(s, 'A', 'hx')).toBe('cancelled');
  });

  it('運営が中止すると確定・待ち・回答待ちの人へ通知し、その枠の操作を終了する（本体は維持）', () => {
    const s = crowded();
    must(cancelHandsOnEntry(s, { personId: 'B', slot: 'hy' })); // C に Y の取り置き
    const o = currentOffer(s, 'C', 'hy');
    const r = must(cancelHandsOnSlot(s, { actor: 'S1', slot: 'hy', reason: '講師の体調不良' }));
    expect(r.notified.sort()).toEqual(['C', 'D']);
    expect(s.notifications.filter((n) => n.kind === 'handson-cancelled').map((n) => n.personId).sort()).toEqual(['C', 'D']);
    fail(acceptOffer(s, { personId: 'C', offerId: o }), 'offer-voided');
    fail(applyHandsOn(s, { personId: 'D', slot: 'hy' }), 'slot-closed');
    expect(statusOf(s, 'D', 'onsite')).toBe('confirmed');
    fail(cancelHandsOnSlot(s, { actor: 'S1', slot: 'hy', reason: 'x' }), 'already-cancelled');
  });
});

describe('定員変更・確保枠', () => {
  it('減員で超過しても既存の確定は残り、空席ができるまで繰り上げを止める。取り置きの承諾は可能', () => {
    const s = createState();
    must(cancelBody(s, { personId: 'A' })); // C に取り置き
    const o = currentOffer(s, 'C', 'onsite');
    const r = must(setCapacity(s, { actor: 'S1', slot: 'onsite', cap: 1 })); // 確定B + 取り置きC = 2 > 1
    expect(r.overflow).toBe(1);
    expect(overflow(s, 'onsite')).toBe(1);
    expect(statusOf(s, 'B', 'onsite')).toBe('confirmed');
    expect(statusOf(s, 'C', 'onsite')).toBe('offered');
    must(acceptOffer(s, { personId: 'C', offerId: o })); // 超過中でも取り置きの承諾は可
    must(cancelBody(s, { personId: 'B' })); // 超過 1→0。まだ空席なし
    expect(statusOf(s, 'D', 'onsite')).toBe('waiting');
    must(cancelBody(s, { personId: 'C' })); // 空席ができて初めて D へ
    expect(statusOf(s, 'D', 'onsite')).toBe('offered');
  });

  it('超過中は新規確定もしない（現地確定者の受付は可能）', () => {
    const s = createState('checkin');
    must(setCapacity(s, { actor: 'S1', slot: 'onsite', cap: 1 }));
    expect(overflow(s, 'onsite')).toBe(2);
    must(checkIn(s, { actor: 'S1', appNo: 'T-001' }));
  });

  it('使われていない確保枠を一般枠へ移すと、待ち順に案内される', () => {
    const s = createState();
    const r = must(transferStaffToGeneral(s, { actor: 'S1', count: 1 }));
    expect(r.moved).toBe(1);
    expect(s.caps).toMatchObject({ staff: 0, onsite: 3 });
    expect(statusOf(s, 'C', 'onsite')).toBe('offered');
    fail(transferStaffToGeneral(s, { actor: 'S1', count: 1 }), 'not-enough-unused');
  });

  it('招待で取り置いた確保枠は移せず、辞退・期限切れで解放される', () => {
    const s = createState();
    must(inviteStaff(s, { actor: 'S1', personId: 'F' }));
    fail(transferStaffToGeneral(s, { actor: 'S1', count: 1 }), 'not-enough-unused');
    const o = currentOffer(s, 'F', 'staff');
    expect(s.offers[o].expiresAt).toBe(hm(18, 30));
    must(advanceBy(s, { minutes: 30 }));
    expect(statusOf(s, 'F', 'staff')).toBe('expired');
    must(transferStaffToGeneral(s, { actor: 'S2', count: 1 }));
  });

  it('枠ごとの定員変更で増枠すると待ち順に案内する', () => {
    const s = createState();
    must(setCapacity(s, { actor: 'S1', slot: 'onsite', cap: 4 }));
    expect(statusOf(s, 'C', 'onsite')).toBe('offered');
    expect(statusOf(s, 'D', 'onsite')).toBe('offered');
  });
});

describe('抽選', () => {
  const published = (): EventState => {
    const s = createState('lottery');
    must(generateLotteryPreview(s, { actor: 'S1' }));
    must(publishLottery(s, { actor: 'S1' }));
    return s;
  };

  it('同じ応募者・定員・シードなら、応募順が違っても同じ結果', () => {
    const a = createState('lottery');
    const b = createState('lottery');
    b.entries.reverse(); // 保存順（≒応募順）を入れ替える
    expect(computeLottery(a).order).toEqual(computeLottery(b).order);
    expect(computeLottery(a).fingerprint).toBe(computeLottery(b).fingerprint);
    const c = createState('lottery');
    must(setSeed(c, { actor: 'S1', seed: 'another' }));
    expect(computeLottery(c).fingerprint).not.toBe(computeLottery(a).fingerprint);
  });

  it('プレビュー後に応募者・定員・シードが変わると公開できない', () => {
    const viaApplicant = createState('lottery');
    const fp = must(generateLotteryPreview(viaApplicant, { actor: 'S1' })).fingerprint;
    must(cancelBody(viaApplicant, { personId: 'G' })); // 応募者が減る
    const r1 = fail(publishLottery(viaApplicant, { actor: 'S1', fingerprint: fp }), 'stale-preview');
    expect(JSON.stringify(r1.data)).toContain('応募者が減った');

    const viaSeed = createState('lottery');
    const fp2 = must(generateLotteryPreview(viaSeed, { actor: 'S1' })).fingerprint;
    must(setSeed(viaSeed, { actor: 'S1', seed: 'new-seed' }));
    fail(publishLottery(viaSeed, { actor: 'S1', fingerprint: fp2 }), 'stale-preview');

    const viaCapacity = createState('lottery');
    const fp3 = must(generateLotteryPreview(viaCapacity, { actor: 'S1' })).fingerprint;
    must(transferStaffToGeneral(viaCapacity, { actor: 'S1', count: 1 })); // 定員 2→3
    const r3 = fail(publishLottery(viaCapacity, { actor: 'S1', fingerprint: fp3 }), 'stale-preview');
    expect(JSON.stringify(r3.data)).toContain('定員');

    expect(viaCapacity.lottery.published).toBe(false);
    must(generateLotteryPreview(viaCapacity, { actor: 'S1' })); // 作り直せば公開できる
    must(publishLottery(viaCapacity, { actor: 'S1' }));
  });

  it('プレビュー未作成のまま公開できない', () => {
    fail(publishLottery(createState('lottery'), { actor: 'S1' }), 'no-preview');
  });

  it('公開で当選者を確定し、落選者を抽選順位順の待ちにする。公開を繰り返しても二重にならない', () => {
    const s = createState('lottery');
    const preview = must(generateLotteryPreview(s, { actor: 'S1' }));
    must(publishLottery(s, { actor: 'S1', fingerprint: preview.fingerprint }));
    const confirmed = s.entries.filter((e) => e.slot === 'onsite' && e.status === 'confirmed').map((e) => e.personId);
    expect(confirmed.sort()).toEqual([...preview.winners].sort());
    expect(queue(s, 'onsite')).toBe(preview.waitlist.join(''));
    const notifCount = s.notifications.length;
    const rev = s.rev;
    const again = must(publishLottery(s, { actor: 'S2', fingerprint: preview.fingerprint }));
    expect(again.alreadyPublished).toBe(true);
    expect(s.notifications).toHaveLength(notifCount);
    expect(s.rev).toBe(rev);
    expect(s.notifications.filter((n) => n.kind === 'lottery-won' || n.kind === 'lottery-waiting')).toHaveLength(6);
  });

  it('公開後のキャンセル・増枠でも抽選順位どおりに繰り上がる', () => {
    const s = published();
    const order = computeLotteryOrderFromState(s);
    const winner = s.entries.find((e) => e.slot === 'onsite' && e.status === 'confirmed')!.personId;
    must(cancelBody(s, { personId: winner }));
    expect(statusOf(s, order[0], 'onsite')).toBe('offered'); // 待ち先頭
    must(setCapacity(s, { actor: 'S1', slot: 'onsite', cap: 3 })); // 増枠
    expect(statusOf(s, order[1], 'onsite')).toBe('offered'); // 次の順位
    expect(queue(s, 'onsite')).toBe(order.slice(2).join(''));
  });

  it('確保枠の移管で空いた一般席も、公開済みの抽選順位に従う', () => {
    const s = published();
    const order = computeLotteryOrderFromState(s);
    must(transferStaffToGeneral(s, { actor: 'S1', count: 1 }));
    expect(statusOf(s, order[0], 'onsite')).toBe('offered');
  });

  it('公開後も待ちがいる間は抽選枠へ追い越して切り替えられない', () => {
    const s = published();
    must(cancelBody(s, { personId: s.entries.find((e) => e.slot === 'onsite' && e.status === 'confirmed')!.personId }));
    fail(switchRoute(s, { personId: 'E', to: 'onsite' }), 'target-full');
  });
});

/** 公開後の待ち順（待ち + 取り置き中を含む抽選順位）を、rank から復元する */
function computeLotteryOrderFromState(s: EventState): PersonId[] {
  return s.entries
    .filter((e) => e.slot === 'onsite' && e.status === 'waiting')
    .sort((a, b) => a.rank - b.rank)
    .map((e) => e.personId);
}

describe('開催変更のプレビューと確認', () => {
  it('現地開催の取りやめ: 影響の表示 → 確定で現地分を終了しオンラインは維持', () => {
    const s = createState();
    const p = previewOnlineOnly(s);
    expect(p.confirmed.map((r) => r.personId)).toEqual(['A', 'B']);
    expect(p.waiting.map((r) => r.personId)).toEqual(['C', 'D']);
    expect(p.handsOn.map((r) => `${r.slot}:${r.personId}`)).toEqual(['hx:A', 'hy:B']);
    expect(p.notify).toEqual(['A', 'B', 'C', 'D']);
    must(confirmOnlineOnly(s, { actor: 'S1', reason: '会場の都合', fingerprint: p.fingerprint }));
    expect(s.entries.filter((e) => e.slot !== 'online' && ['confirmed', 'waiting', 'offered', 'lottery'].includes(e.status))).toHaveLength(0);
    expect(statusOf(s, 'E', 'online')).toBe('confirmed');
    expect(s.notifications.filter((n) => n.kind === 'onsite-cancelled').map((n) => n.personId).sort()).toEqual(['A', 'B', 'C', 'D']);
    expect(s.history.at(-1)?.action).toContain('会場の都合');
    // 募集締切前なら本人がオンラインへ申し込めるが、自動ではオンライン枠を消費しない
    expect(freeSeats(s, 'online')).toBe(1);
    must(applyBody(s, { personId: 'A', route: 'online' }));
    fail(applyBody(s, { personId: 'C', route: 'onsite' }), 'slot-closed');
  });

  it('プレビュー後に対象者が入れ替わると（人数が同じでも）拒否し、新しい対象を返す', () => {
    const s = createState();
    const p = previewOnlineOnly(s);
    must(cancelBody(s, { personId: 'D' })); // 待ち: C,D
    must(applyBody(s, { personId: 'H', route: 'onsite' })); // 待ち: C,H → 人数は同じ 6 名
    const now = previewOnlineOnly(s);
    expect(now.notify).toHaveLength(p.notify.length);
    const r = fail(confirmOnlineOnly(s, { actor: 'S1', reason: '会場の都合', fingerprint: p.fingerprint }), 'stale-preview');
    expect((r.data as { notify: PersonId[] }).notify).toContain('H');
    expect(s.onlineOnly).toBeNull();
    must(confirmOnlineOnly(s, { actor: 'S1', reason: '会場の都合', fingerprint: now.fingerprint }));
  });

  it('受付開始後は現地開催を取りやめられない / 理由が必須 / 再確定は何も増やさない', () => {
    const s = createState();
    const p = previewOnlineOnly(s);
    fail(confirmOnlineOnly(s, { actor: 'S1', reason: ' ', fingerprint: p.fingerprint }), 'reason-required');
    must(confirmOnlineOnly(s, { actor: 'S1', reason: 'r', fingerprint: p.fingerprint }));
    const rev = s.rev;
    expect(must(confirmOnlineOnly(s, { actor: 'S2', reason: 'r', fingerprint: p.fingerprint })).alreadyApplied).toBe(true);
    expect(s.rev).toBe(rev);

    const late = createState('checkin');
    fail(confirmOnlineOnly(late, { actor: 'S1', reason: 'r', fingerprint: previewOnlineOnly(late).fingerprint }), 'checkin-started');
  });

  it('会場変更のお知らせ: 公開で表示と通知に反映し、同じ公開操作は通知を重複させない', () => {
    const s = createState();
    const { draftId } = must(saveNoticeDraft(s, { actor: 'S1', venue: '新宿ホール 5F', message: '会場が変わります' }));
    const fp = noticeFingerprint(s, '新宿ホール 5F', '会場が変わります');
    must(publishNotice(s, { actor: 'S1', draftId, fingerprint: fp }));
    expect(s.venue).toBe('新宿ホール 5F');
    expect(s.notifications.filter((n) => n.kind === 'venue-change').map((n) => n.personId)).toEqual(['A', 'B', 'C', 'D']);
    const again = must(publishNotice(s, { actor: 'S2', draftId, fingerprint: fp }));
    expect(again.alreadyPublished).toBe(true);
    expect(s.notifications.filter((n) => n.kind === 'venue-change')).toHaveLength(4);
    expect(s.announcements).toHaveLength(1);
  });

  it('会場変更の通知対象がプレビュー後に変わったら公開を拒否する', () => {
    const s = createState();
    const { draftId } = must(saveNoticeDraft(s, { actor: 'S1', venue: '新宿ホール 5F', message: '' }));
    const fp = noticeFingerprint(s, '新宿ホール 5F', '');
    must(applyBody(s, { personId: 'H', route: 'onsite' })); // 対象が増える
    fail(publishNotice(s, { actor: 'S1', draftId, fingerprint: fp }), 'stale-preview');
    expect(s.venue).toBe('渋谷ホール 3F');
    expect(s.announcements).toHaveLength(0);
  });
});

describe('当日受付', () => {
  it('受付開始前は受付できない', () => {
    const s = createState();
    fail(checkIn(s, { actor: 'S1', appNo: 'T-001' }), 'ineligible');
  });

  it('名前だけでは1人に決められない（同姓同名）が、申込番号なら選べる', () => {
    const s = createState('checkin');
    const hits = searchRoster(s, '田中');
    expect(hits.map((h) => h.appNo)).toEqual(['T-001', 'T-002']);
    expect(searchRoster(s, 'T-002').map((h) => h.personId)).toEqual(['B']);
    expect(searchRoster(s, 't-2').map((h) => h.personId)).toEqual(['B']); // 表記ゆれ
    expect(searchRoster(s, '鈴木')).toHaveLength(1);
  });

  it('二重受付しても人数は増えない。オンライン・待ち・キャンセル済みは理由付きで受付不可', () => {
    const s = createState('checkin');
    must(checkIn(s, { actor: 'S1', appNo: 'T-001' }));
    const rev = s.rev;
    expect(must(checkIn(s, { actor: 'S2', appNo: 'T-001' })).alreadyCheckedIn).toBe(true);
    expect(s.rev).toBe(rev);
    expect(s.entries.filter((e) => e.checkedInAt !== undefined)).toHaveLength(2); // C と A
    expect(fail(checkIn(s, { actor: 'S1', appNo: 'T-005' }), 'ineligible').message).toContain('オンライン');
    expect(fail(checkIn(s, { actor: 'S1', appNo: 'T-007' }), 'ineligible').message).toContain('キャンセル');
    expect(fail(checkIn(s, { actor: 'S1', appNo: 'T-004' }), 'ineligible').message).toContain('募集締切');
    fail(checkIn(s, { actor: 'S1', appNo: 'T-999' }), 'unknown');
    const waiting = createState();
    waiting.now = hm(19, 10);
    expect(fail(checkIn(waiting, { actor: 'S1', appNo: 'T-003' }), 'ineligible').message).toContain('待ち');
    const offered = createState();
    must(cancelBody(offered, { personId: 'A' })); // C が取り置き中
    offered.now = hm(19, 10);
    expect(fail(checkIn(offered, { actor: 'S1', appNo: 'T-003' }), 'ineligible').message).toContain('回答待ち');
  });

  it('受付済みは本人からキャンセルできず、運営は理由付きで取り消せる', () => {
    const s = createState('checkin');
    fail(cancelBody(s, { personId: 'C' }), 'checked-in');
    fail(undoCheckIn(s, { actor: 'S1', appNo: 'T-003', reason: '' }), 'reason-required');
    must(undoCheckIn(s, { actor: 'S1', appNo: 'T-003', reason: '誤受付' }));
    expect(s.history.at(-1)?.action).toContain('誤受付');
    must(cancelBody(s, { personId: 'C' }));
  });

  it('一括受付: 5分類をプレビューし、実行時に最新状態で再判定、受付可能な行だけ反映する', () => {
    const s = createState('checkin');
    const text = ['T-001', 't-1', 'T-003', 'T-005', 'T-999', '', 'T-002'].join('\n');
    const preview = classifyBulk(s, text);
    expect(preview.map((r) => r.outcome)).toEqual(['ready', 'duplicate', 'done', 'ineligible', 'unknown', 'ready']);
    // プレビュー後に別スタッフが T-002 を欠席扱いにした → 実行時は対象外になる
    must(markAbsent(s, { actor: 'S2', appNo: 'T-002', reason: '連絡あり' }));
    const r = must(executeBulk(s, { actor: 'S1', text }));
    expect(r.checked).toBe(1);
    expect(r.rows.map((x) => [x.appNo, x.outcome])).toEqual([
      ['T-001', 'checked'],
      ['T-001', 'duplicate'],
      ['T-003', 'done'],
      ['T-005', 'ineligible'],
      ['T-999', 'unknown'],
      ['T-002', 'ineligible'],
    ]);
  });

  it('一括受付の再実行は何も増やさない', () => {
    const s = createState('checkin');
    const text = 'T-001\nT-002\nT-003';
    expect(must(executeBulk(s, { actor: 'S1', text })).checked).toBe(2);
    const rev = s.rev;
    const again = must(executeBulk(s, { actor: 'S2', text }));
    expect(again.checked).toBe(0);
    expect(again.rows.map((r) => r.outcome)).toEqual(['done', 'done', 'done']);
    expect(s.rev).toBe(rev);
    expect(s.entries.filter((e) => e.checkedInAt !== undefined)).toHaveLength(3);
  });

  it('CSV は現地確定者全員を出力し、検索条件の影響を受けない', () => {
    const s = createState('checkin');
    const before = buildRosterCsv(s);
    searchRoster(s, '鈴木'); // 検索しても出力は不変
    expect(buildRosterCsv(s)).toBe(before);
    expect(before.trim().split('\r\n')).toEqual(['申込番号,名前,受付状態', 'T-001,田中 太郎,未受付', 'T-002,田中 太郎,未受付', 'T-003,鈴木 花子,受付済み', 'T-006,伊藤 翔,未受付']);
  });
});

describe('欠席扱いと当日受付枠', () => {
  it('開放可能時刻前・理由なし・受付済み・登壇者は欠席扱いにできない', () => {
    const s = createState('checkin');
    s.now = hm(19, 20);
    fail(markAbsent(s, { actor: 'S1', appNo: 'T-001', reason: 'x' }), 'too-early');
    s.now = hm(19, 35);
    fail(markAbsent(s, { actor: 'S1', appNo: 'T-001', reason: ' ' }), 'reason-required');
    fail(markAbsent(s, { actor: 'S1', appNo: 'T-003', reason: 'x' }), 'already-checked-in');
    fail(markAbsent(s, { actor: 'S1', appNo: 'T-006', reason: 'x' }), 'staff-excluded');
    fail(markAbsent(s, { actor: 'S1', appNo: 'T-005', reason: 'x' }), 'not-onsite');
    must(markAbsent(s, { actor: 'S1', appNo: 'T-001', reason: '連絡なし' }));
    fail(markAbsent(s, { actor: 'S1', appNo: 'T-001', reason: 'x' }), 'already-absent');
  });

  it('確認画面を開いた後に別スタッフが受付したら、欠席にできず何が変わったかを返す', () => {
    const s = createState('checkin');
    const seenRev = s.rev; // S2 が確認画面を開いた時点
    must(checkIn(s, { actor: 'S1', appNo: 'T-002' })); // S1 が先に受付
    const r = fail(markAbsent(s, { actor: 'S2', appNo: 'T-002', reason: '未着', seenRev }), 'already-checked-in');
    expect(r.message).toContain('運営スタッフ1');
    expect(r.changes.join('\n')).toContain('受付: B 田中 太郎');
    expect(s.entries.find((e) => e.appNo === 'T-002')?.status).toBe('confirmed');
  });

  it('空いた席は当日受付枠に回り、未申込者を確定・受付できる。募集時の待ち列は再開しない', () => {
    const s = createState('checkin');
    must(markAbsent(s, { actor: 'S1', appNo: 'T-001', reason: '連絡なし' }));
    expect(s.walkinSeats).toBe(1);
    expect(statusOf(s, 'D', 'onsite')).toBe('closed'); // 待ち列は再開しない
    expect(statusOf(s, 'D', 'onsite')).not.toBe('offered');
    fail(walkinRegister(s, { actor: 'S1', personId: 'C' }), 'not-unapplied'); // 申込済み
    fail(walkinRegister(s, { actor: 'S1', personId: 'A' }), 'not-unapplied'); // 欠席扱いの本人
    const r = must(walkinRegister(s, { actor: 'S2', personId: 'H' }));
    const h = s.entries.find((e) => e.appNo === r.appNo)!;
    expect([h.status, h.walkin, h.checkedInAt !== undefined]).toEqual(['confirmed', true, true]);
    fail(walkinRegister(s, { actor: 'S2', personId: 'G' }), 'no-walkin-seat'); // 1席だけ
  });

  it('当日枠に別の人が入った後、元の参加者が遅れて来ても定員を超えて復活しない', () => {
    const s = createState('checkin');
    must(markAbsent(s, { actor: 'S1', appNo: 'T-001', reason: '連絡なし' }));
    must(walkinRegister(s, { actor: 'S2', personId: 'H' }));
    const r = fail(checkIn(s, { actor: 'S1', appNo: 'T-001' }), 'seat-taken');
    expect(r.message).toContain('定員を超えて復活できません');
    expect(s.entries.find((e) => e.appNo === 'T-001')?.status).toBe('absent');
    const onsiteSeated = s.entries.filter((e) => e.slot === 'onsite' && e.status === 'confirmed').length;
    expect(onsiteSeated).toBeLessThanOrEqual(s.caps.onsite);
  });

  it('当日枠が未使用なら、遅れて来た本人を復活させて受付できる', () => {
    const s = createState('checkin');
    must(markAbsent(s, { actor: 'S1', appNo: 'T-001', reason: '連絡なし' }));
    const r = must(checkIn(s, { actor: 'S1', appNo: 'T-001' }));
    expect(r.restored).toBe(true);
    expect(s.walkinSeats).toBe(0);
    expect(s.entries.find((e) => e.appNo === 'T-001')?.checkedInAt).toBeDefined();
  });
});

describe('設定・時刻・古い画面', () => {
  it('過ぎた時刻は変更できず、順序は 開始 < 締切 ≦ 受付 ≦ 当日枠', () => {
    const s = createState();
    fail(setSchedule(s, { actor: 'S1', patch: { openAt: hm(18, 30) } }), 'past'); // 募集開始は過去
    fail(setSchedule(s, { actor: 'S1', patch: { closeAt: hm(17) } }), 'past');
    fail(setSchedule(s, { actor: 'S1', patch: { closeAt: hm(19, 20) } }), 'order'); // 受付開始 19:10 より後
    must(setSchedule(s, { actor: 'S1', patch: { closeAt: hm(19), checkinAt: hm(19, 5) } }));
    expect(s.config.checkinAt).toBe(hm(19, 5));
  });

  it('締切を早めると取り置きの期限も縮む', () => {
    const s = createState();
    must(cancelBody(s, { personId: 'A' }));
    const o = currentOffer(s, 'C', 'onsite'); // 期限 18:10
    must(setSchedule(s, { actor: 'S1', patch: { closeAt: hm(18, 5), checkinAt: hm(18, 6), walkinAt: hm(18, 7) } }));
    expect(s.offers[o].expiresAt).toBe(hm(18, 5));
  });

  it('運営専用の操作は参加者から実行できない', () => {
    const s = createState();
    fail(setCapacity(s, { actor: 'A', slot: 'onsite', cap: 5 }), 'forbidden');
    fail(inviteStaff(s, { actor: 'C', personId: 'F' }), 'forbidden');
    fail(markAbsent(s, { actor: 'B', appNo: 'T-001', reason: 'x' }), 'forbidden');
  });

  it('先着/抽選の方式は募集開始前にだけ選べ、時刻を進めると募集が始まる', () => {
    const s = createState('preopen');
    fail(applyBody(s, { personId: 'F', route: 'onsite' }), 'not-open');
    must(setOnsiteMode(s, { actor: 'S1', mode: 'lottery' }));
    must(advanceBy(s, { minutes: 30 }));
    expect(s.history.at(-1)?.action).toContain('募集開始');
    expect(must(applyBody(s, { personId: 'F', route: 'onsite' })).status).toBe('lottery');
    fail(setOnsiteMode(s, { actor: 'S1', mode: 'fcfs' }), 'already-open');
  });

  it('既読と回答済みは別に扱う', () => {
    const s = createState();
    must(cancelBody(s, { personId: 'A' }));
    const n = s.notifications.find((x) => x.kind === 'offer' && x.personId === 'C')!;
    expect([n.read, n.answer]).toEqual([false, null]);
    n.read = true; // 既読にしても回答待ちのまま
    expect(n.answer).toBeNull();
    must(advanceBy(s, { minutes: 10 }));
    expect([n.read, n.answer]).toEqual([true, 'expired']);
    const accepted = s.notifications.find((x) => x.kind === 'offer' && x.personId === 'D')!;
    must(acceptOffer(s, { personId: 'D', offerId: accepted.offerId! }));
    expect([accepted.read, accepted.answer]).toEqual([false, 'accepted']); // 回答済みでも未読は未読
  });

  it('履歴に「Aのキャンセル → 現地枠の解放 → Cへの案内」の因果が残る', () => {
    const s = createState();
    must(cancelBody(s, { personId: 'A' }));
    const h = s.history.at(-1)!;
    expect(h.actor).toBe('A');
    expect(h.code).toContain('cancelBody');
    expect(h.steps[0]).toContain('キャンセル');
    expect(h.steps[1]).toContain('席を解放');
    expect(h.steps.join('\n')).toMatch(/C 鈴木 花子へ繰り上げ案内 O-1/);
  });
});
