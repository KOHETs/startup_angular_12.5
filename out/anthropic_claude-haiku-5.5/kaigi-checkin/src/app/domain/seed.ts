import { at } from './time';
import { Entry, Person, State } from './types';

export const PERSONS: Person[] = [
  { id: 'A', name: '佐藤 健', role: 'participant' },
  { id: 'B', name: '鈴木 葵', role: 'participant' },
  { id: 'C', name: '高橋 翔', role: 'participant' },
  { id: 'D', name: '田中 結衣', role: 'participant' },
  { id: 'E', name: '佐藤 健', role: 'participant' }, // A と同姓同名（架空）
  { id: 'F', name: '渡辺 陽子', role: 'participant' },
  { id: 'G', name: '山本 大地', role: 'participant' },
  { id: 'H', name: '中村 美咲', role: 'participant' },
  { id: 'S1', name: 'スタッフ1（田村）', role: 'staff' },
  { id: 'S2', name: 'スタッフ2（井上）', role: 'staff' },
];

export const SCENARIOS = ['demo', 'lottery'] as const;
export type Scenario = (typeof SCENARIOS)[number];

function base(clock: number, lottery: boolean): State {
  return {
    version: 1,
    clock,
    seq: 0,
    settings: {
      openAt: at(17, 0),
      closeAt: at(19, 0),
      checkinOpenAt: at(19, 10),
      sameDayAt: at(19, 30),
      onsiteMode: lottery ? 'lottery' : 'first-come',
      lotterySeed: 'kaigi-2026-12',
      lotteryPublished: false,
    },
    slots: {
      onsite: { capacity: 2, suspended: false },
      staff: { capacity: 1, suspended: false },
      online: { capacity: 2, suspended: false },
      hx: { capacity: 1, suspended: false },
      hy: { capacity: 1, suspended: false },
    },
    persons: PERSONS.map((p) => ({ ...p })),
    entries: [],
    notifications: [],
    history: [],
  };
}

function entry(id: string, personId: string, slot: Entry['slot'], status: Entry['status'], queueKey?: number): Entry {
  const n = Number(id.replace('R-', ''));
  return { id, personId, slot, status, seq: n, queueKey, version: 1 };
}

/**
 * 90秒デモ用の初期データ。
 * 現地: A・B確定、C・D待ち（C が先頭）。オンライン: E確定。
 * ハンズオンX: A確定、Y: B確定。F〜Hは未申込。
 */
export function demoState(): State {
  const s = base(at(18, 0), false);
  s.entries = [
    entry('R-001', 'A', 'onsite', 'confirmed'),
    entry('R-002', 'B', 'onsite', 'confirmed'),
    entry('R-003', 'C', 'onsite', 'waiting', 3),
    entry('R-004', 'D', 'onsite', 'waiting', 4),
    entry('R-005', 'E', 'online', 'confirmed'),
    entry('R-006', 'A', 'hx', 'confirmed'),
    entry('R-007', 'B', 'hy', 'confirmed'),
  ];
  s.seq = 7;
  s.notifications = [
    {
      id: 'N-1',
      personId: 'A',
      kind: 'confirmed',
      text: '現地一般枠を確定しました',
      at: at(18, 0),
      read: false,
      answered: false,
      closed: false,
    },
  ];
  s.history = [
    {
      no: 1,
      at: at(18, 0),
      actor: 'システム',
      action: 'デモデータを読み込み',
      outcome: 'ok',
      effects: ['現地: A・B確定 / C・D待ち / オンライン: E確定 / X: A / Y: B'],
      version: 1,
    },
  ];
  return s;
}

/**
 * 抽選デモ用。現地は抽選方式。A〜D・F〜H の7名が応募済み（定員2）。
 * 公開前なので、プレビューを見て定員・シードを変えると古いプレビューは公開できなくなる。
 */
export function lotteryState(): State {
  const s = base(at(18, 0), true);
  const applicants = ['A', 'B', 'C', 'D', 'F', 'G', 'H'];
  s.entries = [entry('R-001', 'E', 'online', 'confirmed')];
  applicants.forEach((p, i) => s.entries.push(entry(`R-${String(i + 2).padStart(3, '0')}`, p, 'onsite', 'lottery')));
  s.seq = 8;
  s.history = [
    {
      no: 1,
      at: at(18, 0),
      actor: 'システム',
      action: '抽選デモデータを読み込み',
      outcome: 'ok',
      effects: ['現地は抽選方式 / 応募7名 / 定員2 / オンラインE確定'],
      version: 1,
    },
  ];
  return s;
}
