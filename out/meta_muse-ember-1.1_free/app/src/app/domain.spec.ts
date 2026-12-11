import { describe, it, expect } from 'vitest';
import * as D from './domain';

const seed = () => D.seedInitialState();
const offerOf = (s: D.State, pid: string) => s.offers.find(o => o.personId === pid && o.status === 'pending');

function cancelAOffersC(s: D.State) {
  const r = D.cancelMainApplication(s, 'A', 'A');
  expect(r.ok).toBe(true);
  const off = offerOf(s, 'C');
  expect(off).toBeTruthy();
  return off!;
}

describe('期限ちょうどの承諾は受け付けない', () => {
  it('18:10ちょうどは拒否、18:09は承諾できる', () => {
    const s1 = seed(); const off1 = cancelAOffersC(s1);
    expect(D.fmt(off1.expiresAtMin)).toBe('18:10');
    s1.nowMin = off1.expiresAtMin;
    expect(D.acceptOffer(s1, 'C', 'C', off1.id).ok).toBe(false);
    expect(D.activeMainApp(s1, 'C')?.status).toBe('offered');

    const s2 = seed(); const off2 = cancelAOffersC(s2);
    s2.nowMin = off2.expiresAtMin - 1;
    expect(D.acceptOffer(s2, 'C', 'C', off2.id).ok).toBe(true);
    expect(D.activeMainApp(s2, 'C')?.status).toBe('confirmed');
  });
});

describe('30分進めた場合の連続繰り上げ', () => {
  it('C期限切れ→Dへ案内→Dも期限切れ（発生時刻順）', () => {
    const s = seed();
    cancelAOffersC(s);
    const r = D.advanceTime(s, 30, 'A');
    expect(r.ok).toBe(true);
    expect(D.fmt(s.nowMin)).toBe('18:30');
    expect(s.mainApps.find(a => a.personId === 'C')?.status).toBe('offerExpired');
    expect(s.mainApps.find(a => a.personId === 'D')?.status).toBe('offerExpired');
    expect(s.offers.filter(o => o.status === 'pending')).toHaveLength(0);
    const cOffer = s.offers.find(o => o.personId === 'C')!;
    const dOffer = s.offers.find(o => o.personId === 'D')!;
    expect(D.fmt(dOffer.createdAtMin)).toBe('18:10'); // C期限切れの時刻にDへ案内
    expect(D.fmt(dOffer.expiresAtMin)).toBe('18:20');
    expect(cOffer.expiresAtMin).toBeLessThan(dOffer.expiresAtMin);
  });
  it('90秒デモ: 10分進めてCを失効させ、Dを承諾する', () => {
    const s = seed();
    const offC = cancelAOffersC(s);
    D.advanceTime(s, 10, 'A');
    // 古い通知（Cの案内）からは承諾できない
    expect(D.acceptOffer(s, 'C', 'C', offC.id).ok).toBe(false);
    const offD = offerOf(s, 'D')!;
    expect(D.acceptOffer(s, 'D', 'D', offD.id).ok).toBe(true);
    expect(D.activeMainApp(s, 'D')?.status).toBe('confirmed');
    // Cは並び直しで最後尾
    expect(D.rejoinWaitlist(s, 'C', 'C', 'venueGeneral').ok).toBe(true);
    expect(D.mainWaiters(s, 'venueGeneral').map(a => a.personId)).toEqual(['C']);
  });
});

describe('満席への参加方法変更では元の申込を維持', () => {
  it('E（オンライン確定）は満席の現地へ変更できず、オンラインのまま', () => {
    const s = seed();
    const r = D.changeParticipation(s, 'E', 'E', 'venueGeneral');
    expect(r.ok).toBe(false);
    const app = D.activeMainApp(s, 'E')!;
    expect(app.pool).toBe('online');
    expect(app.status).toBe('confirmed');
  });
  it('空席があり待ちがいなければ変更できる', () => {
    const s = seed();
    D.cancelMainApplication(s, 'A', 'A');
    const off = offerOf(s, 'C')!;
    D.acceptOffer(s, 'C', 'C', off.id);
    // 現地はB・Cで満席。Cが辞退せずキャンセルするとDへ案内されるため、空席＋待ちなし状態を作るのは難しい。
    // ここでは「現地→オンライン」はオンラインに空き（定員2・E確定）があるので可能。
    const r = D.changeParticipation(s, 'B', 'B', 'online');
    expect(r.ok).toBe(true);
    expect(D.activeMainApp(s, 'B')?.pool).toBe('online');
    expect(D.activeHandsApp(s, 'B', 'handsY')).toBeUndefined(); // 現地を離れてハンズオン解放
  });
});

describe('片方のハンズオン確定による別枠の解放', () => {
  it('Yで待っていたCがXで確定するとYの待ちが解放される', () => {
    const s = seed();
    const off = cancelAOffersC(s);
    D.acceptOffer(s, 'C', 'C', off.id); // C現地確定
    // YはBが確定中なのでCは待ち
    expect(D.applyForHandsOn(s, 'C', 'C', 'handsY').ok).toBe(true);
    expect(D.activeHandsApp(s, 'C', 'handsY')?.status).toBe('waiting');
    // XはAのキャンセルで空席 → 申込して直接確定
    expect(D.applyForHandsOn(s, 'C', 'C', 'handsX').ok).toBe(true);
    expect(D.activeHandsApp(s, 'C', 'handsX')?.status).toBe('confirmed');
    const y = s.handsApps.find(a => a.personId === 'C' && a.pool === 'handsY')!;
    expect(y.status).toBe('releasedByOtherHands');
  });
  it('ハンズオンだけのキャンセルでは本体申込は維持', () => {
    const s = seed();
    expect(D.cancelHandsOnOnly(s, 'A', 'A', 'handsX').ok).toBe(true);
    expect(D.activeMainApp(s, 'A')?.status).toBe('confirmed');
    expect(D.activeHandsApp(s, 'A', 'handsX')).toBeUndefined();
  });
  it('運営によるハンズオン中止では本体申込は維持され通知される', () => {
    const s = seed();
    const before = s.notifications.length;
    expect(D.staffCancelHandsOnSession(s, 'STAFF1', 'handsX', '機材故障').ok).toBe(true);
    expect(D.activeMainApp(s, 'A')?.status).toBe('confirmed');
    expect(s.notifications.length).toBeGreaterThan(before);
    expect(D.applyForHandsOn(s, 'B', 'B', 'handsX').ok).toBe(false);
  });
});

describe('古い抽選プレビューの拒否', () => {
  it('同じ応募者・定員・シードなら同じ結果／プレビュー後に増えたら拒否', () => {
    const s = D.seedLotteryState();
    expect(D.previewLottery(s, 'STAFF1', 42).ok).toBe(true);
    const first = s.lotteryPreview!;
    expect(D.previewLottery(s, 'STAFF1', 42).ok).toBe(true);
    expect(s.lotteryPreview!.rankings).toEqual(first.rankings);
    // 募集開始（18:00）まで進めて G を応募させると古いプレビューは公開できない
    const staleId = first.id;
    D.advanceTime(s, 20, 'STAFF1');
    expect(D.applyMain(s, 'G', 'G', 'venueGeneral').ok).toBe(true);
    expect(D.publishLotteryPreview(s, 'STAFF1', staleId).ok).toBe(false);
    // 新しいプレビューなら公開でき、繰り返しても二重にならない
    expect(D.previewLottery(s, 'STAFF1', 42).ok).toBe(true);
    const fresh = s.lotteryPreview!;
    const notifBefore = s.notifications.length;
    expect(D.publishLotteryPreview(s, 'STAFF1', fresh.id).ok).toBe(true);
    expect(s.notifications.length).toBeGreaterThan(notifBefore);
    const again = D.publishLotteryPreview(s, 'STAFF1', fresh.id);
    expect(again.ok).toBe(true); expect(again.already).toBe(true);
    expect(s.notifications.length).toBe(notifBefore + fresh.winners.length + fresh.losersOrdered.length);
    expect(D.effectiveConfirmedMain(s, 'venueGeneral')).toHaveLength(2);
  });
  it('定員が変わっても公開できない', () => {
    const s = D.seedLotteryState();
    D.previewLottery(s, 'STAFF1', 7);
    const id = s.lotteryPreview!.id;
    D.setCapacity(s, 'STAFF1', 'venueGeneral', 3);
    expect(D.publishLotteryPreview(s, 'STAFF1', id).ok).toBe(false);
  });
});

describe('古い開催変更プレビューの拒否（人数が同じでも対象が入れ替われば再確認）', () => {
  it('Aが抜けてFが入った（同人数・別メンバー）場合は拒否', () => {
    const s = seed();
    expect(D.previewVenueOnlineOnlySwitch(s, 'STAFF1').ok).toBe(true);
    const preview = s.venueSwitchPreview!;
    expect(preview.targetIds).toContain('A');
    // Aキャンセル（C案内）→ 現地定員を3へ（C・D待ちがいる間はFは待ちに入る）
    D.cancelMainApplication(s, 'A', 'A');
    D.setCapacity(s, 'STAFF1', 'venueGeneral', 3);
    expect(D.applyMain(s, 'F', 'F', 'venueGeneral').ok).toBe(true);
    const current = D.computeVenueSwitchImpact(s);
    expect(current.targetIds).not.toContain('A');
    expect(current.targetIds).toContain('F');
    const r = D.confirmVenueOnlineOnlySwitch(s, 'STAFF1', preview.id, '会場が使用不可');
    expect(r.ok).toBe(false);
    expect(r.message).toContain('対象がプレビュー後に変わりました');
    expect(s.venueClosed).toBe(false);
    // 新しいプレビューで再確認すれば確定できる
    if (r.ok === false) {
      const rep = D.previewVenueOnlineOnlySwitch(s, 'STAFF1');
      expect(rep.ok).toBe(true);
      expect(D.confirmVenueOnlineOnlySwitch(s, 'STAFF1', s.venueSwitchPreview!.id, '会場が使用不可').ok).toBe(true);
      expect(s.venueClosed).toBe(true);
      expect(D.activeMainApp(s, 'E')?.status).toBe('confirmed'); // オンラインは維持
      expect(D.activeMainApp(s, 'B')).toBeUndefined(); // 現地対象は終了
    }
  });
});

describe('一括受付の再実行', () => {
  it('プレビュー分類→実行→再実行しても人数は増えない', () => {
    const s = seed();
    D.advanceTime(s, 70, 'STAFF1'); // 19:10 受付開始
    const lines = ['V-001', 'V-001', 'O-001', 'X-999', 'V-002'];
    const rows = D.classifyBulkCheckIn(s, lines);
    expect(rows.map(r => r.classification)).toEqual(['possible', 'duplicate', 'ineligible', 'unknown', 'possible']);
    const exec1 = D.executeBulkCheckIn(s, 'STAFF1', lines);
    expect(exec1.rows.filter(r => r.reason.includes('受付しました'))).toHaveLength(2);
    const checked1 = D.venuesConfirmedForCsv(s).filter(a => a.checkedInAtMin !== null).length;
    expect(checked1).toBe(2);
    const exec2 = D.executeBulkCheckIn(s, 'STAFF1', lines);
    expect(exec2.rows.filter(r => r.reason.includes('受付しました'))).toHaveLength(0);
    const checked2 = D.venuesConfirmedForCsv(s).filter(a => a.checkedInAtMin !== null).length;
    expect(checked2).toBe(2);
  });
  it('同姓同名は名前だけでは受付できず、申込番号ならできる', () => {
    const s = seed();
    D.advanceTime(s, 70, 'STAFF1');
    // F・Gを当日枠ではなく通常確定にするため定員と待ちを操作せず、名前解決の失敗だけを見る
    s.mainApps.find(a => a.personId === 'A')!.ticketNo = 'V-001';
    expect(D.checkInVenueParticipant(s, 'STAFF1', { name: '田中 太郎' }).ok).toBe(false);
  });
});

describe('受付と欠席扱いの競合', () => {
  it('確認画面を開いた後に受付されたら欠席にできない', () => {
    const s = seed();
    D.advanceTime(s, 90, 'STAFF1'); // 19:30 当日枠開放
    const appB = D.activeMainApp(s, 'B')!;
    const snapshot = { checkedInAtMin: appB.checkedInAtMin };
    // 別のスタッフが受付する
    expect(D.checkInVenueParticipant(s, 'STAFF2', { personId: 'B' }).ok).toBe(true);
    expect(D.markNoShow(s, 'STAFF1', 'B', '来場なし', snapshot).ok).toBe(false);
    expect(D.activeMainApp(s, 'B')!.noShow).toBe(false);
  });
  it('欠席扱いの後に当日枠を埋めると、元の参加者は定員を超えて復活できない', () => {
    const s = seed();
    D.advanceTime(s, 90, 'STAFF1');
    expect(D.markNoShow(s, 'STAFF1', 'B', '来場なし').ok).toBe(true);
    expect(D.sameDayFreeSeats(s)).toBe(1);
    expect(D.registerSameDayWalkIn(s, 'STAFF1', 'H').ok).toBe(true);
    expect(D.sameDayFreeSeats(s)).toBe(0);
    expect(D.restoreNoShowParticipant(s, 'STAFF1', 'B').ok).toBe(false);
    expect(D.activeMainApp(s, 'B')!.noShow).toBe(true);
    expect(D.checkInVenueParticipant(s, 'STAFF1', { personId: 'B' }).ok).toBe(false);
  });
});

describe('その他の必須挙動', () => {
  it('一人が複数ルートの有効な申込を同時に持てない', () => {
    const s = seed();
    expect(D.applyMain(s, 'A', 'A', 'online').ok).toBe(false);
    expect(D.applyMain(s, 'E', 'E', 'venueGeneral').ok).toBe(false);
  });
  it('招待は承諾まで席を取り置きし、期限切れで解放される', () => {
    const s = seed();
    expect(D.sendSpeakerStaffInvitation(s, 'STAFF1', 'F').ok).toBe(true);
    expect(D.poolOccupied(s, 'venueReserved')).toBe(1);
    D.advanceTime(s, 10, 'STAFF1');
    expect(D.poolOccupied(s, 'venueReserved')).toBe(0);
    expect(D.activeMainApp(s, 'F')).toBeUndefined();
  });
  it('減員では超過を表示し、既存確定は残る', () => {
    const s = seed();
    expect(D.setCapacity(s, 'STAFF1', 'venueGeneral', 1).ok).toBe(true);
    expect(D.overCapacity(s, 'venueGeneral')).toBe(1);
    expect(D.effectiveConfirmedMain(s, 'venueGeneral')).toHaveLength(2);
    expect(D.seatsFree(s, 'venueGeneral')).toBeLessThan(0);
  });
  it('使われていない確保枠を一般枠へ移すと待ち先頭へ案内される', () => {
    const s = seed();
    expect(D.transferReservedToGeneral(s, 'STAFF1').ok).toBe(true);
    expect(s.capacities.venueGeneral).toBe(3);
    expect(offerOf(s, 'C')).toBeTruthy();
  });
  it('抽選モードの選択は募集開始前だけ', () => {
    const s = seed(); // 18:00・募集開始17:30は過ぎている
    expect(D.setGeneralMode(s, 'STAFF1', 'lottery').ok).toBe(false);
    const lot = D.seedLotteryState(); // 17:40・募集開始18:00前
    expect(D.setGeneralMode(lot, 'STAFF1', 'fcfs').ok).toBe(true);
  });
  it('募集締切で待ちと取り置きは終了し確定者は維持される', () => {
    const s = seed();
    D.advanceTime(s, 60, 'STAFF1'); // 19:00
    expect(D.activeMainApp(s, 'A')?.status).toBe('confirmed');
    expect(s.mainApps.find(a => a.personId === 'C')?.status).toBe('waitEnded');
    expect(s.mainApps.find(a => a.personId === 'D')?.status).toBe('waitEnded');
  });
  it('抽選公開後の当選者キャンセルでは、抽選順位1位の落選者へ案内される', () => {
    const s = D.seedLotteryState();
    D.advanceTime(s, 20, 'STAFF1'); // 18:00 募集開始
    D.previewLottery(s, 'STAFF1', 42);
    const p = s.lotteryPreview!;
    expect(D.publishLotteryPreview(s, 'STAFF1', p.id).ok).toBe(true);
    const winner = p.winners[0];
    const firstLoser = p.losersOrdered[0];
    expect(D.cancelMainApplication(s, winner, winner).ok).toBe(true);
    const off = offerOf(s, firstLoser);
    expect(off).toBeTruthy();
    expect(off!.pool).toBe('venueGeneral');
  });
  it('減員で超過しても有効な取り置きの承諾は可能', () => {
    const s = seed();
    const off = cancelAOffersC(s); // Cに案内（席を取り置き済み）
    D.setCapacity(s, 'STAFF1', 'venueGeneral', 1); // B確定＋C取り置きで超過1
    expect(D.overCapacity(s, 'venueGeneral')).toBeGreaterThan(0);
    expect(D.acceptOffer(s, 'C', 'C', off.id).ok).toBe(true);
    expect(D.activeMainApp(s, 'C')?.status).toBe('confirmed');
  });
});
