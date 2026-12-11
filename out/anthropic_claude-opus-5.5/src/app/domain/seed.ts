import { Entry, EventState, Person, SlotKey } from './types';

export type ScenarioId = 'standard' | 'lottery' | 'dayof' | 'prestart';

export const SCENARIOS: { id: ScenarioId; label: string; hint: string }[] = [
  { id: 'standard', label: '標準（18:00・90秒デモ）', hint: 'Aキャンセル → Cに案内 → 10分進める → Dが承諾' },
  { id: 'lottery', label: '抽選プレビュー（18:00）', hint: '6人が現地一般枠2席に応募済み。運営の「抽選」タブで試す' },
  { id: 'dayof', label: '当日受付（19:31）', hint: '受付・一括受付・欠席扱い・当日受付枠をスタッフ2人で試す' },
  { id: 'prestart', label: '募集開始前（16:50）', hint: '現地一般枠の先着/抽選を選べる' },
];

const t = (h: number, m: number) => h * 60 + m;

const PEOPLE: Person[] = [
  { id: 'A', name: '青木 葵', role: 'participant' },
  { id: 'B', name: '伊藤 蓮', role: 'participant' },
  { id: 'C', name: '上田 千尋', role: 'participant' },
  { id: 'D', name: '江口 大和', role: 'participant' },
  { id: 'E', name: '小川 恵', role: 'participant' },
  { id: 'F', name: '加藤 史子', role: 'participant' },
  // G and H share a name on purpose (同姓同名): name search must fall back to 申込番号.
  { id: 'G', name: '佐藤 健', role: 'participant' },
  { id: 'H', name: '佐藤 健', role: 'participant' },
  { id: 'S1', name: '山本（運営）', role: 'staff' },
  { id: 'S2', name: '渡辺（運営）', role: 'staff' },
];

function base(scenario: ScenarioId, now: number): EventState {
  return {
    version: 1,
    scenario,
    eventTitle: 'Angular Signals 実践勉強会 #12',
    venue: '渋谷 Example ホール 8F',
    now,
    schedule: { recruitStart: t(17, 0), recruitEnd: t(19, 0), checkinStart: t(19, 10), releaseAt: t(19, 30) },
    recruitClosed: false,
    people: structuredClone(PEOPLE),
    slots: {
      general: { key: 'general', label: '現地一般枠', capacity: 2, closed: false },
      reserved: { key: 'reserved', label: '登壇者・スタッフ枠', capacity: 1, closed: false },
      online: { key: 'online', label: 'オンライン枠', capacity: 2, closed: false },
      X: { key: 'X', label: 'ハンズオンX', capacity: 1, closed: false },
      Y: { key: 'Y', label: 'ハンズオンY', capacity: 1, closed: false },
    },
    generalMode: 'fcfs',
    entries: [],
    notices: [],
    log: [],
    announcement: { draft: '会場が「渋谷 Example ホール 8F」から「同ビル 3F 大会議室」に変更になりました。' },
    seq: 100,
  };
}

function entry(id: string, personId: string, slot: SlotKey, status: Entry['status'], extra: Partial<Entry> = {}): Entry {
  return { id, personId, slot, status, createdAt: t(17, 0), ...extra };
}

export function createScenario(id: ScenarioId): EventState {
  switch (id) {
    case 'standard': {
      const s = base(id, t(18, 0));
      s.entries = [
        entry('R-1', 'A', 'general', 'confirmed'),
        entry('R-2', 'B', 'general', 'confirmed'),
        entry('R-3', 'C', 'general', 'waiting', { queueKey: 1_000_003 }),
        entry('R-4', 'D', 'general', 'waiting', { queueKey: 1_000_004 }),
        entry('R-5', 'E', 'online', 'confirmed'),
        entry('HX-6', 'A', 'X', 'confirmed'),
        entry('HY-7', 'B', 'Y', 'confirmed'),
      ];
      s.log.push({ id: 'L0', at: s.now, actor: 'システム', action: 'デモデータ「標準」を読み込み', effects: [] });
      return s;
    }
    case 'lottery': {
      const s = base(id, t(18, 0));
      s.generalMode = 'lottery';
      s.entries = [
        entry('R-1', 'A', 'general', 'applied'),
        entry('R-2', 'B', 'general', 'applied'),
        entry('R-3', 'C', 'general', 'applied'),
        entry('R-4', 'D', 'general', 'applied'),
        entry('R-5', 'E', 'online', 'confirmed'),
        entry('R-6', 'F', 'general', 'applied'),
        entry('R-7', 'G', 'general', 'applied'),
      ];
      s.log.push({ id: 'L0', at: s.now, actor: 'システム', action: 'デモデータ「抽選プレビュー」を読み込み', effects: [] });
      return s;
    }
    case 'dayof': {
      const s = base(id, t(19, 31));
      s.recruitClosed = true;
      s.slots.general.capacity = 4;
      s.entries = [
        entry('R-1', 'A', 'general', 'confirmed', { checkedInAt: t(19, 12) }),
        entry('R-2', 'B', 'general', 'confirmed'),
        entry('R-3', 'C', 'general', 'ended', { note: '募集締切' }),
        entry('R-4', 'D', 'general', 'confirmed'),
        entry('R-5', 'E', 'online', 'confirmed'),
        entry('R-6', 'F', 'reserved', 'confirmed'),
        entry('R-7', 'G', 'general', 'confirmed'),
        entry('R-8', 'H', 'online', 'confirmed'),
        entry('HX-9', 'A', 'X', 'confirmed'),
        entry('HY-10', 'B', 'Y', 'confirmed'),
      ];
      s.log.push({ id: 'L0', at: s.now, actor: 'システム', action: 'デモデータ「当日受付」を読み込み', effects: [] });
      return s;
    }
    case 'prestart': {
      const s = base(id, t(16, 50));
      s.log.push({ id: 'L0', at: s.now, actor: 'システム', action: 'デモデータ「募集開始前」を読み込み', effects: [] });
      return s;
    }
  }
}
