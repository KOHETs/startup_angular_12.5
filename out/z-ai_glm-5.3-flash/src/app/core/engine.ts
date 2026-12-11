/**
 * アプリの頭脳。すべての操作は「AppState の純粋関数」として実装する。
 * - UI もテストも同じ関数を呼ぶ(画面の挙動 → このファイルの関数名で辿れる)
 * - 副作用はなく、失敗は EngineResult の error で返す(途中まで適用されない)
 *
 * 主要な関数と画面の対応は README の「コード対応表」および画面内の「コード対応表」タブを参照。
 */
import {
  AppNotification,
  AppStatus,
  Application,
  AppState,
  BodySlotId,
  EngineErrorCode,
  EngineResult,
  HandsonApplication,
  HandsonSlotId,
  HistoryEntry,
  NotificationType,
  SLOT_DEFS,
  SlotId,
  VenueNoticePreview,
  fmtTime,
  personById,
  personName,
} from './models';
import { drawLottery, fingerprint, lotteryFingerprintSource } from './lottery';

export class EngineError extends Error {
  constructor(
    public code: EngineErrorCode,
    message: string,
  ) {
    super(message);
  }
}

const ACTIVE: AppStatus[] = ['confirmed', 'waiting', 'hold', 'lottery-entry'];
const SEAT_HOLDING: AppStatus[] = ['confirmed', 'hold'];

function clone(s: AppState): AppState {
  return structuredClone(s);
}

function reject(code: EngineErrorCode, message: string): never {
  throw new EngineError(code, message);
}

function run(state: AppState, fn: (s: AppState) => void): EngineResult {
  const s = clone(state);
  try {
    fn(s);
  } catch (e) {
    if (e instanceof EngineError) return { ok: false, code: e.code, message: e.message };
    throw e;
  }
  s.version++;
  return { ok: true, state: s };
}

function nextId(s: AppState, prefix: string): string {
  s.seq += 1;
  return `${prefix}-${s.seq}`;
}

function newToken(s: AppState): string {
  s.seq += 1;
  return `t${s.seq}-${Math.random().toString(36).slice(2, 8)}`;
}

function requirePerson(s: AppState, personId: string) {
  const p = personById(s, personId);
  if (!p) reject('not-found', `参加者・スタッフ「${personId}」が見つかりません`);
  return p;
}

function requireStaff(s: AppState, personId: string) {
  const p = requirePerson(s, personId);
  if (p.kind !== 'staff') reject('not-staff', 'この操作は運営スタッフのみ実行できます');
  return p;
}

function requireParticipant(s: AppState, personId: string) {
  const p = requirePerson(s, personId);
  if (p.kind !== 'participant') reject('not-participant', 'この操作は参加者のみ実行できます');
  return p;
}

// ---------- フェーズ(今できる操作の判定) ----------

export function phases(s: AppState) {
  return {
    beforeRecruitment: s.clock < s.settings.recruitmentStart,
    recruiting: s.clock >= s.settings.recruitmentStart && s.clock < s.settings.recruitmentDeadline,
    afterDeadline: s.clock >= s.settings.recruitmentDeadline,
    receptionOpen: s.clock >= s.settings.receptionStart,
    dayReleasable: s.clock >= s.settings.daySlotReleaseTime,
    onsiteClosed: s.onlineOnlyCommit != null,
  };
}

function isRecruiting(s: AppState): boolean {
  return phases(s).recruiting;
}

function requireRecruiting(s: AppState, what: string) {
  if (s.clock < s.settings.recruitmentStart) {
    reject('guard', `募集開始(${fmtTime(s.settings.recruitmentStart)})前のため${what}はできません`);
  }
  if (s.clock >= s.settings.recruitmentDeadline) {
    reject('guard', `募集締切(${fmtTime(s.settings.recruitmentDeadline)})を過ぎたため${what}はできません`);
  }
}

// ---------- 状態の読み取り(セレクタ) ----------

export function activeBodyApp(s: AppState, personId: string): Application | undefined {
  return s.applications.find((a) => a.personId === personId && ACTIVE.includes(a.status));
}

/** 待ち登録・抽選応募・取り置きも「有効な申込」に含める(複数ルート禁止の判定) */
export function hasActiveBodyApplication(s: AppState, personId: string): boolean {
  return activeBodyApp(s, personId) != null || s.lotteryEntries.some((e) => e.personId === personId);
}

/** 待ち列(申込順)。表示上の順位は index+1 */
export function waitlistOf(s: AppState, slotId: SlotId): Application[] {
  return s.applications
    .filter((a) => a.slotId === slotId && a.status === 'waiting')
    .sort((a, b) => (a.waitOrder ?? 0) - (b.waitOrder ?? 0));
}

export function activeHandsonApps(s: AppState, slotId: HandsonSlotId): HandsonApplication[] {
  return s.handson.filter((a) => a.slotId === slotId && ACTIVE.includes(a.status));
}

export function handsonWaitlist(s: AppState, slotId: HandsonSlotId): HandsonApplication[] {
  return activeHandsonApps(s, slotId)
    .filter((a) => a.status === 'waiting')
    .sort((a, b) => (a.waitOrder ?? 0) - (b.waitOrder ?? 0));
}

export function handsonAppsOf(s: AppState, personId: string): HandsonApplication[] {
  return s.handson.filter((a) => a.personId === personId && ACTIVE.includes(a.status));
}

/**
 * 枠ごとの席数。
 * 残席 = 定員 − (確定 + 有効な取り置き)。待ち・抽選応募は席を消費しない。
 * 欠席扱い(当日枠へ解放済み)の人は席を消費しない。超過は excess に現れる。
 */
export function slotStats(s: AppState, slotId: SlotId) {
  const capacity = s.slots[slotId].capacity;
  const isHandson = slotId.startsWith('handson');
  let active = 0;
  let confirmed = 0;
  let holds = 0;
  if (isHandson) {
    const hid = slotId as HandsonSlotId;
    confirmed = s.handson.filter((a) => a.slotId === hid && a.status === 'confirmed').length;
    holds = s.handson.filter((a) => a.slotId === hid && a.status === 'hold').length;
    active = confirmed + holds;
  } else {
    const apps = s.applications.filter(
      (a) => a.slotId === slotId && SEAT_HOLDING.includes(a.status) && !isAbsent(s, a.personId),
    );
    confirmed = apps.filter((a) => a.status === 'confirmed').length;
    holds = apps.filter((a) => a.status === 'hold').length;
    active = apps.length;
  }
  const waiting = isHandson ? handsonWaitlist(s, slotId as HandsonSlotId).length : waitlistOf(s, slotId).length;
  return {
    capacity,
    confirmed,
    holds,
    waiting,
    remaining: Math.max(0, capacity - active),
    excess: Math.max(0, active - capacity),
    active,
  };
}

export function receptionOf(s: AppState, personId: string) {
  const r = s.reception[personId];
  return {
    checkedInAt: r?.checkedInAt ?? null,
    revokedAt: r?.revokedAt ?? null,
    absentAt: r?.absentAt ?? null,
  };
}

export function isAbsent(s: AppState, personId: string): boolean {
  return s.reception[personId]?.absentAt != null;
}

/** 受付が有効(取消されていない)か。取消後の再受付も可 */
export function activeCheckIn(s: AppState, personId: string): number | null {
  const r = s.reception[personId];
  if (!r || r.checkedInAt == null) return null;
  if (r.revokedAt != null && r.revokedAt >= r.checkedInAt) return null;
  return r.checkedInAt;
}

/** 当日枠: 欠席扱いで空いた席数 − 当日受付枠から入った人数 */
export function daySlotInfo(s: AppState) {
  const freed = s.applications.filter(
    (a) => a.slotId === 'onsite-general' && a.status === 'confirmed' && isAbsent(s, a.personId),
  ).length;
  const walkIns = s.applications.filter((a) => a.source === 'day-slot' && a.status === 'confirmed').length;
  return { freed, walkIns, free: Math.max(0, freed - walkIns) };
}

// ---------- 通知・履歴 ----------

function notify(s: AppState, personId: string, type: NotificationType, message: string, at: number, token: string | null = null) {
  const n: AppNotification = {
    id: nextId(s, 'n'),
    personId,
    type,
    message,
    at,
    token,
    readAt: null,
    answeredAt: null,
  };
  s.notifications.push(n);
  return n;
}

function log(s: AppState, actorId: string, action: string, title: string, effects: string[], at: number) {
  const actor = personById(s, actorId);
  const e: HistoryEntry = {
    id: nextId(s, 'h'),
    at,
    actorId,
    actorName: actor ? personName(s, actorId) : actorId === 'system' ? '時刻経過' : actorId,
    action,
    title,
    effects,
    version: s.version,
  };
  s.history.push(e);
  return e;
}

export function statusJa(st: AppStatus): string {
  switch (st) {
    case 'confirmed': return '確定';
    case 'waiting': return '待ち';
    case 'hold': return '取り置き';
    case 'lottery-entry': return '抽選応募';
    default: return '取消済';
  }
}

// ---------- 取り置き(案内・招待)と繰り上げ ----------

interface Ctx {
  effects: string[];
  at: number;
}

/** 繰り上げ案内の期限: 「案内から10分後」と「募集締切」の早い方 */
function offerDeadline(s: AppState, at: number): number {
  return Math.min(at + s.settings.offerWindowMinutes, s.settings.recruitmentDeadline);
}

/** 案内/招待を発行し、1席を取り置く */
function createHold(
  s: AppState,
  app: Application | HandsonApplication,
  kind: 'promotion' | 'invitation',
  ctx: Ctx,
  slotLabel: string,
): string {
  const deadline = kind === 'invitation' && app.holdDeadline != null ? app.holdDeadline : offerDeadline(s, ctx.at);
  const token = newToken(s);
  app.status = 'hold';
  app.waitOrder = null;
  app.holdToken = token;
  app.holdDeadline = deadline;
  app.holdKind = kind;
  notify(
    s,
    app.personId,
    kind === 'invitation' ? 'invitation' : 'promotion',
    kind === 'invitation'
      ? `${slotLabel}へご招待します。${fmtTime(deadline)}までにご回答ください。`
      : `${slotLabel}に空席が出ました。${fmtTime(deadline)}までに承諾・辞退をご回答ください。`,
    ctx.at,
    token,
  );
  ctx.effects.push(`${slotLabel}: ${personName(s, app.personId)}へ案内を発行(期限 ${fmtTime(deadline)}、1席を取り置き)`);
  return token;
}

function isOnsiteConfirmed(s: AppState, personId: string): boolean {
  const a = activeBodyApp(s, personId);
  return a?.status === 'confirmed' && SLOT_DEFS[a.slotId].kind === 'onsite';
}

function handsonConfirmedOf(s: AppState, personId: string): HandsonSlotId | null {
  const c = s.handson.find((a) => a.personId === personId && a.status === 'confirmed');
  return c ? c.slotId : null;
}

function slotIdCancelled(s: AppState, slotId: SlotId): boolean {
  return slotId.startsWith('handson') ? s.handsonCancelled[slotId as HandsonSlotId] : false;
}

/**
 * 空席を待ち列の先頭へ順に案内する。
 * - 1件の案内が1席を取り置き(取り置きも残席計算に含まれる)
 * - 募集締切後は新しい案内を出さない
 */
export function runPromotions(s: AppState, slotId: SlotId, at: number, effects: string[]) {
  const ctx: Ctx = { effects, at };
  const slotLabel = SLOT_DEFS[slotId].name;
  let guard = 0;
  while (guard++ < 100) {
    if (!isRecruiting(s)) {
      effects.push(`${slotLabel}: 募集締切済みのため新しい繰り上げは行いません`);
      return;
    }
    if (slotId.startsWith('handson')) {
      const hid = slotId as HandsonSlotId;
      if (s.handsonCancelled[hid]) return;
      if (slotStats(s, hid).remaining <= 0) return;
      const head = handsonWaitlist(s, hid)[0];
      if (!head) return;
      if (!isOnsiteConfirmed(s, head.personId)) {
        head.status = 'cancelled';
        head.cancelledAt = at;
        head.cancelReason = '現地確定を失ったため';
        effects.push(`${slotLabel}: ${personName(s, head.personId)}は現地確定を失ったため待ちから除外`);
        continue;
      }
      // 別ハンズオン確定中でも「案内を受ける」ことは可能(承諾時に確定枠が入れ替わる)
      createHold(s, head, 'promotion', ctx, slotLabel);
    } else {
      if (slotStats(s, slotId).remaining <= 0) return;
      const head = waitlistOf(s, slotId)[0];
      if (!head) return;
      if (activeBodyApp(s, head.personId)?.id !== head.id) {
        head.status = 'cancelled';
        head.cancelledAt = at;
        head.cancelReason = '他の有効な申込があるため';
        effects.push(`${slotLabel}: ${personName(s, head.personId)}は他の申込があるため待ちから除外`);
        continue;
      }
      createHold(s, head, 'promotion', ctx, slotLabel);
    }
  }
}

// ---------- 設定 ----------

/** 現地一般枠の方式(先着/抽選)は募集開始前にのみ選択できる */
export function setGeneralMode(state: AppState, actorId: string, mode: 'first-come' | 'lottery'): EngineResult {
  return run(state, (s) => {
    requireStaff(s, actorId);
    if (s.clock >= s.settings.recruitmentStart) {
      reject('guard', `募集開始(${fmtTime(s.settings.recruitmentStart)})後に現地一般枠の方式は変更できません(開始前のみ選択可能)`);
    }
    s.generalMode = mode;
    log(s, actorId, 'set-general-mode', `現地一般枠の方式を「${mode === 'lottery' ? '抽選' : '先着'}」に設定`, [], s.clock);
  });
}

/** 募集開始・募集締切・受付開始・当日枠の開放可能時刻を設定する */
export function updateSettings(
  state: AppState,
  actorId: string,
  next: Partial<Pick<AppState['settings'], 'recruitmentStart' | 'recruitmentDeadline' | 'receptionStart' | 'daySlotReleaseTime' | 'offerWindowMinutes'>>,
): EngineResult {
  return run(state, (s) => {
    requireStaff(s, actorId);
    const merged = { ...s.settings, ...next };
    for (const key of ['recruitmentStart', 'recruitmentDeadline', 'receptionStart', 'daySlotReleaseTime'] as const) {
      const v = merged[key];
      if (!Number.isInteger(v) || v < 0 || v > 24 * 60) {
        reject('guard', `${key} は0:00〜24:00の範囲で指定してください`);
      }
    }
    if (!Number.isInteger(merged.offerWindowMinutes) || merged.offerWindowMinutes < 1) {
      reject('guard', '案内の回答猶予は1分以上にしてください');
    }
    if (merged.recruitmentStart > merged.recruitmentDeadline) {
      reject('guard', '募集開始は募集締切より前にしてください');
    }
    if (merged.recruitmentDeadline > merged.receptionStart) {
      reject('guard', '募集締切は受付開始より前にしてください');
    }
    if (merged.receptionStart > merged.daySlotReleaseTime) {
      reject('guard', '受付開始は当日枠の開放可能時刻より前にしてください');
    }
    const effects: string[] = [];
    if (s.settings.recruitmentStart !== merged.recruitmentStart) effects.push(`募集開始: ${fmtTime(s.settings.recruitmentStart)}→${fmtTime(merged.recruitmentStart)}`);
    if (s.settings.recruitmentDeadline !== merged.recruitmentDeadline) effects.push(`募集締切: ${fmtTime(s.settings.recruitmentDeadline)}→${fmtTime(merged.recruitmentDeadline)}`);
    if (s.settings.receptionStart !== merged.receptionStart) effects.push(`受付開始: ${fmtTime(s.settings.receptionStart)}→${fmtTime(merged.receptionStart)}`);
    if (s.settings.daySlotReleaseTime !== merged.daySlotReleaseTime) effects.push(`当日枠の開放可能時刻: ${fmtTime(s.settings.daySlotReleaseTime)}→${fmtTime(merged.daySlotReleaseTime)}`);
    if (s.settings.offerWindowMinutes !== merged.offerWindowMinutes) effects.push(`案内の回答猶予: ${s.settings.offerWindowMinutes}→${merged.offerWindowMinutes}分`);
    s.settings = merged;
    log(s, actorId, 'update-settings', 'イベントの時刻設定を変更', effects, s.clock);
  });
}

// ---------- 申込(先着)・抽選応募 ----------

export function applyToSlot(state: AppState, actorId: string, slotId: BodySlotId): EngineResult {
  return run(state, (s) => {
    requireParticipant(s, actorId);
    const effects: string[] = [];
    const at = s.clock;
    const def = SLOT_DEFS[slotId];
    if (slotId === 'onsite-speaker') reject('guard', '登壇者・スタッフ枠は確保枠からの招待のみです');
    requireRecruiting(s, '新規申込');
    if (s.onlineOnlyCommit && def.kind === 'onsite') {
      reject('guard', '現地開催は取りやめ(オンラインのみ)になったため申込できません');
    }
    if (hasActiveBodyApplication(s, actorId)) {
      const cur = activeBodyApp(s, actorId);
      reject(
        'duplicate',
        cur
          ? `既に有効な申込があります(${defLabelFor(s, cur)}: ${statusJa(cur.status)})。複数ルートの同時申込はできません`
          : '既に抽選へ応募中のため、複数ルートの同時申込はできません',
      );
    }
    if (slotId === 'onsite-general' && s.generalMode === 'lottery' && !s.lotteryPublication) {
      s.lotteryEntries.push({ personId: actorId, at });
      log(s, actorId, 'apply', `現地一般枠(抽選)へ応募`, [`抽選応募: ${personName(s, actorId)}(応募${s.lotteryEntries.length}人目)`], at);
      notify(s, actorId, 'info', '現地一般枠の抽選に応募しました。結果公開をお待ちください。', at);
      return;
    }
    const st = slotStats(s, slotId);
    const app: Application = {
      id: nextId(s, 'a'),
      personId: actorId,
      slotId,
      status: 'waiting',
      waitOrder: null,
      appliedAt: at,
      confirmedAt: null,
      cancelledAt: null,
      cancelReason: null,
      holdToken: null,
      holdDeadline: null,
      holdKind: null,
      source: 'application',
    };
    if (st.remaining > 0 && waitlistOf(s, slotId).length === 0) {
      app.status = 'confirmed';
      app.confirmedAt = at;
      notify(s, actorId, 'confirmed', `${def.name}が確定しました。`, at);
      effects.push(`${def.name}: ${personName(s, actorId)}を確定(空席 ${st.remaining} → ${st.remaining - 1})`);
    } else {
      const maxOrder = Math.max(0, ...s.applications.filter((a) => a.slotId === slotId && a.status === 'waiting').map((a) => a.waitOrder ?? 0));
      app.waitOrder = maxOrder + 1;
      const position = waitlistOf(s, slotId).length + 1;
      notify(s, actorId, 'info', `${def.name}は満席のため待ちに入りました(${position}番目)。空席が出たら順に案内します。`, at);
      effects.push(`${def.name}: ${personName(s, actorId)}を待ちへ(${position}番目・申込順)`);
    }
    s.applications.push(app);
    log(s, actorId, 'apply', `${personName(s, actorId)}が${def.name}に申込`, effects, at);
  });
}

function defLabelFor(s: AppState, a: Application): string {
  return SLOT_DEFS[a.slotId].name;
}

// ---------- キャンセル ----------

/** 現地を離れるとき、ハンズオンの確定・待ち・取り置きもすべて解放し、必要な繰り上げを行う */
function leaveOnsite(s: AppState, personId: string, reason: string, ctx: Ctx) {
  for (const h of handsonAppsOf(s, personId)) {
    const label = SLOT_DEFS[h.slotId].name;
    const hadSeat = h.status === 'confirmed' || h.status === 'hold';
    h.status = 'cancelled';
    h.cancelledAt = ctx.at;
    h.cancelReason = reason;
    h.holdToken = null;
    h.holdDeadline = null;
    ctx.effects.push(`${label}: ${personName(s, personId)}のハンズオン申込を解放(${reason})`);
    notify(s, personId, 'hands-on', `${label}の申込を取り消しました(${reason})。`, ctx.at);
    if (hadSeat) runPromotions(s, h.slotId, ctx.at, ctx.effects);
  }
}

export function cancelApplication(state: AppState, actorId: string, reason = '本人からのキャンセル'): EngineResult {
  return run(state, (s) => {
    requireParticipant(s, actorId);
    const at = s.clock;
    const app = activeBodyApp(s, actorId);
    if (!app) {
      const idx = s.lotteryEntries.findIndex((e) => e.personId === actorId);
      if (idx >= 0) {
        s.lotteryEntries.splice(idx, 1);
        notify(s, actorId, 'cancelled', '現地一般枠の抽選応募を取り消しました。', at);
        log(s, actorId, 'cancel', `${personName(s, actorId)}が抽選応募を取り消し`, [`抽選応募: ${personName(s, actorId)}を除外(残り${s.lotteryEntries.length}名)`], at);
        return;
      }
      reject('not-found', '有効な申込がありません');
    }
    if (activeCheckIn(s, actorId) != null) {
      reject('guard', '受付済みのため本人によるキャンセルはできません。運営スタッフにご相談ください');
    }
    const effects: string[] = [];
    const ctx: Ctx = { effects, at };
    const def = SLOT_DEFS[app!.slotId];
    const prevStatus = app!.status;
    const wasOnsite = def.kind === 'onsite';
    app!.status = 'cancelled';
    app!.cancelledAt = at;
    app!.cancelReason = reason;
    app!.holdToken = null;
    app!.holdDeadline = null;
    app!.holdKind = null;
    notify(s, actorId, 'cancelled', `${def.name}の申込をキャンセルしました。`, at);
    effects.push(`${def.name}: ${personName(s, actorId)}の申込(${statusJa(prevStatus)})を取り消し`);
    if (wasOnsite && (prevStatus === 'confirmed' || prevStatus === 'hold')) {
      leaveOnsite(s, actorId, '現地を離れたため', ctx);
    }
    if ((prevStatus === 'confirmed' || prevStatus === 'hold') && !slotIdCancelled(s, app!.slotId)) {
      runPromotions(s, app!.slotId, at, effects);
    }
    log(s, actorId, 'cancel', `${personName(s, actorId)}が${def.name}をキャンセル`, effects, at);
  });
}

// ---------- 案内への回答 ----------

/**
 * 案内トークンに対する承諾/辞退。
 * - トークンが現在の有効な取り置きと一致しない → 失敗(古い通知からは承諾できない)
 * - 期限ちょうどの承諾は受け付けない
 */
export function respondToOffer(state: AppState, actorId: string, token: string, accept: boolean): EngineResult {
  return run(state, (s) => {
    requireParticipant(s, actorId);
    const app = [...s.applications, ...s.handson].find((a) => a.status === 'hold' && a.holdToken === token);
    if (!app) {
      reject('stale', 'この案内は既に無効です(期限切れ・辞退済み、または新しい案内が出されています)。古い通知からは承諾できません');
    }
    if (app.personId !== actorId) reject('guard', '自分宛ての案内ではありません');
    const deadline = app.holdDeadline!;
    if (s.clock > deadline) reject('guard', `回答期限(${fmtTime(deadline)})を過ぎたため承諾できません`);
    if (s.clock === deadline) {
      reject('guard', `回答期限(${fmtTime(deadline)})ちょうどの承諾は受け付けられません。期限より前にご回答ください`);
    }
    const effects: string[] = [];
    const at = s.clock;
    const ctx: Ctx = { effects, at };
    const isHandson = app.slotId.startsWith('handson');
    const slotLabel = SLOT_DEFS[app.slotId].name;
    const n = s.notifications.find((x) => x.token === token);
    if (accept) {
      app.status = 'confirmed';
      app.confirmedAt = at;
      app.holdToken = null;
      app.holdDeadline = null;
      app.holdKind = null;
      notify(s, actorId, 'confirmed', `${slotLabel}が確定しました。`, at);
      effects.push(`${slotLabel}: ${personName(s, actorId)}が承諾して確定`);
      if (isHandson) confirmHandsonSideEffects(s, app as HandsonApplication, ctx);
    } else {
      app.status = 'cancelled';
      app.cancelledAt = at;
      app.cancelReason = '案内を辞退';
      app.holdToken = null;
      app.holdDeadline = null;
      app.holdKind = null;
      notify(s, actorId, 'info', `${slotLabel}の案内を辞退しました。`, at);
      effects.push(`${slotLabel}: ${personName(s, actorId)}が辞退(席を解放)`);
      if (!slotIdCancelled(s, app.slotId)) {
        runPromotions(s, app.slotId, at, effects);
      }
    }
    if (n) {
      n.answeredAt = at;
      n.readAt = n.readAt ?? at;
    }
    log(s, actorId, accept ? 'accept-offer' : 'decline-offer', `${personName(s, actorId)}が${slotLabel}の案内を${accept ? '承諾' : '辞退'}`, effects, at);
  });
}

/** ハンズオンが確定したとき: 同じ人のもう片方の待ち・取り置き(確定)を解放し、次の人へ案内 */
function confirmHandsonSideEffects(s: AppState, app: HandsonApplication, ctx: Ctx) {
  const other: HandsonSlotId = app.slotId === 'handson-x' ? 'handson-y' : 'handson-x';
  for (const h of s.handson.filter((a) => a.personId === app.personId && a.slotId === other && ACTIVE.includes(a.status))) {
    const label = SLOT_DEFS[other].name;
    const hadSeat = h.status === 'confirmed' || h.status === 'hold';
    h.status = 'cancelled';
    h.cancelledAt = ctx.at;
    h.cancelReason = `${SLOT_DEFS[app.slotId].name}が確定したため解放`;
    h.holdToken = null;
    h.holdDeadline = null;
    ctx.effects.push(`${label}: ${personName(s, app.personId)}の重複申込を解放(確定できるのは片方)`);
    notify(s, app.personId, 'hands-on', `${SLOT_DEFS[app.slotId].name}が確定したため、${label}の待ち・取り置きを解放しました。`, ctx.at);
    if (hadSeat) runPromotions(s, other, ctx.at, ctx.effects);
  }
}

// ---------- 参加方法の変更 ----------

export function changeParticipation(state: AppState, actorId: string, toSlotId: BodySlotId): EngineResult {
  return run(state, (s) => {
    requireParticipant(s, actorId);
    const app = activeBodyApp(s, actorId);
    if (!app) reject('not-found', '有効な申込がありません');
    requireRecruiting(s, '参加方法の変更');
    const from = app;
    if (from.slotId === toSlotId) reject('guard', '同じ枠への変更です');
    if (toSlotId === 'onsite-speaker') reject('guard', '登壇者・スタッフ枠(確保枠)へは変更できません(招待制です)');
    if (from.status !== 'confirmed') reject('guard', '確定している申込のみ変更できます(待ちの方はキャンセル→再申込になります)');
    if (s.onlineOnlyCommit) reject('guard', '現地開催は取りやめられたため、現地/オンラインの変更はできません');
    const toDef = SLOT_DEFS[toSlotId];
    if (toSlotId === 'onsite-general' && s.generalMode === 'lottery' && !s.lotteryPublication) {
      reject('guard', '抽選枠への変更は結果公開後のみ可能です');
    }
    const toSt = slotStats(s, toSlotId);
    if (toSt.remaining <= 0 || waitlistOf(s, toSlotId).length > 0) {
      reject('guard', `変更先の${toDef.name}に空きがないか、待ちの方がいます(追い越し不可)。元の枠を維持します`);
    }
    const effects: string[] = [];
    const at = s.clock;
    const ctx: Ctx = { effects, at };
    const fromDef = SLOT_DEFS[from.slotId];
    from.status = 'cancelled';
    from.cancelledAt = at;
    from.cancelReason = `${toDef.name}へ参加方法を変更`;
    from.holdToken = null;
    from.holdDeadline = null;
    const next: Application = {
      id: nextId(s, 'a'),
      personId: actorId,
      slotId: toSlotId,
      status: 'confirmed',
      waitOrder: null,
      appliedAt: at,
      confirmedAt: at,
      cancelledAt: null,
      cancelReason: null,
      holdToken: null,
      holdDeadline: null,
      holdKind: null,
      source: 'application',
    };
    s.applications.push(next);
    notify(s, actorId, 'confirmed', `参加方法を${fromDef.name}から${toDef.name}へ変更しました。`, at);
    effects.push(`${fromDef.name} → ${toDef.name}: ${personName(s, actorId)}の参加方法を変更(変更先を確保)`);
    if (fromDef.kind === 'onsite') {
      leaveOnsite(s, actorId, '現地を離れたため', ctx);
    }
    runPromotions(s, from.slotId, at, effects);
    log(s, actorId, 'change-participation', `${personName(s, actorId)}が${fromDef.name}から${toDef.name}へ変更`, effects, at);
  });
}

// ---------- 抽選 ----------

export function previewLottery(state: AppState, actorId: string, seed: string): EngineResult {
  return run(state, (s) => {
    requireStaff(s, actorId);
    if (s.generalMode !== 'lottery') reject('guard', '現地一般枠が抽選方式ではありません');
    if (s.onlineOnlyCommit) reject('guard', '現地開催は取りやめられたため抽選を公開できません');
    if (s.lotteryPublication) reject('guard', '既に抽選結果を公開済みです');
    if (!seed.trim()) reject('guard', 'シードを入力してください');
    if (s.lotteryEntries.length === 0) reject('guard', '抽選の応募者がいません');
    const applicantIds = s.lotteryEntries.map((e) => e.personId);
    const capacity = s.slots['onsite-general'].capacity;
    const rows = drawLottery(applicantIds, capacity, seed);
    s.lotteryPreview = {
      createdAt: s.clock,
      seed,
      capacity,
      applicantIds: [...applicantIds].sort(),
      fingerprint: fingerprint(lotteryFingerprintSource(applicantIds, capacity, seed)),
      rows,
    };
    const winners = rows.filter((r) => r.status === 'winner').map((r) => r.personId);
    log(
      s,
      actorId,
      'lottery-preview',
      `抽選プレビューを作成(seed=${seed}、応募${applicantIds.length}名・定員${capacity})`,
      [`当選予想: ${winners.map((id) => personName(s, id)).join('、') || 'なし'}`, '※応募者・定員・シードが変わるとこのプレビューは公開できません'],
      s.clock,
    );
  });
}

/** 抽選公開: 当選者を確定し、落選者を抽選順位順の待ちへ。再公開は拒否(結果と通知の二重化を防ぐ) */
export function publishLottery(state: AppState, actorId: string): EngineResult {
  return run(state, (s) => {
    requireStaff(s, actorId);
    if (s.generalMode !== 'lottery') reject('guard', '現地一般枠が抽選方式ではありません');
    if (s.onlineOnlyCommit) reject('guard', '現地開催は取りやめられたため抽選を公開できません');
    if (s.lotteryPublication) {
      reject('guard', '既に公開済みです。同じ公開操作を繰り返しても結果と通知は二重になりません');
    }
    const pv = s.lotteryPreview;
    if (!pv) reject('guard', '先に抽選プレビューを作成してください');
    const applicantIds = s.lotteryEntries.map((e) => e.personId);
    const capacity = s.slots['onsite-general'].capacity;
    const fp = fingerprint(lotteryFingerprintSource(applicantIds, capacity, pv.seed));
    if (fp !== pv.fingerprint) {
      reject('stale', '応募者・定員・シードがプレビュー後に入れ替わったため、古いプレビューは公開できません。再プレビューしてください');
    }
    const effects: string[] = [];
    const at = s.clock;
    const winners = pv.rows.filter((r) => r.status === 'winner');
    const losers = pv.rows.filter((r) => r.status === 'loser');
    let waitOrder = 1;
    for (const w of winners) {
      s.applications.push({
        id: nextId(s, 'a'),
        personId: w.personId,
        slotId: 'onsite-general',
        status: 'confirmed',
        waitOrder: null,
        appliedAt: at,
        confirmedAt: at,
        cancelledAt: null,
        cancelReason: null,
        holdToken: null,
        holdDeadline: null,
        holdKind: null,
        source: 'lottery',
      });
      notify(s, w.personId, 'lottery-result', '抽選に当選しました。現地一般枠が確定しました。', at);
      effects.push(`当選確定: ${personName(s, w.personId)}(抽選${w.rank}番目)`);
    }
    for (const l of losers) {
      s.applications.push({
        id: nextId(s, 'a'),
        personId: l.personId,
        slotId: 'onsite-general',
        status: 'waiting',
        waitOrder: waitOrder++,
        appliedAt: at,
        confirmedAt: null,
        cancelledAt: null,
        cancelReason: null,
        holdToken: null,
        holdDeadline: null,
        holdKind: null,
        source: 'lottery',
      });
      notify(s, l.personId, 'lottery-result', `抽選は落選でした。抽選順位${l.rank}位で待ちに入っています。`, at);
      effects.push(`落選→待ち: ${personName(s, l.personId)}(抽選順位${l.rank}位)`);
    }
    s.lotteryPublication = {
      publishedAt: at,
      seed: pv.seed,
      capacity,
      applicantIds: [...applicantIds].sort(),
      order: pv.rows.map((r) => r.personId),
    };
    log(s, actorId, 'lottery-publish', `抽選結果を公開(seed=${pv.seed})`, effects, at);
  });
}

// ---------- 招待(確保枠) ----------

export function invite(state: AppState, actorId: string, targetId: string, windowMinutes: number): EngineResult {
  return run(state, (s) => {
    requireStaff(s, actorId);
    requirePerson(s, targetId);
    if (personById(s, targetId)!.kind !== 'participant') reject('guard', '参加者のみ招待できます');
    requireRecruiting(s, '招待の発行');
    if (hasActiveBodyApplication(s, targetId)) {
      reject('duplicate', `${personName(s, targetId)} は既に有効な申込を持っています(複数ルート禁止)`);
    }
    const st = slotStats(s, 'onsite-speaker');
    if (st.remaining <= 0) reject('guard', '登壇者・スタッフ枠(確保枠)の空きがありません');
    const deadline = Math.min(s.clock + windowMinutes, s.settings.recruitmentDeadline);
    if (deadline <= s.clock) reject('guard', '招待期限は現在時刻より後に設定してください');
    const effects: string[] = [];
    const at = s.clock;
    const app: Application = {
      id: nextId(s, 'a'),
      personId: targetId,
      slotId: 'onsite-speaker',
      status: 'waiting',
      waitOrder: null,
      appliedAt: at,
      confirmedAt: null,
      cancelledAt: null,
      cancelReason: null,
      holdToken: null,
      holdDeadline: deadline,
      holdKind: 'invitation',
      source: 'invitation',
    };
    s.applications.push(app);
    createHold(s, app, 'invitation', { effects, at }, SLOT_DEFS['onsite-speaker'].name);
    log(s, actorId, 'invite', `${personName(s, targetId)}へ登壇者・スタッフ枠の招待を発行`, effects, at);
  });
}

/**
 * 使われていない確保枠を一般枠へ移管。
 * 空いた一般席は待ち列(=先着順 または 公開済み抽選順位)に従って案内される。
 */
export function moveReservedToGeneral(state: AppState, actorId: string, count = 1): EngineResult {
  return run(state, (s) => {
    requireStaff(s, actorId);
    requireRecruiting(s, '確保枠の移管');
    const speaker = s.slots['onsite-speaker'];
    const st = slotStats(s, 'onsite-speaker');
    const unused = speaker.capacity - st.confirmed - st.holds;
    if (count < 1) reject('guard', '移管数は1以上です');
    if (count > unused) reject('guard', `使われていない確保枠は${unused}席だけです(確定・招待中の席は移せません)`);
    const effects: string[] = [];
    const at = s.clock;
    speaker.capacity -= count;
    s.slots['onsite-general'].capacity += count;
    effects.push(`登壇者・スタッフ枠: 定員${speaker.capacity + count}→${speaker.capacity}(未使用${count}席を移管)`);
    effects.push(`現地一般枠: 定員→${s.slots['onsite-general'].capacity}`);
    runPromotions(s, 'onsite-general', at, effects);
    log(s, actorId, 'move-reserved', `未使用の確保枠${count}席を一般枠へ移管`, effects, at);
  });
}

// ---------- ハンズオン ----------

export function applyHandsOn(state: AppState, actorId: string, slotId: HandsonSlotId): EngineResult {
  return run(state, (s) => {
    requireParticipant(s, actorId);
    requireRecruiting(s, 'ハンズオン申込');
    if (s.handsonCancelled[slotId]) reject('guard', `${SLOT_DEFS[slotId].name}は中止されたため申込できません`);
    if (!isOnsiteConfirmed(s, actorId)) {
      reject('guard', 'ハンズオンは現地確定者のみ申し込めます');
    }
    if (s.handson.some((a) => a.personId === actorId && a.slotId === slotId && ACTIVE.includes(a.status))) {
      reject('duplicate', `既に${SLOT_DEFS[slotId].name}へ申し込んでいます`);
    }
    const effects: string[] = [];
    const at = s.clock;
    const other: HandsonSlotId = slotId === 'handson-x' ? 'handson-y' : 'handson-x';
    const otherConfirmed = handsonConfirmedOf(s, actorId) === other;
    const st = slotStats(s, slotId);
    const app: HandsonApplication = {
      id: nextId(s, 'h'),
      personId: actorId,
      slotId,
      status: 'waiting',
      waitOrder: null,
      appliedAt: at,
      confirmedAt: null,
      cancelledAt: null,
      cancelReason: null,
      holdToken: null,
      holdDeadline: null,
      holdKind: null,
    };
    if (st.remaining > 0 && !otherConfirmed) {
      app.status = 'confirmed';
      app.confirmedAt = at;
      notify(s, actorId, 'confirmed', `${SLOT_DEFS[slotId].name}が確定しました。`, at);
      effects.push(`${SLOT_DEFS[slotId].name}: ${personName(s, actorId)}を確定`);
      confirmHandsonSideEffects(s, app, { effects, at });
    } else {
      const maxOrder = Math.max(0, ...s.handson.filter((a) => a.slotId === slotId && a.status === 'waiting').map((a) => a.waitOrder ?? 0));
      app.waitOrder = maxOrder + 1;
      const position = handsonWaitlist(s, slotId).length + 1;
      notify(s, actorId, 'info', `${SLOT_DEFS[slotId].name}は満席のため待ちに入りました(${position}番目)。`, at);
      effects.push(`${SLOT_DEFS[slotId].name}: ${personName(s, actorId)}を待ちへ(${position}番目)`);
    }
    s.handson.push(app);
    log(s, actorId, 'apply-hands-on', `${personName(s, actorId)}が${SLOT_DEFS[slotId].name}へ申込`, effects, at);
  });
}

/** ハンズオンだけをキャンセル(イベント本体の申込は維持) */
export function cancelHandsOn(state: AppState, actorId: string, slotId: HandsonSlotId): EngineResult {
  return run(state, (s) => {
    requireParticipant(s, actorId);
    const app = s.handson.find((a) => a.personId === actorId && a.slotId === slotId && ACTIVE.includes(a.status));
    if (!app) reject('not-found', `${SLOT_DEFS[slotId].name}の有効な申込がありません`);
    const effects: string[] = [];
    const at = s.clock;
    const hadSeat = app!.status === 'confirmed' || app!.status === 'hold';
    app!.status = 'cancelled';
    app!.cancelledAt = at;
    app!.cancelReason = '本人がハンズオンのみキャンセル';
    app!.holdToken = null;
    app!.holdDeadline = null;
    notify(s, actorId, 'info', `${SLOT_DEFS[slotId].name}の申込をキャンセルしました(イベント本体の申込は維持されます)。`, at);
    effects.push(`${SLOT_DEFS[slotId].name}: ${personName(s, actorId)}のハンズオン申込を取り消し(本体は維持)`);
    if (hadSeat) runPromotions(s, slotId, at, effects);
    log(s, actorId, 'cancel-hands-on', `${personName(s, actorId)}が${SLOT_DEFS[slotId].name}のみキャンセル`, effects, at);
  });
}

/** 運営によるハンズオン中止。確定・待ち・回答待ちへ通知し、その枠への操作を終了する */
export function cancelHandsOnSlot(state: AppState, actorId: string, slotId: HandsonSlotId, reason: string): EngineResult {
  return run(state, (s) => {
    requireStaff(s, actorId);
    if (s.handsonCancelled[slotId]) reject('guard', `${SLOT_DEFS[slotId].name}は既に中止されています`);
    if (!reason.trim()) reject('guard', '中止の理由を入力してください');
    const effects: string[] = [];
    const at = s.clock;
    s.handsonCancelled[slotId] = true;
    effects.push(`${SLOT_DEFS[slotId].name}: 中止(理由: ${reason.trim()})`);
    for (const h of activeHandsonApps(s, slotId)) {
      const st = h.status;
      h.status = 'cancelled';
      h.cancelledAt = at;
      h.cancelReason = `運営による中止(${reason.trim()})`;
      h.holdToken = null;
      h.holdDeadline = null;
      notify(s, h.personId, 'hands-on', `${SLOT_DEFS[slotId].name}は中止になりました(${reason.trim()})。イベント本体の申込は維持されます。`, at);
      effects.push(`${SLOT_DEFS[slotId].name}: ${personName(s, h.personId)}(${statusJa(st)})を終了`);
    }
    log(s, actorId, 'cancel-hands-on-slot', `${SLOT_DEFS[slotId].name}を中止`, effects, at);
  });
}

// ---------- 定員変更 ----------

export function changeCapacity(state: AppState, actorId: string, slotId: SlotId, newCapacity: number): EngineResult {
  return run(state, (s) => {
    requireStaff(s, actorId);
    if (!Number.isInteger(newCapacity) || newCapacity < 0) reject('guard', '定員は0以上の整数で指定してください');
    if (slotId.startsWith('handson') && s.handsonCancelled[slotId as HandsonSlotId]) {
      reject('guard', `${SLOT_DEFS[slotId].name}は中止済みのため定員を変更できません`);
    }
    const before = s.slots[slotId].capacity;
    const effects: string[] = [];
    const at = s.clock;
    s.slots[slotId].capacity = newCapacity;
    effects.push(`${SLOT_DEFS[slotId].name}: 定員${before}→${newCapacity}`);
    const st = slotStats(s, slotId);
    if (st.excess > 0) {
      effects.push(`超過${st.excess}名: 既存の確定と有効な取り置きは維持。空席ができるまで新規確定と追加の繰り上げを停止`);
    }
    if (newCapacity > before) {
      runPromotions(s, slotId, at, effects);
    }
    log(s, actorId, 'change-capacity', `${SLOT_DEFS[slotId].name}の定員を${before}→${newCapacity}に変更`, effects, at);
  });
}

// ---------- 会場変更のお知らせ ----------

export function saveVenueDraft(state: AppState, actorId: string, title: string, body: string): EngineResult {
  return run(state, (s) => {
    requireStaff(s, actorId);
    if (!title.trim() || !body.trim()) reject('guard', 'タイトルと本文を入力してください');
    s.venueDraft = { title: title.trim(), body: body.trim(), revision: s.venueDraft.revision + 1 };
    log(s, actorId, 'venue-draft', `会場変更のお知らせを下書き保存(版${s.venueDraft.revision})`, [], s.clock);
  });
}

/** 参加者に見える内容と通知対象を先に確認できる */
export function previewVenueNotice(state: AppState, actorId: string): EngineResult {
  return run(state, (s) => {
    requireStaff(s, actorId);
    const targets = venueNoticeTargets(s);
    if (targets.length === 0) reject('guard', '通知対象がいません');
    s.venueNoticePreview = {
      createdAt: s.clock,
      revision: s.venueDraft.revision,
      fingerprint: fingerprint(`rev=${s.venueDraft.revision};targets=${targets.join(',')}`),
      targetIds: targets,
    };
    log(s, actorId, 'venue-notice-preview', `会場変更のお知らせをプレビュー(対象${targets.length}名・版${s.venueDraft.revision})`, [], s.clock);
  });
}

export function venueNoticeTargets(s: AppState): string[] {
  return Array.from(new Set(s.applications.filter((a) => ACTIVE.includes(a.status)).map((a) => a.personId))).sort();
}

/** 同じ版の再公開は拒否(通知の二重化を防ぐ)。プレビュー後に申込状況が変わったら再プレビュー必須 */
export function publishVenueNotice(state: AppState, actorId: string, expectedFingerprint?: string): EngineResult {
  return run(state, (s) => {
    requireStaff(s, actorId);
    const pv = s.venueNoticePreview;
    if (!pv) reject('guard', '先にプレビューを作成してください');
    if (expectedFingerprint && pv.fingerprint !== expectedFingerprint) {
      reject('stale', 'この画面(パネル)を準備した後にプレビューが作り直されました。古い画面からの公開はできません');
    }
    if (s.venuePublication && pv.revision <= s.venuePublication.revision) {
      reject('guard', 'この版は既に公開済みです。同じ公開操作を繰り返しても通知は重複しません');
    }
    const targets = venueNoticeTargets(s);
    const fp = fingerprint(`rev=${s.venueDraft.revision};targets=${targets.join(',')}`);
    if (pv.revision !== s.venueDraft.revision || fp !== pv.fingerprint) {
      reject('stale', 'プレビュー後に申込状況が変わりました(対象が入れ替わりました)。再度プレビューを確認してください');
    }
    const effects: string[] = [];
    const at = s.clock;
    s.venuePublication = {
      revision: pv.revision,
      publishedAt: at,
      title: s.venueDraft.title,
      body: s.venueDraft.body,
      targetIds: targets,
    };
    for (const id of targets) {
      notify(s, id, 'venue-change', `【会場変更】${s.venueDraft.title} — ${s.venueDraft.body}`, at);
    }
    effects.push(`お知らせ版${pv.revision}を公開(対象${targets.length}名へ通知)`);
    log(s, actorId, 'venue-notice-publish', `会場変更のお知らせを公開(版${pv.revision})`, effects, at);
  });
}

// ---------- 現地→オンラインのみへの切り替え ----------

export function affectedByOnlineOnly(s: AppState) {
  const onsiteApps = s.applications.filter((a) => SLOT_DEFS[a.slotId].kind === 'onsite' && ACTIVE.includes(a.status));
  const confirmedIds = onsiteApps.filter((a) => a.status === 'confirmed').map((a) => a.personId);
  const waitingIds = onsiteApps.filter((a) => a.status === 'waiting').map((a) => a.personId);
  const holdIds = onsiteApps.filter((a) => a.status === 'hold' && a.holdKind === 'promotion').map((a) => a.personId);
  const invitationIds = onsiteApps.filter((a) => a.status === 'hold' && a.holdKind === 'invitation').map((a) => a.personId);
  const handsonIds = Array.from(new Set(s.handson.filter((a) => ACTIVE.includes(a.status)).map((a) => a.personId)));
  const lotteryEntryIds = s.lotteryEntries.map((e) => e.personId);
  const targetIds = Array.from(
    new Set([...confirmedIds, ...waitingIds, ...holdIds, ...invitationIds, ...handsonIds, ...lotteryEntryIds]),
  ).sort();
  return { confirmedIds, waitingIds, holdIds, invitationIds, handsonIds, lotteryEntryIds, targetIds };
}

export function previewOnlineOnly(state: AppState, actorId: string): EngineResult {
  return run(state, (s) => {
    requireStaff(s, actorId);
    if (s.onlineOnlyCommit) reject('guard', '既にオンラインのみへの切り替えは確定済みです');
    if (s.clock >= s.settings.receptionStart) {
      reject('guard', `受付開始(${fmtTime(s.settings.receptionStart)})後は現地→オンラインのみへ切り替えられません`);
    }
    const summary = affectedByOnlineOnly(s);
    if (summary.targetIds.length === 0) reject('guard', '影響を受ける現地関係の申込がありません');
    s.onlineOnlyPreview = {
      createdAt: s.clock,
      fingerprint: fingerprint(`online-only;${summary.targetIds.join(',')}`),
      summary,
    };
    log(s, actorId, 'online-only-preview', `現地→オンラインのみ切替の影響をプレビュー(対象${summary.targetIds.length}名)`, [
      `確定${summary.confirmedIds.length} / 待ち${summary.waitingIds.length} / 回答待ち${summary.holdIds.length} / 招待${summary.invitationIds.length} / ハンズオン${summary.handsonIds.length} / 抽選応募${summary.lotteryEntryIds.length}`,
    ], s.clock);
  });
}

/** 確定時点で最新状態を再確認。プレビュー後に対象が変わっていたら拒否(人数が同じでも入れ替わりは拒否) */
export function commitOnlineOnly(state: AppState, actorId: string, reason: string, expectedFingerprint?: string): EngineResult {
  return run(state, (s) => {
    requireStaff(s, actorId);
    if (s.onlineOnlyCommit) reject('guard', '既に確定済みです。同じ操作を繰り返しても通知は重複しません');
    if (s.clock >= s.settings.receptionStart) {
      reject('guard', `受付開始(${fmtTime(s.settings.receptionStart)})後は切り替えられません`);
    }
    if (!reason.trim()) reject('guard', '切り替えの理由を入力してください');
    const pv = s.onlineOnlyPreview;
    if (!pv) reject('guard', '先に影響プレビューを作成してください');
    if (expectedFingerprint && pv.fingerprint !== expectedFingerprint) {
      reject('stale', 'この画面(パネル)を準備した後にプレビューが作り直されました。古い画面からの確定はできません');
    }
    const summary = affectedByOnlineOnly(s);
    const fp = fingerprint(`online-only;${summary.targetIds.join(',')}`);
    if (fp !== pv.fingerprint) {
      reject('stale', `プレビュー後に影響対象が変わりました(プレビュー時${pv.summary.targetIds.length}名 → 現在${summary.targetIds.length}名、入れ替わり含む)。新しい対象を確認して再確定してください`);
    }
    const effects: string[] = [];
    const at = s.clock;
    const reasonText = `現地開催取りやめ(${reason.trim()})`;
    for (const a of [...s.applications]) {
      if (SLOT_DEFS[a.slotId].kind === 'onsite' && ACTIVE.includes(a.status)) {
        a.status = 'cancelled';
        a.cancelledAt = at;
        a.cancelReason = reasonText;
        a.holdToken = null;
        a.holdDeadline = null;
        a.holdKind = null;
        effects.push(`${SLOT_DEFS[a.slotId].name}: ${personName(s, a.personId)}の現地申込を終了`);
      }
    }
    for (const h of [...s.handson]) {
      if (ACTIVE.includes(h.status)) {
        h.status = 'cancelled';
        h.cancelledAt = at;
        h.cancelReason = reasonText;
        h.holdToken = null;
        h.holdDeadline = null;
        effects.push(`${SLOT_DEFS[h.slotId].name}: ${personName(s, h.personId)}のハンズオンを終了`);
      }
    }
    s.lotteryEntries = [];
    s.handsonCancelled['handson-x'] = true;
    s.handsonCancelled['handson-y'] = true;
    s.onlineOnlyCommit = { at, reason: reasonText, affectedIds: summary.targetIds };
    for (const id of summary.targetIds) {
      notify(
        s,
        id,
        'venue-change',
        `現地開催を取りやめ、オンラインのみで実施します(${reason.trim()})。募集締切前であれば、オンライン枠へ再度ご自身でお申し込みいただけます(自動で確定しません)。`,
        at,
      );
    }
    effects.push(`通知: 現地対象${summary.targetIds.length}名`);
    log(s, actorId, 'online-only-commit', `現地開催を取りやめ(理由: ${reason.trim()})`, effects, at);
  });
}

// ---------- 当日受付 ----------

export type BatchRowStatus = 'receivable' | 'received' | 'blocked' | 'unknown' | 'duplicate-in-input';

export interface BatchRow {
  line: number;
  input: string;
  status: BatchRowStatus;
  personId: string | null;
  name: string;
  message: string;
}

/** 受付可否の判定(単一受付・一括受付のプレビューと実行の両方で使う) */
export function checkInStatusOf(
  s: AppState,
  numberOrPerson: string,
): { status: BatchRowStatus; personId: string | null; name: string; message: string } {
  const p = s.people.find((x) => x.kind === 'participant' && x.appNumber === numberOrPerson.trim());
  if (!p) return { status: 'unknown', personId: null, name: '-', message: '存在しない申込番号です' };
  const rec = s.reception[p.id];
  if (rec?.absentAt != null) {
    return { status: 'blocked', personId: p.id, name: p.name, message: '欠席扱いのため受付できません(運営の「復活」操作が必要です)' };
  }
  if (activeCheckIn(s, p.id) != null) {
    return { status: 'received', personId: p.id, name: p.name, message: '受付済みです(二重受付でも人数は増えません)' };
  }
  if (s.clock < s.settings.receptionStart) {
    return { status: 'blocked', personId: p.id, name: p.name, message: `受付開始(${fmtTime(s.settings.receptionStart)})前です` };
  }
  const app = activeBodyApp(s, p.id);
  if (!app) {
    if (s.lotteryEntries.some((e) => e.personId === p.id)) {
      return { status: 'blocked', personId: p.id, name: p.name, message: '抽選応募中のため受付できません' };
    }
    return { status: 'blocked', personId: p.id, name: p.name, message: '有効な申込がありません' };
  }
  if (SLOT_DEFS[app.slotId].kind === 'online') {
    return { status: 'blocked', personId: p.id, name: p.name, message: 'オンライン参加のため現地受付の対象外です' };
  }
  if (app.status === 'confirmed') return { status: 'receivable', personId: p.id, name: p.name, message: '受付可能です' };
  if (app.status === 'hold') return { status: 'blocked', personId: p.id, name: p.name, message: '案内の回答待ちのため受付できません' };
  if (app.status === 'waiting') return { status: 'blocked', personId: p.id, name: p.name, message: '待ちの状態のため受付できません' };
  return { status: 'blocked', personId: p.id, name: p.name, message: 'キャンセル済みのため受付できません' };
}

export function parseBatchInput(raw: string): { line: number; text: string }[] {
  return raw
    .split(/\r?\n/)
    .map((t) => t.trim())
    .map((t, i) => ({ line: i + 1, text: t }))
    .filter((r) => r.text.length > 0);
}

/** 「受付可能・受付済み・対象外・不明・入力内で重複」に分類 */
export function classifyBatch(s: AppState, raw: string): BatchRow[] {
  const rows: BatchRow[] = [];
  const seen = new Set<string>();
  for (const { line, text } of parseBatchInput(raw)) {
    if (seen.has(text)) {
      rows.push({ line, input: text, status: 'duplicate-in-input', personId: null, name: '-', message: '同じ申込番号が入力内で重複しています' });
      continue;
    }
    seen.add(text);
    const st = checkInStatusOf(s, text);
    rows.push({ line, input: text, status: st.status, personId: st.personId, name: st.name, message: st.message });
  }
  return rows;
}

/** 一括受付。実行時にも最新状態で再判定し、受付可能な行だけを反映する */
export function batchCheckIn(state: AppState, actorId: string, raw: string): EngineResult & { rows?: BatchRow[] } {
  const res = run(state, (s) => {
    requireStaff(s, actorId);
    const fresh = classifyBatch(s, raw);
    if (fresh.every((r) => r.status !== 'receivable')) reject('guard', '受付可能な行がありません');
    const effects: string[] = [];
    const at = s.clock;
    for (const row of fresh) {
      if (row.status !== 'receivable') continue;
      const st = checkInStatusOf(s, row.input);
      if (st.status !== 'receivable') continue;
      const r = (s.reception[st.personId!] ??= { checkedInAt: null, revokedAt: null, revokedReason: null, absentAt: null, absentReason: null });
      r.checkedInAt = at;
      r.revokedAt = null;
      r.revokedReason = null;
      notify(s, st.personId!, 'info', '当日受付が完了しました。', at);
      effects.push(`受付: ${st.name}(申込番号${row.input})を受付済みへ`);
    }
    log(s, actorId, 'batch-check-in', `一括受付を実行(${parseBatchInput(raw).length}行)`, effects, at);
  });
  if (res.ok) {
    return { ...res, rows: classifyBatch(res.state, raw) };
  }
  return res;
}

export function checkInByAppNumber(state: AppState, actorId: string, appNumber: string): EngineResult {
  return run(state, (s) => {
    requireStaff(s, actorId);
    if (s.clock < s.settings.receptionStart) {
      reject('guard', `受付開始(${fmtTime(s.settings.receptionStart)})前のため受付できません`);
    }
    const st = checkInStatusOf(s, appNumber);
    if (st.status === 'received') reject('duplicate', '既に受付済みです(二重受付では人数は増えません)');
    if (st.status !== 'receivable') reject('guard', `受付できません: ${st.message}`);
    const r = (s.reception[st.personId!] ??= { checkedInAt: null, revokedAt: null, revokedReason: null, absentAt: null, absentReason: null });
    r.checkedInAt = s.clock;
    r.revokedAt = null;
    r.revokedReason = null;
    notify(s, st.personId!, 'info', '当日受付が完了しました。', s.clock);
    log(s, actorId, 'check-in', `${st.name}(申込番号${appNumber})をチェックイン`, ['受付状態: 未受付 → 受付済み'], s.clock);
  });
}

export function revokeCheckIn(state: AppState, actorId: string, personId: string, reason: string): EngineResult {
  return run(state, (s) => {
    requireStaff(s, actorId);
    if (activeCheckIn(s, personId) == null) reject('guard', '受付済みではないため取り消せません');
    if (!reason.trim()) reject('guard', '取り消しの理由を入力してください');
    const r = s.reception[personId];
    r.revokedAt = s.clock;
    r.revokedReason = reason.trim();
    notify(s, personId, 'info', `当日受付を取り消しました(理由: ${reason.trim()})。`, s.clock);
    log(s, actorId, 'revoke-check-in', `${personName(s, personId)}の受付を取り消し(理由: ${reason.trim()})`, ['受付状態: 受付済み → 未受付(取消)'], s.clock);
  });
}

/** 現地確定者全員の名簿CSV(画面の検索条件に影響されない) */
export function attendanceCsv(s: AppState): string {
  const rows: string[] = ['申込番号,名前,枠,受付状態'];
  const apps = s.applications
    .filter((a) => a.status === 'confirmed' && SLOT_DEFS[a.slotId].kind === 'onsite')
    .map((a) => ({ a, p: personById(s, a.personId)! }))
    .sort((x, y) => x.p.appNumber.localeCompare(y.p.appNumber));
  for (const { a, p } of apps) {
    let status = '未受付';
    if (activeCheckIn(s, p.id) != null) status = '受付済み';
    else if (isAbsent(s, p.id)) status = '欠席';
    else if (s.reception[p.id]?.revokedAt != null) status = '受付取消';
    rows.push(`${p.appNumber},${p.name},${SLOT_DEFS[a.slotId].name},${status}`);
  }
  return '\uFEFF' + rows.join('\r\n');
}

// ---------- 当日枠の開放(欠席扱い) ----------

export function absenceEligibility(s: AppState, personId: string): { ok: boolean; message: string } {
  if (s.clock < s.settings.daySlotReleaseTime) {
    return { ok: false, message: `当日枠の開放可能時刻(${fmtTime(s.settings.daySlotReleaseTime)})前です` };
  }
  const app = activeBodyApp(s, personId);
  if (!app || app.status !== 'confirmed') return { ok: false, message: '現地確定者ではありません' };
  if (app.slotId !== 'onsite-general') return { ok: false, message: '登壇者・スタッフ枠は欠席扱いの対象外です' };
  if (isAbsent(s, personId)) return { ok: false, message: '既に欠席扱いです' };
  if (activeCheckIn(s, personId) != null) return { ok: false, message: '受付済みのため欠席にできません' };
  return { ok: true, message: '欠席扱いにできます' };
}

export function markAbsent(state: AppState, actorId: string, personId: string, reason: string): EngineResult {
  return run(state, (s) => {
    requireStaff(s, actorId);
    if (!reason.trim()) reject('guard', '欠席扱いの理由を入力してください');
    const el = absenceEligibility(s, personId);
    if (!el.ok) reject('guard', el.message);
    const r = (s.reception[personId] ??= { checkedInAt: null, revokedAt: null, revokedReason: null, absentAt: null, absentReason: null });
    r.absentAt = s.clock;
    r.absentReason = reason.trim();
    notify(s, personId, 'cancelled', `当日ご連絡がつかないため欠席として扱いました(理由: ${reason.trim()})。`, s.clock);
    const info = daySlotInfo(s);
    log(s, actorId, 'mark-absent', `${personName(s, personId)}を欠席扱い(理由: ${reason.trim()})`, [
      '現地一般枠: 未受付の確定を欠席扱いへ(確定・取り置きは維持)',
      `当日受付枠: 空き${info.free}席(空いた${info.freed}席 − 当日入場${info.walkIns}名)`,
    ], s.clock);
  });
}

/** 欠席扱いの参加者を復活させる。当日受付枠に別の人が入った後は定員超過になるため不可 */
export function restoreFromAbsent(state: AppState, actorId: string, personId: string): EngineResult {
  return run(state, (s) => {
    requireStaff(s, actorId);
    const r = s.reception[personId];
    if (!r?.absentAt) reject('guard', '欠席扱いではないため復活できません');
    const app = activeBodyApp(s, personId);
    if (!app || app.status !== 'confirmed') reject('guard', '現地確定の申込がありません');
    const info = daySlotInfo(s);
    if (info.free <= 0) {
      reject('guard', `当日受付枠の空きがありません(空いた${info.freed}席に対し当日入場${info.walkIns}名)。定員を超えて復活させられません`);
    }
    r.absentAt = null;
    r.absentReason = null;
    notify(s, personId, 'info', '欠席扱いを取り消し、現地受付を再開しました。', s.clock);
    log(s, actorId, 'restore-absent', `${personName(s, personId)}の欠席扱いを復活`, [`当日受付枠: 空き${info.free}→${info.free - 1}席`], s.clock);
  });
}

/** 当日受付枠へのウォークイン確定+受付。募集時の待ち列は再開しない */
export function confirmWalkIn(state: AppState, actorId: string, personId: string): EngineResult {
  return run(state, (s) => {
    requireStaff(s, actorId);
    requirePerson(s, personId);
    if (personById(s, personId)!.kind !== 'participant') reject('guard', '参加者のみ登録できます');
    if (s.clock < s.settings.daySlotReleaseTime) {
      reject('guard', `当日枠の開放可能時刻(${fmtTime(s.settings.daySlotReleaseTime)})前です`);
    }
    if (hasActiveBodyApplication(s, personId)) {
      reject('guard', `${personName(s, personId)} は既に有効な申込を持っています(欠席扱いの方は「復活」を使ってください)`);
    }
    const info = daySlotInfo(s);
    if (info.free <= 0) reject('guard', '当日受付枠の空きがありません');
    const at = s.clock;
    const app: Application = {
      id: nextId(s, 'a'),
      personId,
      slotId: 'onsite-general',
      status: 'confirmed',
      waitOrder: null,
      appliedAt: at,
      confirmedAt: at,
      cancelledAt: null,
      cancelReason: null,
      holdToken: null,
      holdDeadline: null,
      holdKind: null,
      source: 'day-slot',
    };
    s.applications.push(app);
    (s.reception[personId] ??= { checkedInAt: null, revokedAt: null, revokedReason: null, absentAt: null, absentReason: null }).checkedInAt = at;
    notify(s, personId, 'confirmed', '当日受付枠で現地参加が確定し、受付も完了しました。', at);
    log(s, actorId, 'walk-in', `${personName(s, personId)}を当日受付枠で確定・受付`, [
      '現地一般枠: 当日受付枠から確定(募集時の待ち列は再開しない)',
      `当日受付枠: 空き${info.free}→${info.free - 1}席`,
    ], at);
  });
}

// ---------- デモ時刻の前進(発生時刻順でイベント処理) ----------

function idSeq(id: string): number {
  const m = id.match(/(\d+)$/);
  return m ? Number(m[1]) : 0;
}

/**
 * 時計を target まで進める。
 * 途中で期限切れや次の案内が発生する場合、実際の発生時刻順(同分は発行順)で処理する。
 */
export function advanceTime(state: AppState, target: number): EngineResult {
  return run(state, (s) => {
    if (target < s.clock) reject('guard', 'デモ時刻は戻せません');
    let guard = 0;
    while (guard++ < 200) {
      const due: { app: Application | HandsonApplication; at: number }[] = [];
      for (const a of s.applications) {
        if (a.status === 'hold' && a.holdDeadline != null && a.holdDeadline <= target) due.push({ app: a, at: a.holdDeadline });
      }
      for (const h of s.handson) {
        if (h.status === 'hold' && h.holdDeadline != null && h.holdDeadline <= target) due.push({ app: h, at: h.holdDeadline });
      }
      if (due.length === 0) break;
      due.sort((x, y) => x.at - y.at || idSeq(x.app.id) - idSeq(y.app.id));
      const ev = due[0];
      const effects: string[] = [];
      s.clock = ev.at;
      const app = ev.app;
      const kindLabel = app.holdKind === 'invitation' ? '招待' : '案内';
      const slotLabel = SLOT_DEFS[app.slotId].name;
      const token = app.holdToken;
      app.status = 'cancelled';
      app.cancelledAt = ev.at;
      app.cancelReason = `${kindLabel}の期限切れ`;
      app.holdToken = null;
      app.holdDeadline = null;
      app.holdKind = null;
      notify(s, app.personId, 'expired', `${slotLabel}の${kindLabel}が期限切れになりました(期限 ${fmtTime(ev.at)})。`, ev.at);
      const n = s.notifications.find((x) => x.token === token);
      if (n) n.readAt = n.readAt ?? ev.at;
      effects.push(`${slotLabel}: ${personName(s, app.personId)}の取り置きを期限切れで解放`);
      if (!slotIdCancelled(s, app.slotId)) {
        runPromotions(s, app.slotId, ev.at, effects);
      }
      log(s, 'system', 'expire', `${fmtTime(ev.at)}: ${personName(s, app.personId)}の${slotLabel}の${kindLabel}が期限切れ`, effects, ev.at);
    }
    s.clock = target;
  });
}

// ---------- 表示用ユーティリティ ----------

export interface OfferView {
  token: string;
  notifId: string;
  kindLabel: string;
  slotLabel: string;
  deadline: number | null;
  at: number;
  valid: boolean;
  invalidReason: string | null;
  message: string;
}

/** 通知に紐づく案内の有効性を現在状態で判定する(古い通知からの承諾防止) */
export function offerViewsOf(s: AppState, personId: string): OfferView[] {
  const out: OfferView[] = [];
  for (const n of s.notifications.filter((x) => x.personId === personId && x.token != null && x.answeredAt == null)) {
    const app = [...s.applications, ...s.handson].find((a) => a.holdToken === n.token && a.status === 'hold');
    let valid = false;
    let invalidReason: string | null = null;
    if (!app) {
      invalidReason = 'この案内は無効です(辞退済み・期限切れ、または新しい案内へ入れ替わり)';
    } else if (s.clock > app.holdDeadline!) {
      invalidReason = `期限(${fmtTime(app.holdDeadline!)})を過ぎました`;
    } else if (s.clock === app.holdDeadline!) {
      invalidReason = `期限(${fmtTime(app.holdDeadline!)})ちょうどは承諾できません`;
    } else {
      valid = true;
    }
    out.push({
      token: n.token!,
      notifId: n.id,
      kindLabel: app?.holdKind === 'invitation' ? '招待' : '案内',
      slotLabel: app
        ? SLOT_DEFS[app.slotId].name
        : n.type === 'invitation'
          ? SLOT_DEFS['onsite-speaker'].name
          : '案内元の枠(通知文を参照)',
      deadline: app?.holdDeadline ?? null,
      at: n.at,
      valid,
      invalidReason,
      message: n.message,
    });
  }
  return out.sort((a, b) => b.at - a.at);
}

export function currentCapabilities(s: AppState): string[] {
  const ph = phases(s);
  const caps: string[] = [];
  if (ph.beforeRecruitment) {
    caps.push('運営: 現地一般枠の方式(先着/抽選)を選択できます');
  }
  if (ph.recruiting) {
    caps.push('参加者: 申込・キャンセル・参加方法の変更・ハンズオン申込ができます');
    caps.push('運営: 抽選のプレビュー/公開、招待の発行、確保枠の移管、定員変更、お知らせ・開催変更ができます');
    if (ph.onsiteClosed) caps.push('※ 現地開催は取りやめ済み。オンライン枠のみ申込できます');
  } else if (ph.afterDeadline) {
    caps.push('募集締切済み: 新規申込・参加方法変更・新しい繰り上げ・未回答案内への承諾は終了しました(確定者は維持)');
  }
  if (ph.receptionOpen) {
    caps.push('運営: 当日受付(検索/一括/CSV出力)ができます');
  } else {
    caps.push(`当日受付は ${fmtTime(s.settings.receptionStart)} から`);
  }
  if (ph.dayReleasable) {
    caps.push('運営: 当日枠の開放(欠席扱い・当日受付枠への確定)ができます');
  } else {
    caps.push(`当日枠の開放は ${fmtTime(s.settings.daySlotReleaseTime)} から`);
  }
  return caps;
}

export function phaseLabel(s: AppState): string {  const ph = phases(s);
  if (ph.onsiteClosed && ph.receptionOpen) return '当日(オンラインのみで実施・受付中)';
  if (ph.onsiteClosed) return '現地取りやめ(オンラインのみ)・募集中';
  if (ph.beforeRecruitment) return `募集開始前(${fmtTime(s.settings.recruitmentStart)}開始)`;
  if (ph.recruiting) return '募集中';
  if (!ph.receptionOpen) return `募集締切済み・受付は${fmtTime(s.settings.receptionStart)}から`;
  if (!ph.dayReleasable) return '当日受付中';
  return '当日受付中(当日枠の開放可能)';
}

export function venueNoticePreviewOf(s: AppState): VenueNoticePreview | null {
  return s.venueNoticePreview;
}
