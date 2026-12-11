/**
 * 開催変更: 会場変更のお知らせ（下書き → プレビュー → 公開）と、現地開催の取りやめ（オンラインのみ）。
 * どちらも「プレビューで見せた対象」を fingerprint にして、確定時に最新の対象と照合する。
 * 対象の人数が同じでも対象者が入れ替われば fingerprint が変わるので、再確認が必要になる。
 */
import { begin, checkinStarted, done, endEntry, HANDSON_SLOTS, isActive, note, notify, reject, requireStaff, SLOT_LABEL, STATUS_LABEL } from './core';
import { personLabel } from './people';
import { hashString } from './rng';
import { fmt } from './time';
import { ActorId, Entry, EntryStatus, EventState, PersonId, Result, SlotId } from './types';

const ONSITE_RELATED: SlotId[] = ['onsite', 'staff', ...HANDSON_SLOTS];

const relatedEntries = (s: EventState): Entry[] => s.entries.filter((e) => ONSITE_RELATED.includes(e.slot) && isActive(e));
const uniqueSorted = (ids: PersonId[]): PersonId[] => [...new Set(ids)].sort();

// ---------------------------------------------------------------- 会場変更のお知らせ

/** 通知対象: 現地一般・登壇者枠・ハンズオンに有効な申込（確定/待ち/回答待ち/抽選応募）がある人 */
export function noticeAudience(s: EventState): PersonId[] {
  return uniqueSorted(relatedEntries(s).map((e) => e.personId));
}

export function noticeFingerprint(s: EventState, venue: string, message: string): string {
  return `V1|${hashString(`${venue}\n${message}`).toString(36)}|${noticeAudience(s).join('')}`;
}

export function saveNoticeDraft(s: EventState, a: { actor: ActorId; venue: string; message: string }): Result<{ draftId: string }> {
  const denied = requireStaff(s, a.actor);
  if (denied) return denied;
  const venue = a.venue.trim();
  const message = a.message.trim();
  if (!venue) return reject(s, 'invalid', '新しい会場名を入力してください');
  if (s.onlineOnly) return reject(s, 'online-only', '現地開催は取りやめ済みのため会場変更はできません');
  const op = begin(s, a.actor, '会場変更のお知らせを下書き保存', 'venue.ts › saveNoticeDraft');
  const id = s.announcementDraft?.id ?? `ANN-${++s.counters.ann}`;
  s.announcementDraft = { id, venue, message };
  note(op, `下書き ${id}: 会場「${venue}」・通知対象 ${noticeAudience(s).length} 名（未公開）`);
  return done(op, { draftId: id });
}

/** 公開すると会場表示・お知らせ・通知に反映。同じ draftId の再公開は何も増やさない。 */
export function publishNotice(s: EventState, a: { actor: ActorId; draftId: string; fingerprint: string }): Result<{ alreadyPublished: boolean; audience: PersonId[] }> {
  const denied = requireStaff(s, a.actor);
  if (denied) return denied;
  const already = s.announcements.find((x) => x.id === a.draftId);
  if (already) return { ok: true, data: { alreadyPublished: true, audience: already.audience }, rev: s.rev };
  const draft = s.announcementDraft;
  if (!draft || draft.id !== a.draftId) return reject(s, 'no-draft', '下書きが見つかりません（別のスタッフが変更した可能性があります）');
  if (s.onlineOnly) return reject(s, 'online-only', '現地開催は取りやめ済みのため公開できません');
  const audience = noticeAudience(s);
  const current = noticeFingerprint(s, draft.venue, draft.message);
  if (current !== a.fingerprint) {
    return reject(s, 'stale-preview', '下書きまたは通知対象が変わったため公開できません。新しいプレビューを確認してください', {
      data: { audience, fingerprint: current, venue: draft.venue, message: draft.message },
    });
  }
  const op = begin(s, a.actor, `会場変更を公開（${s.venue} → ${draft.venue}）`, 'venue.ts › publishNotice');
  const before = s.venue;
  s.venue = draft.venue;
  s.announcements.push({ id: draft.id, venue: draft.venue, message: draft.message, publishedAt: s.now, publishedBy: a.actor, audience });
  s.announcementDraft = null;
  note(op, `会場表示を「${before}」→「${draft.venue}」に更新`);
  let sent = 0;
  for (const p of audience) {
    if (notify(op, p, 'venue-change', `会場が変更になりました: ${draft.venue}`, draft.message || '会場が変更になりました', { key: `venue:${draft.id}:${p}` })) sent++;
  }
  note(op, `${sent} 名へ通知（${audience.join(',') || 'なし'}）`);
  return done(op, { alreadyPublished: false, audience });
}

// ---------------------------------------------------------------- 現地開催の取りやめ（オンラインのみ）

export interface ImpactRow {
  personId: PersonId;
  slot: SlotId;
  status: EntryStatus;
  appNo?: string;
}
export interface OnlineOnlyImpact {
  fingerprint: string;
  confirmed: ImpactRow[];
  waiting: ImpactRow[];
  invites: ImpactRow[];
  lottery: ImpactRow[];
  handsOn: ImpactRow[];
  notify: PersonId[];
}

export function previewOnlineOnly(s: EventState): OnlineOnlyImpact {
  const rows: ImpactRow[] = relatedEntries(s)
    .map((e) => ({ personId: e.personId, slot: e.slot, status: e.status, appNo: e.appNo }))
    .sort((a, b) => `${a.slot}${a.personId}`.localeCompare(`${b.slot}${b.personId}`));
  const body = rows.filter((r) => r.slot === 'onsite' || r.slot === 'staff');
  return {
    // 人数ではなく「誰がどの状態か」まで含める。人数が同じでも入れ替わりを検出するため。
    fingerprint: 'O1|' + rows.map((r) => `${r.slot}:${r.status}:${r.personId}`).join(','),
    confirmed: body.filter((r) => r.status === 'confirmed'),
    waiting: body.filter((r) => r.status === 'waiting'),
    invites: body.filter((r) => r.status === 'offered'),
    lottery: body.filter((r) => r.status === 'lottery'),
    handsOn: rows.filter((r) => r.slot === 'hx' || r.slot === 'hy'),
    notify: uniqueSorted(rows.map((r) => r.personId)),
  };
}

/** 受付開始前のみ。確定した瞬間の最新の対象が、プレビューで見せた対象と一致するときだけ実行する。 */
export function confirmOnlineOnly(s: EventState, a: { actor: ActorId; reason: string; fingerprint: string }): Result<{ impact: OnlineOnlyImpact; alreadyApplied: boolean }> {
  const denied = requireStaff(s, a.actor);
  if (denied) return denied;
  const impact = previewOnlineOnly(s);
  if (s.onlineOnly) return { ok: true, data: { impact, alreadyApplied: true }, rev: s.rev };
  if (checkinStarted(s)) return reject(s, 'checkin-started', `受付開始（${fmt(s.config.checkinAt)}）後は現地開催を取りやめられません`);
  const reason = a.reason.trim();
  if (!reason) return reject(s, 'reason-required', '取りやめの理由を入力してください');
  if (impact.fingerprint !== a.fingerprint) {
    return reject(s, 'stale-preview', 'プレビュー後に影響を受ける人が変わりました。新しい対象を確認してから、もう一度確定してください', { data: impact });
  }
  const op = begin(s, a.actor, `現地開催を取りやめ、オンラインのみに切替（理由: ${reason}）`, 'venue.ts › confirmOnlineOnly');
  for (const e of relatedEntries(s)) {
    const was = e.status;
    endEntry(op, e, 'released', `現地開催の取りやめ: ${reason}`);
    note(op, `${personLabel(e.personId)}の${SLOT_LABEL[e.slot]}（${STATUS_LABEL[was]}${e.appNo ? '・' + e.appNo : ''}）を終了`, e.personId);
  }
  for (const p of impact.notify) {
    notify(
      op,
      p,
      'onsite-cancelled',
      '現地開催は取りやめになり、オンラインのみの開催になりました',
      `理由: ${reason}。現地の申込・ハンズオン・案内は終了しました。募集締切（${fmt(s.config.closeAt)}）前ならオンライン枠へ申し込めます（自動ではオンライン枠を取りません）`,
      { key: `onsite-cancelled:${p}` },
    );
  }
  s.onlineOnly = { at: s.now, by: a.actor, reason };
  s.lottery.preview = null;
  note(op, `既存のオンライン確定者・待ち順は維持。現地関係者 ${impact.notify.length} 名へ通知`);
  return done(op, { impact, alreadyApplied: false });
}
