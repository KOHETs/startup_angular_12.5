import { describe, expect, it } from 'vitest';
import {
  acceptOffer,
  advance,
  cancelEntry,
  checkIn,
  checkInBulk,
  freeSeats,
  joinBody,
  joinHandson,
  markAbsent,
  previewBulk,
  previewLottery,
  publishLottery,
  requeue,
  searchEntries,
  setCapacity,
  setLotterySeed,
  switchRoute,
  walkIn,
  waitQueue,
} from './engine';
import { at } from './time';
import { demoState, lotteryState } from './seed';
import { Entry, Outcome, State } from './types';

function ok(o: Outcome): State {
  if (!o.ok) throw new Error(`想定外の拒否: ${o.message}`);
  return o.state;
}

function entry(s: State, id: string): Entry {
  const e = s.entries.find((x) => x.id === id);
  if (!e) throw new Error(`no entry ${id}`);
  return e;
}

function offerOf(s: State, id: string): string {
  const oid = entry(s, id).offerId;
  if (!oid) throw new Error(`${id} に案内がありません`);
  return oid;
}

function advanceTo(s: State, t: number): State {
  return ok(advance(s, Math.round((t - s.clock) / 60_000), '運営'));
}

describe('90秒デモの流れ', () => {
  it('Aがキャンセル → Cに案内 → 10分進める → Cの古い案内は承諾不可 → Dが承諾', () => {
    let s = demoState();
    s = ok(cancelEntry(s, 'R-001', 'A'));
    expect(entry(s, 'R-003').status).toBe('offered');
    const cOffer = offerOf(s, 'R-003');
    expect(entry(s, 'R-003').offerDeadline).toBe(at(18, 10));

    s = ok(advance(s, 10, '運営'));
    expect(entry(s, 'R-003').status).toBe('expired');
    const stale = acceptOffer(s, 'R-003', cOffer);
    expect(stale.ok).toBe(false);
    expect(stale.message).toMatch(/期限|無効/);

    expect(entry(s, 'R-004').status).toBe('offered');
    s = ok(acceptOffer(s, 'R-004', offerOf(s, 'R-004')));
    expect(entry(s, 'R-004').status).toBe('confirmed');
    expect(freeSeats(s, 'onsite')).toBe(0);
  });

  it('履歴に「Aのキャンセル → 現地枠の解放 → Cへ案内」の効果が残る', () => {
    const s = ok(cancelEntry(demoState(), 'R-001', 'A'));
    const text = s.history[s.history.length - 1].effects.join('\n');
    expect(text).toMatch(/ハンズオンX\(R-006\) を解放/);
    expect(text).toMatch(/現地一般枠の席を解放/);
    expect(text).toMatch(/R-003.*案内/);
  });
});

describe('案内の期限と承諾', () => {
  it('期限ちょうどの承諾は拒否し、期限1ms前は承諾できる', () => {
    const s = ok(cancelEntry(demoState(), 'R-001', 'A'));
    const oid = offerOf(s, 'R-003');
    const deadline = entry(s, 'R-003').offerDeadline!;

    const justBefore = structuredClone(s);
    justBefore.clock = deadline - 1;
    expect(acceptOffer(justBefore, 'R-003', oid).ok).toBe(true);

    const exact = structuredClone(s);
    exact.clock = deadline;
    const r = acceptOffer(exact, 'R-003', oid);
    expect(r.ok).toBe(false);
    expect(r.message).toMatch(/期限/);
  });

  it('同じ人が新しい案内を受けた後、古い案内IDでは承諾できない', () => {
    let s = ok(cancelEntry(demoState(), 'R-001', 'A'));
    const oldOffer = offerOf(s, 'R-003');
    s = ok(advance(s, 10, '運営')); // Cは期限切れ、Dに案内
    s = ok(acceptOffer(s, 'R-004', offerOf(s, 'R-004'))); // Dが確定
    s = ok(cancelEntry(s, 'R-002', 'B')); // 空席。Cは期限切れのため待ち列にいない
    expect(waitQueue(s, 'onsite')).toHaveLength(0);
    s = ok(requeue(s, 'R-003')); // Cが最後尾に戻り、空席で再案内
    expect(entry(s, 'R-003').status).toBe('offered');
    expect(entry(s, 'R-003').offerId).not.toBe(oldOffer);
    expect(acceptOffer(s, 'R-003', oldOffer).ok).toBe(false);
  });

  it('30分進めると、期限切れの連続繰り上げが発生時刻順に進む', () => {
    let s = demoState();
    s = ok(joinBody(s, 'F', 'onsite')); // F は C・D の後ろに待つ
    expect(entry(s, 'R-008').status).toBe('waiting');
    s = ok(cancelEntry(s, 'R-001', 'A'));
    expect(entry(s, 'R-003').status).toBe('offered'); // C: 18:10
    s = ok(advance(s, 30, '運営'));
    expect(entry(s, 'R-003').status).toBe('expired'); // 18:10
    expect(entry(s, 'R-004').status).toBe('expired'); // 18:10案内 → 18:20
    expect(entry(s, 'R-008').status).toBe('expired'); // 18:20案内 → 18:30
    expect(s.entries.filter((e) => e.status === 'offered')).toHaveLength(0);
    expect(freeSeats(s, 'onsite')).toBe(1);
    expect(s.clock).toBe(at(18, 30));

    const fx = s.history[s.history.length - 1].effects;
    const idx = (id: string) => fx.findIndex((t) => t.includes(id) && t.includes('期限切れ'));
    expect(idx('R-003')).toBeGreaterThanOrEqual(0);
    expect(idx('R-004')).toBeGreaterThan(idx('R-003'));
    expect(idx('R-008')).toBeGreaterThan(idx('R-004'));
  });

  it('締切（19:00）で未回答の案内と待ちを終了し、確定は維持する', () => {
    let s = advanceTo(demoState(), at(18, 50));
    s = ok(cancelEntry(s, 'R-001', 'A')); // C へ案内。期限は締切の19:00
    expect(entry(s, 'R-003').offerDeadline).toBe(at(19, 0));
    s = ok(advance(s, 10, '運営'));
    expect(entry(s, 'R-003').status).toBe('expired');
    expect(entry(s, 'R-004').status).toBe('ended');
    expect(entry(s, 'R-002').status).toBe('confirmed');
    expect(entry(s, 'R-005').status).toBe('confirmed');
    expect(waitQueue(s, 'onsite')).toHaveLength(0);
    expect(s.notifications.some((n) => n.personId === 'C' && n.kind === 'closed')).toBe(true);
  });
});

describe('満席への変更', () => {
  it('変更先が満席なら、元の現地申込とハンズオンを維持する', () => {
    const s = ok(setCapacity(demoState(), 'online', 1, '運営')); // E で満席
    const r = switchRoute(s, 'A', 'online');
    expect(r.ok).toBe(false);
    expect(entry(r.state, 'R-001').status).toBe('confirmed');
    expect(entry(r.state, 'R-001').slot).toBe('onsite');
    expect(entry(r.state, 'R-006').status).toBe('confirmed');
  });

  it('空席があり待ちがなければ切り替え、現地を離れるのでハンズオンを解放し、現地枠はCへ案内', () => {
    let s = ok(setCapacity(demoState(), 'online', 3, '運営'));
    s = ok(switchRoute(s, 'A', 'online'));
    expect(entry(s, 'R-001').slot).toBe('online');
    expect(entry(s, 'R-006').status).toBe('cancelled');
    expect(entry(s, 'R-003').status).toBe('offered');
  });
});

describe('ハンズオン', () => {
  it('片方が確定したら、もう一方の待ちと取り置きを解放する', () => {
    // 現地の空席を1つ増やしてCを確定させ、X・Yの両方で待たせる
    let s = ok(setCapacity(demoState(), 'onsite', 3, '運営'));
    s = ok(acceptOffer(s, 'R-003', offerOf(s, 'R-003')));
    expect(entry(s, 'R-003').status).toBe('confirmed');

    s = ok(joinHandson(s, 'C', 'hx')); // X は A が確定（待ち）
    s = ok(joinHandson(s, 'C', 'hy')); // Y は B が確定（待ち）
    // Y・Xの席が空く → Cが両方で案内を受ける
    s = ok(cancelEntry(s, 'R-007', 'B'));
    s = ok(cancelEntry(s, 'R-006', 'A'));
    const cHs = s.entries.filter((e) => e.personId === 'C' && e.slot.startsWith('h'));
    expect(cHs.map((e) => e.status)).toEqual(['offered', 'offered']);

    const hx = cHs.find((e) => e.slot === 'hx')!;
    const hy = cHs.find((e) => e.slot === 'hy')!;
    s = ok(acceptOffer(s, hx.id, hx.offerId!));
    expect(entry(s, hy.id).status).toBe('cancelled');
    expect(freeSeats(s, 'hy')).toBe(1);
  });

  it('ハンズオンを確定した人が別のハンズオンに申し込むと拒否される', () => {
    expect(joinHandson(demoState(), 'A', 'hy').ok).toBe(false);
  });
});

describe('抽選', () => {
  it('同じ応募者・定員・シードなら同じ結果になる', () => {
    const a = previewLottery(lotteryState());
    const b = previewLottery(lotteryState());
    expect(a).toEqual(b);
    expect(a.ranking.filter((r) => r.winner)).toHaveLength(2);
  });

  it('シードを変えた後は、古いプレビューを公開できない', () => {
    let s = lotteryState();
    const preview = previewLottery(s);
    s = ok(setLotterySeed(s, 'changed', '運営'));
    const r = publishLottery(s, preview, '運営');
    expect(r.ok).toBe(false);
    expect(r.message).toMatch(/古く/);
  });

  it('公開は1回だけ。2回目は拒否され、通知が重複しない', () => {
    let s = lotteryState();
    const preview = previewLottery(s);
    s = ok(publishLottery(s, preview, '運営'));
    const count = s.notifications.length;
    const again = publishLottery(s, preview, '運営');
    expect(again.ok).toBe(false);
    expect(again.state.notifications.length).toBe(count);
  });

  it('落選者は抽選順位順の待ちになり、当選者の取消後もその順位で繰り上がる', () => {
    let s = lotteryState();
    const preview = previewLottery(s);
    s = ok(publishLottery(s, preview, '運営'));
    const winners = preview.ranking.filter((r) => r.winner).map((r) => r.entryId);
    const losers = preview.ranking.filter((r) => !r.winner).map((r) => r.entryId);
    expect(winners.every((id) => entry(s, id).status === 'confirmed')).toBe(true);
    expect(waitQueue(s, 'onsite').map((e) => e.id)).toEqual(losers);
    s = ok(cancelEntry(s, winners[0], '本人'));
    expect(entry(s, losers[0]).status).toBe('offered');
  });
});

describe('受付・一括受付', () => {
  it('一括受付を再実行しても人数は増えず、2回目は受付済みになる', () => {
    const s = advanceTo(demoState(), at(19, 10));
    const text = 'R-001 r-001\nR-005 R-999 R-003 R-002';
    expect(previewBulk(s, text).map((l) => l.verdict)).toEqual([
      'ok',
      'duplicate',
      'excluded',
      'unknown',
      'excluded',
      'ok',
    ]);

    const first = checkInBulk(s, text, 'スタッフ1');
    expect(first.ok).toBe(true);
    expect(entry(first.state, 'R-001').checkedInAt).toBeDefined();
    expect(entry(first.state, 'R-002').checkedInAt).toBeDefined();

    const second = checkInBulk(first.state, text, 'スタッフ2');
    expect(previewBulk(second.state, text).map((l) => l.verdict)).toEqual([
      'already',
      'duplicate',
      'excluded',
      'unknown',
      'excluded',
      'already',
    ]);
    expect(second.state.entries.filter((e) => e.checkedInAt !== undefined)).toHaveLength(2);
  });

  it('同姓同名は名前だけで決められないため、申込番号で受付する', () => {
    const s = advanceTo(demoState(), at(19, 10));
    const hits = searchEntries(s, '佐藤');
    expect(hits.map((h) => h.entry.id).sort()).toEqual(['R-001', 'R-005', 'R-006']); // 名前一致は申込ごとに出るため、番号で選ぶ
    expect(checkIn(s, 'R-001', 'スタッフ1').ok).toBe(true);
    expect(checkIn(s, 'R-005', 'スタッフ1').message).toMatch(/オンライン/);
  });

  it('二重受付は拒否し、オンライン・待ちは理由付きで拒否する', () => {
    const s = advanceTo(demoState(), at(19, 10));
    const once = checkIn(s, 'R-001', 'スタッフ1');
    expect(once.ok).toBe(true);
    const twice = checkIn(once.state, 'R-001', 'スタッフ2');
    expect(twice.ok).toBe(false);
    expect(twice.message).toMatch(/受付済み/);
    expect(checkIn(demoState(), 'R-003', 'スタッフ1').message).toMatch(/待ち/);
  });

  it('受付済みの人は本人からキャンセルできない', () => {
    const s = checkIn(advanceTo(demoState(), at(19, 10)), 'R-001', 'スタッフ1').state;
    expect(cancelEntry(s, 'R-001', 'A').ok).toBe(false);
  });
});

describe('欠席扱いと受付の競合', () => {
  it('確認を開いた後に別スタッフが受付した場合は欠席にできない', () => {
    const base = advanceTo(demoState(), at(19, 30));
    const shownVersion = entry(base, 'R-002').version;
    const checked = checkIn(base, 'R-002', 'スタッフ2').state;
    const r = markAbsent(checked, 'R-002', '未到着', shownVersion, 'スタッフ1');
    expect(r.ok).toBe(false);
    expect(r.message).toMatch(/状態が変わった/);
    expect(entry(r.state, 'R-002').status).toBe('confirmed');
    expect(entry(r.state, 'R-002').checkedInAt).toBeDefined();
  });

  it('欠席扱いの後は受付できず、当日枠に別の人を入れても元の人は復活しない', () => {
    let s = advanceTo(demoState(), at(19, 30));
    s = ok(markAbsent(s, 'R-002', '連絡なし', entry(s, 'R-002').version, 'スタッフ1'));
    expect(freeSeats(s, 'onsite')).toBe(1);
    expect(checkIn(s, 'R-002', 'スタッフ2').message).toMatch(/欠席/);
    s = ok(walkIn(s, '飛び入り 太郎', 'スタッフ2'));
    expect(freeSeats(s, 'onsite')).toBe(0);
    const late = checkIn(s, 'R-002', 'スタッフ1');
    expect(late.ok).toBe(false);
    expect(freeSeats(late.state, 'onsite')).toBe(0);
  });

  it('欠席扱いは19:30より前はできない', () => {
    const s = advanceTo(demoState(), at(19, 10));
    expect(markAbsent(s, 'R-002', '理由', entry(s, 'R-002').version, 'スタッフ1').ok).toBe(false);
  });
});
