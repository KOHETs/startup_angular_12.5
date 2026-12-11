export type SlotType = 'onsite-general' | 'onsite-speaker' | 'online' | 'handson-x' | 'handson-y';
export type MainSlotType = 'onsite-general' | 'onsite-speaker' | 'online';
export type HandsonSlotType = 'handson-x' | 'handson-y';

export type SelectionType = 'first-come' | 'lottery';

export type RegistrationStatus =
  | 'none'
  | 'confirmed'
  | 'waitlist'
  | 'offered'
  | 'lottery_applicant'
  | 'cancelled'
  | 'absent';

export type CheckinStatus = 'not_checked_in' | 'checked_in' | 'absent';

export interface User {
  id: string;
  name: string;
  email: string;
  isStaff: boolean;
  staffRole?: string;
  regNumber?: string;
}

export interface SlotConfig {
  type: SlotType;
  name: string;
  capacity: number;
  selectionType?: SelectionType;
  isCancelled?: boolean;
}

export interface Offer {
  id: string;
  slotType: SlotType;
  userId: string;
  offeredAt: string; // ISO or '18:00'
  expiresAt: string; // ISO or '18:10'
  status: 'pending' | 'accepted' | 'declined' | 'expired' | 'revoked';
}

export interface SpeakerInvitation {
  id: string;
  userId: string;
  invitedAt: string;
  expiresAt: string;
  status: 'pending' | 'accepted' | 'declined' | 'expired';
}

export interface MainRegistration {
  userId: string;
  registrationNumber: string;
  slotType: MainSlotType;
  status: RegistrationStatus;
  registeredAt: string;
  waitlistRank?: number;
  offerId?: string;
  offerExpiresAt?: string;
  checkinStatus: CheckinStatus;
  checkinAt?: string;
  checkinStaffId?: string;
  checkinCancelledReason?: string;
  absentReason?: string;
  isWalkIn?: boolean;
}

export interface HandsonRegistration {
  userId: string;
  slotType: HandsonSlotType;
  status: 'confirmed' | 'waitlist' | 'offered' | 'cancelled';
  registeredAt: string;
  waitlistRank?: number;
  offerId?: string;
  offerExpiresAt?: string;
}

export type NotificationType =
  | 'confirmed'
  | 'lottery_result'
  | 'invitation'
  | 'promotion_offer'
  | 'offer_expired'
  | 'venue_change'
  | 'event_cancelled'
  | 'handson_cancelled'
  | 'online_switched'
  | 'checkin_completed'
  | 'absent_marked';

export interface AppNotification {
  id: string;
  userId: string;
  type: NotificationType;
  title: string;
  message: string;
  createdAt: string;
  isRead: boolean;
  isActioned: boolean;
  offerId?: string;
  invitationId?: string;
  slotType?: SlotType;
}

export interface AuditLogEntry {
  id: string;
  timestamp: string;
  actorId: string;
  actorName: string;
  action: string;
  description: string;
  rippleEffects: string[];
}

export interface LotteryPreview {
  seed: string;
  capacity: number;
  applicantUserIds: string[];
  winners: string[];
  waitlist: string[];
  previewHash: string;
  createdAt: string;
}

export interface OnlineOnlyPreview {
  fingerprint: string;
  affectedConfirmed: string[];
  affectedWaitlist: string[];
  affectedOffered: string[];
  affectedInvited: string[];
  affectedHandsonX: string[];
  affectedHandsonY: string[];
  notificationTargetUserIds: string[];
}

export interface BulkCheckinResultRow {
  lineIndex: number;
  regNumber: string;
  status: 'eligible' | 'already_checked_in' | 'ineligible' | 'unknown' | 'duplicate_in_input';
  statusLabel: string;
  executed: boolean;
  userName?: string;
  message: string;
}

export interface EventSchedule {
  currentTime: string;          // e.g. '18:00'
  registrationStart: string;    // e.g. '18:00'
  registrationDeadline: string; // e.g. '19:00'
  checkinStart: string;         // e.g. '19:10'
  walkInAvailableTime: string;  // e.g. '19:30'
}

export interface MeetupState {
  schedule: EventSchedule;
  isOnlineOnly: boolean;
  venueName: string;
  venueNotice: string | null;
  slots: Record<SlotType, SlotConfig>;
  walkInAvailableCount: number;
  walkInAdmittedCount: number;
  users: User[];
  mainRegistrations: Record<string, MainRegistration>; // key: userId
  handsonRegistrations: Record<string, HandsonRegistration[]>; // key: userId -> registrations
  offers: Offer[];
  invitations: SpeakerInvitation[];
  notifications: AppNotification[];
  auditLogs: AuditLogEntry[];
  lotteryPreview: LotteryPreview | null;
  isLotteryPublished: boolean;
}

// Initial demo users
export const INITIAL_USERS: User[] = [
  { id: 'usr-a', name: '山田 太郎', email: 'taro.yamada@example.com', isStaff: false, regNumber: 'REG-001' },
  { id: 'usr-b', name: '佐藤 美咲', email: 'misaki.sato@example.com', isStaff: false, regNumber: 'REG-002' },
  { id: 'usr-c', name: '鈴木 一郎', email: 'ichiro.suzuki@example.com', isStaff: false, regNumber: 'REG-003' },
  { id: 'usr-d', name: '田中 健',   email: 'ken.tanaka1@example.com', isStaff: false, regNumber: 'REG-004' },
  { id: 'usr-e', name: '高橋 結衣', email: 'yui.takahashi@example.com', isStaff: false, regNumber: 'REG-005' },
  { id: 'usr-f', name: '伊藤 翔',   email: 'sho.ito@example.com', isStaff: false, regNumber: 'REG-006' },
  { id: 'usr-g', name: '田中 健',   email: 'ken.tanaka2@example.com', isStaff: false, regNumber: 'REG-007' }, // Same name as D!
  { id: 'usr-h', name: '渡辺 遥',   email: 'haruka.watanabe@example.com', isStaff: false, regNumber: 'REG-008' },
  { id: 'staff-1', name: '運営スタッフ1 (主催・進行)', email: 'staff1@example.com', isStaff: true, staffRole: 'Organizer & Host' },
  { id: 'staff-2', name: '運営スタッフ2 (受付・進行)', email: 'staff2@example.com', isStaff: true, staffRole: 'Reception Staff' },
];

export const INITIAL_SCHEDULE: EventSchedule = {
  currentTime: '18:00',
  registrationStart: '18:00',
  registrationDeadline: '19:00',
  checkinStart: '19:10',
  walkInAvailableTime: '19:30',
};

export const INITIAL_SLOTS: Record<SlotType, SlotConfig> = {
  'onsite-general': {
    type: 'onsite-general',
    name: '現地一般枠',
    capacity: 2,
    selectionType: 'first-come',
  },
  'onsite-speaker': {
    type: 'onsite-speaker',
    name: '現地登壇者・スタッフ枠',
    capacity: 1,
  },
  'online': {
    type: 'online',
    name: 'オンライン枠',
    capacity: 2,
    selectionType: 'first-come',
  },
  'handson-x': {
    type: 'handson-x',
    name: 'ハンズオンX (同時刻)',
    capacity: 1,
    isCancelled: false,
  },
  'handson-y': {
    type: 'handson-y',
    name: 'ハンズオンY (同時刻)',
    capacity: 1,
    isCancelled: false,
  },
};
