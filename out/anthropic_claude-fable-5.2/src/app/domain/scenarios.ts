import { command, execute } from './engine';
import { at } from './labels';
import { Actor, AppState, CommandBody, MIN, ScenarioId } from './model';

export const SCENARIOS: { id: ScenarioId; label: string; hint: string }[] = [
  { id: 'standard', label: '標準(18:00 募集中)', hint: 'A・B確定、C・D待ち。90秒デモ用' },
  {
    id: 'lottery',
    label: '抽選(18:00 結果公開前)',
    hint: 'A〜D・Fが応募済み。プレビュー→公開を試す',
  },
  { id: 'checkin', label: '当日受付(19:30)', hint: 'A・B・Gが現地確定。スタッフ2人の競合を試す' },
  { id: 'preopen', label: '募集開始前(17:30)', hint: '方式(先着/抽選)の選択を試す' },
];

function blank(
  scenario: ScenarioId,
  now: string,
  openAt: string,
  mode: 'fcfs' | 'lottery',
): AppState {
  return {
    version: 1,
    rev: 0,
    scenario,
    now: at(now),
    schedule: {
      openAt: at(openAt),
      closeAt: at('19:00'),
      checkinAt: at('19:10'),
      walkinAt: at('19:30'),
    },
    closeProcessed: false,
    title: 'Frontend Study Night #12',
    venue: '渋谷テックホール 3F',
    generalMode: mode,
    lottery: { seed: 'study-night-12' },
    noticeDraft: { rev: 0, venue: '', message: '' },
    notices: [],
    // Fictional people. A and B deliberately share a name (check-in must use 申込番号).
    persons: [
      { id: 'A', name: '佐藤 健' },
      { id: 'B', name: '佐藤 健' },
      { id: 'C', name: '鈴木 葵' },
      { id: 'D', name: '高橋 蓮' },
      { id: 'E', name: '田中 美咲' },
      { id: 'F', name: '伊藤 陽菜' },
      { id: 'G', name: '渡辺 大和' },
      { id: 'H', name: '山本 結衣' },
    ],
    staff: [
      { id: 'S1', name: 'スタッフ1 小林' },
      { id: 'S2', name: 'スタッフ2 中村' },
    ],
    slots: {
      general: { capacity: 2 },
      reserved: { capacity: 1 },
      online: { capacity: 2 },
      hx: { capacity: 1 },
      hy: { capacity: 1 },
    },
    entries: [],
    offers: [],
    notifications: [],
    history: [],
    counters: { main: 0, handson: 0, offer: 0, notification: 0, op: 0, seq: 0 },
  };
}

const person = (id: string): Actor => ({ kind: 'participant', id });
const S1: Actor = { kind: 'staff', id: 'S1' };

/**
 * Demo data is produced by replaying commands through the engine rather than written
 * out as literal entries: seeded states then obey the same invariants as live ones,
 * and the history already explains how the starting point came about.
 */
class Builder {
  constructor(public state: AppState) {}

  do(actor: Actor, body: CommandBody): this {
    const { state, result } = execute(this.state, command(actor, body));
    if (!result.ok) throw new Error(`scenario step failed: ${body.type}: ${result.message}`);
    this.state = state;
    return this;
  }

  until(hhmm: string): this {
    const minutes = (at(hhmm) - this.state.now) / MIN;
    return minutes > 0 ? this.do({ kind: 'system' }, { type: 'advanceTime', minutes }) : this;
  }
}

function standard(id: ScenarioId): Builder {
  const b = new Builder(blank(id, '17:00', '17:00', 'fcfs'));
  for (const p of ['A', 'B', 'C', 'D']) b.do(person(p), { type: 'applyMain', slot: 'general' });
  return b
    .do(person('E'), { type: 'applyMain', slot: 'online' })
    .do(person('A'), { type: 'applyHandson', slot: 'hx' })
    .do(person('B'), { type: 'applyHandson', slot: 'hy' })
    .until('18:00');
}

export function createScenario(id: ScenarioId): AppState {
  switch (id) {
    case 'standard':
      return standard(id).state;
    case 'lottery': {
      const b = new Builder(blank(id, '17:00', '17:00', 'lottery'));
      for (const p of ['A', 'B', 'C', 'D', 'F'])
        b.do(person(p), { type: 'applyMain', slot: 'general' });
      return b.do(person('E'), { type: 'applyMain', slot: 'online' }).until('18:00').state;
    }
    case 'checkin': {
      const b = standard(id).do(S1, { type: 'invite', personId: 'G', minutes: 30 });
      const invite = b.state.offers[b.state.offers.length - 1];
      return b
        .do(person('G'), { type: 'respondOffer', offerId: invite.id, accept: true })
        .do(person('F'), { type: 'applyMain', slot: 'online' })
        .until('19:30').state;
    }
    case 'preopen':
      return blank(id, '17:30', '18:00', 'fcfs');
  }
}
