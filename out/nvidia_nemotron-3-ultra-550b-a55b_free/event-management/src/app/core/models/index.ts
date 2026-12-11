export type UserRole = 'participant' | 'staff';
export type UserId = 'A' | 'B' | 'C' | 'D' | 'E' | 'F' | 'G' | 'H' | 'staff1' | 'staff2' | 'system';

export interface User {
  id: UserId;
  name: string;
  role: UserRole;
  email: string;
}

export type FrameType = 'onsite_general' | 'onsite_speaker_staff' | 'online' | 'hands_on_x' | 'hands_on_y' | 'day_of_onsite';
export type ApplicationStatus = 'pending' | 'confirmed' | 'waitlisted' | 'invited' | 'invitation_pending' | 'invitation_accepted' | 'invitation_declined' | 'invitation_expired' | 'cancelled' | 'checked_in' | 'no_show' | 'promotion_pending';
export type LotteryStatus = 'not_applied' | 'applied' | 'preview' | 'published' | 'won' | 'lost' | 'waitlisted_after_lottery';
export type InvitationStatus = 'not_invited' | 'pending' | 'accepted' | 'declined' | 'expired';
export type CheckInStatus = 'not_checked_in' | 'checked_in' | 'no_show';
export type NotificationType = 'confirmed' | 'lottery_result' | 'invitation' | 'promotion' | 'expiration' | 'venue_change' | 'cancellation' | 'hands_on_cancelled' | 'check_in' | 'no_show';
export type OperationType = 'apply' | 'cancel' | 'switch_frame' | 'lottery_preview' | 'lottery_publish' | 'invite' | 'invite_accept' | 'invite_decline' | 'promote' | 'promotion_expire' | 'capacity_change' | 'venue_change_draft' | 'venue_change_publish' | 'cancel_onsite' | 'check_in' | 'check_in_cancel' | 'bulk_check_in' | 'mark_no_show' | 'day_of_onsite_assign' | 'reset_demo' | 'time_advance' | 'cancellation';

export interface Frame {
  id: FrameType;
  name: string;
  capacity: number;
  currentConfirmed: number;
  waitlist: WaitlistEntry[];
  isLottery: boolean;
  lotterySeed?: number;
  lotteryPreview?: LotteryPreviewResult;
  lotteryPublished: boolean;
  reservedForSpeakerStaff: boolean;
}

export interface WaitlistEntry {
  userId: UserId;
  appliedAt: number;
  position: number;
  status: 'waiting' | 'promoted' | 'promotion_pending' | 'expired';
  promotionExpiresAt?: number;
  promotionToken?: string;
  frameId: FrameType;
}

export interface LotteryPreviewResult {
  seed: number;
  applicants: UserId[];
  winners: UserId[];
  waitlist: UserId[];
  generatedAt: number;
}

export interface Application {
  id: string;
  userId: UserId;
  frameId: FrameType;
  status: ApplicationStatus;
  appliedAt: number;
  confirmedAt?: number;
  cancelledAt?: number;
  waitlistPosition?: number;
  promotionToken?: string;
  promotionExpiresAt?: number;
  invitationStatus?: InvitationStatus;
  invitationExpiresAt?: number;
  invitationToken?: string;
  lotteryStatus?: LotteryStatus;
  checkInStatus?: CheckInStatus;
  checkedInAt?: number;
  checkedInBy?: UserId;
  noShowMarkedAt?: number;
  noShowMarkedBy?: UserId;
  previousFrameId?: FrameType;
}

export interface Invitation {
  id: string;
  userId: UserId;
  frameId: FrameType;
  status: InvitationStatus;
  invitedAt: number;
  expiresAt: number;
  acceptedAt?: number;
  declinedAt?: number;
  token: string;
  capacityReserved: boolean;
}

export interface Notification {
  id: string;
  userId: UserId;
  type: NotificationType;
  title: string;
  message: string;
  read: boolean;
  responded: boolean;
  createdAt: number;
  relatedApplicationId?: string;
  relatedFrameId?: FrameType;
  expiresAt?: number;
  actionRequired?: boolean;
  actionType?: 'accept_promotion' | 'accept_invitation' | 'decline_invitation';
  actionToken?: string;
}

export interface OperationLog {
  id: string;
  operatorId: UserId;
  operatorName: string;
  operation: OperationType;
  timestamp: number;
  details: string;
  affectedFrames: FrameType[];
  affectedUsers: UserId[];
  previousState?: any;
  newState?: any;
}

export interface VenueChangeNotice {
  id: string;
  draft: boolean;
  title: string;
  content: string;
  targetUserIds: UserId[];
  publishedAt?: number;
  publishedBy?: UserId;
  previewGeneratedAt?: number;
  affectedApplications: string[];
}

export interface EventSettings {
  eventName: string;
  eventDate: string;
  recruitmentStartAt: number;
  recruitmentEndAt: number;
  checkInStartAt: number;
  dayOfOnsiteReleaseAt: number;
  currentTime: number;
  venue: string;
  onlineUrl: string;
  onsiteCancelled: boolean;
  onsiteCancelledAt?: number;
  onsiteCancelledBy?: UserId;
}

export interface HandsOnApplication {
  id: string;
  userId: UserId;
  handsOnFrameId: 'hands_on_x' | 'hands_on_y';
  status: ApplicationStatus;
  appliedAt: number;
  confirmedAt?: number;
  cancelledAt?: number;
  waitlistPosition?: number;
  promotionToken?: string;
  promotionExpiresAt?: number;
}

export interface BulkCheckInPreviewItem {
  lineNumber: number;
  applicationNumber: string;
  name: string;
  status: 'check_in_ok' | 'already_checked_in' | 'not_eligible' | 'unknown' | 'duplicate_in_input';
  reason: string;
  userId?: UserId;
}

export interface BulkCheckInResult {
  lineNumber: number;
  applicationNumber: string;
  name: string;
  success: boolean;
  reason: string;
}

export interface DemoScenario {
  id: string;
  name: string;
  description: string;
  steps: DemoStep[];
}

export interface DemoStep {
  description: string;
  action: () => void;
  expectedResult: string;
}

export interface PersistedState {
  eventSettings: EventSettings;
  frames: Record<FrameType, Frame>;
  applications: Application[];
  handsOnApplications: HandsOnApplication[];
  invitations: Invitation[];
  notifications: Notification[];
  operationLogs: OperationLog[];
  venueChangeNotices: VenueChangeNotice[];
  currentUserId: UserId;
  lotteryPreviews: LotteryPreviewResult[];
}