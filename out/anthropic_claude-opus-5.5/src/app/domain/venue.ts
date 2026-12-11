import { ACTIVE, DomainError, STATUS_LABEL, endEntry, execute, hhmm, isRecruiting, markAnswered, slotLabel, who } from './core';
import { EventState, HANDSON_SLOTS, ONSITE_SLOTS, SlotKey } from './types';

const FILE = 'src/app/domain/venue.ts';

// ---------------------------------------------------------------------------------------------
// 会場変更のお知らせ
// ---------------------------------------------------------------------------------------------

export interface AnnouncementPreview {
  text: string;
  recipients: string[];
  fingerprint: string;
}

/** 通知対象 = 現地枠（一般・確保）に有効な申込を持つ人。 */
export function previewAnnouncement(s: EventState): AnnouncementPreview {
  const recipients = [
    ...new Set(s.entries.filter((e) => ONSITE_SLOTS.includes(e.slot) && ACTIVE.includes(e.status)).map((e) => e.personId)),
  ].sort();
  const text = s.announcement.draft.trim();
  return { text, recipients, fingerprint: `${text}|${recipients.join(',')}` };
}

export function saveAnnouncementDraft(state: EventState, staffId: string, draft: string) {
  return execute(state, who(state, staffId), 'お知らせの下書きを保存', `${FILE} › saveAnnouncementDraft`, (tx) => {
    tx.s.announcement.draft = draft;
    tx.effect('下書きを更新');
  });
}

/** 同じ本文の再公開は何もしない。プレビュー後に本文や対象が変わっていたら拒否。 */
export function publishAnnouncement(state: EventState, staffId: string, preview: AnnouncementPreview) {
  return execute(state, who(state, staffId), '会場変更のお知らせを公開', `${FILE} › publishAnnouncement`, (tx) => {
    const s = tx.s;
    const current = previewAnnouncement(s);
    if (s.announcement.published && s.announcement.published.text === preview.text && current.text === preview.text) {
      tx.effect('同じ内容は公開済みのため通知しない');
      return `この内容は ${hhmm(s.announcement.published.at)} に公開済みです（通知は再送しません）`;
    }
    if (!current.text) throw new DomainError('本文が空です');
    if (current.fingerprint !== preview.fingerprint) {
      const details: string[] = [];
      if (current.text !== preview.text) details.push('本文がプレビュー後に変更されました');
      const added = current.recipients.filter((p) => !preview.recipients.includes(p));
      const removed = preview.recipients.filter((p) => !current.recipients.includes(p));
      if (added.length) details.push(`通知対象に追加: ${added.map((p) => who(s, p)).join('、')}`);
      if (removed.length) details.push(`通知対象から外れた: ${removed.map((p) => who(s, p)).join('、')}`);
      throw new DomainError('プレビュー後に内容または通知対象が変わりました。新しいプレビューを確認してください', details);
    }
    const revision = (s.announcement.published?.revision ?? 0) + 1;
    s.announcement.published = { text: current.text, at: s.now, revision };
    tx.effect(`お知らせ 第${revision}版を公開`);
    for (const p of current.recipients) tx.notify(p, 'venue', '会場変更のお知らせ', current.text);
    return `公開しました（通知 ${current.recipients.length} 人）`;
  });
}

// ---------------------------------------------------------------------------------------------
// 現地開催の取りやめ（オンラインのみへ）
// ---------------------------------------------------------------------------------------------

export interface ImpactItem {
  entryId: string;
  personId: string;
  slot: SlotKey;
  status: string;
  holdId?: string;
  /** entry + status + hold: a swapped person or a re-issued hold both change the key. */
  key: string;
}

export interface OnlineOnlyPreview {
  items: ImpactItem[];
  recipients: string[];
  fingerprint: string;
}

export function previewOnlineOnly(s: EventState): OnlineOnlyPreview {
  const items = s.entries
    .filter((e) => (ONSITE_SLOTS.includes(e.slot) || HANDSON_SLOTS.includes(e.slot)) && ACTIVE.includes(e.status))
    .map((e) => ({
      entryId: e.id,
      personId: e.personId,
      slot: e.slot,
      status: e.status,
      holdId: e.hold?.id,
      key: `${e.id}:${e.status}:${e.hold?.id ?? '-'}`,
    }))
    .sort((a, b) => a.key.localeCompare(b.key));
  const recipients = [...new Set(items.map((i) => i.personId))].sort();
  return { items, recipients, fingerprint: items.map((i) => i.key).join('|') };
}

function describe(s: EventState, i: ImpactItem): string {
  return `${who(s, i.personId)} ${slotLabel(s, i.slot)} ${i.entryId}（${STATUS_LABEL[i.status as keyof typeof STATUS_LABEL]}）`;
}

/**
 * 確認時に見せた対象（preview）と最新の対象が1件でも違えば実行しない。人数が同じでも
 * 人が入れ替わっていれば key が変わるので検出できる。
 */
export function confirmOnlineOnly(state: EventState, staffId: string, preview: OnlineOnlyPreview, reason: string) {
  return execute(state, who(state, staffId), '現地開催を取りやめ、オンラインのみに変更', `${FILE} › confirmOnlineOnly`, (tx) => {
    const s = tx.s;
    if (s.onsiteCancelled) throw new DomainError(`すでに ${hhmm(s.onsiteCancelled.at)} にオンラインのみへ変更済みです`);
    if (s.now >= s.schedule.checkinStart) throw new DomainError(`受付開始（${hhmm(s.schedule.checkinStart)}）後は変更できません`);
    if (!reason.trim()) throw new DomainError('理由を入力してください');
    const current = previewOnlineOnly(s);
    if (current.fingerprint !== preview.fingerprint) {
      const oldKeys = new Set(preview.items.map((i) => i.key));
      const newKeys = new Set(current.items.map((i) => i.key));
      throw new DomainError('確認画面を開いた後に影響対象が変わりました。新しい対象を確認して再実行してください', [
        ...current.items.filter((i) => !oldKeys.has(i.key)).map((i) => `新たに対象: ${describe(s, i)}`),
        ...preview.items.filter((i) => !newKeys.has(i.key)).map((i) => `対象から外れた/変化: ${describe(s, i)}`),
      ]);
    }
    tx.reason = reason;
    const canApplyOnline = isRecruiting(s);
    for (const item of current.items) {
      const e = s.entries.find((x) => x.id === item.entryId)!;
      if (e.hold) markAnswered(s, e.hold.id);
      endEntry(tx, e, 'ended', `現地開催取りやめ: ${reason}`);
    }
    for (const slot of [...ONSITE_SLOTS, ...HANDSON_SLOTS]) {
      s.slots[slot].closed = true;
      s.slots[slot].closedReason = '現地開催取りやめ';
    }
    s.onsiteCancelled = { at: s.now, reason };
    for (const p of current.recipients) {
      tx.notify(
        p,
        'cancelled',
        '現地開催は中止になりました（オンラインのみ）',
        `理由: ${reason}。${canApplyOnline ? `募集締切 ${hhmm(s.schedule.recruitEnd)} までならオンライン枠に申し込めます（自動では移しません）。` : '募集は締め切られています。'}`,
      );
    }
    return `オンラインのみに変更しました（対象 ${current.items.length} 件・通知 ${current.recipients.length} 人）`;
  });
}
