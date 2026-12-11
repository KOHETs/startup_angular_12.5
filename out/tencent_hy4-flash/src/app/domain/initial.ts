import { AppState, Person, SlotId } from './types';

export const TIME = {
  start: 0,
  applyClose: 60,
  checkinOpen: 70,
  walkinOpen: 90,
} as const;

export const SLOT_LABELS: Record<SlotId, string> = {
  local: '現地一般枠',
  speaker: '登壇者・スタッフ枠',
  online: 'オンライン枠',
  handsonX: 'ハンズオンX',
  handsonY: 'ハンズオンY',
  walkin: '当日受付枠',
};

export const PEOPLE: Person[] = [
  { id: 'A', name: '佐藤 健', applicationNo: 'AP-1001', role: 'participant' },
  { id: 'B', name: '佐藤 健', applicationNo: 'AP-1002', role: 'participant' },
  { id: 'C', name: '鈴木 美咲', applicationNo: 'AP-1003', role: 'participant' },
  { id: 'D', name: '高橋 亮', applicationNo: 'AP-1004', role: 'participant' },
  { id: 'E', name: '伊藤 奈緒', applicationNo: 'AP-1005', role: 'participant' },
  { id: 'F', name: '田中 花子', applicationNo: 'AP-1006', role: 'participant' },
  { id: 'G', name: '田中 花子', applicationNo: 'AP-1007', role: 'participant' },
  { id: 'H', name: '渡辺 悠', applicationNo: 'AP-1008', role: 'participant' },
  { id: 'staff1', name: '運営 一郎', applicationNo: 'ST-2001', role: 'staff' },
  { id: 'staff2', name: '運営 二郎', applicationNo: 'ST-2002', role: 'staff' },
];

export const personById = (id: string): Person | undefined => PEOPLE.find((p) => p.id === id);
export const personName = (id: string): string => personById(id)?.name ?? id;

export function formatTime(minutes: number): string {
  const total = 18 * 60 + minutes;
  const h = Math.floor(total / 60);
  const m = total % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

export function createInitialState(): AppState {
  return {
    version: 1,
    now: TIME.start,
    mode: 'first',
    seed: 'study-2026',
    lotteryPublished: false,
    lotteryPreview: null,
    lotteryApplicants: [],
    slots: {
      local: {
        id: 'local', label: SLOT_LABELS.local, quota: 2, closed: false,
        entries: [
          { personId: 'A', status: 'confirmed', source: 'first' },
          { personId: 'B', status: 'confirmed', source: 'first' },
          { personId: 'C', status: 'waiting', rank: 1, source: 'first' },
          { personId: 'D', status: 'waiting', rank: 2, source: 'first' },
        ],
      },
      speaker: { id: 'speaker', label: SLOT_LABELS.speaker, quota: 1, closed: false, entries: [] },
      online: {
        id: 'online', label: SLOT_LABELS.online, quota: 2, closed: false,
        entries: [{ personId: 'E', status: 'confirmed', source: 'first' }],
      },
      handsonX: {
        id: 'handsonX', label: SLOT_LABELS.handsonX, quota: 1, closed: false,
        entries: [{ personId: 'A', status: 'confirmed', source: 'first' }],
      },
      handsonY: {
        id: 'handsonY', label: SLOT_LABELS.handsonY, quota: 1, closed: false,
        entries: [{ personId: 'B', status: 'confirmed', source: 'first' }],
      },
      walkin: { id: 'walkin', label: SLOT_LABELS.walkin, quota: 0, closed: false, entries: [] },
    },
    offers: [],
    invites: [],
    notices: [],
    history: [
      {
        id: 'H-1', version: 1, at: 0, actor: 'system', action: '初期データ',
        detail: '18:00 募集開始。現地一般枠 A/B 確定、C/D 待ち。オンライン E 確定。X=A、Y=B。',
        affected: ['local', 'online', 'handsonX', 'handsonY'],
      },
    ],
    versionLog: [{ version: 1, summary: '初期データ（18:00）' }],
    venueDraft: null,
    venuePublished: [],
    onlineOnly: false,
    localCancelled: false,
    ids: { offer: 1, notice: 1, history: 2, invite: 1, venue: 1 },
  };
}
