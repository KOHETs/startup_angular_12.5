import { checkinBlock, walkinBlock } from './checkin';
import { lotteryPending } from './core';
import { SLOT_LABEL, hhmm } from './labels';
import {
  AppState,
  CommandBody,
  Entry,
  HandsonSlotId,
  activeHandsonEntries,
  activeMainEntry,
  findOffer,
  waitingQueue,
} from './model';
import { applyHandsonBlock, applyMainBlock, cancelBlock, switchBlock } from './registration';

/** A button on screen: what it sends, and why it is unavailable right now (if it is). */
export interface ActionVm {
  label: string;
  body: CommandBody;
  block: string | null;
  /** Handler that will run, shown as a code reference next to the button. */
  fn: string;
  tone: 'primary' | 'plain' | 'danger';
}

export interface Phase {
  label: string;
  time: string;
  state: 'before' | 'active' | 'done';
  can: string;
}

/** The "what can be done now" strip at the top of the screen. */
export function phases(s: AppState): Phase[] {
  const { openAt, closeAt, checkinAt, walkinAt } = s.schedule;
  const reg: Phase =
    s.now < openAt
      ? {
          label: '募集',
          time: `${hhmm(openAt)} 開始`,
          state: 'before',
          can: '申込はまだできません。運営は現地一般枠の方式(先着/抽選)を選べます',
        }
      : s.now < closeAt
        ? {
            label: '募集',
            time: `${hhmm(closeAt)} 締切`,
            state: 'active',
            can: '申込・キャンセル・参加方法の変更・案内への回答ができます',
          }
        : {
            label: '募集',
            time: `${hhmm(closeAt)} 締切済み`,
            state: 'done',
            can: '新規申込・変更・繰り上げ・案内への承諾は終了。確定者は維持されます',
          };
  const noOnsite = '現地開催なし(オンラインのみ)';
  const checkin: Phase = s.onlineOnly
    ? { label: '当日受付', time: '—', state: 'done', can: noOnsite }
    : checkinBlock(s)
      ? {
          label: '当日受付',
          time: `${hhmm(checkinAt)} 開始`,
          state: 'before',
          can: '受付はまだできません。この時刻まではオンラインのみへの切り替えができます',
        }
      : {
          label: '当日受付',
          time: `${hhmm(checkinAt)} から受付中`,
          state: 'active',
          can: '検索して受付・一括受付・受付取消・CSV出力ができます',
        };
  const walkin: Phase = s.onlineOnly
    ? { label: '当日枠の開放', time: '—', state: 'done', can: noOnsite }
    : walkinBlock(s)
      ? {
          label: '当日枠の開放',
          time: `${hhmm(walkinAt)} から可能`,
          state: 'before',
          can: '未受付者の欠席扱いはまだできません',
        }
      : {
          label: '当日枠の開放',
          time: `${hhmm(walkinAt)} から可能`,
          state: 'active',
          can: '未受付の一般参加者を欠席扱いにし、当日受付枠で未申込者を受付できます',
        };
  return [reg, checkin, walkin];
}

function offerActions(s: AppState, entry: Entry): ActionVm[] {
  const offer = entry.offerId ? findOffer(s, entry.offerId) : undefined;
  if (entry.status !== 'offered' || !offer) return [];
  return [
    {
      label: `承諾する(${hhmm(offer.expiresAt)} より前)`,
      body: { type: 'respondOffer', offerId: offer.id, accept: true },
      block: null,
      fn: 'respondOffer',
      tone: 'primary',
    },
    {
      label: '辞退する',
      body: { type: 'respondOffer', offerId: offer.id, accept: false },
      block: null,
      fn: 'respondOffer',
      tone: 'plain',
    },
  ];
}

export function mainActions(s: AppState, personId: string): ActionVm[] {
  const cur = activeMainEntry(s, personId);
  if (!cur) {
    return [
      {
        label: lotteryPending(s) ? '現地一般枠の抽選に応募する' : '現地一般枠に申し込む',
        body: { type: 'applyMain', slot: 'general' },
        block: applyMainBlock(s, personId, 'general'),
        fn: 'applyMain',
        tone: 'primary',
      },
      {
        label: 'オンライン枠に申し込む',
        body: { type: 'applyMain', slot: 'online' },
        block: applyMainBlock(s, personId, 'online'),
        fn: 'applyMain',
        tone: 'primary',
      },
    ];
  }
  const to = cur.slot === 'online' ? 'general' : 'online';
  return [
    ...offerActions(s, cur),
    {
      label: `${to === 'online' ? 'オンライン' : '現地'}参加に変更する`,
      body: { type: 'switchParticipation', to },
      block: switchBlock(s, personId, to),
      fn: 'switchParticipation',
      tone: 'plain',
    },
    {
      label: cur.status === 'offered' ? '申込ごと取り下げる' : '申込をキャンセルする',
      body: { type: 'cancelEntry', entryId: cur.id },
      block: cancelBlock(cur),
      fn: 'cancelEntry',
      tone: 'danger',
    },
  ];
}

export function handsonActions(s: AppState, personId: string, slot: HandsonSlotId): ActionVm[] {
  const mine = activeHandsonEntries(s, personId).find((e) => e.slot === slot);
  if (!mine) {
    return [
      {
        label: `${SLOT_LABEL[slot]}に申し込む`,
        body: { type: 'applyHandson', slot },
        block: applyHandsonBlock(s, personId, slot),
        fn: 'applyHandson',
        tone: 'primary',
      },
    ];
  }
  return [
    ...offerActions(s, mine),
    {
      label: `${SLOT_LABEL[slot]}だけキャンセルする`,
      body: { type: 'cancelEntry', entryId: mine.id },
      block: cancelBlock(mine),
      fn: 'cancelEntry',
      tone: 'danger',
    },
  ];
}

/** 1-based place in the waiting queue, or 0 when the entry is not waiting. */
export function queuePosition(s: AppState, entry: Entry): number {
  return waitingQueue(s, entry.slot).findIndex((e) => e.id === entry.id) + 1;
}

/** Where each command and clock event is implemented, for the on-screen code references. */
export const CODE_FILE: Record<string, string> = {
  applyMain: 'registration.ts',
  applyHandson: 'registration.ts',
  cancelEntry: 'registration.ts',
  respondOffer: 'registration.ts',
  switchParticipation: 'registration.ts',
  markRead: 'registration.ts',
  setSchedule: 'staff.ts',
  setGeneralMode: 'staff.ts',
  setLotterySeed: 'staff.ts',
  setCapacity: 'staff.ts',
  invite: 'staff.ts',
  transferReserved: 'staff.ts',
  cancelHandson: 'staff.ts',
  saveNoticeDraft: 'staff.ts',
  publishNotice: 'staff.ts',
  confirmOnlineOnly: 'staff.ts',
  onlineOnlyImpact: 'staff.ts',
  noticeTargets: 'staff.ts',
  publishLottery: 'lottery.ts',
  previewLottery: 'lottery.ts',
  checkIn: 'checkin.ts',
  undoCheckIn: 'checkin.ts',
  bulkCheckIn: 'checkin.ts',
  classifyBulk: 'checkin.ts',
  searchCheckin: 'checkin.ts',
  buildRosterCsv: 'checkin.ts',
  markNoShow: 'checkin.ts',
  restoreNoShow: 'checkin.ts',
  walkIn: 'checkin.ts',
  advanceTime: 'engine.ts',
  expireOffer: 'engine.ts',
  closeRegistration: 'engine.ts',
  execute: 'engine.ts',
  seatUsage: 'seats.ts',
  fillSlot: 'core.ts',
  settle: 'core.ts',
  endEntry: 'core.ts',
  phases: 'views.ts',
};
