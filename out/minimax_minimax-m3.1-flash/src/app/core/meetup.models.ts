export type TrackId =
  | 'local-general'
  | 'local-reserved'
  | 'online'
  | 'hands-on-x'
  | 'hands-on-y'
  | 'same-day';

export type EventTrackId = Extract<TrackId, 'local-general' | 'local-reserved' | 'online'>;
export type HandsOnTrackId = Extract<TrackId, 'hands-on-x' | 'hands-on-y'>;
export type ApplicationScope = 'event' | 'hands-on';
export type ApplicationStatus =
  | 'confirmed'
  | 'waiting'
  | 'reserved'
  | 'lottery'
  | 'cancelled'
  | 'absent';
export type OfferStatus = 'active' | 'accepted' | 'declined' | 'expired' | 'cancelled' | 'superseded';
export type OfferKind = 'waitlist' | 'invitation' | 'hands-on';
export type ActorRole = 'participant' | 'organizer';

export interface Participant {
  id: string;
  name: string;
  role: ActorRole;
}

export interface EventSettings {
  title: string;
  date: string;
  venue: string;
  recruitmentStart: number;
  recruitmentDeadline: number;
  checkInStart: number;
  sameDayOpenAt: number;
  localMode: 'hybrid' | 'online-only';
}

export interface TrackState {
  id: TrackId;
  label: string;
  scope: ApplicationScope;
  capacity: number;
  cancelled: boolean;
}

export interface Application {
  id: string;
  code: string;
  participantId: string;
  scope: ApplicationScope;
  trackId: TrackId;
  status: ApplicationStatus;
  createdAt: number;
  queueOrder: number;
  lotteryRank?: number;
  requeued?: boolean;
  source: 'first-come' | 'lottery' | 'invitation' | 'hands-on' | 'same-day';
  offerId?: string;
  checkedIn: boolean;
  checkedInAt?: number;
  absenceReason?: string;
  absenceAt?: number;
  cancelledAt?: number;
}

export interface Offer {
  id: string;
  participantId: string;
  scope: ApplicationScope;
  trackId: TrackId;
  applicationId: string;
  kind: OfferKind;
  status: OfferStatus;
  createdAt: number;
  expiresAt: number;
  respondedAt?: number;
  response?: 'accepted' | 'declined';
}

export type NotificationKind =
  | 'confirmed'
  | 'lottery'
  | 'invitation'
  | 'promotion'
  | 'expired'
  | 'venue-change'
  | 'cancelled'
  | 'hands-on-cancelled'
  | 'invite-accepted'
  | 'invite-declined';

export interface AppNotification {
  id: string;
  recipientId: string;
  kind: NotificationKind;
  title: string;
  message: string;
  createdAt: number;
  readAt?: number;
  answeredAt?: number;
  offerId?: string;
  applicationId?: string;
  trackId?: TrackId;
}

export interface AffectedState {
  trackIds: TrackId[];
  applicationIds: string[];
  offerIds: string[];
  participantIds: string[];
}

export interface HistoryEntry {
  id: string;
  at: number;
  actorId: string;
  actorName: string;
  action: string;
  summary: string;
  affected: AffectedState;
}

export interface DrawPreview {
  id: string;
  createdAt: number;
  seed: number;
  capacity: number;
  candidateIds: string[];
  winners: string[];
  losers: string[];
  fingerprint: string;
}

export interface PublishedDraw {
  id: string;
  previewId: string;
  createdAt: number;
  publishedAt: number;
  seed: number;
  capacity: number;
  candidateIds: string[];
  winners: string[];
  losers: string[];
  fingerprint: string;
}

export interface VenuePreview {
  id: string;
  createdAt: number;
  kind: 'venue-change' | 'online-only';
  message: string;
  newVenue: string;
  targetAppIds: string[];
  targetParticipantIds: string[];
  targetOfferIds: string[];
  targetFingerprint: string;
}

export interface PublishedVenueChange {
  id: string;
  previewId: string;
  publishedAt: number;
  kind: VenuePreview['kind'];
  message: string;
  targetParticipantIds: string[];
}

export interface MeetupState {
  revision: number;
  sequence: number;
  now: number;
  settings: EventSettings;
  localAllocation: 'first-come' | 'lottery';
  tracks: Record<TrackId, TrackState>;
  applications: Application[];
  offers: Offer[];
  notifications: AppNotification[];
  history: HistoryEntry[];
  drawPreview: DrawPreview | null;
  publishedDraw: PublishedDraw | null;
  venuePreview: VenuePreview | null;
  publishedVenueChange: PublishedVenueChange | null;
}

export interface OperationResult {
  ok: boolean;
  message: string;
  data?: unknown;
}

export interface BulkCheckinRow {
  line: number;
  input: string;
  status: 'available' | 'already' | 'excluded' | 'unknown' | 'duplicate';
  label: string;
  reason: string;
  applicationId?: string;
  participantName?: string;
}

export interface AbsencePreview {
  applicationId: string;
  participantId: string;
  participantName: string;
  code: string;
  fingerprint: string;
  reason: string;
}
