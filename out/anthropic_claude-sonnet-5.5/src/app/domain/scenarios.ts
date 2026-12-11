/** デモデータ。全作品共通の初期状態（fcfs）と、機能を試すための追加シナリオ。 */
import { fmt, hm } from './time';
import { Entry, EntryStatus, EventState, PersonId, SlotId } from './types';

export type ScenarioId = 'fcfs' | 'lottery' | 'preopen' | 'checkin';

export const SCENARIOS: { id: ScenarioId; label: string; description: string }[] = [
  { id: 'fcfs', label: '既定（先着・90秒デモ）', description: '18:00。現地一般 A,B 確定 / C,D 待ち、オンライン E、ハンズオン X=A Y=B' },
  { id: 'lottery', label: '抽選プレビュー', description: '現地一般は抽選。A,B,C,D,F,G が応募済み（定員2）。シード変更・応募追加で古いプレビューが拒否される' },
  { id: 'preopen', label: '募集開始前', description: '募集開始 18:30 の前。現地一般を先着/抽選に切り替えられ、時刻を進めると募集が始まる' },
  { id: 'checkin', label: '受付開始後（スタッフ2人）', description: '19:35。同姓同名の A,B・登壇者F・受付済みC。受付・一括受付・欠席扱い・当日受付枠を試せる' },
];

function blank(now: number): EventState {
  return {
    version: 1,
    rev: 0,
    now,
    config: {
      openAt: hm(17),
      closeAt: hm(19),
      checkinAt: hm(19, 10),
      walkinAt: hm(19, 30),
      onsiteMode: 'fcfs',
      seed: 'demo-seed',
      offerMinutes: 10,
      inviteMinutes: 30,
    },
    venue: '渋谷ホール 3F',
    onlineOnly: null,
    caps: { onsite: 2, staff: 1, online: 2, hx: 1, hy: 1 },
    handsOnCancelled: { hx: null, hy: null },
    entries: [],
    offers: {},
    notifications: [],
    history: [],
    lottery: { published: false, preview: null },
    walkinSeats: 0,
    announcements: [],
    announcementDraft: null,
    counters: { entry: 0, app: 0, offer: 0, notif: 0, rank: 0, hist: 0, ann: 0 },
  };
}

function seed(s: EventState, personId: PersonId, slot: SlotId, status: EntryStatus, extra: Partial<Entry> = {}, withAppNo = true): Entry {
  const e: Entry = {
    id: `N-${++s.counters.entry}`,
    personId,
    slot,
    status,
    rank: status === 'waiting' ? ++s.counters.rank : 0,
    createdAt: hm(16, 30),
    appNo: withAppNo ? `T-${String(++s.counters.app).padStart(3, '0')}` : undefined,
    ...extra,
  };
  s.entries.push(e);
  if (status === 'confirmed' || status === 'waiting') {
    s.notifications.push({
      id: `M-${++s.counters.notif}`,
      key: `seed:${e.id}`,
      personId,
      at: e.createdAt,
      kind: status === 'confirmed' ? 'confirmed' : 'waiting',
      title: status === 'confirmed' ? '申込が確定しました' : 'キャンセル待ちに登録しました',
      body: e.appNo ? `申込番号 ${e.appNo}` : '',
      read: true,
      answer: null,
    });
  }
  return e;
}

function log(s: EventState, at: number, action: string, steps: string[]): void {
  s.rev++;
  s.history.push({ id: ++s.counters.hist, at, rev: s.rev, actor: 'SYS', action, steps, subjects: ['*'], code: 'scenarios.ts › createState' });
}

export function createState(id: ScenarioId = 'fcfs'): EventState {
  if (id === 'lottery') return lotteryScenario();
  if (id === 'preopen') return preopenScenario();
  if (id === 'checkin') return checkinScenario();
  return fcfsScenario();
}

function fcfsScenario(): EventState {
  const s = blank(hm(18));
  seed(s, 'A', 'onsite', 'confirmed');
  seed(s, 'B', 'onsite', 'confirmed');
  seed(s, 'C', 'onsite', 'waiting');
  seed(s, 'D', 'onsite', 'waiting');
  seed(s, 'E', 'online', 'confirmed');
  seed(s, 'A', 'hx', 'confirmed', {}, false);
  seed(s, 'B', 'hy', 'confirmed', {}, false);
  log(s, hm(17, 59), 'デモデータ投入（既定・先着）', [
    '現地一般 定員2: A,B 確定 / C,D の順に待ち。登壇者・スタッフ枠1は未使用',
    'オンライン 定員2: E 確定。ハンズオン X=A, Y=B（各定員1）。F〜H は未申込',
    `募集締切 ${fmt(s.config.closeAt)} / 受付開始 ${fmt(s.config.checkinAt)} / 当日枠の開放可能 ${fmt(s.config.walkinAt)}`,
  ]);
  return s;
}

function lotteryScenario(): EventState {
  const s = blank(hm(18));
  s.config.onsiteMode = 'lottery';
  (['A', 'B', 'C', 'D', 'F', 'G'] as PersonId[]).forEach((p) => seed(s, p, 'onsite', 'lottery'));
  seed(s, 'E', 'online', 'confirmed');
  log(s, hm(17, 59), 'デモデータ投入（抽選）', ['現地一般は抽選（定員2）。応募: A,B,C,D,F,G。オンライン E 確定', '運営で「プレビュー作成」→「公開」。公開前に応募者・定員・シードを変えると古いプレビューは公開できない']);
  return s;
}

function preopenScenario(): EventState {
  const s = blank(hm(18));
  s.config.openAt = hm(18, 30);
  log(s, hm(17, 59), 'デモデータ投入（募集開始前）', [`募集開始 ${fmt(s.config.openAt)}。現地一般枠の方式（先着/抽選）を選べる`]);
  return s;
}

function checkinScenario(): EventState {
  const s = blank(hm(19, 35));
  s.caps.onsite = 3;
  seed(s, 'A', 'onsite', 'confirmed'); // T-001 田中 太郎
  seed(s, 'B', 'onsite', 'confirmed'); // T-002 田中 太郎（同姓同名）
  seed(s, 'C', 'onsite', 'confirmed', { checkedInAt: hm(19, 12), checkedInBy: 'S1' }); // T-003 受付済み
  seed(s, 'D', 'onsite', 'closed', { endedAt: hm(19), endReason: '募集締切' }); // T-004
  seed(s, 'E', 'online', 'confirmed'); // T-005
  seed(s, 'F', 'staff', 'confirmed'); // T-006 登壇者
  seed(s, 'G', 'onsite', 'cancelled', { endedAt: hm(18, 20), endReason: '本人キャンセル' }); // T-007
  seed(s, 'A', 'hx', 'confirmed', {}, false);
  seed(s, 'B', 'hy', 'confirmed', {}, false);
  log(s, hm(19, 12), 'C を受付（運営スタッフ1）', ['現地一般: C の受付済みを記録']);
  log(s, hm(19, 34), 'デモデータ投入（受付開始後）', [
    '現地一般 定員3: A,B（同姓同名・T-001/T-002）,C（受付済み）。登壇者 F。D は待ち→締切で終了、G はキャンセル、E はオンライン',
    '19:30 を過ぎたので、未受付の一般参加者を欠席扱いにでき、空いた席は当日受付枠になる。H は未申込',
  ]);
  return s;
}
