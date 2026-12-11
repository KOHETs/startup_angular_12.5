import {
  AppState,
  HistoryEntry,
  Notification,
  Registration,
  RouteId,
  RouteState,
  ScenarioId,
  User,
} from './models';

export const MINUTE = 1;
export const START_MINUTES = {
  recruitmentStart: hhmm(17, 0),
  recruitmentClose: hhmm(19, 0),
  checkInStart: hhmm(19, 10),
  daySlotRelease: hhmm(19, 30),
  demoNow: hhmm(18, 0),
};

export function hhmm(hours: number, minutes: number): number {
  return hours * 60 + minutes;
}

export function formatMinute(value: number): string {
  const v = ((value % 1440) + 1440) % 1440;
  const h = Math.floor(v / 60);
  const m = v % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

const USERS: User[] = [
  { id: 'A', label: 'A', name: '佐藤 太郎', role: 'participant' },
  { id: 'B', label: 'B', name: '鈴木 花子', role: 'participant' },
  { id: 'C', label: 'C', name: '高橋 一郎', role: 'participant' },
  { id: 'D', label: 'D', name: '田中 美咲', role: 'participant' },
  { id: 'E', label: 'E', name: '伊藤 健', role: 'participant' },
  { id: 'F', label: 'F', name: '渡辺 健', role: 'participant' },
  { id: 'G', label: 'G', name: '渡辺 健', role: 'participant' },
  { id: 'H', label: 'H', name: '山本 さくら', role: 'participant' },
  { id: 'staff1', label: '運営1', name: '佐々木 運営', role: 'staff' },
  { id: 'staff2', label: '運営2', name: '小林 運営', role: 'staff' },
];

function routesFor(scenario: ScenarioId): Record<RouteId, RouteState> {
  const venueCapacity = scenario === 'checkin' ? 4 : 2;
  return {
    venue_general: {
      id: 'venue_general',
      label: '現地一般枠',
      shortLabel: '現地一般',
      kind: 'venue',
      capacity: venueCapacity,
      mode: scenario === 'lottery' ? 'lottery' : 'first_come',
      nextWaitRank: 3,
      canceled: false,
      resultsPublished: false,
    },
    venue_invite: {
      id: 'venue_invite',
      label: '登壇者・スタッフ確保枠',
      shortLabel: '登壇者・スタッフ',
      kind: 'invite',
      capacity: 1,
      mode: 'first_come',
      nextWaitRank: 1,
      canceled: false,
      resultsPublished: false,
    },
    online: {
      id: 'online',
      label: 'オンライン枠',
      shortLabel: 'オンライン',
      kind: 'online',
      capacity: 2,
      mode: 'first_come',
      nextWaitRank: 1,
      canceled: false,
      resultsPublished: false,
    },
    hands_on_x: {
      id: 'hands_on_x',
      label: '現地ハンズオンX',
      shortLabel: 'ハンズオンX',
      kind: 'hands_on',
      capacity: 1,
      mode: 'first_come',
      nextWaitRank: 1,
      canceled: false,
      resultsPublished: false,
    },
    hands_on_y: {
      id: 'hands_on_y',
      label: '現地ハンズオンY',
      shortLabel: 'ハンズオンY',
      kind: 'hands_on',
      capacity: 1,
      mode: 'first_come',
      nextWaitRank: 1,
      canceled: false,
      resultsPublished: false,
    },
  };
}

function baseEvent(scenario: ScenarioId): AppState['event'] {
  return {
    title: 'フロントエンド設計ナイト 2026',
    recruitmentStart: START_MINUTES.recruitmentStart,
    recruitmentClose: START_MINUTES.recruitmentClose,
    checkInStart: START_MINUTES.checkInStart,
    daySlotRelease: START_MINUTES.daySlotRelease,
    venueName: '渋谷カンファレンス',
    room: '5F ホールA',
    onlineUrl: 'https://example.test/live/frontend-night',
    venueOnlineOnly: false,
    checkInOpenedLogged: scenario === 'checkin',
    daySlotOpenedLogged: false,
  };
}

function reg(
  id: string,
  userId: string,
  routeId: RouteId,
  status: Registration['status'],
  createdAt: number,
  extra: Partial<Registration> = {},
): Registration {
  return {
    id,
    userId,
    routeId,
    status,
    createdAt,
    checkedIn: false,
    noShow: false,
    ...extra,
  };
}

function demoRegistrations(): Registration[] {
  return [
    reg('V-1001', 'A', 'venue_general', 'confirmed', hhmm(17, 10)),
    reg('V-1002', 'B', 'venue_general', 'confirmed', hhmm(17, 12)),
    reg('V-1003', 'C', 'venue_general', 'waiting', hhmm(17, 20), { waitRank: 1 }),
    reg('V-1004', 'D', 'venue_general', 'waiting', hhmm(17, 25), { waitRank: 2 }),
    reg('O-1005', 'E', 'online', 'confirmed', hhmm(17, 30)),
    reg('X-1006', 'A', 'hands_on_x', 'confirmed', hhmm(17, 35)),
    reg('Y-1007', 'B', 'hands_on_y', 'confirmed', hhmm(17, 36)),
  ];
}

function lotteryRegistrations(): Registration[] {
  return [
    reg('V-1001', 'A', 'venue_general', 'applied', hhmm(17, 5)),
    reg('V-1002', 'B', 'venue_general', 'applied', hhmm(17, 7)),
    reg('V-1003', 'C', 'venue_general', 'applied', hhmm(17, 9)),
    reg('V-1004', 'D', 'venue_general', 'applied', hhmm(17, 11)),
    reg('O-1005', 'E', 'online', 'confirmed', hhmm(17, 40)),
  ];
}

function checkinRegistrations(): Registration[] {
  return [
    reg('V-1001', 'A', 'venue_general', 'confirmed', hhmm(17, 10), {
      checkedIn: true,
      checkedInAt: hhmm(19, 10),
      checkedInBy: 'staff1',
    }),
    reg('V-1002', 'B', 'venue_general', 'confirmed', hhmm(17, 12)),
    reg('V-1003', 'F', 'venue_general', 'confirmed', hhmm(17, 15)),
    reg('V-1004', 'G', 'venue_general', 'confirmed', hhmm(17, 18)),
    reg('O-1005', 'E', 'online', 'confirmed', hhmm(17, 30)),
    reg('X-1006', 'A', 'hands_on_x', 'confirmed', hhmm(17, 35)),
    reg('Y-1007', 'B', 'hands_on_y', 'confirmed', hhmm(17, 36)),
  ];
}

function seedNotifications(scenario: ScenarioId): Notification[] {
  const list: Notification[] = [];
  let seq = 1;
  const push = (
    userId: string,
    type: Notification['type'],
    title: string,
    body: string,
    createdAt: number,
    extra: Partial<Notification> = {},
  ) => {
    list.push({
      id: `N-${seq++}`,
      userId,
      type,
      title,
      body,
      createdAt,
      ...extra,
    });
  };

  if (scenario === 'lottery') {
    for (const [userId, at] of [
      ['A', hhmm(17, 5)],
      ['B', hhmm(17, 7)],
      ['C', hhmm(17, 9)],
      ['D', hhmm(17, 11)],
    ] as const) {
      push(
        userId,
        'lottery',
        '抽選応募を受け付けました',
        '現地一般枠の抽選結果は運営が公開するまでお待ちください。',
        at,
        { routeId: 'venue_general' },
      );
    }
    push('E', 'confirmed', 'オンライン参加が確定しました', 'O-1005 / オンライン枠', hhmm(17, 40), {
      routeId: 'online',
      registrationId: 'O-1005',
    });
    return list;
  }

  if (scenario === 'checkin') {
    push('A', 'confirmed', '現地参加が確定しました', 'V-1001 / 現地一般枠', hhmm(17, 10), {
      routeId: 'venue_general',
      registrationId: 'V-1001',
      readAt: hhmm(17, 11),
    });
    push('A', 'checkin', '受付が完了しました', '19:10 に運営1が受付しました。', hhmm(19, 10), {
      routeId: 'venue_general',
      registrationId: 'V-1001',
    });
    push('B', 'confirmed', '現地参加が確定しました', 'V-1002 / 現地一般枠', hhmm(17, 12), {
      routeId: 'venue_general',
      registrationId: 'V-1002',
    });
    push('F', 'confirmed', '現地参加が確定しました', 'V-1003 / 現地一般枠', hhmm(17, 15), {
      routeId: 'venue_general',
      registrationId: 'V-1003',
    });
    push('G', 'confirmed', '現地参加が確定しました', 'V-1004 / 現地一般枠', hhmm(17, 18), {
      routeId: 'venue_general',
      registrationId: 'V-1004',
    });
    push('E', 'confirmed', 'オンライン参加が確定しました', 'O-1005 / オンライン枠', hhmm(17, 30), {
      routeId: 'online',
      registrationId: 'O-1005',
    });
    return list;
  }

  push('A', 'confirmed', '現地参加が確定しました', 'V-1001 / 現地一般枠', hhmm(17, 10), {
    routeId: 'venue_general',
    registrationId: 'V-1001',
    readAt: hhmm(17, 11),
  });
  push('A', 'confirmed', 'ハンズオンXの参加が確定しました', 'X-1006 / 現地ハンズオンX', hhmm(17, 35), {
    routeId: 'hands_on_x',
    registrationId: 'X-1006',
  });
  push('B', 'confirmed', '現地参加が確定しました', 'V-1002 / 現地一般枠', hhmm(17, 12), {
    routeId: 'venue_general',
    registrationId: 'V-1002',
  });
  push('B', 'confirmed', 'ハンズオンYの参加が確定しました', 'Y-1007 / 現地ハンズオンY', hhmm(17, 36), {
    routeId: 'hands_on_y',
    registrationId: 'Y-1007',
  });
  push(
    'C',
    'waitlist',
    'キャンセル待ちに登録しました',
    '現地一般枠の待ち順は 1 番目です。空席が出ると案内します。',
    hhmm(17, 20),
    { routeId: 'venue_general', registrationId: 'V-1003' },
  );
  push(
    'D',
    'waitlist',
    'キャンセル待ちに登録しました',
    '現地一般枠の待ち順は 2 番目です。空席が出ると案内します。',
    hhmm(17, 25),
    { routeId: 'venue_general', registrationId: 'V-1004' },
  );
  push('E', 'confirmed', 'オンライン参加が確定しました', 'O-1005 / オンライン枠', hhmm(17, 30), {
    routeId: 'online',
    registrationId: 'O-1005',
  });
  return list;
}

function seedHistory(scenario: ScenarioId): HistoryEntry[] {
  const list: HistoryEntry[] = [];
  let seq = 1;
  const push = (
    at: number,
    actorId: string,
    action: string,
    summary: string,
    changes: string[],
    relatedUserIds: string[] = [],
  ) => {
    list.push({
      id: `H-${seq++}`,
      at,
      actorId,
      actorName: actorId === 'system' ? 'システム' : user(actorId).name,
      action,
      summary,
      changes,
      relatedUserIds,
    });
  };

  if (scenario === 'lottery') {
    push(hhmm(17, 5), 'A', 'lottery_apply', 'A（佐藤 太郎）が現地一般枠の抽選に応募', [
      '現地一般枠: 抽選応募を追加',
    ], ['A']);
    push(hhmm(17, 7), 'B', 'lottery_apply', 'B（鈴木 花子）が現地一般枠の抽選に応募', [
      '現地一般枠: 抽選応募を追加',
    ], ['B']);
    push(hhmm(17, 9), 'C', 'lottery_apply', 'C（高橋 一郎）が現地一般枠の抽選に応募', [
      '現地一般枠: 抽選応募を追加',
    ], ['C']);
    push(hhmm(17, 11), 'D', 'lottery_apply', 'D（田中 美咲）が現地一般枠の抽選に応募', [
      '現地一般枠: 抽選応募を追加',
    ], ['D']);
    return list;
  }

  if (scenario === 'checkin') {
    push(hhmm(17, 10), 'A', 'apply', 'A（佐藤 太郎）が現地一般枠に申込', [
      '現地一般枠: 空席あり → 確定（V-1001）',
    ], ['A']);
    push(hhmm(17, 12), 'B', 'apply', 'B（鈴木 花子）が現地一般枠に申込', [
      '現地一般枠: 空席あり → 確定（V-1002）',
    ], ['B']);
    push(hhmm(17, 15), 'F', 'apply', 'F（渡辺 健）が現地一般枠に申込', [
      '現地一般枠: 空席あり → 確定（V-1003）',
    ], ['F']);
    push(hhmm(17, 18), 'G', 'apply', 'G（渡辺 健）が現地一般枠に申込', [
      '現地一般枠: 空席あり → 確定（V-1004）',
    ], ['G']);
    push(hhmm(19, 10), 'staff1', 'check_in', '運営1がA（佐藤 太郎）を受付', [
      '現地一般枠: V-1001 を未受付 → 受付済み',
    ], ['A']);
    return list;
  }

  push(hhmm(17, 10), 'A', 'apply', 'A（佐藤 太郎）が現地一般枠に申込', [
    '現地一般枠: 空席あり → 確定（V-1001）',
    'A（佐藤 太郎）へ確定通知を送信',
  ], ['A']);
  push(hhmm(17, 12), 'B', 'apply', 'B（鈴木 花子）が現地一般枠に申込', [
    '現地一般枠: 空席あり → 確定（V-1002）',
    'B（鈴木 花子）へ確定通知を送信',
  ], ['B']);
  push(hhmm(17, 20), 'C', 'waitlist', 'C（高橋 一郎）が現地一般枠のキャンセル待ちに登録', [
    '現地一般枠: キャンセル待ち 1 番目（V-1003）',
  ], ['C']);
  push(hhmm(17, 25), 'D', 'waitlist', 'D（田中 美咲）が現地一般枠のキャンセル待ちに登録', [
    '現地一般枠: キャンセル待ち 2 番目（V-1004）',
  ], ['D']);
  push(hhmm(17, 30), 'E', 'apply', 'E（伊藤 健）がオンライン枠に申込', [
    'オンライン枠: 空席あり → 確定（O-1005）',
  ], ['E']);
  return list;
}

function user(id: string): User {
  const found = USERS.find((u) => u.id === id);
  if (!found) {
    throw new Error(`unknown user ${id}`);
  }
  return found;
}

export function createScenarioState(scenario: ScenarioId): AppState {
  const registrations =
    scenario === 'lottery'
      ? lotteryRegistrations()
      : scenario === 'checkin'
        ? checkinRegistrations()
        : demoRegistrations();
  const notifications = seedNotifications(scenario);
  const history = seedHistory(scenario);
  const routes = routesFor(scenario);
  const now =
    scenario === 'lottery' ? hhmm(17, 30) : scenario === 'checkin' ? hhmm(19, 10) : hhmm(18, 0);

  return {
    version: 1,
    scenario,
    now,
    event: {
      ...baseEvent(scenario),
      closedAt: scenario === 'checkin' ? hhmm(19, 0) : undefined,
    },
    users: USERS.map((u) => ({ ...u })),
    routes,
    registrations,
    notifications,
    history,
    counters: {
      reg: 1007,
      notification: notifications.length,
      history: history.length,
      token: 1,
    },
    venueNoticeDraft: {
      title: '会場変更のお知らせ',
      body: '当日の会場は 5F ホールA です。受付開始後にエレベーターでお越しください。',
      venueName: '渋谷カンファレンス',
      room: '5F ホールA',
      onlineUrl: 'https://example.test/live/frontend-night',
    },
    publishedVenueNotice: {
      title: '会場のご案内',
      body: '会場は渋谷カンファレンス 5F ホールA、オンライン配信URLは当日ご案内します。',
      venueName: '渋谷カンファレンス',
      room: '5F ホールA',
      onlineUrl: 'https://example.test/live/frontend-night',
      key: 'seed-venue-notice',
      publishedAt: hhmm(17, 0),
      publishedBy: 'staff1',
    },
    dayOfRegistrations: [],
  };
}

export function findUser(state: AppState, id: string): User | undefined {
  return state.users.find((u) => u.id === id);
}
