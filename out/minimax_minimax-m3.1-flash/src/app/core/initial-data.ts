import {
  AppNotification,
  Application,
  HistoryEntry,
  MeetupState,
  Participant,
  TrackId,
  TrackState,
} from './meetup.models';

export const PARTICIPANTS: Participant[] = [
  { id: 'A', name: '田中 陽菜', role: 'participant' },
  { id: 'B', name: '佐藤 健', role: 'participant' },
  { id: 'C', name: '鈴木 一郎', role: 'participant' },
  { id: 'D', name: '高橋 花子', role: 'participant' },
  { id: 'E', name: '伊藤 蓮', role: 'participant' },
  { id: 'F', name: '山田 太郎', role: 'participant' },
  { id: 'G', name: '山田 太郎', role: 'participant' },
  { id: 'H', name: '渡辺 みおり', role: 'participant' },
  { id: 'staff-1', name: '運営スタッフ 1', role: 'organizer' },
  { id: 'staff-2', name: '運営スタッフ 2', role: 'organizer' },
];

export const TRACK_LABELS: Record<TrackId, string> = {
  'local-general': '現地一般枠',
  'local-reserved': '登壇者・スタッフ枠',
  online: 'オンライン枠',
  'hands-on-x': '現地ハンズオン X',
  'hands-on-y': '現地ハンズオン Y',
  'same-day': '当日受付枠',
};

const tracks: Record<TrackId, TrackState> = {
  'local-general': {
    id: 'local-general',
    label: TRACK_LABELS['local-general'],
    scope: 'event',
    capacity: 2,
    cancelled: false,
  },
  'local-reserved': {
    id: 'local-reserved',
    label: TRACK_LABELS['local-reserved'],
    scope: 'event',
    capacity: 1,
    cancelled: false,
  },
  online: {
    id: 'online',
    label: TRACK_LABELS.online,
    scope: 'event',
    capacity: 2,
    cancelled: false,
  },
  'hands-on-x': {
    id: 'hands-on-x',
    label: TRACK_LABELS['hands-on-x'],
    scope: 'hands-on',
    capacity: 1,
    cancelled: false,
  },
  'hands-on-y': {
    id: 'hands-on-y',
    label: TRACK_LABELS['hands-on-y'],
    scope: 'hands-on',
    capacity: 1,
    cancelled: false,
  },
  'same-day': {
    id: 'same-day',
    label: TRACK_LABELS['same-day'],
    scope: 'event',
    capacity: 2,
    cancelled: false,
  },
};

const initialApplications: Application[] = [
  {
    id: 'app-a-local',
    code: 'G-0001',
    participantId: 'A',
    scope: 'event',
    trackId: 'local-general',
    status: 'confirmed',
    createdAt: 1080,
    queueOrder: 1080,
    source: 'first-come',
    checkedIn: false,
  },
  {
    id: 'app-b-local',
    code: 'G-0002',
    participantId: 'B',
    scope: 'event',
    trackId: 'local-general',
    status: 'confirmed',
    createdAt: 1080,
    queueOrder: 1081,
    source: 'first-come',
    checkedIn: false,
  },
  {
    id: 'app-c-local',
    code: 'G-0003',
    participantId: 'C',
    scope: 'event',
    trackId: 'local-general',
    status: 'waiting',
    createdAt: 1080,
    queueOrder: 1082,
    source: 'first-come',
    checkedIn: false,
  },
  {
    id: 'app-d-local',
    code: 'G-0004',
    participantId: 'D',
    scope: 'event',
    trackId: 'local-general',
    status: 'waiting',
    createdAt: 1080,
    queueOrder: 1083,
    source: 'first-come',
    checkedIn: false,
  },
  {
    id: 'app-e-online',
    code: 'O-0005',
    participantId: 'E',
    scope: 'event',
    trackId: 'online',
    status: 'confirmed',
    createdAt: 1080,
    queueOrder: 1080,
    source: 'first-come',
    checkedIn: false,
  },
  {
    id: 'app-a-hands-x',
    code: 'X-0006',
    participantId: 'A',
    scope: 'hands-on',
    trackId: 'hands-on-x',
    status: 'confirmed',
    createdAt: 1080,
    queueOrder: 1080,
    source: 'hands-on',
    checkedIn: false,
  },
  {
    id: 'app-b-hands-y',
    code: 'Y-0007',
    participantId: 'B',
    scope: 'hands-on',
    trackId: 'hands-on-y',
    status: 'confirmed',
    createdAt: 1080,
    queueOrder: 1080,
    source: 'hands-on',
    checkedIn: false,
  },
];

function initialNotification(
  id: string,
  participantId: string,
  title: string,
  message: string,
  applicationId: string,
  trackId: TrackId,
): AppNotification {
  return {
    id,
    recipientId: participantId,
    kind: 'confirmed',
    title,
    message,
    createdAt: 1080,
    applicationId,
    trackId,
  };
}

const initialNotifications: AppNotification[] = [
  initialNotification(
    'notice-a-local',
    'A',
    '現地一般枠の確定',
    '現地一般枠への申込が確定しました。申込番号 G-0001。',
    'app-a-local',
    'local-general',
  ),
  initialNotification(
    'notice-b-local',
    'B',
    '現地一般枠の確定',
    '現地一般枠への申込が確定しました。申込番号 G-0002。',
    'app-b-local',
    'local-general',
  ),
  initialNotification(
    'notice-e-online',
    'E',
    'オンライン枠の確定',
    'オンライン枠への申込が確定しました。申込番号 O-0005。',
    'app-e-online',
    'online',
  ),
];

const initialHistory: HistoryEntry[] = [
  {
    id: 'history-1',
    at: 1080,
    actorId: 'staff-1',
    actorName: '運営スタッフ 1',
    action: '初期データ登録',
    summary: 'A・Bを現地確定、Eをオンライン確定し、C・Dを現地待ちにした',
    affected: {
      trackIds: ['local-general', 'online'],
      applicationIds: ['app-a-local', 'app-b-local', 'app-c-local', 'app-d-local', 'app-e-online'],
      offerIds: [],
      participantIds: ['A', 'B', 'C', 'D', 'E'],
    },
  },
  {
    id: 'history-2',
    at: 1080,
    actorId: 'staff-1',
    actorName: '運営スタッフ 1',
    action: 'ハンズオン確定',
    summary: 'AをハンズオンX、BをハンズオンYに確定した',
    affected: {
      trackIds: ['hands-on-x', 'hands-on-y'],
      applicationIds: ['app-a-hands-x', 'app-b-hands-y'],
      offerIds: [],
      participantIds: ['A', 'B'],
    },
  },
];

export function createInitialState(): MeetupState {
  return {
    revision: 1,
    sequence: 8,
    now: 1080,
    settings: {
      title: 'Angular 22 技術勉強会',
      date: '2026-09-20',
      venue: '|Post2040 会議室',
      recruitmentStart: 1080,
      recruitmentDeadline: 1140,
      checkInStart: 1150,
      sameDayOpenAt: 1170,
      localMode: 'hybrid',
    },
    localAllocation: 'first-come',
    tracks: structuredClone(tracks),
    applications: structuredClone(initialApplications),
    offers: [],
    notifications: structuredClone(initialNotifications),
    history: structuredClone(initialHistory),
    drawPreview: null,
    publishedDraw: null,
    venuePreview: null,
    publishedVenueChange: null,
  };
}

export function createLotteryDemoState(): MeetupState {
  const state = createInitialState();
  state.now = 1050;
  state.sequence = 4;
  state.localAllocation = 'lottery';
  state.applications = [
    {
      id: 'app-f-lottery',
      code: 'G-0001',
      participantId: 'F',
      scope: 'event',
      trackId: 'local-general',
      status: 'lottery',
      createdAt: 1050,
      queueOrder: 1,
      source: 'lottery',
      checkedIn: false,
    },
    {
      id: 'app-g-lottery',
      code: 'G-0002',
      participantId: 'G',
      scope: 'event',
      trackId: 'local-general',
      status: 'lottery',
      createdAt: 1050,
      queueOrder: 2,
      source: 'lottery',
      checkedIn: false,
    },
    {
      id: 'app-h-lottery',
      code: 'G-0003',
      participantId: 'H',
      scope: 'event',
      trackId: 'local-general',
      status: 'lottery',
      createdAt: 1050,
      queueOrder: 3,
      source: 'lottery',
      checkedIn: false,
    },
  ];
  state.notifications = [];
  state.history = [];
  return state;
}
