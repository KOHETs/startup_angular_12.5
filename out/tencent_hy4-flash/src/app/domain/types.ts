export type SlotId = 'local' | 'speaker' | 'online' | 'handsonX' | 'handsonY' | 'walkin';
export type EntryStatus = 'confirmed' | 'waiting' | 'offer' | 'invited' | 'absent' | 'cancelled' | 'ended';
export type PersonId = string;
export type Actor = PersonId | 'staff1' | 'staff2' | 'system';

export interface Person {
  id: PersonId;
  name: string;
  applicationNo: string;
  role: 'participant' | 'staff';
}

export interface Entry {
  personId: PersonId;
  status: EntryStatus;
  rank?: number;
  source?: 'first' | 'lottery' | 'invite' | 'walkin';
  offerId?: string;
  expiresAt?: number;
  checkedIn?: boolean;
  checkedInAt?: number;
  checkedInBy?: Actor;
  reason?: string;
}

export interface Slot {
  id: SlotId;
  label: string;
  quota: number;
  closed: boolean;
  entries: Entry[];
}

export interface Notice {
  id: string;
  personId: PersonId;
  type: 'confirm' | 'lottery' | 'invite' | 'offer' | 'expired' | 'venue' | 'cancel' | 'absent' | 'info';
  title: string;
  body: string;
  createdAt: number;
  read: boolean;
  answered: boolean;
  offerId?: string;
  slotId?: SlotId;
}

export interface HistoryEntry {
  id: string;
  version: number;
  at: number;
  actor: Actor;
  action: string;
  detail: string;
  affected: string[];
  cause?: string;
}

export interface Offer {
  id: string;
  personId: PersonId;
  slotId: SlotId;
  expiresAt: number;
  status: 'pending' | 'accepted' | 'declined' | 'expired' | 'cancelled';
  createdAt: number;
}

export interface Invite {
  id: string;
  personId: PersonId;
  expiresAt: number;
  status: 'pending' | 'accepted' | 'declined' | 'expired' | 'cancelled';
}

export interface LotteryResult {
  personId: PersonId;
  rank: number;
  score: string;
  outcome: 'winner' | 'waiting';
}

export interface LotteryPreview {
  id: string;
  fingerprint: string;
  applicants: PersonId[];
  quota: number;
  seed: string;
  results: LotteryResult[];
  createdAt: number;
}

export interface VenueDraft {
  id: string;
  content: string;
  fingerprint: string;
  targets: PersonId[];
  createdAt: number;
}

export interface VenueNotice {
  id: string;
  content: string;
  publishedAt: number;
  by: Actor;
}

export interface OpResult {
  ok: boolean;
  message: string;
  conflict?: { baseVersion: number; currentVersion: number; changes: string[] };
  data?: unknown;
}

export interface AppState {
  version: number;
  now: number;
  mode: 'first' | 'lottery';
  seed: string;
  lotteryPublished: boolean;
  lotteryPreview: LotteryPreview | null;
  lotteryApplicants: PersonId[];
  slots: Record<SlotId, Slot>;
  offers: Offer[];
  invites: Invite[];
  notices: Notice[];
  history: HistoryEntry[];
  versionLog: { version: number; summary: string }[];
  venueDraft: VenueDraft | null;
  venuePublished: VenueNotice[];
  onlineOnly: boolean;
  localCancelled: boolean;
  ids: { offer: number; notice: number; history: number; invite: number; venue: number };
}
