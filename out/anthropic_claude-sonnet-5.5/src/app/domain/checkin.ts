/**
 * 当日受付: 検索・チェックイン・一括受付・CSV・欠席扱い・当日受付枠。
 * 受付可否の判定は evaluateCheckIn の一か所に集約し、単発受付・一括受付・画面の表示が同じ規則を使う。
 */
import {
  activeBody,
  begin,
  bodyEntryByAppNo,
  checkinStarted,
  done,
  freeSeats,
  isBodySlot,
  newEntry,
  nextAppNo,
  note,
  reject,
  requireStaff,
  SLOT_LABEL,
  STATUS_LABEL,
  walkinStarted,
} from './core';
import { actorLabel, personLabel, personName } from './people';
import { fmt } from './time';
import { ActorId, Entry, EventState, PersonId, Result } from './types';

export type CheckInOutcome = 'ready' | 'done' | 'ineligible' | 'unknown';
export interface CheckInEval {
  outcome: CheckInOutcome;
  reason?: string;
  entry?: Entry;
}

/** 「T-001」「t-1」「001」などを T-001 に正規化。形式外は null。 */
export function normalizeAppNo(raw: string): string | null {
  const m = raw.trim().match(/^(?:T-?)?0*(\d{1,6})$/i);
  return m ? `T-${m[1].padStart(3, '0')}` : null;
}

export function evaluateCheckIn(s: EventState, appNo: string): CheckInEval {
  const e = bodyEntryByAppNo(s, appNo);
  if (!e) return { outcome: 'unknown', reason: `申込番号 ${appNo} は存在しません` };
  if (!checkinStarted(s)) return { outcome: 'ineligible', entry: e, reason: `受付開始（${fmt(s.config.checkinAt)}）前です` };
  if (e.status === 'confirmed' && e.checkedInAt !== undefined) {
    return { outcome: 'done', entry: e, reason: `${fmt(e.checkedInAt)} に${actorLabel(e.checkedInBy ?? 'SYS')}が受付済み` };
  }
  if (e.status === 'confirmed') {
    if (e.slot === 'online') return { outcome: 'ineligible', entry: e, reason: 'オンライン参加者は現地受付の対象外です' };
    return { outcome: 'ready', entry: e };
  }
  const reasons: Partial<Record<Entry['status'], string>> = {
    waiting: '待ちのため受付できません（確定していません）',
    offered: '案内への回答待ち（取り置き中）のため受付できません',
    lottery: '抽選結果の公開前のため受付できません',
    absent: `欠席扱い済みです（${e.absent?.reason ?? ''}）`,
  };
  const reason = reasons[e.status] ?? `${STATUS_LABEL[e.status]}のため受付できません`;
  return { outcome: 'ineligible', entry: e, reason: e.slot === 'online' && e.status !== 'cancelled' ? `オンライン枠（${STATUS_LABEL[e.status]}）: ${reason}` : reason };
}

// ---------------------------------------------------------------- 検索

export interface Candidate {
  appNo: string;
  personId: PersonId;
  name: string;
  slot: Entry['slot'];
  status: Entry['status'];
  eval: CheckInEval;
}

/** 申込番号の完全一致、または名前の部分一致。1人につき最新の本体申込を1件返す。 */
export function searchRoster(s: EventState, query: string): Candidate[] {
  const q = query.trim();
  if (!q) return [];
  const asNo = normalizeAppNo(q);
  const squash = (t: string) => t.replace(/\s+/g, '');
  const people = new Set<PersonId>();
  for (const e of s.entries) {
    if (!isBodySlot(e.slot)) continue;
    if ((asNo && e.appNo === asNo) || (!asNo && squash(personName(e.personId)).includes(squash(q)))) people.add(e.personId);
  }
  const out: Candidate[] = [];
  for (const personId of [...people].sort()) {
    const mine = s.entries.filter((e) => e.personId === personId && isBodySlot(e.slot));
    const e = activeBody(s, personId) ?? mine.filter((x) => x.status === 'absent')[0] ?? mine[mine.length - 1];
    if (!e?.appNo) continue;
    out.push({ appNo: e.appNo, personId, name: personName(personId), slot: e.slot, status: e.status, eval: evaluateCheckIn(s, e.appNo) });
  }
  return out;
}

// ---------------------------------------------------------------- チェックイン

export function checkIn(s: EventState, a: { actor: ActorId; appNo: string }): Result<{ alreadyCheckedIn: boolean; restored: boolean }> {
  const denied = requireStaff(s, a.actor);
  if (denied) return denied;
  const ev = evaluateCheckIn(s, a.appNo);
  if (ev.outcome === 'unknown') return reject(s, 'unknown', ev.reason!);
  const e = ev.entry!;
  // 二重受付: 人数は増えない（成功扱いだが履歴・rev は進めない）
  if (ev.outcome === 'done') return { ok: true, data: { alreadyCheckedIn: true, restored: false }, rev: s.rev };
  if (e.status === 'absent' && checkinStarted(s)) {
    // 遅れて来た欠席扱いの人: 当日受付枠が残っているときだけ復活させる（定員は超えない）
    if (s.walkinSeats <= 0 || freeSeats(s, 'onsite') <= 0) {
      return reject(s, 'seat-taken', `${personLabel(e.personId)}は欠席扱いで、空いた席は当日受付枠として他の方に使われたため、定員を超えて復活できません`, { subjects: [e.appNo!] });
    }
    const op = begin(s, a.actor, `遅れて来場: ${personLabel(e.personId)}（${e.appNo}）を欠席扱いから復活し受付`, 'checkin.ts › checkIn', [e.personId, e.appNo!]);
    e.status = 'confirmed';
    e.absent = undefined;
    e.checkedInAt = s.now;
    e.checkedInBy = a.actor;
    s.walkinSeats--;
    note(op, `当日受付枠を1席使用（残り ${s.walkinSeats}）`);
    return done(op, { alreadyCheckedIn: false, restored: true });
  }
  if (ev.outcome === 'ineligible') return reject(s, 'ineligible', ev.reason!, { subjects: [e.appNo!] });
  const op = begin(s, a.actor, `受付: ${personLabel(e.personId)}（${e.appNo}）`, 'checkin.ts › checkIn', [e.personId, e.appNo!]);
  e.checkedInAt = s.now;
  e.checkedInBy = a.actor;
  note(op, `${SLOT_LABEL[e.slot]}の受付済み人数 ${checkedInCount(s)}/${rosterEntries(s).filter((x) => x.status === 'confirmed').length}`);
  return done(op, { alreadyCheckedIn: false, restored: false });
}

/** 運営が理由を添えて受付を取り消す。 */
export function undoCheckIn(s: EventState, a: { actor: ActorId; appNo: string; reason: string }): Result<void> {
  const denied = requireStaff(s, a.actor);
  if (denied) return denied;
  const e = bodyEntryByAppNo(s, a.appNo);
  if (!e) return reject(s, 'unknown', `申込番号 ${a.appNo} は存在しません`);
  if (!a.reason.trim()) return reject(s, 'reason-required', '取り消しの理由を入力してください');
  if (e.status !== 'confirmed' || e.checkedInAt === undefined) return reject(s, 'not-checked-in', '受付済みではありません');
  const op = begin(s, a.actor, `受付を取り消し: ${personLabel(e.personId)}（${e.appNo}）理由: ${a.reason.trim()}`, 'checkin.ts › undoCheckIn', [e.personId, e.appNo!]);
  e.checkedInAt = undefined;
  e.checkedInBy = undefined;
  return done(op, undefined);
}

// ---------------------------------------------------------------- 一括受付

export type BulkPreviewOutcome = 'ready' | 'done' | 'ineligible' | 'unknown' | 'duplicate';
export interface BulkRow {
  line: number;
  raw: string;
  appNo: string | null;
  name?: string;
  outcome: BulkPreviewOutcome;
  reason?: string;
}

/** 貼り付けテキストを行ごとに分類する。実行時にも同じ関数で最新状態から再判定する。 */
export function classifyBulk(s: EventState, text: string): BulkRow[] {
  const seen = new Set<string>();
  const rows: BulkRow[] = [];
  text.split(/\r?\n/).forEach((raw, i) => {
    const t = raw.trim();
    if (!t) return;
    const appNo = normalizeAppNo(t);
    const key = appNo ?? t.toUpperCase();
    if (seen.has(key)) {
      rows.push({ line: i + 1, raw: t, appNo, outcome: 'duplicate', reason: '入力内で重複しています（最初の行だけ処理）' });
      return;
    }
    seen.add(key);
    if (!appNo) {
      rows.push({ line: i + 1, raw: t, appNo, outcome: 'unknown', reason: '申込番号の形式ではありません' });
      return;
    }
    const ev = evaluateCheckIn(s, appNo);
    rows.push({ line: i + 1, raw: t, appNo, name: ev.entry ? personName(ev.entry.personId) : undefined, outcome: ev.outcome, reason: ev.reason });
  });
  return rows;
}

export type BulkResultOutcome = 'checked' | 'done' | 'ineligible' | 'unknown' | 'duplicate';
export interface BulkResultRow extends Omit<BulkRow, 'outcome'> {
  outcome: BulkResultOutcome;
}

export function executeBulk(s: EventState, a: { actor: ActorId; text: string }): Result<{ rows: BulkResultRow[]; checked: number }> {
  const denied = requireStaff(s, a.actor);
  if (denied) return denied;
  const rows = classifyBulk(s, a.text); // プレビュー時ではなく実行時の最新状態で再判定
  if (rows.length === 0) return reject(s, 'empty', '申込番号が入力されていません');
  const op = begin(s, a.actor, '申込番号の一括受付', 'checkin.ts › executeBulk');
  const results: BulkResultRow[] = [];
  let checked = 0;
  for (const r of rows) {
    if (r.outcome === 'ready' && r.appNo) {
      const e = bodyEntryByAppNo(s, r.appNo)!;
      e.checkedInAt = s.now;
      e.checkedInBy = a.actor;
      op.subjects.add(r.appNo);
      op.subjects.add(e.personId);
      checked++;
      results.push({ ...r, outcome: 'checked', reason: '受付しました' });
    } else {
      results.push({ ...r, outcome: r.outcome as BulkResultOutcome });
    }
  }
  const count = (o: BulkResultOutcome) => results.filter((r) => r.outcome === o).length;
  note(op, `受付 ${checked} 件 / 受付済み ${count('done')} / 対象外 ${count('ineligible')} / 不明 ${count('unknown')} / 入力内重複 ${count('duplicate')}`);
  if (checked === 0) return { ok: true, data: { rows: results, checked }, rev: s.rev }; // 何も変えていないので履歴は積まない
  return done(op, { rows: results, checked });
}

// ---------------------------------------------------------------- 名簿・CSV

export const rosterEntries = (s: EventState): Entry[] =>
  s.entries
    .filter((e) => (e.slot === 'onsite' || e.slot === 'staff') && (e.status === 'confirmed' || e.status === 'absent'))
    .sort((a, b) => (a.appNo ?? '').localeCompare(b.appNo ?? ''));

export const checkedInCount = (s: EventState): number => s.entries.filter((e) => (e.slot === 'onsite' || e.slot === 'staff') && e.status === 'confirmed' && e.checkedInAt !== undefined).length;

export function rosterState(e: Entry): string {
  if (e.status === 'absent') return '欠席扱い';
  return e.checkedInAt !== undefined ? '受付済み' : '未受付';
}

const csvCell = (v: string): string => (/[",\r\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);

/** 現地確定者（登壇者・スタッフ・当日受付を含む。欠席扱いも状態付きで）の全員。画面の検索条件は関与しない。 */
export function buildRosterCsv(s: EventState): string {
  const lines = [['申込番号', '名前', '受付状態'], ...rosterEntries(s).map((e) => [e.appNo ?? '', personName(e.personId), rosterState(e)])];
  return lines.map((r) => r.map(csvCell).join(',')).join('\r\n') + '\r\n';
}

// ---------------------------------------------------------------- 欠席扱いと当日受付枠

/** 開放可能時刻以降、未受付の一般参加者を理由付きで欠席扱いにする。空いた席は当日受付枠へ。 */
export function markAbsent(s: EventState, a: { actor: ActorId; appNo: string; reason: string; seenRev?: number }): Result<{ walkinSeats: number }> {
  const denied = requireStaff(s, a.actor);
  if (denied) return denied;
  const e = bodyEntryByAppNo(s, a.appNo);
  const subjects = [a.appNo, ...(e ? [e.personId] : [])];
  if (!e) return reject(s, 'unknown', `申込番号 ${a.appNo} は存在しません`);
  if (!walkinStarted(s)) return reject(s, 'too-early', `当日枠の開放可能時刻（${fmt(s.config.walkinAt)}）前です`);
  if (!a.reason.trim()) return reject(s, 'reason-required', '欠席扱いの理由を入力してください');
  if (e.slot === 'staff') return reject(s, 'staff-excluded', '登壇者・スタッフは欠席扱いの対象外です');
  if (e.slot !== 'onsite') return reject(s, 'not-onsite', '現地一般枠の確定者だけが対象です');
  if (e.status === 'absent') return reject(s, 'already-absent', 'すでに欠席扱いです', { seenRev: a.seenRev, subjects });
  if (e.status !== 'confirmed') return reject(s, 'not-confirmed', `確定していないため対象外です（${STATUS_LABEL[e.status]}）`, { seenRev: a.seenRev, subjects });
  if (e.checkedInAt !== undefined) {
    return reject(s, 'already-checked-in', `${personLabel(e.personId)}は ${fmt(e.checkedInAt)} に${actorLabel(e.checkedInBy ?? 'SYS')}が受付済みのため、欠席扱いにできません`, {
      seenRev: a.seenRev,
      subjects,
    });
  }
  const op = begin(s, a.actor, `欠席扱い: ${personLabel(e.personId)}（${e.appNo}）理由: ${a.reason.trim()}`, 'checkin.ts › markAbsent', subjects);
  e.status = 'absent';
  e.absent = { at: s.now, by: a.actor, reason: a.reason.trim() };
  s.walkinSeats++;
  note(op, `現地一般枠の席を当日受付枠へ（当日受付枠の空き ${s.walkinSeats}）。募集時の待ち列は再開しない`);
  return done(op, { walkinSeats: s.walkinSeats });
}

/** 当日受付枠に、その場にいる未申込者を確定・受付する。 */
export function walkinRegister(s: EventState, a: { actor: ActorId; personId: PersonId }): Result<{ appNo: string }> {
  const denied = requireStaff(s, a.actor);
  if (denied) return denied;
  if (!walkinStarted(s)) return reject(s, 'too-early', `当日枠の開放可能時刻（${fmt(s.config.walkinAt)}）前です`);
  if (s.walkinSeats <= 0 || freeSeats(s, 'onsite') <= 0) return reject(s, 'no-walkin-seat', '当日受付枠に空きがありません');
  const prior = s.entries.find((e) => e.personId === a.personId && isBodySlot(e.slot) && (e.status === 'absent' || e.status === 'confirmed' || e.status === 'waiting' || e.status === 'offered' || e.status === 'lottery'));
  if (prior) return reject(s, 'not-unapplied', `${personLabel(a.personId)}は未申込ではありません（${SLOT_LABEL[prior.slot]}・${STATUS_LABEL[prior.status]}）`);
  const op = begin(s, a.actor, `当日受付枠で確定・受付: ${personLabel(a.personId)}`, 'checkin.ts › walkinRegister', [a.personId]);
  const e = newEntry(s, a.personId, 'onsite', 'confirmed', { appNo: nextAppNo(s), walkin: true, checkedInAt: s.now, checkedInBy: a.actor });
  s.walkinSeats--;
  op.subjects.add(e.appNo!);
  note(op, `当日受付枠を1席使用（${e.appNo}・残り ${s.walkinSeats}）`);
  return done(op, { appNo: e.appNo! });
}
