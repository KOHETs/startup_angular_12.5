/**
 * デモ時刻と期限イベント。
 * 時刻を進めるときは「いま〜目標時刻」の間のイベント（案内の期限切れ・募集開始/締切・受付開始…）を
 * 実際の発生時刻の順に1件ずつ処理し、その都度 now をそのイベントの時刻に合わせる。
 * こうすると 30 分進めたとき「18:10 に C が期限切れ → D へ案内 → 18:20 に D が期限切れ」のように
 * 途中で起きた連鎖が、履歴上も本当の時刻で並ぶ。
 */
import { begin, done, endEntry, entryById, note, notify, promote, reject, requireStaff, SLOT_LABEL, STATUS_LABEL } from './core';
import { personLabel } from './people';
import { fmt } from './time';
import { ActorId, EventState, Result } from './types';

interface ClockEvent {
  at: number;
  /** 同時刻の処理順: 募集開始 → 締切 → 期限切れ → 受付開始 → 当日枠 */
  prio: number;
  key: string;
}

function pendingEvents(s: EventState, from: number, to: number, fired: Set<string>): ClockEvent[] {
  const c = s.config;
  const list: ClockEvent[] = [];
  const fixed: [string, number, number][] = [
    ['open', c.openAt, 0],
    ['close', c.closeAt, 1],
    ['checkin', c.checkinAt, 3],
    ['walkin', c.walkinAt, 4],
  ];
  for (const [key, at, prio] of fixed) if (at > from && at <= to) list.push({ at, prio, key });
  for (const o of Object.values(s.offers)) if (o.status === 'open' && o.expiresAt <= to) list.push({ at: o.expiresAt, prio: 2, key: `expire:${o.id}` });
  return list.filter((e) => !fired.has(e.key)).sort((a, b) => a.at - b.at || a.prio - b.prio || a.key.localeCompare(b.key));
}

function fire(s: EventState, ev: ClockEvent): void {
  if (ev.key === 'open') {
    const op = begin(s, 'SYS', `募集開始（${fmt(s.now)}）`, 'clock.ts › fire(open)');
    note(op, s.config.onsiteMode === 'lottery' ? '現地一般枠は抽選方式で応募受付開始' : '現地一般枠は先着方式で申込受付開始');
    done(op, undefined);
  } else if (ev.key === 'close') {
    closeRecruitment(s);
  } else if (ev.key === 'checkin') {
    const op = begin(s, 'SYS', `受付開始（${fmt(s.now)}）`, 'clock.ts › fire(checkin)');
    note(op, '運営は現地確定者の検索・チェックイン・一括受付ができる');
    done(op, undefined);
  } else if (ev.key === 'walkin') {
    const op = begin(s, 'SYS', `当日枠の開放可能時刻（${fmt(s.now)}）`, 'clock.ts › fire(walkin)');
    note(op, '運営は未受付の一般参加者を理由付きで欠席扱いにでき、空いた席は当日受付枠になる');
    done(op, undefined);
  } else if (ev.key.startsWith('expire:')) {
    expireOffer(s, ev.key.slice('expire:'.length));
  }
}

function expireOffer(s: EventState, offerId: string): void {
  const rec = s.offers[offerId];
  const e = entryById(s, rec.entryId);
  if (!e || e.status !== 'offered') return;
  const op = begin(s, 'SYS', `案内 ${offerId} が期限切れ（${personLabel(e.personId)}・${SLOT_LABEL[e.slot]}）`, 'clock.ts › expireOffer', [e.personId, offerId]);
  endEntry(op, e, 'expired', `案内 ${offerId} の期限切れ`);
  note(op, `${SLOT_LABEL[e.slot]}の取り置きを解放（期限 ${fmt(rec.expiresAt)}）。${personLabel(e.personId)}の旧通知は承諾不可に`);
  notify(op, e.personId, 'expired', `案内の期限が切れました（${SLOT_LABEL[e.slot]}）`, `案内 ${offerId} は ${fmt(rec.expiresAt)} に期限切れになりました。並び直す場合は最後尾になります`, {
    key: `expired:${offerId}`,
  });
  promote(op, e.slot);
  done(op, undefined);
}

/** 新規申込・変更・新しい繰り上げ・未回答の案内の承諾を終了。待ちと取り置きは終了、確定者は維持。 */
function closeRecruitment(s: EventState): void {
  const op = begin(s, 'SYS', `募集締切（${fmt(s.now)}）`, 'clock.ts › closeRecruitment', ['*']);
  const ended = s.entries.filter((e) => e.status === 'waiting' || e.status === 'offered' || e.status === 'lottery');
  for (const e of ended) {
    const was = e.status;
    endEntry(op, e, 'closed', '募集締切');
    notify(op, e.personId, 'closed', `募集が締め切られ、${SLOT_LABEL[e.slot]}の${STATUS_LABEL[was]}は終了しました`, '確定している申込はそのまま維持されます', { key: `closed:${e.id}` });
    note(op, `${personLabel(e.personId)}の${SLOT_LABEL[e.slot]}（${STATUS_LABEL[was]}）を終了`, e.personId);
  }
  s.lottery.preview = null;
  note(op, `待ち・取り置き・抽選応募 ${ended.length} 件を終了。確定者は維持`);
  done(op, undefined);
}

export function advanceBy(s: EventState, a: { actor?: ActorId; minutes: number }): Result<{ from: number; to: number }> {
  if (!Number.isInteger(a.minutes) || a.minutes < 1 || a.minutes > 600) return reject(s, 'invalid', '進める時間は1〜600分で指定してください');
  const from = s.now;
  const target = from + a.minutes;
  const op = begin(s, a.actor ?? 'S1', `デモ時刻を ${a.minutes} 分進める（${fmt(from)} → ${fmt(target)}）`, 'clock.ts › advanceBy', ['*']);
  done(op, undefined);
  const fired = new Set<string>();
  for (;;) {
    // 案内の期限切れで新しい案内（期限あり）が生まれることがあるので、毎回取り直す
    const next = pendingEvents(s, from, target, fired)[0];
    if (!next) break;
    fired.add(next.key);
    s.now = Math.max(s.now, next.at);
    fire(s, next);
  }
  s.now = target;
  return { ok: true, data: { from, to: target }, rev: s.rev };
}

export interface ConfigPatch {
  openAt?: number;
  closeAt?: number;
  checkinAt?: number;
  walkinAt?: number;
}

/** 募集開始・締切・受付開始・当日枠の開放可能時刻の設定。過ぎた時刻は変えられず、順序を守る必要がある。 */
export function setSchedule(s: EventState, a: { actor: ActorId; patch: ConfigPatch }): Result<void> {
  const denied = requireStaff(s, a.actor);
  if (denied) return denied;
  const next = { ...s.config, ...Object.fromEntries(Object.entries(a.patch).filter(([, v]) => v !== undefined)) };
  const keys = ['openAt', 'closeAt', 'checkinAt', 'walkinAt'] as const;
  const labels = { openAt: '募集開始', closeAt: '募集締切', checkinAt: '受付開始', walkinAt: '当日枠の開放可能' };
  const changed = keys.filter((k) => next[k] !== s.config[k]);
  if (changed.length === 0) return reject(s, 'no-change', '変更がありません');
  for (const k of changed) {
    if (s.config[k] <= s.now) return reject(s, 'past', `${labels[k]}の時刻はすでに過ぎているため変更できません`);
    if (next[k] <= s.now) return reject(s, 'past', `${labels[k]}は現在のデモ時刻（${fmt(s.now)}）より後にしてください`);
  }
  if (!(next.openAt < next.closeAt && next.closeAt <= next.checkinAt && next.checkinAt <= next.walkinAt)) {
    return reject(s, 'order', '募集開始 < 募集締切 ≦ 受付開始 ≦ 当日枠の開放可能 の順にしてください');
  }
  const op = begin(s, a.actor, `日程を変更（${changed.map((k) => `${labels[k]} ${fmt(s.config[k])}→${fmt(next[k])}`).join('、')}）`, 'clock.ts › setSchedule');
  Object.assign(s.config, { openAt: next.openAt, closeAt: next.closeAt, checkinAt: next.checkinAt, walkinAt: next.walkinAt });
  if (changed.includes('closeAt')) {
    // 取り置きの期限は「案内から10分後と募集締切の早い方」なので、締切を早めたら縮める
    for (const o of Object.values(s.offers)) {
      if (o.status === 'open' && o.expiresAt > s.config.closeAt) {
        note(op, `案内 ${o.id} の期限 ${fmt(o.expiresAt)} → ${fmt(s.config.closeAt)}`);
        o.expiresAt = s.config.closeAt;
      }
    }
  }
  return done(op, undefined);
}
