import { Ctx, confirmEntry, createEntry, effect, ok, reject } from './core';
import { SLOT_LABEL, hhmm, statusLabel } from './labels';
import {
  AppState,
  Entry,
  Result,
  StaffCommand,
  activeMainEntry,
  findEntry,
  isHandson,
  isMain,
  isOnsiteMain,
  personName,
  personTag,
} from './model';
import { seatUsage } from './seats';

type Cmd<T extends StaffCommand['type']> = Extract<StaffCommand, { type: T }>;

export function checkinBlock(s: AppState): string | null {
  if (s.onlineOnly) return '現地開催がないため受付はありません';
  if (s.now < s.schedule.checkinAt) return `受付開始前です(開始 ${hhmm(s.schedule.checkinAt)})`;
  return null;
}

export function walkinBlock(s: AppState): string | null {
  if (s.onlineOnly) return '現地開催がないため当日枠はありません';
  if (s.now < s.schedule.walkinAt)
    return `当日枠の開放可能時刻(${hhmm(s.schedule.walkinAt)})より前です`;
  return null;
}

export type Eligibility =
  | { kind: 'eligible' }
  | { kind: 'already'; reason: string }
  | { kind: 'ineligible'; reason: string };

/** Whether one entry can be checked in right now, with the reason shown at the desk. */
export function checkinEligibility(s: AppState, e: Entry): Eligibility {
  if (isHandson(e.slot))
    return { kind: 'ineligible', reason: 'ハンズオンの申込番号です(本体の申込番号で受付します)' };
  if (e.slot === 'online')
    return {
      kind: 'ineligible',
      reason: `オンライン参加(${statusLabel(e)})のため現地受付の対象外`,
    };
  switch (e.status) {
    case 'confirmed':
      return e.checkedInAt
        ? {
            kind: 'already',
            reason: `${hhmm(e.checkedInAt)} に ${personName(s, e.checkedInBy ?? '')} が受付済み`,
          }
        : { kind: 'eligible' };
    case 'waiting':
      return { kind: 'ineligible', reason: 'キャンセル待ちのため未確定' };
    case 'applied':
      return { kind: 'ineligible', reason: '抽選応募中のため未確定' };
    case 'offered':
      return { kind: 'ineligible', reason: '案内に未回答(回答待ち)のため未確定' };
    case 'noShow':
      return { kind: 'ineligible', reason: '欠席扱い済み(復帰の操作が必要)' };
    case 'ended':
      return { kind: 'ineligible', reason: `${statusLabel(e)}済みの申込` };
  }
}

function applyCheckIn(ctx: Ctx, e: Entry): void {
  e.checkedInAt = ctx.s.now;
  e.checkedInBy = ctx.actor.kind === 'staff' ? ctx.actor.id : 'system';
  effect(
    ctx,
    `受付: ${personTag(ctx.s, e.personId)}(${e.id} ${SLOT_LABEL[e.slot]})`,
    e.slot,
    e.personId,
  );
}

export function checkIn(ctx: Ctx, cmd: Cmd<'checkIn'>): Result {
  const s = ctx.s;
  const block = checkinBlock(s);
  if (block) reject('not-allowed', block);
  const e = findEntry(s, cmd.entryId);
  if (!e) reject('unknown-entry', `申込番号 ${cmd.entryId} は見つかりません`);
  const el = checkinEligibility(s, e);
  if (el.kind === 'ineligible')
    reject('ineligible', `${personTag(s, e.personId)}(${e.id})は受付できません: ${el.reason}`);
  // Checked-in headcount is derived from checkedInAt, so a second check-in cannot add to it.
  if (el.kind === 'already')
    return ok(`${e.id} は${el.reason}です(人数は変わりません)。`, { noop: true });
  applyCheckIn(ctx, e);
  return ok(`${personTag(s, e.personId)}(${e.id})を受付しました。`);
}

export function undoCheckIn(ctx: Ctx, cmd: Cmd<'undoCheckIn'>): Result {
  const s = ctx.s;
  const reason = cmd.reason.trim();
  if (!reason) reject('invalid', '受付を取り消す理由を入力してください');
  const e = findEntry(s, cmd.entryId);
  if (!e || !e.checkedInAt) reject('not-allowed', `${cmd.entryId} は受付済みではありません`);
  e.checkedInAt = undefined;
  e.checkedInBy = undefined;
  effect(ctx, `受付取消: ${personTag(s, e.personId)}(${e.id}) 理由: ${reason}`, e.slot, e.personId);
  return ok(`${e.id} の受付を取り消しました。`);
}

// ------------------------------------------------------------ search

export interface CheckinCandidate {
  entry: Entry;
  eligibility: Eligibility;
}

/**
 * By number: exactly that entry. By name: one row per matching person (their active
 * entry, or the latest ended one so the desk can say why they are not on the list).
 * People sharing a name therefore come back as separate rows keyed by 申込番号.
 */
export function searchCheckin(s: AppState, query: string): CheckinCandidate[] {
  const q = query.trim();
  if (!q) return [];
  const row = (entry: Entry): CheckinCandidate => ({
    entry,
    eligibility: checkinEligibility(s, entry),
  });
  const byId = s.entries.find((e) => e.id.toLowerCase() === q.toLowerCase());
  if (byId) return [row(byId)];

  const norm = (t: string) => t.replace(/\s+/g, '').toLowerCase();
  return s.persons
    .filter((p) => norm(p.name).includes(norm(q)))
    .map((p) => {
      const mine = s.entries.filter((e) => e.personId === p.id && isMain(e.slot));
      return activeMainEntry(s, p.id) ?? mine[mine.length - 1];
    })
    .filter((e): e is Entry => !!e)
    .map(row);
}

// -------------------------------------------------------------- bulk

export type BulkKind = 'eligible' | 'already' | 'ineligible' | 'unknown' | 'duplicate';

export interface BulkRow {
  line: number;
  input: string;
  kind: BulkKind;
  entryId?: string;
  name?: string;
  detail: string;
}

export const BULK_LABEL: Record<BulkKind, string> = {
  eligible: '受付可能',
  already: '受付済み',
  ineligible: '対象外',
  unknown: '不明',
  duplicate: '入力内で重複',
};

/**
 * Pure classification of pasted numbers. The preview and bulkCheckIn both call this,
 * the latter against the state at execution time, so a row that was "受付可能" in the
 * preview is re-judged rather than trusted.
 */
export function classifyBulk(s: AppState, text: string): BulkRow[] {
  const seen = new Set<string>();
  const rows: BulkRow[] = [];
  text.split(/\r?\n/).forEach((raw, i) => {
    const input = raw.trim();
    if (!input) return;
    const base = { line: i + 1, input };
    const key = input.toLowerCase();
    if (seen.has(key)) {
      rows.push({ ...base, kind: 'duplicate', detail: '同じ番号が上の行にあります' });
      return;
    }
    seen.add(key);
    const e = s.entries.find((x) => x.id.toLowerCase() === key);
    if (!e) {
      rows.push({ ...base, kind: 'unknown', detail: '該当する申込番号がありません' });
      return;
    }
    const el = checkinEligibility(s, e);
    rows.push({
      ...base,
      kind: el.kind,
      entryId: e.id,
      name: personName(s, e.personId),
      detail: el.kind === 'eligible' ? `${SLOT_LABEL[e.slot]}・確定` : el.reason,
    });
  });
  return rows;
}

export function bulkCheckIn(ctx: Ctx, cmd: Cmd<'bulkCheckIn'>): Result {
  const s = ctx.s;
  const block = checkinBlock(s);
  if (block) reject('not-allowed', block);
  const rows = classifyBulk(s, cmd.text);
  if (!rows.length) reject('invalid', '申込番号を1行に1件ずつ入力してください');
  const results = rows.map((r) => {
    if (r.kind !== 'eligible') return { ...r, detail: `反映なし: ${r.detail}` };
    applyCheckIn(ctx, findEntry(s, r.entryId!)!);
    return { ...r, detail: '受付しました' };
  });
  const done = rows.filter((r) => r.kind === 'eligible').length;
  return ok(`一括受付: ${rows.length}行のうち${done}件を受付しました。`, {
    data: results,
    noop: done === 0,
  });
}

// --------------------------------------------------------------- CSV

/** Everyone who holds (or held until marked absent) an on-site seat, in number order. */
export function rosterEntries(s: AppState): Entry[] {
  return s.entries
    .filter((e) => isOnsiteMain(e.slot) && (e.status === 'confirmed' || e.status === 'noShow'))
    .sort((a, b) => a.id.localeCompare(b.id));
}

export function checkinState(e: Entry): string {
  if (e.status === 'noShow') return '欠席扱い';
  return e.checkedInAt ? '受付済み' : '未受付';
}

/** Takes the state only: no search/filter argument exists, so the screen cannot narrow it. */
export function buildRosterCsv(s: AppState): string {
  const cell = (v: string) => (/[",\r\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
  const rows = rosterEntries(s).map((e) => [
    e.id,
    personName(s, e.personId),
    SLOT_LABEL[e.slot],
    checkinState(e),
    e.checkedInAt ? hhmm(e.checkedInAt) : '',
  ]);
  return [['申込番号', '名前', '枠', '受付状態', '受付時刻'], ...rows]
    .map((r) => r.map(cell).join(','))
    .join('\r\n');
}

// ----------------------------------------------------- no-show / walk-in

/** Why an entry cannot be marked absent, or null. */
export function noShowBlock(s: AppState, e: Entry): string | null {
  if (e.slot === 'reserved') return '登壇者・スタッフは対象外';
  if (e.slot !== 'general') return `${SLOT_LABEL[e.slot]}は対象外`;
  if (e.status === 'noShow') return `すでに欠席扱い(${hhmm(e.noShowAt ?? s.now)})`;
  if (e.status !== 'confirmed') return `確定者ではありません(${statusLabel(e)})`;
  if (e.checkedInAt)
    return `${hhmm(e.checkedInAt)} に ${personName(s, e.checkedInBy ?? '')} が受付済み`;
  return null;
}

export function markNoShow(ctx: Ctx, cmd: Cmd<'markNoShow'>): Result {
  const s = ctx.s;
  const block = walkinBlock(s);
  if (block) reject('not-allowed', block);
  const reason = cmd.reason.trim();
  if (!reason) reject('invalid', '欠席扱いにする理由を入力してください');
  if (!cmd.entryIds.length) reject('invalid', '対象者を選んでください');

  // The confirmation screen may be old. Every selected person is re-checked here; one
  // changed row rejects the whole batch (not "skip and continue") so staff re-read the
  // list they are confirming instead of getting a partial result they did not see.
  const changes: string[] = [];
  const targets: Entry[] = [];
  for (const id of cmd.entryIds) {
    const e = findEntry(s, id);
    if (!e) {
      changes.push(`${id}: 申込が見つかりません`);
      continue;
    }
    const why = noShowBlock(s, e);
    if (why) changes.push(`${personTag(s, e.personId)}(${e.id}): ${why}`);
    else targets.push(e);
  }
  if (changes.length) {
    reject(
      'state-changed',
      '確認画面を開いた後に状態が変わったため、欠席扱いにできません。対象を選び直してください。',
      changes,
    );
  }

  for (const e of targets) {
    e.status = 'noShow';
    e.noShowAt = s.now;
    e.noShowReason = reason;
    effect(
      ctx,
      `現地一般枠: ${personTag(s, e.personId)}(${e.id})を欠席扱い(理由: ${reason})`,
      'general',
      e.personId,
    );
  }
  const pool = seatUsage(s, 'walkin');
  effect(
    ctx,
    `当日受付枠: 空き ${pool.free} / ${pool.capacity}(募集時の待ち列は再開しません)`,
    'walkin',
  );
  return ok(`${targets.length}人を欠席扱いにしました。当日受付枠の空きは${pool.free}席です。`);
}

export function restoreBlock(s: AppState, e: Entry): string | null {
  if (e.status !== 'noShow') return '欠席扱いではありません';
  // The absentee's seat went to the walk-in pool. If someone took it, there is no seat
  // left to come back to; restoring anyway would put the venue over capacity.
  if (seatUsage(s, 'walkin').free <= 0) {
    return '当日受付枠に空きがないため、定員を超えて復帰できません(席は当日受付の参加者が使用中です)';
  }
  return null;
}

export function restoreNoShow(ctx: Ctx, cmd: Cmd<'restoreNoShow'>): Result {
  const s = ctx.s;
  const e = findEntry(s, cmd.entryId);
  if (!e) reject('unknown-entry', `申込番号 ${cmd.entryId} は見つかりません`);
  const block = restoreBlock(s, e);
  if (block) reject('not-allowed', `${personTag(s, e.personId)}(${e.id}): ${block}`);
  const reason = cmd.reason.trim();
  if (!reason) reject('invalid', '復帰の理由を入力してください');
  e.status = 'confirmed';
  e.noShowAt = undefined;
  e.noShowReason = undefined;
  effect(
    ctx,
    `現地一般枠: ${personTag(s, e.personId)}(${e.id})の欠席扱いを取消(理由: ${reason})→ 当日受付枠から1席戻す`,
    'general',
    e.personId,
  );
  return ok(`${e.id} を確定に戻しました。続けて受付できます。`);
}

export function walkInBlock(s: AppState, personId: string): string | null {
  const block = walkinBlock(s);
  if (block) return block;
  const cur = activeMainEntry(s, personId);
  if (cur) {
    return cur.status === 'noShow'
      ? `欠席扱い中の申込(${cur.id})があります。復帰の操作を使ってください`
      : `すでに有効な申込があります(${cur.id} ${SLOT_LABEL[cur.slot]}・${statusLabel(cur)})`;
  }
  if (seatUsage(s, 'walkin').free <= 0) return '当日受付枠に空きがありません';
  return null;
}

export function walkIn(ctx: Ctx, cmd: Cmd<'walkIn'>): Result {
  const s = ctx.s;
  if (!s.persons.some((p) => p.id === cmd.personId))
    reject('invalid', '当日受付する人を選んでください');
  const block = walkInBlock(s, cmd.personId);
  if (block) reject('not-allowed', block);
  const e = createEntry(ctx, cmd.personId, 'walkin', 'waiting');
  confirmEntry(ctx, e);
  applyCheckIn(ctx, e);
  return ok(`${personTag(s, cmd.personId)} を当日受付枠で確定・受付しました(${e.id})。`);
}
