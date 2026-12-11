import { BulkRow, buildRosterCsv, classifyBulk, searchCheckin } from './checkin';
import { hhmm } from './labels';
import { createScenario } from './scenarios';
import { seatUsage } from './seats';
import { Desk } from './testing';

// 当日受付シナリオ(19:30): A=R-0001・B=R-0002 が現地一般で確定(同姓同名)、G=R-0006 が登壇者枠で確定、
// E=R-0005・F=R-0007 はオンライン確定、C=R-0003・D=R-0004 は募集締切で終了。
const checkedIn = (d: Desk) => d.state.entries.filter((e) => e.checkedInAt).length;

describe('当日受付', () => {
  it('シナリオの前提', () => {
    const d = new Desk('checkin');
    expect(hhmm(d.state.now)).toBe('19:30');
    expect(d.main('A')).toMatchObject({ id: 'R-0001', slot: 'general', status: 'confirmed' });
    expect(d.main('B')).toMatchObject({ id: 'R-0002', slot: 'general', status: 'confirmed' });
    expect(d.main('G')).toMatchObject({ id: 'R-0006', slot: 'reserved', status: 'confirmed' });
    expect(d.entry('R-0003')).toMatchObject({ status: 'ended', endReason: 'closed' });
  });

  it('受付開始前は受付できない', () => {
    const d = new Desk();
    expect(d.staff({ type: 'checkIn', entryId: 'R-0001' }).ok).toBe(false);
  });

  it('同姓同名は名前検索で複数候補になり、申込番号で1人に決まる', () => {
    const s = createScenario('checkin');
    expect(searchCheckin(s, '佐藤').map((c) => c.entry.id)).toEqual(['R-0001', 'R-0002']);
    expect(searchCheckin(s, '佐藤健').map((c) => c.entry.id)).toEqual(['R-0001', 'R-0002']);
    expect(searchCheckin(s, 'r-0002').map((c) => c.entry.personId)).toEqual(['B']);
  });

  it('二重受付しても人数は増えない。オンライン・終了済みは理由つきで受付できない', () => {
    const d = new Desk('checkin');
    expect(d.staff({ type: 'checkIn', entryId: 'R-0001' }).ok).toBe(true);
    expect(d.staff({ type: 'checkIn', entryId: 'R-0001' }, 'S2')).toMatchObject({
      ok: true,
      noop: true,
    });
    expect(checkedIn(d)).toBe(1);
    expect(d.entry('R-0001').checkedInBy).toBe('S1');

    expect(d.rejected(d.staff({ type: 'checkIn', entryId: 'R-0005' })).message).toContain(
      'オンライン',
    );
    expect(d.rejected(d.staff({ type: 'checkIn', entryId: 'R-0003' })).message).toContain(
      '募集締切',
    );
    expect(searchCheckin(d.state, '鈴木')[0].eligibility.kind).toBe('ineligible');
  });

  it('受付済みの本人はキャンセルできない。運営は理由を添えて取り消せる', () => {
    const d = new Desk('checkin');
    d.staff({ type: 'checkIn', entryId: 'R-0001' });
    expect(d.as('A', { type: 'cancelEntry', entryId: 'R-0001' }).ok).toBe(false);
    expect(d.staff({ type: 'undoCheckIn', entryId: 'R-0001', reason: '' }).ok).toBe(false);
    expect(d.staff({ type: 'undoCheckIn', entryId: 'R-0001', reason: '別人だった' }).ok).toBe(true);
    expect(checkedIn(d)).toBe(0);
    expect(d.state.history[d.state.history.length - 1].effects[0].text).toContain('別人だった');
  });
});

describe('一括受付', () => {
  const text = ['R-0001', 'r-0002', '', 'R-0005', 'R-9999', 'R-0001', 'R-0003'].join('\n');
  const kinds = (rows: BulkRow[]) => rows.map((r) => [r.line, r.kind]);

  it('受付可能・対象外・不明・入力内で重複をプレビューで分類する', () => {
    expect(kinds(classifyBulk(createScenario('checkin'), text))).toEqual([
      [1, 'eligible'],
      [2, 'eligible'],
      [4, 'ineligible'],
      [5, 'unknown'],
      [6, 'duplicate'],
      [7, 'ineligible'],
    ]);
  });

  it('受付可能な行だけを反映し、再実行しても人数は増えず「受付済み」になる', () => {
    const d = new Desk('checkin');
    const first = d.staff({ type: 'bulkCheckIn', text });
    expect(first.ok).toBe(true);
    expect(checkedIn(d)).toBe(2);
    const times = [d.entry('R-0001').checkedInAt, d.entry('R-0002').checkedInAt];

    d.advance(1);
    const second = d.staff({ type: 'bulkCheckIn', text }, 'S2');
    expect(second).toMatchObject({ ok: true, noop: true });
    expect(kinds((second as { data: BulkRow[] }).data).slice(0, 2)).toEqual([
      [1, 'already'],
      [2, 'already'],
    ]);
    expect(checkedIn(d)).toBe(2);
    expect([d.entry('R-0001').checkedInAt, d.entry('R-0002').checkedInAt]).toEqual(times);
    expect(d.entry('R-0001').checkedInBy).toBe('S1');
  });

  it('プレビュー後に別のスタッフが受付した行は、実行時に最新状態で再判定される', () => {
    const d = new Desk('checkin');
    expect(classifyBulk(d.state, text)[0].kind).toBe('eligible');
    d.staff({ type: 'checkIn', entryId: 'R-0001' }, 'S2');
    const r = d.staff({ type: 'bulkCheckIn', text });
    const rows = (r as { data: BulkRow[] }).data;
    expect(rows[0]).toMatchObject({ kind: 'already' });
    expect(rows[1]).toMatchObject({ kind: 'eligible', detail: '受付しました' });
    expect(d.entry('R-0001').checkedInBy).toBe('S2');
  });
});

describe('CSV', () => {
  it('現地確定者全員の申込番号・名前・受付状態を出力する(検索条件を受け取らない)', () => {
    const d = new Desk('checkin');
    d.staff({ type: 'checkIn', entryId: 'R-0002' });
    const lines = buildRosterCsv(d.state).split('\r\n');
    expect(lines[0]).toBe('申込番号,名前,枠,受付状態,受付時刻');
    expect(lines.slice(1)).toEqual([
      'R-0001,佐藤 健,現地一般枠,未受付,',
      'R-0002,佐藤 健,現地一般枠,受付済み,19:30',
      'R-0006,渡辺 大和,登壇者・スタッフ枠,未受付,',
    ]);
    expect(buildRosterCsv.length).toBe(1);
  });
});

describe('欠席扱いと当日受付枠', () => {
  it('当日枠の開放可能時刻より前は欠席扱いにできない', () => {
    const d = new Desk();
    d.advance(80); // 19:20: check-in is open, walk-in release is not
    expect(d.staff({ type: 'checkIn', entryId: 'R-0001' }).ok).toBe(true);
    expect(d.staff({ type: 'markNoShow', entryIds: ['R-0002'], reason: '連絡なし' }).ok).toBe(
      false,
    );
  });

  it('確認画面を開いた後に別のスタッフが受付した人は、欠席扱いにできない', () => {
    const d = new Desk('checkin');
    // S1 has the confirmation open for A and B; S2 checks B in meanwhile.
    const selected = ['R-0001', 'R-0002'];
    d.staff({ type: 'checkIn', entryId: 'R-0002' }, 'S2');

    const r = d.rejected(d.staff({ type: 'markNoShow', entryIds: selected, reason: '連絡なし' }));
    expect(r.code).toBe('state-changed');
    expect(r.changes).toHaveLength(1);
    expect(r.changes![0]).toContain('R-0002');
    expect(r.changes![0]).toContain('スタッフ2 中村');
    // Nothing was applied, not even the row that was still fine.
    expect(d.entry('R-0001').status).toBe('confirmed');
    expect(d.entry('R-0002')).toMatchObject({ status: 'confirmed', checkedInBy: 'S2' });
    expect(seatUsage(d.state, 'walkin').capacity).toBe(0);
  });

  it('逆順: 欠席扱いにされた人は、古い画面からの受付ができない', () => {
    const d = new Desk('checkin');
    d.staff({ type: 'markNoShow', entryIds: ['R-0002'], reason: '連絡なし' });
    const r = d.rejected(d.staff({ type: 'checkIn', entryId: 'R-0002' }, 'S2'));
    expect(r.message).toContain('欠席扱い');
    expect(checkedIn(d)).toBe(0);
  });

  it('受付済み・登壇者/スタッフ・欠席扱い済みは対象外', () => {
    const d = new Desk('checkin');
    d.staff({ type: 'checkIn', entryId: 'R-0001' });
    for (const id of ['R-0001', 'R-0006']) {
      expect(d.staff({ type: 'markNoShow', entryIds: [id], reason: '連絡なし' }).ok).toBe(false);
    }
    expect(d.staff({ type: 'markNoShow', entryIds: ['R-0002'], reason: '連絡なし' }).ok).toBe(true);
    expect(d.staff({ type: 'markNoShow', entryIds: ['R-0002'], reason: '連絡なし' }).ok).toBe(
      false,
    );
  });

  it('空いた席は当日受付枠に回り、未申込者を確定・受付できる。待ち列は再開しない', () => {
    const d = new Desk('checkin');
    d.staff({ type: 'markNoShow', entryIds: ['R-0001'], reason: '連絡なし' });
    expect(seatUsage(d.state, 'walkin')).toMatchObject({ capacity: 1, free: 1 });
    expect(seatUsage(d.state, 'general').free).toBe(0);
    expect(d.state.offers.filter((o) => o.status === 'pending')).toHaveLength(0);

    expect(d.staff({ type: 'walkIn', personId: 'E' }).ok).toBe(false); // has an online registration
    expect(d.staff({ type: 'walkIn', personId: 'H' }).ok).toBe(true);
    expect(d.main('H')).toMatchObject({ slot: 'walkin', status: 'confirmed', checkedInBy: 'S1' });
    expect(d.staff({ type: 'walkIn', personId: 'C' }).ok).toBe(false); // pool is used up
  });

  it('当日受付枠に別の人が入った後は、元の参加者を定員を超えて復帰させない', () => {
    const d = new Desk('checkin');
    d.staff({ type: 'markNoShow', entryIds: ['R-0001'], reason: '連絡なし' });
    d.staff({ type: 'walkIn', personId: 'H' });

    const r = d.rejected(
      d.staff({ type: 'restoreNoShow', entryId: 'R-0001', reason: '遅刻' }, 'S2'),
    );
    expect(r.message).toContain('定員を超えて復帰できません');
    expect(d.entry('R-0001').status).toBe('noShow');
    const onsite = d.state.entries.filter(
      (e) => ['general', 'walkin'].includes(e.slot) && e.status === 'confirmed',
    );
    expect(onsite).toHaveLength(d.state.slots.general.capacity);
  });

  it('席がまだ使われていなければ復帰でき、その席は当日受付枠から戻る', () => {
    const d = new Desk('checkin');
    d.staff({ type: 'markNoShow', entryIds: ['R-0001'], reason: '連絡なし' });
    expect(d.staff({ type: 'restoreNoShow', entryId: 'R-0001', reason: '遅刻' }).ok).toBe(true);
    expect(seatUsage(d.state, 'walkin').capacity).toBe(0);
    expect(d.staff({ type: 'walkIn', personId: 'H' }).ok).toBe(false);
    expect(d.staff({ type: 'checkIn', entryId: 'R-0001' }).ok).toBe(true);
  });

  it('定員超過中の欠席は超過の解消に充てられ、当日受付枠は増えない', () => {
    const d = new Desk('checkin');
    d.staff({ type: 'setCapacity', slot: 'general', capacity: 1 });
    expect(seatUsage(d.state, 'general').overflow).toBe(1);
    // Over capacity does not stop confirmed people from checking in.
    expect(d.staff({ type: 'checkIn', entryId: 'R-0002' }).ok).toBe(true);
    d.staff({ type: 'markNoShow', entryIds: ['R-0001'], reason: '連絡なし' });
    expect(seatUsage(d.state, 'general').overflow).toBe(0);
    expect(seatUsage(d.state, 'walkin').capacity).toBe(0);
  });
});

describe('保存と復元', () => {
  it('状態はJSONに直して戻しても同じで、復元後も同じように操作できる', () => {
    const d = new Desk();
    d.as('A', { type: 'cancelEntry', entryId: 'R-0001' });
    d.advance(1);
    const restored = new Desk();
    restored.state = JSON.parse(JSON.stringify(d.state));
    expect(restored.state).toEqual(d.state);
    expect(
      restored.as('C', {
        type: 'respondOffer',
        offerId: restored.pendingOffer('C')!.id,
        accept: true,
      }).ok,
    ).toBe(true);
  });
});
