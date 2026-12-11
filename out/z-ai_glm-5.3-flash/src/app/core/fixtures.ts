/**
 * 全作品で揃えるデモデータとプリセット。
 * - standard : 起動直後の状態(90秒デモ用) — 仕様 §8 の通り
 * - lottery  : 抽選プレビュー/公開を試す用
 * - reception: 受付開始後のスタッフ2人の操作(一括受付・欠席扱い)を試す用
 */
import {
  AppNotification,
  AppState,
  Application,
  EventSettings,
  EVENT_TITLE,
  HANDSON_SLOT_IDS,
  HandsonApplication,
  HistoryEntry,
  Person,
  SLOT_DEFS,
  SlotId,
  makePeople,
} from './models';

const DEFAULT_SETTINGS: EventSettings = {
  recruitmentStart: 18 * 60, // 18:00
  recruitmentDeadline: 19 * 60, // 19:00
  receptionStart: 19 * 60 + 10, // 19:10
  daySlotReleaseTime: 19 * 60 + 30, // 19:30
  offerWindowMinutes: 10,
};

const CAPACITIES: Record<SlotId, { capacity: number }> = {
  'onsite-general': { capacity: 2 },
  'onsite-speaker': { capacity: 1 },
  'online': { capacity: 2 },
  'handson-x': { capacity: 1 },
  'handson-y': { capacity: 1 },
};

function bodyApp(seq: number, personId: string, slotId: 'onsite-general' | 'online', status: 'confirmed' | 'waiting', waitOrder: number | null, at: number): Application {
  return {
    id: `a-${seq}`,
    personId,
    slotId,
    status,
    waitOrder: status === 'waiting' ? waitOrder : null,
    appliedAt: at,
    confirmedAt: status === 'confirmed' ? at : null,
    cancelledAt: null,
    cancelReason: null,
    holdToken: null,
    holdDeadline: null,
    holdKind: null,
    source: 'application',
  };
}

function handsonApp(seq: number, personId: string, slotId: 'handson-x' | 'handson-y', status: 'confirmed' | 'waiting', waitOrder: number | null, at: number): HandsonApplication {
  return {
    id: `h-${seq}`,
    personId,
    slotId,
    status,
    waitOrder: status === 'waiting' ? waitOrder : null,
    appliedAt: at,
    confirmedAt: status === 'confirmed' ? at : null,
    cancelledAt: null,
    cancelReason: null,
    holdToken: null,
    holdDeadline: null,
    holdKind: null,
  };
}

function welcomeNotifications(people: Person[], at: number): AppNotification[] {
  return people
    .filter((p) => p.kind === 'participant')
    .map((p, i) => ({
      id: `n-${i + 1}`,
      personId: p.id,
      type: 'info' as const,
      message: `${EVENT_TITLE} のデモデータへようこそ。この通知はアプリ内通知の動作確認用です。`,
      at,
      token: null,
      readAt: null,
      answeredAt: null,
    }));
}

function baseHistory(text: string, at: number, version: number): HistoryEntry[] {
  return [
    {
      id: 'h-0',
      at,
      actorId: 'system',
      actorName: 'デモデータ',
      action: 'seed',
      title: text,
      effects: ['設定・申込・待ち順・通知を初期化しました'],
      version,
    },
  ];
}

export type PresetId = 'standard' | 'lottery' | 'reception';

export const PRESET_LABELS: Record<PresetId, string> = {
  standard: '標準デモ(90秒デモ用)',
  lottery: '抽選デモ(先着/抽選・プレビュー用)',
  reception: '受付デモ(当日受付・欠席扱い用)',
};

export function buildPreset(preset: PresetId): AppState {
  const people = makePeople();
  const common = {
    schemaVersion: 1,
    version: 1,
    settings: { ...DEFAULT_SETTINGS },
    slots: JSON.parse(JSON.stringify(CAPACITIES)) as Record<SlotId, { capacity: number }>,

    people,
    applications: [] as Application[],
    handson: [] as HandsonApplication[],
    handsonCancelled: Object.fromEntries(HANDSON_SLOT_IDS.map((id) => [id, false])) as Record<'handson-x' | 'handson-y', boolean>,
    lotteryEntries: [],
    lotteryPreview: null,
    lotteryPublication: null,
    venueDraft: { title: '会場変更のお知らせ', body: '会場を「ホールA」から「ホールB(2階)」へ変更しました。', revision: 0 },
    venueNoticePreview: null,
    venuePublication: null,
    onlineOnlyPreview: null,
    onlineOnlyCommit: null,
    notifications: [] as AppNotification[],
    history: [] as HistoryEntry[],
    reception: {} as Record<string, { checkedInAt: number | null; revokedAt: number | null; revokedReason: string | null; absentAt: number | null; absentReason: string | null }>,
    seq: 100,
  };

  if (preset === 'standard') {
    return {
      ...common,
      clock: 18 * 60,
      generalMode: 'first-come',
      applications: [
        bodyApp(1, 'A', 'onsite-general', 'confirmed', null, 18 * 60),
        bodyApp(2, 'B', 'onsite-general', 'confirmed', null, 18 * 60),
        bodyApp(3, 'C', 'onsite-general', 'waiting', 1, 18 * 60),
        bodyApp(4, 'D', 'onsite-general', 'waiting', 2, 18 * 60),
        bodyApp(5, 'E', 'online', 'confirmed', null, 18 * 60),
      ],
      handson: [
        handsonApp(1, 'A', 'handson-x', 'confirmed', null, 18 * 60),
        handsonApp(2, 'B', 'handson-y', 'confirmed', null, 18 * 60),
      ],
      notifications: welcomeNotifications(people, 18 * 60),
      history: baseHistory(`${EVENT_TITLE} の標準デモデータを準備しました(現地一般枠: A・B確定, C・D待ち)`, 18 * 60, 1),
    };
  }

  if (preset === 'lottery') {
    return {
      ...common,
      clock: 17 * 60 + 55,
      generalMode: 'lottery',
      notifications: welcomeNotifications(people, 17 * 60 + 55),
      history: baseHistory('抽選デモ用データを準備しました。募集開始(18:00)まで進めて、C・D・F・Hなどで抽選に応募してみてください', 17 * 60 + 55, 1),
    };
  }

  // reception
  return {
    ...common,
    clock: 19 * 60 + 35,
    generalMode: 'first-come',
    applications: [
      bodyApp(1, 'A', 'onsite-general', 'confirmed', null, 18 * 60),
      bodyApp(2, 'B', 'onsite-general', 'confirmed', null, 18 * 60),
      bodyApp(3, 'C', 'onsite-general', 'waiting', 1, 18 * 60),
      bodyApp(4, 'D', 'onsite-general', 'waiting', 2, 18 * 60),
      bodyApp(5, 'E', 'online', 'confirmed', null, 18 * 60),
    ],
    handson: [
      handsonApp(1, 'A', 'handson-x', 'confirmed', null, 18 * 60),
      handsonApp(2, 'B', 'handson-y', 'confirmed', null, 18 * 60),
    ],
    notifications: welcomeNotifications(people, 18 * 60),
    history: baseHistory('受付デモ用データを準備しました。A・Bは未受付の現地確定者、DとFは同姓同名(山田 太郎)です', 19 * 60 + 35, 1),
  };
}

/** 画面や README で扱う枠の一覧(表示順) */
export const DISPLAY_SLOT_ORDER: SlotId[] = ['onsite-general', 'onsite-speaker', 'online', 'handson-x', 'handson-y'];

export function slotName(id: SlotId): string {
  return SLOT_DEFS[id].name;
}
