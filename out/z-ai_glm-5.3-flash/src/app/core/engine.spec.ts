/**
 * エンジン(純粋関数)の自動テスト。
 * 仕様 §9 の必須ケース + 主要な波及・二重化防止を網羅する。
 */
import { describe, expect, it } from 'vitest';
import {
  advanceTime,
  applyHandsOn,
  applyToSlot,
  attendanceCsv,
  batchCheckIn,
  cancelApplication,
  cancelHandsOn,
  changeCapacity,
  changeParticipation,
  checkInByAppNumber,
  checkInStatusOf,
  classifyBatch,
  commitOnlineOnly,
  confirmWalkIn,
  daySlotInfo,
  hasActiveBodyApplication,
  invite,
  markAbsent,
  moveReservedToGeneral,
  previewLottery,
  previewOnlineOnly,
  publishLottery,
  restoreFromAbsent,
  respondToOffer,
  restoreFromAbsent as restore,
  slotStats,
} from './engine';
import { buildPreset } from './fixtures';
import { drawLottery } from './lottery';
import type { AppState, Application, HandsonApplication } from './models';

function std(): AppState {
  return buildPreset('standard');
}

function ok<T extends { ok: boolean }>(r: T): Extract<T, { ok: true }> {
  expect(r.ok, JSON.stringify(r)).toBe(true);
  return r as Extract<T, { ok: true }>;
}

function err(r: { ok: boolean; message?: string }): string {
  expect(r.ok).toBe(false);
  return (r as { message: string }).message;
}

function bodyAppOf(s: AppState, personId: string): Application {
  const a = s.applications.find((x) => x.personId === personId && ['confirmed', 'waiting', 'hold'].includes(x.status));
  expect(a, `${personId} の有効な申込`).toBeTruthy();
  return a!;
}

/** 取消済みも含めて一番新しい申込を返す(期限切れ・終了の検証用) */
function appIncludingCancelled(s: AppState, personId: string): Application {
  const a = s.applications.filter((x) => x.personId === personId).at(-1);
  expect(a, `${personId} の申込(取消含む)`).toBeTruthy();
  return a!;
}

function handsonOf(s: AppState, personId: string, slotId: 'handson-x' | 'handson-y'): HandsonApplication | undefined {
  return s.handson.find((x) => x.personId === personId && x.slotId === slotId && ['confirmed', 'waiting', 'hold'].includes(x.status));
}

function holdTokenOf(s: AppState, personId: string): string {
  const a = [...s.applications, ...s.handson].find((x) => x.personId === personId && x.status === 'hold');
  expect(a, `${personId} の取り置き`).toBeTruthy();
  return a!.holdToken!;
}

describe('初期デモデータ(仕様 §8)', () => {
  it('18:00開始・現地一般はA,B確定でC,D待ち・E オンライン確定・X=A/Y=B・DとFは同姓同名', () => {
    const s = std();
    expect(s.clock).toBe(18 * 60);
    expect(s.settings).toMatchObject({ recruitmentDeadline: 19 * 60, receptionStart: 19 * 60 + 10, daySlotReleaseTime: 19 * 60 + 30 });
    expect(slotStats(s, 'onsite-general')).toMatchObject({ capacity: 2, confirmed: 2, waiting: 2, remaining: 0 });
    expect(slotStats(s, 'onsite-speaker')).toMatchObject({ capacity: 1, confirmed: 0, holds: 0 });
    expect(slotStats(s, 'online')).toMatchObject({ confirmed: 1 });
    expect(bodyAppOf(s, 'A').slotId).toBe('onsite-general');
    expect(bodyAppOf(s, 'E').slotId).toBe('online');
    expect(handsonOf(s, 'A', 'handson-x')?.status).toBe('confirmed');
    expect(handsonOf(s, 'B', 'handson-y')?.status).toBe('confirmed');
    const yamada = s.people.filter((p) => p.name === '山田 太郎');
    expect(yamada.map((p) => p.id).sort()).toEqual(['D', 'F']);
  });
});

describe('必須ケース1: 期限ちょうどの承諾は受け付けない', () => {
  it('期限ちょうどの承諾は拒否され、期限を1分でも過ぎれば解放されて次の人に案内が回る', () => {
    let s = ok(cancelApplication(std(), 'A')).state; // Aキャンセル → Cへ案内(期限18:10)
    s = ok(advanceTime(s, 18 * 60 + 9)).state; // 18:09
    const cToken = holdTokenOf(s, 'C');
    // デモ時刻だけを期限ちょうどに移動(イベント処理を飛ばした「古い画面」を模擬)
    s = { ...s, clock: 18 * 60 + 10 };
    const r = respondToOffer(s, 'C', cToken, true);
    expect(r.ok).toBe(false);
    expect(err(r)).toContain('ちょうど');

    // advanceTime 経路では 18:10 ちょうどに期限切れ→Dへ案内
    s = ok(advanceTime({ ...s, clock: 18 * 60 + 9 }, 18 * 60 + 10)).state;
    expect(appIncludingCancelled(s, 'C').status).toBe('cancelled');
    expect(bodyAppOf(s, 'D').status).toBe('hold');
    const expired = respondToOffer(s, 'C', cToken, true);
    expect(expired.ok).toBe(false);
    expect(err(expired)).toContain('無効');
    // 90秒デモの最後: Dが新しい案内を承諾して確定
    s = ok(respondToOffer(s, 'D', holdTokenOf(s, 'D'), true)).state;
    expect(bodyAppOf(s, 'D').status).toBe('confirmed');
    expect(slotStats(s, 'onsite-general')).toMatchObject({ confirmed: 2, holds: 0, remaining: 0 });
  });
});

describe('必須ケース2: 30分進めると繰り上げが連鎖する(発生時刻順)', () => {
  it('18:00にAキャンセル→+30分で 18:10/18:20/18:30 に順に期限切れ→次の案内', () => {
    let s = std();
    s = ok(applyToSlot(s, 'F', 'onsite-general')).state; // 満席→待ち3番目
    s = ok(applyToSlot(s, 'H', 'onsite-general')).state; // 待ち4番目
    s = ok(cancelApplication(s, 'A')).state; // Cへ案内(18:10まで)
    s = ok(advanceTime(s, 18 * 60 + 30)).state;

    const expiries = s.history.filter((h) => h.action === 'expire');
    expect(expiries.map((h) => h.at)).toEqual([18 * 60 + 10, 18 * 60 + 20, 18 * 60 + 30]);
    expect(expiries.map((h) => h.title)).toMatchObject([
      expect.stringContaining('C'),
      expect.stringContaining('D'),
      expect.stringContaining('F'),
    ]);
    // 連鎖の結果: Hが案内を持つ(期限は18:40=案内の10分後)
    expect(bodyAppOf(s, 'H').status).toBe('hold');
    expect(bodyAppOf(s, 'H').holdDeadline).toBe(18 * 60 + 40);
    expect(bodyAppOf(s, 'B').status).toBe('confirmed'); // 確定者は維持
  });
});

describe('必須ケース3: 満席への変更は拒否され元の申込を維持', () => {
  it('オンライン→現地(満席)は不可。空きのある現地→オンラインは可で、元枠は繰り上げ', () => {
    let s = std();
    // 満席+待ちがある現地一般へは変更不可(追い越し不可)
    const rejected = changeParticipation(s, 'E', 'onsite-general');
    expect(rejected.ok).toBe(false);
    expect(bodyAppOf(ok({ ok: true, state: s }).state, 'E').slotId).toBe('online');

    // 空きのあるオンラインへは変更可 → 元の現地の席はCへ案内される
    s = ok(changeParticipation(s, 'B', 'online')).state;
    expect(bodyAppOf(s, 'B').slotId).toBe('online');
    expect(bodyAppOf(s, 'C').status).toBe('hold');

    // 戻ろうとすると今度は満席なので拒否され、オンラインのまま
    const back = changeParticipation(s, 'B', 'onsite-general');
    expect(back.ok).toBe(false);
    expect(bodyAppOf(ok({ ok: true, state: s }).state, 'B').slotId).toBe('online');
  });
});

describe('必須ケース4: 片方のハンズオン確定でもう片方を解放', () => {
  it('Xの案内を承諾するとYの確定が解放され、Yは次の候補へ回る(本体申込は維持)', () => {
    let s = std();
    // 現地未確定者は申し込めない
    expect(applyHandsOn(s, 'C', 'handson-x').ok).toBe(false);
    // BはXで待ち、AがXだけキャンセルするとBへ案内
    s = ok(applyHandsOn(s, 'B', 'handson-x')).state;
    s = ok(cancelHandsOn(s, 'A', 'handson-x')).state;
    const token = holdTokenOf(s, 'B');
    s = ok(respondToOffer(s, 'B', token, true)).state;

    expect(handsonOf(s, 'B', 'handson-x')?.status).toBe('confirmed');
    expect(handsonOf(s, 'B', 'handson-y')).toBeUndefined(); // Yは解放済み
    expect(bodyAppOf(s, 'B').slotId).toBe('onsite-general'); // 本体は維持
    const released = s.handson.find((x) => x.personId === 'B' && x.slotId === 'handson-y')!;
    expect(released.status).toBe('cancelled');
    expect(released.cancelReason).toContain('確定');
  });
});

describe('必須ケース5: 古い抽選プレビューは公開できない(再現性と二重化防止)', () => {
  it('同じ応募者・定員・シードなら同じ結果。応募者が増えると古いプレビューは拒否。再公開も拒否', () => {
    let s = buildPreset('lottery');
    s = ok(advanceTime(s, 18 * 60)).state; // 募集開始
    s = ok(applyToSlot(s, 'C', 'onsite-general')).state;
    s = ok(applyToSlot(s, 'D', 'onsite-general')).state;
    s = ok(applyToSlot(s, 'F', 'onsite-general')).state;

    const deterministic = drawLottery(['C', 'D', 'F'], 2, '42');
    expect(deterministic).toEqual(drawLottery(['C', 'D', 'F'], 2, '42'));

    s = ok(previewLottery(s, 'staff-1', '42')).state;
    // プレビュー後に応募者が増えた → 古いプレビューは公開拒否
    s = ok(applyToSlot(s, 'H', 'onsite-general')).state;
    const stale = publishLottery(s, 'staff-1');
    expect(stale.ok).toBe(false);
    expect(err(stale)).toContain('入れ替わ');
    expect(hasActiveBodyApplication(s, 'H')).toBe(true);

    // 再プレビュー→公開は成功。当選者は確定、落選者は抽選順位の待ちへ
    s = ok(previewLottery(s, 'staff-1', '42')).state;
    s = ok(publishLottery(s, 'staff-1')).state;
    const confirmed = s.applications.filter((a) => a.slotId === 'onsite-general' && a.status === 'confirmed');
    const waiting = s.applications.filter((a) => a.slotId === 'onsite-general' && a.status === 'waiting');
    expect(confirmed).toHaveLength(2);
    expect(waiting).toHaveLength(2);
    expect(waiting.map((w) => w.waitOrder)).toEqual([1, 2]);
    // 再公開は拒否(結果と通知の二重化防止)
    const again = publishLottery(s, 'staff-1');
    expect(again.ok).toBe(false);
    expect(err(again)).toContain('公開済み');
  });
});

describe('必須ケース6: 開催変更プレビュー後に対象が変わったら再確認(人数が同じでも拒否)', () => {
  it('プレビュー→対象が入れ替わり(同人数)→確定拒否→再プレビュー→確定で理由を履歴に残す', () => {
    let s = std();
    s = ok(previewOnlineOnly(s, 'staff-1')).state;
    const before = s.onlineOnlyPreview!.summary.targetIds;
    expect(before).toEqual(['A', 'B', 'C', 'D']); // 確定A,B + 待ちC,D

    s = ok(cancelApplication(s, 'A')).state; // Aが外れ、Cが案内待ちに
    s = ok(invite(s, 'staff-1', 'G', 30)).state; // Gが招待で入る → 人数は同じ4名だがメンバーが入れ替わり
    const after = previewOnlineOnly(ok({ ok: true, state: s }).state, 'staff-1');
    expect(after.ok).toBe(true); // 再プレビュー自体は可能

    const stale = commitOnlineOnly(s, 'staff-1', '会場が使えなくなったため');
    expect(stale.ok).toBe(false);
    expect(err(stale)).toContain('変わ');

    s = ok(previewOnlineOnly(s, 'staff-1')).state;
    s = ok(commitOnlineOnly(s, 'staff-1', '会場が使えなくなったため')).state;
    expect(s.onlineOnlyCommit!.reason).toContain('会場が使えなくなったため');
    // 現地の申込・ハンズオン・案内を終了し、オンラインは維持
    expect(bodyAppOf(s, 'E').slotId).toBe('online');
    for (const id of ['B', 'C', 'D', 'G']) {
      const a = s.applications.find((x) => x.personId === id && ['confirmed', 'waiting', 'hold'].includes(x.status));
      expect(a ?? null).toBeFalsy();
    }
    expect(s.handsonCancelled['handson-x']).toBe(true);
    expect(s.history.at(-1)!.effects.join()).toContain('終了');
  });
});

describe('必須ケース7: 一括受付の再実行(冪等)', () => {
  it('重複行・不明・対象外を分類し、実行は最新状態で再判定。再実行で人数は増えない', () => {
    let s = ok(advanceTime(std(), 19 * 60 + 10)).state; // 受付開始
    const raw = '1001\n1002\n1004\n1004\n9999';
    // 実行前の分類(プレビューで表示されるもの)
    expect(classifyBatch(s, raw).map((r) => r.status)).toEqual(['receivable', 'receivable', 'blocked', 'duplicate-in-input', 'unknown']);
    // 実行 → 行ごとの結果(実行後の状態で判定)
    const first = ok(batchCheckIn(s, 'staff-1', raw));
    expect(first.rows!.map((r) => r.status)).toEqual(['received', 'received', 'blocked', 'duplicate-in-input', 'unknown']);
    s = first.state;
    const a1 = s.reception['A'].checkedInAt;
    const b1 = s.reception['B'].checkedInAt;
    expect(a1).not.toBeNull();
    expect(b1).not.toBeNull();

    // 再実行: 全行が受付済み/対象外になるため受付可能0で拒否され、状態も変わらない
    const second = batchCheckIn(s, 'staff-2', raw);
    expect(second.ok).toBe(false);
    expect((second as { message: string }).message).toContain('受付可能な行がありません');
    const again = batchCheckIn(s, 'staff-2', '1001');
    expect(again.ok).toBe(false);
    expect(s.reception['A'].checkedInAt).toBe(a1);
    expect(slotStats(s, 'onsite-general').confirmed).toBe(2);
    // 90秒デモ後の待ち(D)は受付できない理由が表示される
    expect(checkInStatusOf(s, '1004').message).toContain('待ち');
  });
});

describe('必須ケース8: 受付と欠席扱いの競合', () => {
  it('欠席扱いの確定は受付済みで拒否。当日受付枠が埋まった後は復活不可・追加の当日入場も不可', () => {
    let s = ok(advanceTime(std(), 19 * 60 + 35)).state; // 19:35(開放可能時刻19:30過ぎ)
    s = ok(markAbsent(s, 'staff-1', 'B', '来場確認が取れないため')).state;
    expect(daySlotInfo(s).free).toBe(1);
    // 欠席扱いの人は受付できない
    const r1 = checkInByAppNumber(s, 'staff-2', '1002');
    expect(r1.ok).toBe(false);
    expect(err(r1)).toContain('欠席');
    // 復活は空きがあるうちは可能
    s = ok(restoreFromAbsent(s, 'staff-1', 'B')).state;
    expect(daySlotInfo(s).free).toBe(0);

    // 受付済みの人は欠席扱いにできない(競合)
    s = ok(checkInByAppNumber(s, 'staff-1', '1001')).state; // Aを受付
    const r2 = markAbsent(s, 'staff-2', 'A', '来場確認が取れないため');
    expect(r2.ok).toBe(false);
    expect(err(r2)).toContain('受付済み');

    // B(未受付に戻っている)を欠席扱い→当日受付枠にFを確定・受付→Bの復活は定員超過で不可
    s = ok(markAbsent(s, 'staff-1', 'B', '来場確認が取れないため')).state;
    expect(daySlotInfo(s).free).toBe(1);
    s = ok(confirmWalkIn(s, 'staff-2', 'F')).state;
    expect(daySlotInfo(s).free).toBe(0);
    const r3 = restoreFromAbsent(s, 'staff-1', 'B');
    expect(r3.ok).toBe(false);
    expect(err(r3)).toContain('定員を超えて');
    const r4 = confirmWalkIn(s, 'staff-1', 'G');
    expect(r4.ok).toBe(false);
    expect(err(r4)).toContain('空き');
    // CSVには受付状態が反映される(検索条件に影響されない)
    const csv = attendanceCsv(s);
    expect(csv).toContain('1001,佐藤 花,現地一般枠,受付済み');
    expect(csv).toContain('1002,鈴木 一郎,現地一般枠,欠席');
    expect(csv).toContain('1006,山田 太郎,現地一般枠,受付済み');
  });
});

describe('追加: 案内の1席取り置きと並び直し・締切後の凍結', () => {
  it('二重キャンセルで2件同時案内。辞退者は最後尾に並び直し。締切後は新しい案内を出さない', () => {
    let s = std();
    s = ok(applyToSlot(s, 'F', 'onsite-general')).state; // 待ち3
    s = ok(cancelApplication(s, 'A')).state; // Cへ案内
    s = ok(cancelApplication(s, 'B')).state; // Dへ案内(2席とも取り置き中)
    expect(bodyAppOf(s, 'C').status).toBe('hold');
    expect(bodyAppOf(s, 'D').status).toBe('hold');
    expect(slotStats(s, 'onsite-general').remaining).toBe(0);

    // Cが辞退 → 残った空席はF(次の待ち)へ。Cの再申込は最後尾
    const token = holdTokenOf(s, 'C');
    s = ok(respondToOffer(s, 'C', token, false)).state;
    expect(bodyAppOf(s, 'F').status).toBe('hold');
    s = ok(applyToSlot(s, 'C', 'onsite-general')).state;
    const cWaiting = s.applications.filter((a) => a.personId === 'C' && a.status === 'waiting');
    expect(cWaiting).toHaveLength(1);

    // Fが承諾して確定
    s = ok(respondToOffer(s, 'F', holdTokenOf(s, 'F'), true)).state;
    expect(bodyAppOf(s, 'F').status).toBe('confirmed');

    // 締切まで進む: 18:10にDの案内が期限切れ→Cへ再案内(18:20まで)→18:20に期限切れ
    s = ok(advanceTime(s, 19 * 60)).state;
    expect(appIncludingCancelled(s, 'D').status).toBe('cancelled');
    expect(appIncludingCancelled(s, 'C').status).toBe('cancelled');
    expect(slotStats(s, 'onsite-general').waiting).toBe(0);
    expect(slotStats(s, 'onsite-general').confirmed).toBe(1); // Fのみ維持

    // 締切後: 定員を増やしても新しい繰り上げは行わない
    const cap = changeCapacity(s, 'staff-1', 'onsite-general', 5);
    s = ok(cap).state;
    expect(slotStats(s, 'onsite-general').remaining).toBe(4);
    expect(s.history.at(-1)!.effects.join()).toContain('新しい繰り上げは行いません');

    // 締切後でも現地確定者(F)の受付は可能。二重受付は拒否
    s = ok(advanceTime(s, 19 * 60 + 10)).state;
    s = ok(checkInByAppNumber(s, 'staff-1', '1006')).state;
    expect(checkInByAppNumber(s, 'staff-2', '1006').ok).toBe(false);
  });
});

describe('追加: 確保枠の移管と超過の表示', () => {
  it('未使用確保枠を一般枠へ移すと待ち先頭へ案内。減員で超過を表示し確定・取り置きは維持', () => {
    let s = std();
    s = ok(invite(s, 'staff-1', 'G', 30)).state; // 招待中は移せない
    const blocked = moveReservedToGeneral(s, 'staff-1', 1);
    expect(blocked.ok).toBe(false);
    // 辞退して解放 → 移管可 → 空いた一般席はCへ案内
    const token = holdTokenOf(s, 'G');
    s = ok(respondToOffer(s, 'G', token, false)).state;
    s = ok(moveReservedToGeneral(s, 'staff-1', 1)).state;
    expect(bodyAppOf(s, 'C').status).toBe('hold');
    expect(slotStats(s, 'onsite-general').capacity).toBe(3);
    // 減員で超過: 確定(A・B)と取り置き(C)は維持され、超過数が表示される
    s = ok(changeCapacity(s, 'staff-1', 'onsite-general', 1)).state;
    const st = slotStats(s, 'onsite-general');
    expect(st.excess).toBe(2);
    expect(st.confirmed).toBe(2);
    expect(st.holds).toBe(1);
    expect(st.remaining).toBe(0);
    // 空席ができるまで新規確定は止まる(Fは待ちへ)
    s = ok(applyToSlot(s, 'F', 'onsite-general')).state;
    expect(bodyAppOf(s, 'F').status).toBe('waiting');
  });
});

describe('追加: 保存・復元とレシーバの前提', () => {
  it('状態はプレーンなJSONとして保存・復元できる(structuredCloneで安全)', () => {
    const s = ok(cancelApplication(std(), 'A')).state;
    const revived: AppState = JSON.parse(JSON.stringify(s));
    expect(revived.clock).toBe(s.clock);
    expect(revived.applications.length).toBe(s.applications.length);
    const r = advanceTime(revived, 18 * 60 + 10);
    expect(r.ok).toBe(true);
  });
});
