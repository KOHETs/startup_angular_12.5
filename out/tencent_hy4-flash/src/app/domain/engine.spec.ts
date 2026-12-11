import { describe, expect, it } from 'vitest';
import {
  acceptOffer, addWalkin, advanceTime, answerNotice, apply, applyHandson, bulkCheckin,
  bulkPreview, cancel, cancelHandsonSlot, changeQuota, checkin, computeVenueTargets,
  createInvite, declineOffer, makeLotteryPreview, makeVenueDraft, markAbsent, publishLottery,
  publishVenue, setMode, setSeed, switchMethod, transferReserved, undoCheckin,
  getEntry, overflow,
} from './engine';
import { createInitialState } from './initial';
import { AppState } from './types';

describe('90秒デモと期限', () => {
  it('Aのキャンセル → C案内 → 10分 → 古い案内は承諾不可 → Dが承諾', () => {
    const s: AppState = createInitialState();
    expect(cancel(s, 'A', 'local').ok).toBe(true);
    const first = s.offers.find((o) => o.personId === 'C');
    expect(first?.expiresAt).toBe(10);
    expect(advanceTime(s, 10).ok).toBe(true);
    expect(s.now).toBe(10);
    expect(acceptOffer(s, 'C', first!.id).ok).toBe(false);
    const second = s.offers.find((o) => o.personId === 'D' && o.status === 'pending');
    expect(second).toBeDefined();
    expect(acceptOffer(s, 'D', second!.id).ok).toBe(true);
    expect(getEntry(s, 'local', 'D')?.status).toBe('confirmed');
  });

  it('期限ちょうどの承諾は受け付けない', () => {
    const s = createInitialState();
    cancel(s, 'A', 'local');
    const offer = s.offers.find((o) => o.personId === 'C')!;
    s.now = 10;
    const result = acceptOffer(s, 'C', offer.id);
    expect(result.ok).toBe(false);
    expect(result.message).toContain('期限');
  });
});

describe('時間経過と繰り上げ', () => {
  it('30分進めると連続して繰り上げられる', () => {
    const s = createInitialState();
    cancel(s, 'A', 'local');
    apply(s, 'F', 'local');
    advanceTime(s, 30);
    expect(s.offers.find((o) => o.personId === 'C')?.status).toBe('expired');
    expect(s.offers.find((o) => o.personId === 'D')?.status).toBe('expired');
    expect(s.offers.find((o) => o.personId === 'F')?.status).toBe('expired');
    expect(getEntry(s, 'local', 'F')).toBeUndefined();
    expect(s.offers.filter((o) => o.status === 'expired').length).toBe(3);
  });

  it('募集締切で待ちと案内は終了し確定者は維持される', () => {
    const s = createInitialState();
    advanceTime(s, 60);
    expect(getEntry(s, 'local', 'B')?.status).toBe('confirmed');
    expect(s.slots.local.entries.filter((e) => e.status === 'ended').length).toBeGreaterThan(0);
    expect(acceptOffer(s, 'D', s.offers[0]?.id ?? 'none').ok).toBe(false);
  });
});

describe('定員と参加方法', () => {
  it('満席への変更でも既存の確定を維持し超過を表示する', () => {
    const s = createInitialState();
    const r = changeQuota(s, 'local', 1, 'staff1');
    expect(r.ok).toBe(true);
    expect(r.message).toContain('超過 1 名');
    expect(s.slots.local.entries.filter((e) => e.status === 'confirmed').length).toBe(2);
    expect(overflow(s, 'local')).toBe(1);
    expect(s.offers.length).toBe(0);
  });

  it('追い越しになる変更は元の枠を維持する', () => {
    const s = createInitialState();
    const r = switchMethod(s, 'E', 'local');
    expect(r.ok).toBe(true);
    expect(r.message).toContain('維持');
    expect(getEntry(s, 'online', 'E')?.status).toBe('confirmed');
  });

  it('未使用の確保枠を一般枠へ移すと先頭の待ちに案内する', () => {
    const s = createInitialState();
    expect(transferReserved(s, 'staff1').ok).toBe(true);
    expect(s.slots.local.quota).toBe(3);
    expect(getEntry(s, 'local', 'C')?.status).toBe('offer');
  });

  it('有効な申込は一つのルートだけ', () => {
    const s = createInitialState();
    expect(createInvite(s, 'E', 'staff1').ok).toBe(false);
    expect(apply(s, 'E', 'online').ok).toBe(false);
  });
});

describe('抽選', () => {
  it('同じシードは同じ結果、変更後の古いプレビューは拒否', () => {
    const s = createInitialState();
    setMode(s, 'lottery');
    apply(s, 'F', 'local');
    apply(s, 'G', 'local');
    expect(makeLotteryPreview(s).ok).toBe(true);
    const oldId = s.lotteryPreview!.id;
    const snapshot = s.lotteryPreview!.results.map((r) => `${r.personId}:${r.rank}`).join(',');
    expect(makeLotteryPreview(s).ok).toBe(true);
    expect(s.lotteryPreview!.results.map((r) => `${r.personId}:${r.rank}`).join(',')).toBe(snapshot);
    setSeed(s, 'changed-seed');
    expect(publishLottery(s, oldId, 'staff1').ok).toBe(false);
    expect(makeLotteryPreview(s).ok).toBe(true);
    expect(publishLottery(s, s.lotteryPreview!.id, 'staff1').ok).toBe(true);
    const count = s.notices.filter((n) => n.type === 'lottery').length;
    expect(publishLottery(s, s.lotteryPreview!.id, 'staff1').ok).toBe(true);
    expect(s.notices.filter((n) => n.type === 'lottery').length).toBe(count);
  });

  it('抽選公開で当選者を確定し落選者を抽選順の待ちにする', () => {
    const s = createInitialState();
    setMode(s, 'lottery');
    cancel(s, 'A', 'local');
    declineOffer(s, 'C', s.offers.find((o) => o.personId === 'C')!.id);
    cancel(s, 'B', 'local');
    declineOffer(s, 'D', s.offers.find((o) => o.personId === 'D' && o.status === 'pending')!.id);
    apply(s, 'F', 'local');
    apply(s, 'G', 'local');
    apply(s, 'H', 'local');
    makeLotteryPreview(s);
    expect(publishLottery(s, s.lotteryPreview!.id, 'staff1').ok).toBe(true);
    const confirmedIds = s.slots.local.entries.filter((e) => e.status === 'confirmed').map((e) => e.personId);
    expect(confirmedIds.filter((id) => ['F', 'G', 'H'].includes(id))).toHaveLength(2);
    const waiting = s.slots.local.entries.filter((e) => e.status === 'waiting');
    expect(waiting.filter((e) => ['F', 'G', 'H'].includes(e.personId))).toHaveLength(1);
    expect(waiting).toHaveLength(1);
    expect(s.lotteryPreview!.results[0].rank).toBeLessThan(s.lotteryPreview!.results[2].rank);
  });
});

describe('ハンズオン', () => {
  it('片方の確定でもう片方の待ち・取り置きを解放し次の人へ案内', () => {
    const s = createInitialState();
    changeQuota(s, 'local', 4, 'staff1');
    acceptOffer(s, 'C', s.offers.find((o) => o.personId === 'C')!.id);
    acceptOffer(s, 'D', s.offers.find((o) => o.personId === 'D')!.id);
    applyHandson(s, 'C', 'handsonX');
    applyHandson(s, 'D', 'handsonX');
    applyHandson(s, 'C', 'handsonY');
    cancel(s, 'B', 'handsonY');
    const offer = s.offers.find((o) => o.slotId === 'handsonY' && o.personId === 'C');
    expect(offer).toBeDefined();
    cancel(s, 'A', 'handsonX');
    expect(acceptOffer(s, 'C', offer!.id).ok).toBe(true);
    expect(getEntry(s, 'handsonX', 'C')).toBeUndefined();
    expect(getEntry(s, 'handsonY', 'C')?.status).toBe('confirmed');
    expect(s.offers.find((o) => o.slotId === 'handsonX' && o.personId === 'D' && o.status === 'pending')).toBeDefined();
  });

  it('現地を離れると両ハンズオンも解放する', () => {
    const s = createInitialState();
    cancel(s, 'A', 'local');
    expect(getEntry(s, 'handsonX', 'A')).toBeUndefined();
  });

  it('中止すると本体の申込は維持される', () => {
    const s = createInitialState();
    expect(cancelHandsonSlot(s, 'handsonX', 'staff1').ok).toBe(true);
    expect(s.slots.handsonX.closed).toBe(true);
    expect(getEntry(s, 'local', 'A')?.status).toBe('confirmed');
    expect(s.notices.some((n) => n.type === 'cancel')).toBe(true);
  });
});

describe('受付と欠席', () => {
  it('一括受付は最新状態で再判定し二重反映しない', () => {
    const s = createInitialState();
    advanceTime(s, 70);
    const lines = `AP-1001\nAP-1002\nAP-1005\n存在しない\nAP-1001`;
    const preview = bulkPreview(s, lines);
    expect(preview.map((p) => p.category)).toEqual(['受付可能', '受付可能', '対象外', '不明', '入力内で重複']);
    const r = bulkCheckin(s, lines, 'staff1');
    expect(r.ok).toBe(true);
    expect(s.slots.local.entries.filter((e) => e.checkedIn)).toHaveLength(2);
    const second = bulkCheckin(s, lines, 'staff2');
    expect(second.ok).toBe(true);
    expect(s.slots.local.entries.filter((e) => e.checkedIn)).toHaveLength(2);
    const rows = second.data as { category: string }[];
    expect(rows.filter((x) => x.category === '受付済み').length).toBeGreaterThan(0);
  });

  it('同名は申込番号で選べる', () => {
    const s = createInitialState();
    advanceTime(s, 70);
    expect(checkin(s, '佐藤健', 'staff1').ok).toBe(false);
    expect(checkin(s, '', 'staff1', 'AP-1002').ok).toBe(true);
    expect(getEntry(s, 'local', 'B')?.checkedIn).toBe(true);
  });

  it('受付と欠席扱いが競合すると古い画面の操作は拒否される', () => {
    const s = createInitialState();
    advanceTime(s, 90);
    const baseVersion = s.version;
    checkin(s, '', 'staff2', 'AP-1001');
    const r = markAbsent(s, 'A', 'staff1', '遅刻', baseVersion);
    expect(r.ok).toBe(false);
    expect(r.conflict?.changes.length).toBeGreaterThan(0);
    expect(getEntry(s, 'local', 'A')?.checkedIn).toBe(true);
  });

  it('欠席枠は当日受付枠へ移り待ちは再開しない', () => {
    const s = createInitialState();
    advanceTime(s, 90);
    expect(markAbsent(s, 'A', 'staff1', '連絡なし').ok).toBe(true);
    expect(s.slots.walkin.quota).toBe(1);
    expect(addWalkin(s, 'F', 'staff1').ok).toBe(true);
    expect(getEntry(s, 'local', 'C')?.status).toBe('ended');
    expect(addWalkin(s, 'G', 'staff1').ok).toBe(false);
  });

  it('受付取消は理由を記録する', () => {
    const s = createInitialState();
    advanceTime(s, 70);
    checkin(s, '', 'staff1', 'AP-1001');
    expect(undoCheckin(s, 'A', 'staff2', '二重受付の取消').ok).toBe(true);
    expect(getEntry(s, 'local', 'A')?.checkedIn).toBe(false);
  });
});

describe('会場変更のプレビュー', () => {
  it('人数が同じでも対象が入れ替わったら再確認が必要', () => {
    const s = createInitialState();
    const content = '会場を3階に変更します';
    makeVenueDraft(s, content);
    const draft = s.venueDraft!;
    expect(computeVenueTargets(s).join()).toBe(draft.targets.join());
    cancel(s, 'D', 'local');
    apply(s, 'F', 'local');
    expect(computeVenueTargets(s).length).toBe(draft.targets.length);
    expect(computeVenueTargets(s).join()).not.toBe(draft.targets.join());
    expect(publishVenue(s, draft.id).ok).toBe(false);
  });

  it('公開は冪等で通知は二重にならない', () => {
    const s = createInitialState();
    makeVenueDraft(s, '会場変更のお知らせ');
    const draft = s.venueDraft!;
    expect(publishVenue(s, draft.id).ok).toBe(true);
    const n = s.notices.filter((x) => x.type === 'venue').length;
    expect(publishVenue(s, draft.id).ok).toBe(true);
    expect(s.notices.filter((x) => x.type === 'venue').length).toBe(n);
  });

  it('古い画面からの公開は拒否される', () => {
    const s = createInitialState();
    makeVenueDraft(s, 'オンラインのみに変更');
    const draft = s.venueDraft!;
    const base = s.version;
    apply(s, 'F', 'local');
    expect(publishVenue(s, draft.id, base).ok).toBe(false);
  });
});
