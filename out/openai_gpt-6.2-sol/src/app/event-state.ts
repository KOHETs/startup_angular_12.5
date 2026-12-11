export type Track = 'onsite' | 'reserved' | 'online' | 'x' | 'y';
export type Workshop = 'x' | 'y';
export type Person = 'A' | 'B' | 'C' | 'D' | 'E' | 'F' | 'G' | 'H';
export type Staff = 'staff1' | 'staff2';
export type Actor = Person | Staff;
export type Status = 'confirmed' | 'waiting' | 'offered' | 'applied' | 'ended' | 'absent';
export type Scenario = 'standard' | 'setup' | 'lottery' | 'desk';

export const people: Record<Person, string> = {
  A: '佐藤 葵', B: '鈴木 湊', C: '田中 凛', D: '伊藤 樹',
  E: '渡辺 紬', F: '高橋 陽', G: '高橋 陽', H: '小林 澪',
};
export const persons = Object.keys(people) as Person[];
export const tracks: Track[] = ['onsite', 'reserved', 'online', 'x', 'y'];
export const workshops: Workshop[] = ['x', 'y'];
export const labels: Record<Track, string> = {
  onsite: '現地一般', reserved: '登壇者・スタッフ', online: 'オンライン',
  x: 'ハンズオン X', y: 'ハンズオン Y',
};
export const statusLabel: Record<Status, string> = {
  confirmed: '確定', waiting: 'キャンセル待ち', offered: '回答待ち',
  applied: '抽選応募済み', ended: '終了', absent: '欠席',
};

export interface Entry {
  id: string;
  person: Person;
  track: Track;
  status: Status;
  order: number;
  offer?: { id: string; deadline: number };
  checked?: boolean;
  walkIn?: boolean;
  reason?: string;
}
export interface Notice {
  id: string;
  person: Person;
  time: number;
  title: string;
  detail: string;
  read: boolean;
  offer?: { id: string; deadline: number };
  answer?: '承諾' | '辞退' | '期限切れ' | '終了';
}
export interface History {
  id: number;
  time: number;
  actor: Actor | 'system';
  action: string;
  changes: string[];
}
export interface State {
  epoch: string;
  seq: number;
  time: number;
  openAt: number;
  closeAt: number;
  checkAt: number;
  walkAt: number;
  capacity: Record<Track, number>;
  entries: Entry[];
  notices: Notice[];
  history: History[];
  mode: 'first' | 'lottery';
  seed: number;
  lotteryRevision: number;
  published: boolean;
  onlineOnly: boolean;
  stopped: Workshop[];
  venue: string;
  venueDraft: string;
  venueDraftRevision: number;
  publishedVenueTokens: string[];
}

export const isStaff = (actor: Actor): actor is Staff => actor === 'staff1' || actor === 'staff2';
export const isWorkshop = (track: Track): track is Workshop => track === 'x' || track === 'y';
export const isActive = (entry: Entry) => entry.status !== 'ended' && entry.status !== 'absent';
export const recruitment = (s: State) => s.time >= s.openAt && s.time < s.closeAt;
export const clock = (minutes: number) =>
  `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
export const actorLabel = (actor: Actor | 'system') =>
  actor === 'system' ? 'デモ時計' : actor === 'staff1' ? '運営スタッフ1' : actor === 'staff2' ? '運営スタッフ2' : `${actor} ${people[actor]}`;
export const onsiteConfirmed = (entry: Entry) =>
  (entry.track === 'onsite' || entry.track === 'reserved') && entry.status === 'confirmed';

export function createState(scenario: Scenario = 'standard', epoch = crypto.randomUUID()): State {
  const state: State = {
    epoch, seq: 0, time: scenario === 'setup' ? 1070 : scenario === 'desk' ? 1170 : 1080,
    openAt: 1080, closeAt: 1140, checkAt: 1150, walkAt: 1170,
    capacity: { onsite: 2, reserved: 1, online: 2, x: 1, y: 1 },
    entries: [], notices: [], history: [], mode: scenario === 'lottery' ? 'lottery' : 'first',
    seed: 42, lotteryRevision: 0, published: false, onlineOnly: false, stopped: [],
    venue: '神田テックラボ 3F', venueDraft: '', venueDraftRevision: 0, publishedVenueTokens: [],
  };
  if (scenario === 'setup') return state;

  const add = (person: Person, track: Track, status: Status) => {
    const order = ++state.seq;
    state.entries.push({ id: `MT-${100 + order}`, person, track, status, order });
  };
  if (scenario === 'lottery') {
    for (const person of ['A', 'B', 'C', 'D'] as const) add(person, 'onsite', 'applied');
  } else if (scenario === 'desk') {
    add('F', 'onsite', 'confirmed');
    add('G', 'onsite', 'confirmed');
    add('A', 'reserved', 'confirmed');
  } else {
    add('A', 'onsite', 'confirmed');
    add('B', 'onsite', 'confirmed');
    add('C', 'onsite', 'waiting');
    add('D', 'onsite', 'waiting');
    add('A', 'x', 'confirmed');
    add('B', 'y', 'confirmed');
  }
  add('E', 'online', 'confirmed');
  return state;
}
