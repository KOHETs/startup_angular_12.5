import {
  Ctx,
  createEntry,
  effect,
  endEntry,
  issueOffer,
  notify,
  ok,
  registrationBlock,
  reject,
} from './core';
import { SLOT_LABEL, hhmm, statusLabel } from './labels';
import {
  AppState,
  CAPACITY_SLOTS,
  Entry,
  MIN,
  Result,
  Schedule,
  StaffCommand,
  activeMainEntry,
  isActive,
  isHandson,
  isOnsiteMain,
  personTag,
} from './model';
import { seatUsage } from './seats';

type Cmd<T extends StaffCommand['type']> = Extract<StaffCommand, { type: T }>;

const SCHEDULE_LABEL: Record<keyof Schedule, string> = {
  openAt: '募集開始',
  closeAt: '募集締切',
  checkinAt: '受付開始',
  walkinAt: '当日枠の開放可能時刻',
};

export function setSchedule(ctx: Ctx, cmd: Cmd<'setSchedule'>): Result {
  const s = ctx.s;
  const next = cmd.schedule;
  const keys = Object.keys(SCHEDULE_LABEL) as (keyof Schedule)[];
  const changed = keys.filter((k) => next[k] !== s.schedule[k]);
  if (!changed.length) return ok('日程に変更はありません。', { noop: true });

  for (const k of changed) {
    // A time that already passed has had its consequences applied (e.g. the waitlist
    // was closed); moving it would need those to be undone, so it is locked instead.
    if (s.schedule[k] <= s.now) {
      reject(
        'not-allowed',
        `${SCHEDULE_LABEL[k]}(${hhmm(s.schedule[k])})はすでに過ぎているため変更できません`,
      );
    }
    if (next[k] <= s.now) {
      reject('not-allowed', `${SCHEDULE_LABEL[k]}は現在時刻(${hhmm(s.now)})より後にしてください`);
    }
  }
  if (!(
    next.openAt < next.closeAt &&
    next.closeAt <= next.checkinAt &&
    next.checkinAt <= next.walkinAt
  )) {
    reject('invalid', '募集開始 < 募集締切 ≦ 受付開始 ≦ 当日枠の開放可能時刻 の順にしてください');
  }
  for (const k of changed) {
    effect(ctx, `${SCHEDULE_LABEL[k]}: ${hhmm(s.schedule[k])} → ${hhmm(next[k])}`);
  }
  s.schedule = { ...next };
  for (const o of s.offers) {
    if (o.status === 'pending' && o.expiresAt > s.schedule.closeAt) {
      o.expiresAt = s.schedule.closeAt;
      effect(
        ctx,
        `案内 ${o.id} の期限を募集締切(${hhmm(o.expiresAt)})に合わせて短縮`,
        o.slot,
        o.personId,
      );
    }
  }
  return ok('日程を更新しました。');
}

export function generalModeBlock(s: AppState): string | null {
  return s.now >= s.schedule.openAt
    ? `募集開始(${hhmm(s.schedule.openAt)})後は方式を変更できません`
    : null;
}

export function setGeneralMode(ctx: Ctx, cmd: Cmd<'setGeneralMode'>): Result {
  const s = ctx.s;
  const block = generalModeBlock(s);
  if (block) reject('not-allowed', block);
  if (s.generalMode === cmd.mode) return ok('方式に変更はありません。', { noop: true });
  s.generalMode = cmd.mode;
  effect(ctx, `現地一般枠の方式: ${cmd.mode === 'lottery' ? '抽選' : '先着'}`, 'general');
  return ok(`現地一般枠を${cmd.mode === 'lottery' ? '抽選' : '先着'}方式にしました。`);
}

export function setLotterySeed(ctx: Ctx, cmd: Cmd<'setLotterySeed'>): Result {
  const s = ctx.s;
  const seed = cmd.seed.trim();
  if (!seed) reject('invalid', 'シードを入力してください');
  if (s.lottery.published) reject('not-allowed', '抽選結果の公開後はシードを変更できません');
  if (seed === s.lottery.seed) return ok('シードに変更はありません。', { noop: true });
  effect(ctx, `抽選シード: 「${s.lottery.seed}」→「${seed}」`, 'general');
  s.lottery.seed = seed;
  return ok('抽選シードを変更しました。以前のプレビューは公開できなくなります。');
}

export function setCapacity(ctx: Ctx, cmd: Cmd<'setCapacity'>): Result {
  const s = ctx.s;
  if (!CAPACITY_SLOTS.includes(cmd.slot)) reject('invalid', '定員を変更できない枠です');
  if (!Number.isInteger(cmd.capacity) || cmd.capacity < 0 || cmd.capacity > 999) {
    reject('invalid', '定員は0以上の整数で指定してください');
  }
  const before = s.slots[cmd.slot].capacity;
  if (before === cmd.capacity) return ok('定員に変更はありません。', { noop: true });
  s.slots[cmd.slot].capacity = cmd.capacity;
  const label = SLOT_LABEL[cmd.slot];
  effect(ctx, `${label}: 定員 ${before} → ${cmd.capacity}`, cmd.slot);
  // Nobody is removed on a reduction. seatUsage reports the overflow and keeps `free`
  // at 0, which is all that is needed to stop new confirmations and promotions.
  const u = seatUsage(s, cmd.slot);
  if (u.overflow > 0) {
    effect(
      ctx,
      `${label}: 定員を${u.overflow}超過(既存の確定・取り置きは維持、新規確定と繰り上げを停止)`,
      cmd.slot,
    );
    return ok(
      `${label}の定員を${cmd.capacity}にしました。${u.overflow}超過のため、空席ができるまで新規確定と繰り上げを止めます。`,
    );
  }
  return ok(`${label}の定員を${cmd.capacity}にしました。`);
}

export function inviteBlock(s: AppState, personId: string): string | null {
  if (s.onlineOnly) return '現地開催は取りやめになりました';
  if (s.now >= s.schedule.closeAt) return '募集締切後は招待できません';
  const cur = activeMainEntry(s, personId);
  if (cur)
    return `すでに有効な申込があります(${cur.id} ${SLOT_LABEL[cur.slot]}・${statusLabel(cur)})`;
  if (seatUsage(s, 'reserved').free <= 0) return '登壇者・スタッフ枠に空きがありません';
  return null;
}

export function invite(ctx: Ctx, cmd: Cmd<'invite'>): Result {
  const s = ctx.s;
  if (!s.persons.some((p) => p.id === cmd.personId))
    reject('invalid', '招待する人を選んでください');
  if (!Number.isInteger(cmd.minutes) || cmd.minutes < 1)
    reject('invalid', '回答期限は1分以上で指定してください');
  const block = inviteBlock(s, cmd.personId);
  if (block) reject('not-allowed', block);
  const e = createEntry(ctx, cmd.personId, 'reserved', 'offered');
  const offer = issueOffer(
    ctx,
    e,
    'invite',
    Math.min(s.now + cmd.minutes * MIN, s.schedule.closeAt),
  );
  return ok(
    `${personTag(s, cmd.personId)} を招待しました(期限 ${hhmm(offer.expiresAt)})。承諾まで1席を取り置きます。`,
  );
}

export function transferReserved(ctx: Ctx, cmd: Cmd<'transferReserved'>): Result {
  const s = ctx.s;
  if (!Number.isInteger(cmd.count) || cmd.count < 1)
    reject('invalid', '移す席数は1以上で指定してください');
  if (s.onlineOnly) reject('not-allowed', '現地開催は取りやめになりました');
  const unused = seatUsage(s, 'reserved').free;
  if (cmd.count > unused) {
    reject('not-allowed', `使われていない確保枠は${unused}席です(確定・招待中の席は移せません)`);
  }
  s.slots.reserved.capacity -= cmd.count;
  s.slots.general.capacity += cmd.count;
  effect(
    ctx,
    `登壇者・スタッフ枠 → 現地一般枠へ${cmd.count}席を移管(一般枠の定員 ${s.slots.general.capacity})`,
    'general',
  );
  // Who gets the seat is not decided here: settle() offers it by queue order, which is
  // first-come order or, after publication, lottery rank.
  return ok(`確保枠から現地一般枠へ${cmd.count}席を移しました。`);
}

export function cancelHandson(ctx: Ctx, cmd: Cmd<'cancelHandson'>): Result {
  const s = ctx.s;
  const label = SLOT_LABEL[cmd.slot];
  const reason = cmd.reason.trim();
  if (!reason) reject('invalid', '中止の理由を入力してください');
  if (s.slots[cmd.slot].cancelled) return ok(`${label}はすでに中止済みです。`, { noop: true });
  s.slots[cmd.slot].cancelled = { at: s.now, reason };
  effect(ctx, `${label}を中止(理由: ${reason})`, cmd.slot);
  for (const e of s.entries.filter((x) => x.slot === cmd.slot && isActive(x))) {
    const was = statusLabel(e);
    endEntry(ctx, e, 'sessionCancelled');
    notify(
      ctx,
      e.personId,
      'cancelled',
      `${label}は中止になりました`,
      `あなたの「${was}」は終了しました。理由: ${reason}。イベント本体の申込はそのままです。`,
    );
  }
  return ok(`${label}を中止しました。イベント本体の申込は維持しています。`);
}

// ---------------------------------------------------------- venue notice

/** People who see / are told about a venue change: anyone still on an on-site route. */
export function noticeTargets(s: AppState): Entry[] {
  return s.entries.filter((e) => isOnsiteMain(e.slot) && isActive(e) && e.status !== 'noShow');
}

export function saveNoticeDraft(ctx: Ctx, cmd: Cmd<'saveNoticeDraft'>): Result {
  const s = ctx.s;
  const venue = cmd.venue.trim();
  if (!venue) reject('invalid', '会場名を入力してください');
  s.noticeDraft = { rev: s.noticeDraft.rev + 1, venue, message: cmd.message.trim() };
  effect(ctx, `会場変更のお知らせ下書きを保存(第${s.noticeDraft.rev}版・未公開)`);
  return ok(`下書きを保存しました(第${s.noticeDraft.rev}版)。公開するまで参加者には見えません。`);
}

export function publishNotice(ctx: Ctx, cmd: Cmd<'publishNotice'>): Result {
  const s = ctx.s;
  const draft = s.noticeDraft;
  if (s.onlineOnly) reject('not-allowed', '現地開催は取りやめになりました');
  // The draft revision is the idempotency key: publishing revision N twice (double
  // click, second staff member, second tab) notifies once.
  if (s.notices.some((n) => n.rev === cmd.draftRev)) {
    return ok(`第${cmd.draftRev}版は公開済みです(通知は再送しません)。`, { noop: true });
  }
  if (cmd.draftRev !== draft.rev) {
    reject(
      'stale-preview',
      'プレビュー後に下書きが更新されました。最新の内容を確認してから公開してください。',
      [`下書き: 第${cmd.draftRev}版 → 第${draft.rev}版(会場「${draft.venue}」)`],
    );
  }
  if (draft.rev === 0) reject('invalid', '先に下書きを保存してください');
  const by = ctx.actor.kind === 'staff' ? ctx.actor.id : 'system';
  s.venue = draft.venue;
  s.notices.push({ rev: draft.rev, at: s.now, by, venue: draft.venue, message: draft.message });
  effect(ctx, `会場を「${draft.venue}」に変更し、お知らせ第${draft.rev}版を公開`);
  const targets = noticeTargets(s);
  for (const e of targets) {
    notify(
      ctx,
      e.personId,
      'venueChange',
      `会場が変更されました: ${draft.venue}`,
      draft.message || '詳細は参加者画面のお知らせをご確認ください。',
    );
  }
  return ok(`お知らせ第${draft.rev}版を公開し、${targets.length}人に通知しました。`);
}

// ------------------------------------------------------------ online only

export interface OnlineOnlyImpact {
  confirmed: Entry[];
  waiting: Entry[];
  awaiting: Entry[];
  invites: Entry[];
  handson: Entry[];
  notifyPersonIds: string[];
  /** Identity of the impact: who is affected and in which state, not how many. */
  keys: string[];
}

export function onlineOnlyImpact(s: AppState): OnlineOnlyImpact {
  const onsite = s.entries.filter((e) => isOnsiteMain(e.slot) && isActive(e));
  const handson = s.entries.filter((e) => isHandson(e.slot) && isActive(e));
  const all = [...onsite, ...handson];
  return {
    confirmed: onsite.filter((e) => e.status === 'confirmed'),
    waiting: onsite.filter((e) => e.status === 'waiting' || e.status === 'applied'),
    awaiting: onsite.filter((e) => e.status === 'offered' && e.slot !== 'reserved'),
    invites: onsite.filter((e) => e.status === 'offered' && e.slot === 'reserved'),
    handson,
    notifyPersonIds: [...new Set(all.map((e) => e.personId))].sort(),
    keys: all.map((e) => `${e.id}:${e.status}`).sort(),
  };
}

export function onlineOnlyBlock(s: AppState): string | null {
  if (s.onlineOnly) return 'すでにオンラインのみに切り替え済みです';
  if (s.now >= s.schedule.checkinAt)
    return `受付開始(${hhmm(s.schedule.checkinAt)})後は切り替えられません`;
  return null;
}

function describeKey(s: AppState, key: string): string {
  const [id] = key.split(':');
  const e = s.entries.find((x) => x.id === id);
  return e ? `${personTag(s, e.personId)}(${SLOT_LABEL[e.slot]} ${id}・${statusLabel(e)})` : id;
}

export function confirmOnlineOnly(ctx: Ctx, cmd: Cmd<'confirmOnlineOnly'>): Result {
  const s = ctx.s;
  if (s.onlineOnly) return ok('すでにオンラインのみに切り替え済みです。', { noop: true });
  const block = onlineOnlyBlock(s);
  if (block) reject('not-allowed', block);
  const reason = cmd.reason.trim();
  if (!reason) reject('invalid', '切り替えの理由を入力してください');

  const impact = onlineOnlyImpact(s);
  // Compared as sets of "entry:status", not as counts: A leaving and F joining keeps
  // every number on the preview the same but is a different set of people.
  const added = impact.keys.filter((k) => !cmd.expectedKeys.includes(k));
  const removed = cmd.expectedKeys.filter((k) => !impact.keys.includes(k));
  if (added.length || removed.length) {
    reject(
      'stale-preview',
      'プレビュー後に影響を受ける対象が変わりました。新しい対象を確認してから、もう一度確定してください。',
      [
        ...added.map((k) => `対象に追加/状態が変化: ${describeKey(s, k)}`),
        ...removed.map((k) => `プレビュー時の状態ではなくなった: ${describeKey(s, k)}`),
      ],
    );
  }

  const by = ctx.actor.kind === 'staff' ? ctx.actor.id : 'system';
  s.onlineOnly = { at: s.now, reason, by };
  effect(ctx, `現地開催を取りやめ、オンラインのみに切り替え(理由: ${reason})`);
  // endEntry on an on-site entry releases that person's hands-on entries too.
  for (const e of s.entries.filter((x) => isOnsiteMain(x.slot) && isActive(x))) {
    endEntry(ctx, e, 'onlineOnly');
  }
  const canReapply = registrationBlock(s) === null;
  for (const personId of impact.notifyPersonIds) {
    notify(
      ctx,
      personId,
      'cancelled',
      '現地開催は取りやめになりました(オンラインのみ)',
      `現地の申込・ハンズオン・案内は終了しました。理由: ${reason}。` +
        (canReapply
          ? `オンライン参加は ${hhmm(s.schedule.closeAt)} までご自身で申し込めます(自動では切り替わりません)。`
          : '募集は締め切られています。'),
    );
  }
  return ok(
    `オンラインのみに切り替えました。${impact.notifyPersonIds.length}人に通知しました。オンライン枠は自動では消費していません。`,
  );
}
