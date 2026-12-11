import { AppState, Actor, Entry, HistoryEntry, LotteryPreview, Notice, Offer, OpResult, PersonId, SlotId } from './types';
import { createInitialState, PEOPLE as PEOPLE_LIST, personById, personName, SLOT_LABELS, TIME } from './initial';

export const EVENT_SLOTS: SlotId[] = ['local', 'speaker', 'online', 'walkin'];
export const HANDSON_SLOTS: SlotId[] = ['handsonX', 'handsonY'];
const ACTIVE: Entry['status'][] = ['confirmed', 'waiting', 'offer', 'invited'];

const ok = (message: string, data?: unknown): OpResult => ({ ok: true, message, data });
const fail = (message: string): OpResult => ({ ok: false, message });

function hash(text: string): string {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(16).padStart(8, '0');
}

function commit(s: AppState, result: OpResult, summary?: string, persist = true): OpResult {
  if (result.ok && persist) {
    s.version += 1;
    s.versionLog.push({ version: s.version, summary: summary ?? result.message });
  }
  return result;
}

function addHistory(s: AppState, actor: Actor, action: string, detail: string, affected: string[], cause?: string): string {
  const id = `H-${s.ids.history++}`;
  const entry: HistoryEntry = { id, version: s.version + 1, at: s.now, actor, action, detail, affected, cause };
  s.history.unshift(entry);
  return id;
}

function notify(
  s: AppState,
  personId: PersonId,
  type: Notice['type'],
  title: string,
  body: string,
  extra: Partial<Notice> = {},
): string {
  const id = `N-${s.ids.notice++}`;
  s.notices.unshift({
    id, personId, type, title, body, createdAt: s.now, read: false, answered: false, ...extra,
  });
  return id;
}

export function getEntry(s: AppState, slotId: SlotId, personId: PersonId): Entry | undefined {
  return s.slots[slotId].entries.find((e) => e.personId === personId);
}

export function activeEventEntry(s: AppState, personId: PersonId): { slotId: SlotId; entry: Entry } | undefined {
  for (const slotId of EVENT_SLOTS) {
    const entry = getEntry(s, slotId, personId);
    if (entry && ACTIVE.includes(entry.status)) return { slotId, entry };
  }
  return undefined;
}

export function confirmed(s: AppState, slotId: SlotId): Entry[] {
  return s.slots[slotId].entries.filter((e) => e.status === 'confirmed');
}

function reserved(s: AppState, slotId: SlotId): Entry[] {
  return s.slots[slotId].entries.filter((e) => e.status === 'offer' || e.status === 'invited');
}

export function waiting(s: AppState, slotId: SlotId): Entry[] {
  return s.slots[slotId].entries
    .filter((e) => e.status === 'waiting')
    .sort((a, b) => (a.rank ?? 0) - (b.rank ?? 0));
}

export function overflow(s: AppState, slotId: SlotId): number {
  return Math.max(0, confirmed(s, slotId).length + reserved(s, slotId).length - s.slots[slotId].quota);
}

function nextRank(s: AppState, slotId: SlotId): number {
  return Math.max(0, ...s.slots[slotId].entries.map((e) => e.rank ?? 0)) + 1;
}

function removeEntry(s: AppState, slotId: SlotId, personId: PersonId): Entry | undefined {
  const slot = s.slots[slotId];
  const index = slot.entries.findIndex((e) => e.personId === personId);
  return index >= 0 ? slot.entries.splice(index, 1)[0] : undefined;
}

function cancelOfferFor(s: AppState, entry: Entry | undefined, status: Offer['status']): void {
  if (entry?.offerId) {
    const offer = s.offers.find((o) => o.id === entry.offerId);
    if (offer && offer.status === 'pending') offer.status = status;
  }
}

function releaseHandson(s: AppState, personId: PersonId, actor: Actor, cause?: string): string[] {
  const affected: string[] = [];
  for (const slotId of HANDSON_SLOTS) {
    const entry = getEntry(s, slotId, personId);
    if (!entry || !ACTIVE.includes(entry.status)) continue;
    cancelOfferFor(s, entry, 'cancelled');
    removeEntry(s, slotId, personId);
    affected.push(slotId);
    addHistory(s, actor, 'ハンズオン枠の解放', `${personName(personId)}の${SLOT_LABELS[slotId]}を解放`, [slotId], cause);
  }
  return affected;
}

function promote(s: AppState, slotId: SlotId, actor: Actor, cause?: string): string[] {
  const slot = s.slots[slotId];
  if (slot.closed || s.now >= TIME.applyClose) return [];
  if (slotId === 'local' && s.localCancelled) return [];
  const free = slot.quota - confirmed(s, slotId).length - reserved(s, slotId).length;
  const affected: string[] = [];
  for (const entry of waiting(s, slotId).slice(0, Math.max(0, free))) {
    const id = `O-${s.ids.offer++}`;
    const expiresAt = Math.min(s.now + 10, TIME.applyClose);
    s.offers.unshift({
      id, personId: entry.personId, slotId, expiresAt, status: 'pending', createdAt: s.now,
    });
    entry.status = 'offer';
    entry.offerId = id;
    entry.expiresAt = expiresAt;
    const noticeId = notify(
      s, entry.personId, 'offer', 'キャンセル待ちの案内',
      `${SLOT_LABELS[slotId]}に空席が出ました。${expiresAt} までに承諾してください。`,
      { offerId: id, slotId },
    );
    const historyId = addHistory(
      s, actor, '繰り上げ案内',
      `${personName(entry.personId)}へ${SLOT_LABELS[slotId]}の案内（${id}・期限 ${expiresAt}）`,
      [slotId, `通知:${noticeId}`], cause,
    );
    affected.push(historyId);
  }
  return affected;
}

function expireOffersAndInvites(s: AppState): void {
  for (const offer of s.offers.filter((o) => o.status === 'pending' && o.expiresAt <= s.now)) {
    offer.status = 'expired';
    const entry = getEntry(s, offer.slotId, offer.personId);
    if (entry?.offerId === offer.id) removeEntry(s, offer.slotId, offer.personId);
    notify(s, offer.personId, 'expired', '案内期限切れ', `${SLOT_LABELS[offer.slotId]}の案内期限が切れました。`, { slotId: offer.slotId, offerId: offer.id });
    const cause = addHistory(
      s, 'system', '案内期限切れ',
      `${personName(offer.personId)}の${SLOT_LABELS[offer.slotId]}の案内（${offer.id}）が期限切れ`,
      [offer.slotId], undefined,
    );
    promote(s, offer.slotId, 'system', cause);
  }
  for (const invite of s.invites.filter((i) => i.status === 'pending' && i.expiresAt <= s.now)) {
    invite.status = 'expired';
    const entry = getEntry(s, 'speaker', invite.personId);
    if (entry?.status === 'invited') removeEntry(s, 'speaker', invite.personId);
    notify(s, invite.personId, 'expired', '招待期限切れ', '登壇者・スタッフ枠の招待期限が切れました。');
    addHistory(s, 'system', '招待期限切れ', `${personName(invite.personId)}の招待が期限切れ`, ['speaker']);
  }
}

function closeApplications(s: AppState): void {
  if (s.now < TIME.applyClose) return;
  for (const slotId of EVENT_SLOTS.concat(HANDSON_SLOTS)) {
    for (const entry of s.slots[slotId].entries.filter((e) => e.status === 'waiting' || e.status === 'offer')) {
      cancelOfferFor(s, entry, 'expired');
      entry.status = 'ended';
      notify(s, entry.personId, 'info', '募集締切', `${SLOT_LABELS[slotId]}の待ち・案内は募集締切で終了しました。`, { slotId });
    }
  }
  for (const invite of s.invites.filter((i) => i.status === 'pending')) {
    invite.status = 'expired';
    const entry = getEntry(s, 'speaker', invite.personId);
    if (entry?.status === 'invited') removeEntry(s, 'speaker', invite.personId);
  }
  addHistory(s, 'system', '募集締切', '19:00 募集を締め切り、待ちと取り置きを終了。確定者は維持。', ['all']);
}

function checkBase(s: AppState, baseVersion?: number): OpResult | undefined {
  if (baseVersion === undefined || baseVersion === s.version) return undefined;
  const changes = s.versionLog
    .filter((v) => v.version > baseVersion)
    .map((v) => `v${v.version}: ${v.summary}`);
  return {
    ok: false,
    message: `画面を開いた後（v${baseVersion}）に状態が変わったため操作できません。`,
    conflict: { baseVersion, currentVersion: s.version, changes },
  };
}

export function apply(state: AppState, personId: PersonId, slotId: 'local' | 'online'): OpResult {
  const s = state;
  const person = personById(personId);
  if (!person || person.role !== 'participant') return fail('参加者を選択してください。');
  if (slotId === 'local' && s.localCancelled) return fail('現地開催が中止されたため申し込めません。');
  if (slotId === 'local' && s.onlineOnly) return fail('オンラインのみの開催です。');
  if (s.now >= TIME.applyClose) return fail('募集締切後は新規申込できません。');
  if (activeEventEntry(s, personId)) return fail(`${personName(personId)}は既に有効な申込を持っています。`);
  if (slotId === 'local' && s.mode === 'lottery') {
    if (s.lotteryPublished) return fail('抽選結果公開後は新規の抽選応募は受け付けません。');
    s.lotteryApplicants.push(personId);
    s.slots.local.entries.push({ personId, status: 'waiting', rank: nextRank(s, 'local'), source: 'lottery' });
    notify(s, personId, 'lottery', '抽選に応募しました', '現地一般枠の抽選に応募しました。結果公開をお待ちください。', { slotId });
    return commit(s, ok(`${personName(personId)}を抽選に応募させました。`), `${personId} 抽選応募`);
  }
  const slot = s.slots[slotId];
  const free = slot.quota - confirmed(s, slotId).length - reserved(s, slotId).length;
  if (free > 0) {
    slot.entries.push({ personId, status: 'confirmed', source: 'first' });
    notify(s, personId, 'confirm', '申込確定', `${SLOT_LABELS[slotId]}への申込が確定しました。`, { slotId });
    return commit(s, ok(`${personName(personId)}の${SLOT_LABELS[slotId]}を確定しました。`), `${personId} ${slotId} 確定`);
  }
  slot.entries.push({ personId, status: 'waiting', rank: nextRank(s, slotId), source: 'first' });
  notify(s, personId, 'info', 'キャンセル待ち登録', `${SLOT_LABELS[slotId]}は満席のため待ちに登録しました。`, { slotId });
  return commit(s, ok(`${personName(personId)}を${SLOT_LABELS[slotId]}の待ちに登録しました。`), `${personId} ${slotId} 待ち`);
}

export function cancel(state: AppState, personId: PersonId, slotId: SlotId, actor: Actor = personId): OpResult {
  const s = state;
  const entry = getEntry(s, slotId, personId);
  if (!entry || !ACTIVE.includes(entry.status)) return fail('取り消せる申込がありません。');
  if (entry.checkedIn) return fail('受付済みのため本人はキャンセルできません。運営にご連絡ください。');
  const cause = addHistory(s, actor, '申込のキャンセル', `${personName(personId)}が${SLOT_LABELS[slotId]}をキャンセル`, [slotId]);
  cancelOfferFor(s, entry, 'cancelled');
  removeEntry(s, slotId, personId);
  if (slotId === 'local') {
    releaseHandson(s, personId, actor, cause);
    promote(s, 'local', actor, cause);
  } else if (HANDSON_SLOTS.includes(slotId)) {
    promote(s, slotId, actor, cause);
  }
  return commit(s, ok(`${personName(personId)}の${SLOT_LABELS[slotId]}をキャンセルしました。`), `${personId} キャンセル → ${slotId} 解放`);
}

export function acceptOffer(state: AppState, personId: PersonId, offerId: string, baseVersion?: number): OpResult {
  const s = state;
  const conflict = checkBase(s, baseVersion);
  if (conflict) return conflict;
  const offer = s.offers.find((o) => o.id === offerId);
  const entry = getEntry(s, offer?.slotId ?? 'local', personId);
  if (!offer || offer.status !== 'pending' || !entry || entry.offerId !== offerId) {
    return fail('この案内は現在の最新の案内ではありません。最新の通知から承諾してください。');
  }
  if (s.now >= offer.expiresAt || s.now >= TIME.applyClose) return fail('案内の期限ちょうど、または期限後のため承諾できません。');
  offer.status = 'accepted';
  entry.status = 'confirmed';
  entry.offerId = undefined;
  const notice = s.notices.find((n) => n.offerId === offerId && n.type === 'offer');
  if (notice) notice.answered = true;
  if (offer.slotId === 'local') {
    for (const other of HANDSON_SLOTS) {
      const handson = getEntry(s, other, personId);
      if (handson && handson.status !== 'confirmed') {
        cancelOfferFor(s, handson, 'cancelled');
        removeEntry(s, other, personId);
        promote(s, other, personId);
      }
    }
  }
  if (HANDSON_SLOTS.includes(offer.slotId)) {
    for (const other of HANDSON_SLOTS) {
      if (other === offer.slotId) continue;
      const handson = getEntry(s, other, personId);
      if (handson && ACTIVE.includes(handson.status)) {
        cancelOfferFor(s, handson, 'cancelled');
        removeEntry(s, other, personId);
        promote(s, other, personId);
        notify(s, personId, 'cancel', '他方のハンズオンを解放', `${SLOT_LABELS[other]}の待ち・取り置きを解放しました。`, { slotId: other });
      }
    }
  }
  notify(s, personId, 'confirm', '承諾完了', `${SLOT_LABELS[offer.slotId]}への参加が確定しました。`);
  addHistory(s, personId, '案内を承諾', `${personName(personId)}が${SLOT_LABELS[offer.slotId]}の案内 ${offerId} を承諾`, [offer.slotId, `通知:${notice?.id ?? '-'}`]);
  return commit(s, ok('承諾して確定しました。'), `${personId} が ${offerId} を承諾`);
}

export function declineOffer(state: AppState, personId: PersonId, offerId: string): OpResult {
  const s = state;
  const offer = s.offers.find((o) => o.id === offerId);
  const entry = getEntry(s, offer?.slotId ?? 'local', personId);
  if (!offer || offer.status !== 'pending' || !entry || entry.offerId !== offerId) return fail('有効な案内がありません。');
  offer.status = 'declined';
  removeEntry(s, offer.slotId, personId);
  const notice = s.notices.find((n) => n.offerId === offerId && n.type === 'offer');
  if (notice) notice.answered = true;
  const cause = addHistory(s, personId, '案内を辞退', `${personName(personId)}が${SLOT_LABELS[offer.slotId]}の案内を辞退`, [offer.slotId]);
  promote(s, offer.slotId, personId, cause);
  return commit(s, ok('辞退しました。次の人に案内します。'), `${personId} が ${offerId} を辞退`);
}

export function createInvite(state: AppState, personId: PersonId, actor: Actor): OpResult {
  const s = state;
  const person = personById(personId);
  if (!person || person.role !== 'participant') return fail('参加者を選択してください。');
  if (activeEventEntry(s, personId)) return fail(`${personName(personId)}は既に有効な申込を持っています。`);
  if (confirmed(s, 'speaker').length + reserved(s, 'speaker').length >= s.slots.speaker.quota) return fail('確保枠に空きがありません。');
  if (s.now >= TIME.applyClose) return fail('募集締切後は招待できません。');
  const id = `I-${s.ids.invite++}`;
  const expiresAt = Math.min(s.now + 30, TIME.applyClose);
  s.invites.unshift({ id, personId, expiresAt, status: 'pending' });
  s.slots.speaker.entries.push({ personId, status: 'invited', rank: nextRank(s, 'speaker'), expiresAt });
  notify(s, personId, 'invite', '登壇者・スタッフ枠への招待', `${expiresAt} までに承諾してください。`, { slotId: 'speaker' });
  addHistory(s, actor, '招待を発行', `${personName(personId)}に確保枠の招待 ${id}（期限 ${expiresAt}）`, ['speaker']);
  return commit(s, ok('期限付きの招待を発行しました。'), `${personId} 招待 ${id}`);
}

export function acceptInvite(state: AppState, personId: PersonId, inviteId: string): OpResult {
  const s = state;
  const invite = s.invites.find((i) => i.id === inviteId && i.personId === personId);
  const entry = getEntry(s, 'speaker', personId);
  if (!invite || invite.status !== 'pending' || entry?.status !== 'invited') return fail('有効な招待がありません。');
  if (s.now >= invite.expiresAt || s.now >= TIME.applyClose) return fail('招待の期限ちょうど、または期限後のため承諾できません。');
  invite.status = 'accepted';
  entry.status = 'confirmed';
  notify(s, personId, 'confirm', '招待を承諾', '登壇者・スタッフ枠への参加が確定しました。', { slotId: 'speaker' });
  addHistory(s, personId, '招待を承諾', `${personName(personId)}が招待 ${inviteId} を承諾`, ['speaker']);
  return commit(s, ok('招待を承諾しました。'), `${personId} 招待承諾`);
}

export function declineInvite(state: AppState, personId: PersonId, inviteId: string): OpResult {
  const s = state;
  const invite = s.invites.find((i) => i.id === inviteId && i.personId === personId);
  if (!invite || invite.status !== 'pending') return fail('有効な招待がありません。');
  invite.status = 'declined';
  removeEntry(s, 'speaker', personId);
  addHistory(s, personId, '招待を辞退', `${personName(personId)}が招待 ${inviteId} を辞退`, ['speaker']);
  return commit(s, ok('招待を辞退しました。確保枠が空きました。'), `${personId} 招待辞退`);
}

export function transferReserved(state: AppState, actor: Actor): OpResult {
  const s = state;
  if (s.slots.speaker.quota <= 0) return fail('移せる確保枠がありません。');
  const used = confirmed(s, 'speaker').length + reserved(s, 'speaker').length;
  if (used > 0) return fail('確保枠が使用中のため一般枠へ移せません。');
  s.slots.speaker.quota -= 1;
  s.slots.local.quota += 1;
  const cause = addHistory(s, actor, '確保枠を一般枠へ移管', '登壇者・スタッフ枠 1席を現地一般枠へ移管', ['speaker', 'local']);
  promote(s, 'local', actor, cause);
  return commit(s, ok('未使用の確保枠を現地一般枠へ移し、待ちに案内しました。'), '確保枠→一般枠');
}

export function publishLottery(state: AppState, previewId: string, actor: Actor): OpResult {
  const s = state;
  if (s.mode !== 'lottery') return fail('先着方式では抽選を公開できません。');
  const preview = s.lotteryPreview;
  if (!preview || preview.id !== previewId) return fail('古い抽選プレビューです。最新のプレビューを作成してください。');
  const fingerprint = lotteryFingerprint(s);
  if (preview.fingerprint !== fingerprint) {
    return fail('応募者・定員・シードがプレビュー後変更されたため公開できません。最新のプレビューを確認してください。');
  }
  if (s.lotteryPublished) return ok('抽選は公開済みです。通知は重複していません。');
  s.lotteryPublished = true;
  for (const result of preview.results) {
    const entry = getEntry(s, 'local', result.personId);
    if (!entry) continue;
    if (result.outcome === 'winner') {
      entry.status = 'confirmed';
      entry.rank = undefined;
      entry.source = 'lottery';
      notify(s, result.personId, 'lottery', '抽選結果：当選', '現地一般枠に当選しました。', { slotId: 'local' });
    } else {
      entry.status = 'waiting';
      entry.rank = result.rank;
      entry.source = 'lottery';
      notify(s, result.personId, 'lottery', '抽選結果：落選（待ち）', `抽選順位 ${result.rank} でキャンセル待ちです。`, { slotId: 'local' });
    }
  }
  addHistory(s, actor, '抽選結果を公開', `シード ${s.seed} で ${preview.applicants.length}名・定員 ${preview.quota} の抽選を公開`, ['local']);
  return commit(s, ok('抽選結果を公開しました。'), '抽選結果公開');
}

export function lotteryFingerprint(s: AppState): string {
  return hash(JSON.stringify({ applicants: [...s.lotteryApplicants].sort(), quota: s.slots.local.quota, seed: s.seed }));
}

export function makeLotteryPreview(state: AppState): OpResult {
  const s = state;
  if (s.mode !== 'lottery') return fail('先着方式です。抽選に切り替えてください。');
  const applicants = [...s.lotteryApplicants];
  const quota = s.slots.local.quota;
  const openSeats = Math.max(0, quota - confirmed(s, 'local').length);
  const fingerprint = lotteryFingerprint(s);
  const results = applicants
    .map((personId) => ({ personId, score: hash(`${s.seed}:${personId}`) }))
    .sort((a, b) => (a.score === b.score ? a.personId.localeCompare(b.personId) : a.score.localeCompare(b.score)))
    .map((r, i) => ({ ...r, rank: i + 1, outcome: (i < openSeats ? 'winner' : 'waiting') as 'winner' | 'waiting' }));
  const preview: LotteryPreview = {
    id: `LOT-${fingerprint}`, fingerprint, applicants, quota, seed: s.seed, results, createdAt: s.now,
  };
  s.lotteryPreview = preview;
  return commit(s, ok('抽選プレビューを作成しました。'), '抽選プレビュー作成');
}

export function setMode(state: AppState, mode: 'first' | 'lottery'): OpResult {
  const s = state;
  if (s.lotteryApplicants.length > 0 || s.history.some((h) => h.action.startsWith('申込') || h.action === '抽選応募')) {
    return fail('応募開始後は募集方式を変更できません。');
  }
  if (s.mode === mode) return ok('同じ募集方式です。');
  s.mode = mode;
  addHistory(s, 'staff1', '募集方式の変更', `現地一般枠を${mode === 'lottery' ? '抽選' : '先着'}に変更`, ['local']);
  return commit(s, ok(`募集方式を${mode === 'lottery' ? '抽選' : '先着'}に変更しました。`), '募集方式変更');
}

export function setSeed(state: AppState, seed: string): OpResult {
  const s = state;
  if (!seed.trim()) return fail('シードを入力してください。');
  s.seed = seed;
  s.lotteryPreview = null;
  addHistory(s, 'staff1', '抽選シードの変更', `シードを ${seed} に変更（古いプレビューは無効）`, ['local']);
  return commit(s, ok('シードを変更しました。古いプレビューは公開できません。'), 'シード変更');
}

export function changeQuota(state: AppState, slotId: SlotId, quota: number, actor: Actor): OpResult {
  const s = state;
  if (!Number.isInteger(quota) || quota < 0 || quota > 20) return fail('定員は0〜20で指定してください。');
  const before = s.slots[slotId].quota;
  s.slots[slotId].quota = quota;
  addHistory(s, actor, '定員変更', `${SLOT_LABELS[slotId]}の定員を ${before} → ${quota} に変更`, [slotId]);
  if (quota > before) promote(s, slotId, actor);
  return commit(s, ok(`${SLOT_LABELS[slotId]}の定員を ${quota} に変更しました。${overflow(s, slotId) ? `超過 ${overflow(s, slotId)} 名。` : ''}`), '定員変更');
}

export function switchMethod(state: AppState, personId: PersonId, target: 'local' | 'online'): OpResult {
  const s = state;
  const current = activeEventEntry(s, personId);
  if (!current) return fail('切り替える申込がありません。');
  if (current.entry.status !== 'confirmed') return fail('確定者だけが参加方法を変更できます。');
  if (s.now >= TIME.applyClose) return fail('募集締切後は参加方法を変更できません。');
  if (current.slotId === target) return fail('すでに同じ枠です。');
  if (target === 'local' && (s.localCancelled || s.onlineOnly)) return fail('現地開催が中止されたため切り替えられません。');
  if (target === 'local' && s.mode === 'lottery' && !s.lotteryPublished) return fail('抽選枠への切り替えは結果公開後のみです。');
  const slot = s.slots[target];
  const blocked = slot.entries.some((e) => e.status === 'waiting' || e.status === 'offer');
  const full = confirmed(s, target).length + reserved(s, target).length >= slot.quota;
  if (blocked || full || slot.closed) {
    return ok(`${SLOT_LABELS[target]}を確保できなかったため、元の${SLOT_LABELS[current.slotId]}を維持しました。`);
  }
  removeEntry(s, current.slotId, personId);
  slot.entries.push({ personId, status: 'confirmed', source: 'first' });
  if (current.slotId === 'local') releaseHandson(s, personId, personId);
  addHistory(s, personId, '参加方法の変更', `${personName(personId)}が${SLOT_LABELS[current.slotId]}から${SLOT_LABELS[target]}へ変更`, [current.slotId, target]);
  promote(s, current.slotId, personId);
  return commit(s, ok(`${personName(personId)}を${SLOT_LABELS[target]}へ変更しました。`), '参加方法変更');
}

export function applyHandson(state: AppState, personId: PersonId, slotId: 'handsonX' | 'handsonY'): OpResult {
  const s = state;
  if (s.slots[slotId].closed || s.onlineOnly) return fail('このハンズオンは受け付けていません。');
  if (getEntry(s, 'local', personId)?.status !== 'confirmed') return fail('現地確定者だけがハンズオンに申し込めます。');
  if (getEntry(s, slotId, personId)) return fail('すでに申し込んでいます。');
  if (getEntry(s, slotId, personId)?.status === 'confirmed') return fail('すでにこのハンズオンが確定済みです。');
  const free = s.slots[slotId].quota - confirmed(s, slotId).length - reserved(s, slotId).length;
  if (free > 0) {
    s.slots[slotId].entries.push({ personId, status: 'confirmed', source: 'first' });
    notify(s, personId, 'confirm', 'ハンズオン確定', `${SLOT_LABELS[slotId]}が確定しました。`);
  } else {
    s.slots[slotId].entries.push({ personId, status: 'waiting', rank: nextRank(s, slotId), source: 'first' });
    notify(s, personId, 'info', 'ハンズオン待ち', `${SLOT_LABELS[slotId]}は満席のため待ちです。`, { slotId });
  }
  addHistory(s, personId, 'ハンズオン申込', `${personName(personId)}が${SLOT_LABELS[slotId]}へ申込`, [slotId]);
  return commit(s, ok(`${SLOT_LABELS[slotId]}に申し込みました。`), 'ハンズオン申込');
}

export function cancelHandsonSlot(state: AppState, slotId: 'handsonX' | 'handsonY', actor: Actor): OpResult {
  const s = state;
  s.slots[slotId].closed = true;
  for (const entry of s.slots[slotId].entries.filter((e) => ACTIVE.includes(e.status))) {
    cancelOfferFor(s, entry, 'cancelled');
    entry.status = 'ended';
    notify(s, entry.personId, 'cancel', 'ハンズオン中止', `${SLOT_LABELS[slotId]}は運営により中止されました。イベント本体の申込は維持されます。`, { slotId });
  }
  addHistory(s, actor, 'ハンズオン中止', `${SLOT_LABELS[slotId]}を中止し、確定・待ち・回答待ちへ通知`, [slotId]);
  return commit(s, ok(`${SLOT_LABELS[slotId]}を中止しました。`), 'ハンズオン中止');
}

function resolvePerson(s: AppState, query: string, applicationNo?: string): { ids: PersonId[]; reason?: string } {
  const q = query.trim();
  if (applicationNo) {
    const person = PEOPLE_LIST.find((p) => p.applicationNo === applicationNo.trim());
    return person ? { ids: [person.id] } : { ids: [], reason: '申込番号に一致する人はいません。' };
  }
  if (!q) return { ids: [], reason: '申込番号または名前を入力してください。' };
  const byNo = PEOPLE_LIST.filter((p) => p.applicationNo === q);
  if (byNo.length) return { ids: [byNo[0].id] };
  const byName = PEOPLE_LIST.filter((p) => p.name.replace(/\s/g, '') === q.replace(/\s/g, ''));
  if (byName.length === 1) return { ids: [byName[0].id] };
  if (byName.length > 1) return { ids: byName.map((p) => p.id), reason: '同名のため申込番号で選択してください。' };
  return { ids: [], reason: '該当する人はいません。' };
}

export type CheckinRow = { line: string; personId?: PersonId; category: '受付可能' | '受付済み' | '対象外' | '不明' | '入力内で重複'; reason: string };

export function evaluateCheckin(state: AppState, line: string, seen: Set<string>): CheckinRow {
  const raw = line.trim();
  if (!raw) return { line, category: '対象外', reason: '空行' };
  const resolved = resolvePerson(state, raw);
  const id = resolved.ids[0];
  if (resolved.ids.length > 1) return { line, category: '不明', reason: resolved.reason ?? '複数該当' };
  if (!id) return { line, personId: id, category: '不明', reason: resolved.reason ?? '該当なし' };
  if (seen.has(id)) return { line, personId: id, category: '入力内で重複', reason: '同じ人が複数行にあります' };
  seen.add(id);
  const entry = getEntry(state, 'local', id);
  if (!entry || entry.status !== 'confirmed') {
    const where = activeEventEntry(state, id);
    return { line, personId: id, category: '対象外', reason: where ? `${SLOT_LABELS[where.slotId]}の${statusLabel(where.entry.status)}のため受付不可` : '現地確定者ではありません' };
  }
  if (entry.checkedIn) return { line, personId: id, category: '受付済み', reason: 'すでに受付済み（人数は増えません）' };
  return { line, personId: id, category: '受付可能', reason: '受付可能' };
}

function statusLabel(status: Entry['status']): string {
  return ({ confirmed: '確定', waiting: '待ち', offer: '回答待ち', invited: '招待中', absent: '欠席', cancelled: '取消', ended: '終了' } as Record<string, string>)[status] ?? status;
}

export function bulkPreview(state: AppState, text: string): CheckinRow[] {
  const seen = new Set<string>();
  return text.split(/\r?\n/).map((line) => evaluateCheckin(state, line, seen));
}

export function bulkCheckin(state: AppState, text: string, actor: Actor): OpResult {
  const s = state;
  if (s.now < TIME.checkinOpen) return fail('受付開始前です。');
  const seen = new Set<string>();
  const results: CheckinRow[] = [];
  for (const line of text.split(/\r?\n/)) {
    const row = evaluateCheckin(s, line, seen);
    results.push(row);
    if (row.category === '受付可能' && row.personId) doCheckin(s, row.personId, actor);
  }
  addHistory(s, actor, '一括受付', `受付可能 ${results.filter((r) => r.category === '受付可能').length} 件を処理（実行時に再判定）`, ['local']);
  return commit(s, ok('一括受付を実行しました。', results), `一括受付 ${results.length} 行`);
}

function doCheckin(s: AppState, personId: PersonId, actor: Actor): void {
  const entry = getEntry(s, 'local', personId);
  if (!entry || entry.status !== 'confirmed' || entry.checkedIn) return;
  entry.checkedIn = true;
  entry.checkedInAt = s.now;
  entry.checkedInBy = actor;
  notify(s, personId, 'info', '受付完了', '現地受付が完了しました。', { slotId: 'local' });
  addHistory(s, actor, '受付', `${personName(personId)}を受付（${personById(personId)?.applicationNo ?? '-'}）`, ['local']);
}

export function checkin(state: AppState, query: string, actor: Actor, applicationNo?: string): OpResult {
  const s = state;
  if (s.now < TIME.checkinOpen) return fail('受付開始（19:10）前です。');
  const resolved = resolvePerson(s, query, applicationNo);
  if (resolved.ids.length > 1) return fail(resolved.reason ?? '複数該当');
  const id = resolved.ids[0];
  if (!id) return fail(resolved.reason ?? '該当なし');
  const entry = getEntry(s, 'local', id);
  if (!entry || entry.status !== 'confirmed') {
    const where = activeEventEntry(s, id);
    return fail(where ? `${SLOT_LABELS[where.slotId]}の${statusLabel(where.entry.status)}のため受付できません。` : '現地確定者ではありません。');
  }
  if (entry.checkedIn) return ok('すでに受付済みです。人数は増えていません。');
  doCheckin(s, id, actor);
  return commit(s, ok(`${personName(id)}を受付しました。`), `${id} 受付`);
}

export function undoCheckin(state: AppState, personId: PersonId, actor: Actor, reason: string): OpResult {
  const s = state;
  const entry = getEntry(s, 'local', personId);
  if (!entry?.checkedIn) return fail('受付済みではありません。');
  if (!reason.trim()) return fail('取消理由を入力してください。');
  entry.checkedIn = false;
  entry.checkedInAt = undefined;
  entry.checkedInBy = undefined;
  addHistory(s, actor, '受付の取消', `${personName(personId)}の受付を取消（理由: ${reason}）`, ['local']);
  return commit(s, ok('受付を取り消しました。'), `${personId} 受付取消`);
}

export function markAbsent(state: AppState, personId: PersonId, actor: Actor, reason: string, baseVersion?: number): OpResult {
  const s = state;
  const conflict = checkBase(s, baseVersion);
  if (conflict) return conflict;
  if (s.now < TIME.walkinOpen) return fail('当日枠の開放可能時刻（19:30）前です。');
  const entry = getEntry(s, 'local', personId);
  if (!entry || entry.status !== 'confirmed') return fail('現地確定者ではありません。');
  if (entry.checkedIn) return fail('受付済みのため欠席扱いにできません。');
  if (!reason.trim()) return fail('理由を入力してください。');
  const cause = addHistory(s, actor, '欠席扱い', `${personName(personId)}を欠席扱い（理由: ${reason}）→ 現地枠を当日受付枠へ移動`, ['local', 'walkin']);
  entry.status = 'absent';
  entry.reason = reason;
  s.slots.local.quota = Math.max(0, s.slots.local.quota - 1);
  s.slots.walkin.quota += 1;
  releaseHandson(s, personId, actor, cause);
  notify(s, personId, 'absent', '欠席扱い', `運営により欠席扱いになりました（${reason}）。`, { slotId: 'local' });
  return commit(s, ok('欠席扱いにし、空席を当日受付枠へ移しました。'), `${personId} 欠席 → walkin 空席`);
}

export function addWalkin(state: AppState, personId: PersonId, actor: Actor): OpResult {
  const s = state;
  if (s.now < TIME.walkinOpen) return fail('当日枠の開放可能時刻（19:30）前です。');
  if (s.slots.walkin.quota <= 0) return fail('当日受付枠に空席がありません。');
  if (activeEventEntry(s, personId)) return fail(`${personName(personId)}は有効な申込を持っています。`);
  s.slots.walkin.entries.push({ personId, status: 'confirmed', source: 'walkin' });
  s.slots.walkin.quota -= 1;
  doWalkinCheckin(s, personId, actor);
  addHistory(s, actor, '当日受付枠で確定・受付', `${personName(personId)}を当日受付枠で確定し受付`, ['walkin']);
  return commit(s, ok('当日受付枠で確定・受付しました。募集時の待ち列は再開しません。'), `${personId} walkin 確定`);
}

function doWalkinCheckin(s: AppState, personId: PersonId, actor: Actor): void {
  const entry = getEntry(s, 'walkin', personId);
  if (entry) {
    entry.checkedIn = true;
    entry.checkedInAt = s.now;
    entry.checkedInBy = actor;
  }
  notify(s, personId, 'confirm', '当日受付', '当日受付枠で参加が確定し、受付が完了しました。', { slotId: 'walkin' });
}

export function computeVenueTargets(s: AppState): PersonId[] {
  const ids = new Set<PersonId>();
  for (const slotId of EVENT_SLOTS.concat(HANDSON_SLOTS)) {
    for (const entry of s.slots[slotId].entries) {
      if (ACTIVE.includes(entry.status)) ids.add(entry.personId);
    }
  }
  for (const invite of s.invites.filter((i) => i.status === 'pending')) ids.add(invite.personId);
  return [...ids].sort();
}

export function venueFingerprint(s: AppState, content: string, targets: PersonId[]): string {
  return hash(JSON.stringify({ content, targets: [...targets].sort() }));
}

export function makeVenueDraft(state: AppState, content: string): OpResult {
  const s = state;
  if (!content.trim()) return fail('お知らせ内容を入力してください。');
  const targets = computeVenueTargets(s);
  const id = `VN-${s.ids.venue++}`;
  s.venueDraft = { id, content, targets, fingerprint: venueFingerprint(s, content, targets), createdAt: s.now };
  return commit(s, ok('プレビューを作成しました。公開前に最新の対象を再確認します。'), '会場変更プレビュー');
}

export function publishVenue(state: AppState, draftId: string, baseVersion?: number): OpResult {
  const s = state;
  const conflict = checkBase(s, baseVersion);
  if (conflict) return conflict;
  const draft = s.venueDraft;
  if (!draft || draft.id !== draftId) return fail('古い下書きです。最新のプレビューを作成してください。');
  const current = computeVenueTargets(s);
  if (draft.fingerprint !== venueFingerprint(s, draft.content, current)) {
    const added = current.filter((id) => !draft.targets.includes(id));
    const removed = draft.targets.filter((id) => !current.includes(id));
    return fail(`プレビュー後に対象が変わりました（追加: ${added.map(personName).join('、') || 'なし'} / 除外: ${removed.map(personName).join('、') || 'なし'}）。再プレビューしてください。`);
  }
  if (s.venuePublished.some((v) => v.id === draft.id)) return ok('このお知らせは公開済みです。通知は重複していません。');
  s.venuePublished.unshift({ id: draft.id, content: draft.content, publishedAt: s.now, by: 'staff1' });
  for (const id of current) {
    if (!s.notices.some((n) => n.type === 'venue' && n.title === draft.id)) {
      notify(s, id, 'venue', draft.id, draft.content, { slotId: 'local' });
    }
  }
  addHistory(s, 'staff1', '会場変更を公開', `お知らせ ${draft.id} を ${current.length} 名へ公開`, ['all']);
  return commit(s, ok('会場変更を公開し、通知しました。'), '会場変更公開');
}

export function switchOnlineOnly(state: AppState, draftId: string, baseVersion?: number): OpResult {
  const s = state;
  const conflict = checkBase(s, baseVersion);
  if (conflict) return conflict;
  if (s.now >= TIME.checkinOpen) return fail('受付開始後は現地開催を取りやめられません。');
  const draft = s.venueDraft;
  if (!draft || draft.id !== draftId) return fail('古い下書きです。最新のプレビューを作成してください。');
  const current = computeVenueTargets(s);
  if (draft.fingerprint !== venueFingerprint(s, draft.content, current)) {
    const added = current.filter((id) => !draft.targets.includes(id));
    const removed = draft.targets.filter((id) => !current.includes(id));
    return fail(`プレビュー後に対象が変わりました（追加: ${added.map(personName).join('、') || 'なし'} / 除外: ${removed.map(personName).join('、') || 'なし'}）。再確認してください。`);
  }
  if (s.onlineOnly) return ok('すでにオンラインのみの開催です。');
  const cause = addHistory(s, 'staff1', '現地開催の中止', `会場変更 ${draft.id} により現地開催を中止（${current.length} 名へ通知）`, ['local', 'handsonX', 'handsonY', 'speaker', 'online']);
  for (const slotId of ['local', ...HANDSON_SLOTS] as SlotId[]) {
    s.slots[slotId].closed = true;
    for (const entry of s.slots[slotId].entries.filter((e) => ACTIVE.includes(e.status))) {
      cancelOfferFor(s, entry, 'cancelled');
      entry.status = 'ended';
      entry.reason = draft.content;
      notify(s, entry.personId, 'cancel', '現地開催の中止', `${draft.content} 現地の申込・ハンズオン・案内を終了しました。${s.now < TIME.applyClose ? '募集締切前ならご自身でオンラインへ申し込めます。' : ''}`, { slotId });
    }
  }
  for (const invite of s.invites.filter((i) => i.status === 'pending')) {
    invite.status = 'cancelled';
    const entry = getEntry(s, 'speaker', invite.personId);
    if (entry?.status === 'invited') removeEntry(s, 'speaker', invite.personId);
  }
  s.slots.speaker.closed = true;
  s.onlineOnly = true;
  s.localCancelled = true;
  addHistory(s, 'staff1', '現地申込の終了', '対象の現地申込・ハンズオン・案内を終了。オンライン確定者と待ち順は維持。', ['local', 'online'], cause);
  if (!s.venuePublished.some((v) => v.id === draft.id)) {
    s.venuePublished.unshift({ id: draft.id, content: draft.content, publishedAt: s.now, by: 'staff1' });
  }
  return commit(s, ok('現地開催を取りやめ、オンラインのみに切り替えました。'), '現地中止→オンラインのみ');
}

export function advanceTime(state: AppState, minutes: number): OpResult {
  const s = state;
  const target = s.now + minutes;
  let guard = 0;
  while (guard++ < 200) {
    const candidates: number[] = [TIME.applyClose, TIME.checkinOpen, TIME.walkinOpen];
    for (const o of s.offers.filter((x) => x.status === 'pending')) candidates.push(o.expiresAt);
    for (const i of s.invites.filter((x) => x.status === 'pending')) candidates.push(i.expiresAt);
    const next = candidates.filter((t) => t > s.now && t <= target).sort((a, b) => a - b)[0];
    if (next === undefined) break;
    s.now = next;
    expireOffersAndInvites(s);
    if (next === TIME.applyClose) closeApplications(s);
    if (next === TIME.checkinOpen) addHistory(s, 'system', '受付開始', '19:10 受付を開始', ['local']);
    if (next === TIME.walkinOpen) addHistory(s, 'system', '当日枠の開放', '19:30 欠席扱いと当日受付枠が可能になりました', ['local', 'walkin']);
  }
  s.now = target;
  return commit(s, ok(`${minutes} 分進めました。`), `デモ時刻 +${minutes} 分`);
}

export function readNotice(state: AppState, noticeId: string, personId: PersonId): OpResult {
  const s = state;
  const notice = s.notices.find((n) => n.id === noticeId && n.personId === personId);
  if (!notice) return fail('通知がありません。');
  notice.read = true;
  return commit(s, ok('通知を既読にしました。'), '通知既読');
}

export function answerNotice(state: AppState, noticeId: string, personId: PersonId): OpResult {
  const s = state;
  const notice = s.notices.find((n) => n.id === noticeId && n.personId === personId);
  if (!notice) return fail('通知がありません。');
  notice.answered = true;
  notice.read = true;
  return commit(s, ok('回答済みにしました。'), '通知回答済み');
}

export function resetState(): AppState {
  return createInitialState();
}
