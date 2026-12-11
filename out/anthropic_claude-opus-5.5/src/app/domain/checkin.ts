import { DomainError, STATUS_LABEL, execute, freeSeats, hhmm, personName, who, Tx } from './core';
import { Entry, EventState, MAIN_SLOTS, ONSITE_SLOTS } from './types';

const FILE = 'src/app/domain/checkin.ts';

export type Eligibility = { kind: 'ok' } | { kind: 'already'; at: number } | { kind: 'ineligible'; reason: string };

/** 受付できるか（理由つき）。受付操作・一括受付・検索結果の表示はすべてこの判定を使う。 */
export function checkinEligibility(e: Entry): Eligibility {
  if (e.slot === 'online') return { kind: 'ineligible', reason: 'オンライン参加のため現地受付の対象外です' };
  if (e.status === 'confirmed') {
    return e.checkedInAt !== undefined ? { kind: 'already', at: e.checkedInAt } : { kind: 'ok' };
  }
  const reasons: Partial<Record<Entry['status'], string>> = {
    waiting: 'キャンセル待ちのため（未確定）',
    offered: '繰り上げの回答待ちのため（未確定）',
    invited: '招待の回答待ちのため（未確定）',
    applied: '抽選結果が未公開のため',
    absent: '欠席扱い済みです（席に空きがあれば運営が復帰できます）',
  };
  return { kind: 'ineligible', reason: reasons[e.status] ?? `${STATUS_LABEL[e.status]}の申込です` };
}

function normalize(text: string): string {
  return text.replace(/[\s　]/g, '').toUpperCase();
}

/**
 * 申込番号の完全一致、または名前の部分一致。同姓同名は複数件返るので、画面で申込番号を選ばせる。
 * イベント本体の申込（ハンズオン以外）だけが対象。
 */
export function searchCheckin(s: EventState, query: string): Entry[] {
  const q = normalize(query);
  if (!q) return [];
  const main = s.entries.filter((e) => MAIN_SLOTS.includes(e.slot));
  const byId = main.filter((e) => normalize(e.id) === q);
  if (byId.length) return byId;
  return main.filter((e) => normalize(personName(s, e.personId)).includes(q));
}

function requireCheckinOpen(tx: Tx): void {
  const s = tx.s;
  if (s.now < s.schedule.checkinStart) throw new DomainError(`受付開始（${hhmm(s.schedule.checkinStart)}）前です`);
  if (s.onsiteCancelled) throw new DomainError('現地開催は取りやめになっています');
}

export function checkIn(state: EventState, staffId: string, entryId: string) {
  return execute(state, who(state, staffId), `${entryId} を受付`, `${FILE} › checkIn`, (tx) => {
    const s = tx.s;
    requireCheckinOpen(tx);
    const e = s.entries.find((x) => x.id === entryId && MAIN_SLOTS.includes(x.slot));
    if (!e) throw new DomainError(`申込番号 ${entryId} は見つかりません`);
    const el = checkinEligibility(e);
    if (el.kind === 'ineligible') throw new DomainError(`${who(s, e.personId)}（${e.id}）は受付できません: ${el.reason}`);
    if (el.kind === 'already') {
      tx.effect(`${e.id} は受付済み（${hhmm(el.at)}）・人数は増えない`);
      return `${who(s, e.personId)} は ${hhmm(el.at)} に受付済みです`;
    }
    e.checkedInAt = s.now;
    tx.effect(`${who(s, e.personId)}（${e.id}）受付`);
    return `${who(s, e.personId)}（${e.id}）を受付しました`;
  });
}

export function undoCheckIn(state: EventState, staffId: string, entryId: string, reason: string) {
  return execute(state, who(state, staffId), `${entryId} の受付を取り消し`, `${FILE} › undoCheckIn`, (tx) => {
    const s = tx.s;
    if (!reason.trim()) throw new DomainError('取り消しの理由を入力してください');
    const e = s.entries.find((x) => x.id === entryId);
    if (!e || e.checkedInAt === undefined) throw new DomainError('受付済みの申込ではありません');
    tx.reason = reason;
    delete e.checkedInAt;
    tx.effect(`${who(s, e.personId)}（${e.id}）受付取り消し`);
    return '受付を取り消しました';
  });
}

// ---------------------------------------------------------------------------------------------
// 一括受付
// ---------------------------------------------------------------------------------------------

export type BulkKind = 'ok' | 'already' | 'ineligible' | 'unknown' | 'duplicate';
export const BULK_LABEL: Record<BulkKind, string> = {
  ok: '受付可能',
  already: '受付済み',
  ineligible: '対象外',
  unknown: '不明',
  duplicate: '入力内で重複',
};

export interface BulkRow {
  line: number;
  input: string;
  kind: BulkKind;
  entryId?: string;
  name?: string;
  detail: string;
  /** Filled after execution. */
  result?: string;
}

export function classifyBulk(s: EventState, text: string): BulkRow[] {
  const seen = new Set<string>();
  const rows: BulkRow[] = [];
  text.split(/\r?\n/).forEach((raw, i) => {
    const input = raw.trim();
    if (!input) return;
    const id = normalize(input);
    const row: BulkRow = { line: i + 1, input, kind: 'unknown', detail: '該当する申込番号がありません' };
    if (seen.has(id)) {
      rows.push({ ...row, kind: 'duplicate', detail: '同じ申込番号が上の行にあります' });
      return;
    }
    seen.add(id);
    const e = s.entries.find((x) => normalize(x.id) === id && MAIN_SLOTS.includes(x.slot));
    if (!e) {
      rows.push(row);
      return;
    }
    const el = checkinEligibility(e);
    const base = { ...row, entryId: e.id, name: personName(s, e.personId) };
    if (el.kind === 'ok') rows.push({ ...base, kind: 'ok', detail: '' });
    else if (el.kind === 'already') rows.push({ ...base, kind: 'already', detail: `${hhmm(el.at)} 受付済み` });
    else rows.push({ ...base, kind: 'ineligible', detail: el.reason });
  });
  return rows;
}

/** 実行時に最新状態で分類し直し、受付可能な行だけを反映する（プレビューの結果は使わない）。 */
export function bulkCheckIn(state: EventState, staffId: string, text: string) {
  return execute(state, who(state, staffId), '一括受付', `${FILE} › bulkCheckIn`, (tx) => {
    const s = tx.s;
    requireCheckinOpen(tx);
    const rows = classifyBulk(s, text);
    if (!rows.length) throw new DomainError('申込番号が入力されていません');
    for (const r of rows) {
      if (r.kind === 'ok') {
        const e = s.entries.find((x) => x.id === r.entryId)!;
        e.checkedInAt = s.now;
        r.result = '受付しました';
        tx.effect(`${who(s, e.personId)}（${e.id}）受付`);
      } else {
        r.result = `${BULK_LABEL[r.kind]}${r.detail ? `: ${r.detail}` : ''}`;
      }
    }
    return rows;
  });
}

export function onsiteRosterCsv(s: EventState): string {
  const rows = s.entries
    .filter((e) => ONSITE_SLOTS.includes(e.slot) && (e.status === 'confirmed' || e.status === 'absent'))
    .sort((a, b) => a.id.localeCompare(b.id, 'en', { numeric: true }));
  const esc = (v: string) => (/[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
  const lines = ['申込番号,名前,枠,受付状態,受付時刻'];
  for (const e of rows) {
    const state = e.status === 'absent' ? '欠席扱い' : e.checkedInAt !== undefined ? '受付済み' : '未受付';
    lines.push([e.id, personName(s, e.personId), s.slots[e.slot].label, state, e.checkedInAt !== undefined ? hhmm(e.checkedInAt) : ''].map(esc).join(','));
  }
  return lines.join('\n') + '\n';
}

// ---------------------------------------------------------------------------------------------
// 欠席扱いと当日受付枠
// ---------------------------------------------------------------------------------------------

/** 欠席扱いにできる人: 現地一般枠の確定者のうち未受付（登壇者・スタッフ枠と当日受付は除く）。 */
export function absenceCandidates(s: EventState): Entry[] {
  return s.entries.filter((e) => e.slot === 'general' && e.status === 'confirmed' && e.checkedInAt === undefined && !e.walkin);
}

/** 当日受付枠 = 当日枠の開放後に現地一般枠で空いている席数。 */
export function walkinSeats(s: EventState): number {
  if (s.now < s.schedule.releaseAt || s.onsiteCancelled) return 0;
  return freeSeats(s, 'general');
}

/**
 * 確認画面で選んだ entryId を、実行時の最新状態で1件ずつ確かめる。1件でも状態が変わっていたら
 * 全体を中止する（スタッフが見て決めた集合と違うものを欠席にしないため）。
 */
export function markAbsent(state: EventState, staffId: string, entryIds: string[], reason: string) {
  return execute(state, who(state, staffId), `${entryIds.length} 件を欠席扱い`, `${FILE} › markAbsent`, (tx) => {
    const s = tx.s;
    if (s.now < s.schedule.releaseAt) throw new DomainError(`当日枠の開放可能時刻（${hhmm(s.schedule.releaseAt)}）前です`);
    if (!reason.trim()) throw new DomainError('欠席扱いの理由を入力してください');
    if (!entryIds.length) throw new DomainError('対象を選んでください');
    const problems: string[] = [];
    const targets: Entry[] = [];
    for (const id of entryIds) {
      const e = s.entries.find((x) => x.id === id);
      if (!e) {
        problems.push(`${id}: 見つかりません`);
      } else if (e.checkedInAt !== undefined) {
        problems.push(`${who(s, e.personId)}（${id}）: 確認画面を開いた後に ${hhmm(e.checkedInAt)} に受付されました`);
      } else if (e.status === 'absent') {
        problems.push(`${who(s, e.personId)}（${id}）: すでに欠席扱いです`);
      } else if (e.slot !== 'general' || e.status !== 'confirmed' || e.walkin) {
        problems.push(`${who(s, e.personId)}（${id}）: 欠席扱いの対象外です（${s.slots[e.slot].label}・${STATUS_LABEL[e.status]}）`);
      } else {
        targets.push(e);
      }
    }
    if (problems.length) throw new DomainError('最新の状態と合わないため欠席扱いにしませんでした', problems);
    tx.reason = reason;
    for (const e of targets) {
      e.status = 'absent';
      e.note = reason;
      tx.effect(`${who(s, e.personId)}（${e.id}）欠席扱い → 当日受付枠へ1席`);
      tx.notify(e.personId, 'cancelled', '欠席扱いになりました', `理由: ${reason}`);
    }
    tx.effect(`当日受付枠: ${walkinSeats(s)} 席（募集時の待ち列は再開しない）`);
    return `${targets.length} 件を欠席扱いにしました`;
  });
}

/** その場にいる未申込者を当日受付枠で確定＋受付。 */
export function admitWalkin(state: EventState, staffId: string, name: string) {
  return execute(state, who(state, staffId), `当日受付: ${name}`, `${FILE} › admitWalkin`, (tx) => {
    const s = tx.s;
    if (!name.trim()) throw new DomainError('名前を入力してください');
    if (s.now < s.schedule.releaseAt) throw new DomainError(`当日枠の開放可能時刻（${hhmm(s.schedule.releaseAt)}）前です`);
    if (walkinSeats(s) === 0) throw new DomainError('当日受付枠に空きがありません');
    const id = tx.nextId('W');
    s.people.push({ id, name: name.trim(), role: 'participant', walkin: true });
    const e = tx.newEntry(id, 'general', 'confirmed');
    e.walkin = true;
    e.checkedInAt = s.now;
    tx.effect(`当日受付枠: ${who(s, id)}（${e.id}）確定・受付`);
    return `${name} さんを当日受付しました（${e.id}）`;
  });
}

/** 欠席扱いの人が遅れて来た場合。席が残っている時だけ戻せる（定員は超えない）。 */
export function restoreAbsent(state: EventState, staffId: string, entryId: string) {
  return execute(state, who(state, staffId), `${entryId} の欠席扱いを取り消して受付`, `${FILE} › restoreAbsent`, (tx) => {
    const s = tx.s;
    const e = s.entries.find((x) => x.id === entryId);
    if (!e || e.status !== 'absent') throw new DomainError('欠席扱いの申込ではありません');
    if (freeSeats(s, 'general') === 0) {
      throw new DomainError('当日受付枠はすでに他の方が使用しているため、定員を超えて復帰できません');
    }
    e.status = 'confirmed';
    e.checkedInAt = s.now;
    tx.effect(`${who(s, e.personId)}（${e.id}）欠席扱いを取り消し・受付`);
    return '復帰して受付しました';
  });
}
