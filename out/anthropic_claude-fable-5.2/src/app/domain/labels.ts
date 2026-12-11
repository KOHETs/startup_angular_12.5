import { EndReason, Entry, OfferStatus, SlotId } from './model';

export const SLOT_LABEL: Record<SlotId, string> = {
  general: '現地一般枠',
  reserved: '登壇者・スタッフ枠',
  online: 'オンライン枠',
  walkin: '当日受付枠',
  hx: 'ハンズオンX',
  hy: 'ハンズオンY',
};

export const END_REASON_LABEL: Record<EndReason, string> = {
  cancelled: 'キャンセル',
  declined: '辞退',
  expired: '期限切れ',
  closed: '募集締切で終了',
  switched: '参加方法の変更',
  leftOnsite: '現地参加の終了に伴う解放',
  otherHandsonConfirmed: 'もう片方のハンズオン確定に伴う解放',
  sessionCancelled: 'ハンズオン中止',
  onlineOnly: '現地開催の取りやめ',
};

export const OFFER_STATUS_LABEL: Record<OfferStatus, string> = {
  pending: '回答待ち',
  accepted: '承諾済み',
  declined: '辞退済み',
  expired: '期限切れ',
  closed: '終了',
};

export function statusLabel(e: Entry): string {
  switch (e.status) {
    case 'applied':
      return '抽選応募中';
    case 'waiting':
      return 'キャンセル待ち';
    case 'offered':
      return '回答待ち(席を取り置き中)';
    case 'confirmed':
      return e.checkedInAt ? '確定・受付済み' : '確定';
    case 'noShow':
      return '欠席扱い';
    case 'ended':
      return e.endReason ? END_REASON_LABEL[e.endReason] : '終了';
  }
}

// The demo runs on a fixed day in JST so that screens, tests and the README agree
// regardless of the reviewer's own time zone.
const JST_OFFSET = 9 * 60 * 60 * 1000;
const DEMO_DAY_UTC = Date.UTC(2027, 0, 23);

/** "18:05" (JST on the demo day) -> epoch ms. */
export function at(hhmm: string): number {
  const [h, m] = hhmm.split(':').map(Number);
  return DEMO_DAY_UTC - JST_OFFSET + (h * 60 + m) * 60_000;
}

export function hhmm(ms: number): string {
  const d = new Date(ms + JST_OFFSET);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`;
}

/** Returns null when the text is not a valid HH:MM. */
export function parseHhmm(text: string): number | null {
  const m = text.trim().match(/^(\d{1,2}):(\d{2})$/);
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (h > 23 || min > 59) return null;
  return at(`${h}:${min}`);
}
