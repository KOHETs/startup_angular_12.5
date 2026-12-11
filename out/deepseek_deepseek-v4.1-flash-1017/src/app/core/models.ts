export type RouteId =
  | 'venue_general'
  | 'venue_invite'
  | 'online'
  | 'hands_on_x'
  | 'hands_on_y';

export type RouteKind = 'venue' | 'online' | 'invite' | 'hands_on';

export type RegistrationStatus = 'applied' | 'confirmed' | 'waiting' | 'offered' | 'ended';

export type EndReason =
  | 'cancelled'
  | 'declined'
  | 'expired'
  | 'closed'
  | 'closed_lottery'
  | 'venue_online_only'
  | 'hands_on_cancelled'
  | 'other_hands_on_confirmed'
  | 'venue_left'
  | 'ineligible'
  | 'lottery_replaced'
  | 'no_show';

export type NotificationType =
  | 'confirmed'
  | 'waitlist'
  | 'promotion'
  | 'lottery'
  | 'invitation'
  | 'expired'
  | 'venue_change'
  | 'venue_online'
  | 'hands_on_cancel'
  | 'no_show'
  | 'checkin'
  | 'system';

export interface User {
  id: string;
  label: string;
  name: string;
  role: 'participant' | 'staff';
}

export interface Offer {
  token: string;
  offeredAt: number;
  expiresAt: number;
  source: 'promotion' | 'invitation';
  ttlMinutes: number;
}

export interface Registration {
  id: string;
  userId: string;
  routeId: RouteId;
  status: RegistrationStatus;
  createdAt: number;
  waitRank?: number;
  lotteryRank?: number;
  offer?: Offer;
  checkedIn: boolean;
  checkedInAt?: number;
  checkedInBy?: string;
  noShow: boolean;
  noShowAt?: number;
  noShowReason?: string;
  endedAt?: number;
  endReason?: EndReason;
  endNote?: string;
}

export interface RouteState {
  id: RouteId;
  label: string;
  shortLabel: string;
  kind: RouteKind;
  capacity: number;
  mode: 'first_come' | 'lottery';
  nextWaitRank: number;
  canceled: boolean;
  resultsPublished: boolean;
  publishedKey?: string;
}

export interface Notification {
  id: string;
  userId: string;
  type: NotificationType;
  title: string;
  body: string;
  createdAt: number;
  routeId?: RouteId;
  registrationId?: string;
  offerToken?: string;
  dedupeKey?: string;
  readAt?: number;
  answeredAt?: number;
  action?: 'accepted' | 'declined';
  resolution?: 'expired' | 'superseded' | 'closed';
}

export interface HistoryEntry {
  id: string;
  at: number;
  actorId: string;
  actorName: string;
  action: string;
  summary: string;
  changes: string[];
  relatedUserIds: string[];
}

export interface LotteryPreview {
  key: string;
  routeId: RouteId;
  seed: string;
  capacity: number;
  applicantIds: string[];
  ranking: string[];
  winners: string[];
  waitlist: string[];
  createdAt: number;
}

export interface VenueNotice {
  title: string;
  body: string;
  venueName: string;
  room: string;
  onlineUrl: string;
  updatedAt?: number;
  updatedBy?: string;
}

export interface PublishedVenueNotice extends VenueNotice {
  key: string;
  publishedAt: number;
  publishedBy: string;
}

export interface AffectedPerson {
  registrationId: string;
  userId: string;
  name: string;
  routeId: RouteId;
  status: RegistrationStatus;
}

export interface VenueOnlinePreview {
  key: string;
  createdAt: number;
  general: AffectedPerson[];
  invited: AffectedPerson[];
  handsOn: AffectedPerson[];
  notifyUserIds: string[];
}

export interface DayOfRegistration {
  id: string;
  name: string;
  createdAt: number;
  createdBy: string;
  checkedIn: boolean;
}

export interface EventSettings {
  title: string;
  recruitmentStart: number;
  recruitmentClose: number;
  checkInStart: number;
  daySlotRelease: number;
  venueName: string;
  room: string;
  onlineUrl: string;
  venueOnlineOnly: boolean;
  closedAt?: number;
  checkInOpenedLogged: boolean;
  daySlotOpenedLogged: boolean;
}

export interface AppCounters {
  reg: number;
  notification: number;
  history: number;
  token: number;
}

export interface AppState {
  version: number;
  scenario: ScenarioId;
  now: number;
  event: EventSettings;
  users: User[];
  routes: Record<RouteId, RouteState>;
  registrations: Registration[];
  notifications: Notification[];
  history: HistoryEntry[];
  counters: AppCounters;
  lotteryPreview?: LotteryPreview;
  venueNoticeDraft: VenueNotice;
  publishedVenueNotice?: PublishedVenueNotice;
  venueOnlinePreview?: VenueOnlinePreview;
  dayOfRegistrations: DayOfRegistration[];
}

export type ScenarioId = 'demo' | 'lottery' | 'checkin';

export interface ActionResult<T = unknown> {
  ok: boolean;
  message: string;
  data?: T;
}

export interface BulkRowResult {
  line: string;
  registrationId?: string;
  name?: string;
  status: 'available' | 'checked_in' | 'not_eligible' | 'not_found' | 'duplicate_input';
  label: string;
  reason?: string;
}

export const ROUTE_IDS: RouteId[] = [
  'venue_general',
  'venue_invite',
  'online',
  'hands_on_x',
  'hands_on_y',
];

export const EVENT_BODY_ROUTES: RouteId[] = ['venue_general', 'venue_invite', 'online'];
export const VENUE_ROUTES: RouteId[] = ['venue_general', 'venue_invite'];
export const HANDS_ON_ROUTES: RouteId[] = ['hands_on_x', 'hands_on_y'];

export const ACTIVE_STATUSES: RegistrationStatus[] = ['applied', 'confirmed', 'waiting', 'offered'];

export function isActive(reg: Registration): boolean {
  return ACTIVE_STATUSES.includes(reg.status);
}

export function routePrefix(routeId: RouteId): string {
  switch (routeId) {
    case 'venue_general':
      return 'V';
    case 'venue_invite':
      return 'I';
    case 'online':
      return 'O';
    case 'hands_on_x':
      return 'X';
    case 'hands_on_y':
      return 'Y';
  }
}

export function statusLabel(status: RegistrationStatus): string {
  switch (status) {
    case 'applied':
      return '抽選応募中';
    case 'confirmed':
      return '確定';
    case 'waiting':
      return 'キャンセル待ち';
    case 'offered':
      return '案内・取り置き中';
    case 'ended':
      return '終了';
  }
}

export function endReasonLabel(reason?: EndReason): string {
  switch (reason) {
    case 'cancelled':
      return '本人キャンセル';
    case 'declined':
      return '辞退';
    case 'expired':
      return '期限切れ';
    case 'closed':
      return '募集締切';
    case 'closed_lottery':
      return '募集締切（抽選未実施）';
    case 'venue_online_only':
      return '現地開催中止';
    case 'hands_on_cancelled':
      return 'ハンズオン中止';
    case 'other_hands_on_confirmed':
      return '別ハンズオン確定';
    case 'venue_left':
      return '現地からオンラインへ変更';
    case 'ineligible':
      return '対象外';
    case 'lottery_replaced':
      return '抽選結果の更新';
    case 'no_show':
      return '欠席';
    default:
      return '—';
  }
}
