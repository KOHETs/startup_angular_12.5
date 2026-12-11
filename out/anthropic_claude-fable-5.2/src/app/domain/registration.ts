import {
  Ctx,
  canConfirmDirectly,
  confirmEntry,
  createEntry,
  effect,
  endEntry,
  lotteryPending,
  ok,
  registrationBlock,
  reject,
} from './core';
import { OFFER_STATUS_LABEL, SLOT_LABEL, hhmm, statusLabel } from './labels';
import {
  AppState,
  Entry,
  HandsonSlotId,
  ParticipantCommand,
  Result,
  activeHandsonEntries,
  activeMainEntry,
  findEntry,
  findOffer,
  isOnsiteMain,
  waitingQueue,
} from './model';
import { seatUsage } from './seats';

type Cmd<T extends ParticipantCommand['type']> = Extract<ParticipantCommand, { type: T }>;

// Each `...Block` returns the reason an action is unavailable (or null). The screen
// uses the same function to explain a disabled button that the handler uses to reject,
// so "what can I do now" can't drift from what the engine accepts.

export function applyMainBlock(
  s: AppState,
  personId: string,
  slot: 'general' | 'online',
): string | null {
  const reg = registrationBlock(s);
  if (reg) return reg;
  if (slot === 'general' && s.onlineOnly) return '現地開催は取りやめになりました(オンラインのみ)';
  const cur = activeMainEntry(s, personId);
  if (cur) {
    return `すでに有効な申込があります(${cur.id} ${SLOT_LABEL[cur.slot]}・${statusLabel(cur)})`;
  }
  return null;
}

export function applyMain(ctx: Ctx, cmd: Cmd<'applyMain'>, personId: string): Result {
  const s = ctx.s;
  const block = applyMainBlock(s, personId, cmd.slot);
  if (block) reject('not-allowed', block);

  if (cmd.slot === 'general' && lotteryPending(s)) {
    const e = createEntry(ctx, personId, 'general', 'applied');
    effect(ctx, `現地一般枠: 抽選応募を受付(${e.id})`, 'general', personId);
    return ok(`抽選に応募しました(${e.id})。結果の公開をお待ちください。`);
  }
  return place(ctx, personId, cmd.slot);
}

/** First-come placement: a seat if one is free and nobody waits, otherwise the tail. */
function place(ctx: Ctx, personId: string, slot: 'general' | 'online' | HandsonSlotId): Result {
  const s = ctx.s;
  if (canConfirmDirectly(s, slot)) {
    const e = createEntry(ctx, personId, slot, 'waiting');
    confirmEntry(ctx, e);
    return ok(`${SLOT_LABEL[slot]}が確定しました(${e.id})。`);
  }
  const e = createEntry(ctx, personId, slot, 'waiting');
  const pos = waitingQueue(s, slot).findIndex((w) => w.id === e.id) + 1;
  effect(ctx, `${SLOT_LABEL[slot]}: 待ち${pos}番目に登録(${e.id})`, slot, personId);
  return ok(`${SLOT_LABEL[slot]}は満席のため、待ち${pos}番目に登録しました(${e.id})。`);
}

export function applyHandsonBlock(
  s: AppState,
  personId: string,
  slot: HandsonSlotId,
): string | null {
  if (s.slots[slot].cancelled) return `${SLOT_LABEL[slot]}は中止されました`;
  if (s.onlineOnly) return '現地開催は取りやめになりました';
  const reg = registrationBlock(s);
  if (reg) return reg;
  const main = activeMainEntry(s, personId);
  if (!main || !isOnsiteMain(main.slot) || main.status !== 'confirmed') {
    return '現地参加が確定している人だけ申し込めます';
  }
  const mine = activeHandsonEntries(s, personId);
  if (mine.some((e) => e.slot === slot)) return 'すでに申込済みです';
  const other = mine.find((e) => e.slot !== slot && e.status === 'confirmed');
  if (other) return `${SLOT_LABEL[other.slot]}が確定済みです(確定できるのは片方のみ)`;
  return null;
}

export function applyHandson(ctx: Ctx, cmd: Cmd<'applyHandson'>, personId: string): Result {
  const block = applyHandsonBlock(ctx.s, personId, cmd.slot);
  if (block) reject('not-allowed', block);
  return place(ctx, personId, cmd.slot);
}

export function cancelBlock(e: Entry): string | null {
  if (e.status === 'ended') return `この申込はすでに終了しています(${statusLabel(e)})`;
  if (e.status === 'noShow')
    return '欠席扱いのため本人からは操作できません。運営に申し出てください';
  if (e.checkedInAt) return '受付済みのため本人からはキャンセルできません。運営に申し出てください';
  return null;
}

export function cancelEntry(ctx: Ctx, cmd: Cmd<'cancelEntry'>, personId: string): Result {
  const e = findEntry(ctx.s, cmd.entryId);
  if (!e || e.personId !== personId)
    reject('unknown-entry', `申込 ${cmd.entryId} が見つかりません`);
  const block = cancelBlock(e);
  if (block) reject('not-allowed', block, [`${e.id} の現在の状態: ${statusLabel(e)}`]);
  // Cancelling while holding an offer is a decline of that offer.
  endEntry(ctx, e, e.status === 'offered' ? 'declined' : 'cancelled', 'declined');
  return ok(`${SLOT_LABEL[e.slot]}の申込 ${e.id} をキャンセルしました。`);
}

export function respondOffer(ctx: Ctx, cmd: Cmd<'respondOffer'>, personId: string): Result {
  const s = ctx.s;
  const offer = findOffer(s, cmd.offerId);
  if (!offer || offer.personId !== personId) {
    reject('unknown-offer', `案内 ${cmd.offerId} が見つかりません`);
  }
  const label = SLOT_LABEL[offer.slot];

  if (offer.status !== 'pending') {
    // The command names one offer. A newer offer for the same person and slot is a
    // different id, so an old notification can never answer it.
    const newer = s.offers.find(
      (o) => o.personId === personId && o.slot === offer.slot && o.status === 'pending',
    );
    const changes = [
      `案内 ${offer.id}(${label})は ${hhmm(offer.resolvedAt ?? s.now)} に「${OFFER_STATUS_LABEL[offer.status]}」になりました`,
    ];
    if (newer) {
      changes.push(
        `新しい案内 ${newer.id}(期限 ${hhmm(newer.expiresAt)})が届いています。その通知から回答してください`,
      );
    }
    reject(
      `offer-${offer.status}`,
      `この案内(${offer.id})は${OFFER_STATUS_LABEL[offer.status]}のため回答できません。`,
      changes,
    );
  }
  // `>=`: an answer at the deadline itself is too late. advanceTime normally expires
  // the offer first; this guards the boundary on its own.
  if (s.now >= offer.expiresAt) {
    reject('offer-expired', `案内 ${offer.id} は期限(${hhmm(offer.expiresAt)})を過ぎています。`);
  }
  const entry = findEntry(s, offer.entryId);
  if (!entry) reject('unknown-entry', `申込 ${offer.entryId} が見つかりません`);

  offer.resolvedAt = s.now;
  if (!cmd.accept) {
    offer.status = 'declined';
    endEntry(ctx, entry, 'declined', 'declined');
    return ok(`${label}の案内 ${offer.id} を辞退しました。`);
  }
  // Accepting needs no free seat: the offer has held one since it was issued, which is
  // why it still works while the slot is over capacity.
  offer.status = 'accepted';
  effect(ctx, `${label}: 案内 ${offer.id} を承諾`, offer.slot, personId);
  confirmEntry(ctx, entry);
  return ok(`${label}が確定しました(${entry.id})。`);
}

export function switchBlock(
  s: AppState,
  personId: string,
  to: 'general' | 'online',
): string | null {
  const reg = registrationBlock(s);
  if (reg) return reg;
  const cur = activeMainEntry(s, personId);
  if (!cur) return '変更できる申込がありません';
  const curKind = cur.slot === 'online' ? 'online' : 'general';
  if (curKind === to) return `すでに${to === 'online' ? 'オンライン' : '現地'}で申込済みです`;
  if (cur.status === 'offered') return '回答待ちの案内があります。先に承諾か辞退をしてください';
  if (cur.status === 'applied')
    return '抽選応募中は変更できません(応募をキャンセルして申し込み直せます)';
  if (cur.status !== 'confirmed' && cur.status !== 'waiting') return '変更できる状態ではありません';
  if (cur.checkedInAt) return '受付済みのため変更できません';
  if (to === 'general') {
    if (s.onlineOnly) return '現地開催は取りやめになりました(オンラインのみ)';
    if (lotteryPending(s)) return '抽選結果の公開前は、抽選枠へ切り替えられません';
  }
  const u = seatUsage(s, to);
  const label = SLOT_LABEL[to];
  if (u.free <= 0) {
    return u.overflow > 0 ? `${label}は定員を${u.overflow}超過しています` : `${label}は満席です`;
  }
  if (u.waiting > 0) return `${label}には待っている人が${u.waiting}人いるため、追い越せません`;
  return null;
}

export function switchParticipation(
  ctx: Ctx,
  cmd: Cmd<'switchParticipation'>,
  personId: string,
): Result {
  const s = ctx.s;
  const cur = activeMainEntry(s, personId);
  const block = switchBlock(s, personId, cmd.to);
  if (block) {
    reject(
      'not-allowed',
      `${block}。` + (cur ? `元の申込(${cur.id} ${SLOT_LABEL[cur.slot]})は維持されます。` : ''),
    );
  }
  // The target seat was verified above and nothing can take it in between (one command
  // runs on one draft), so "end old, confirm new" cannot strand the person.
  endEntry(ctx, cur!, 'switched');
  const e = createEntry(ctx, personId, cmd.to, 'waiting');
  confirmEntry(ctx, e);
  return ok(`${SLOT_LABEL[cmd.to]}へ変更しました(新しい申込番号 ${e.id})。`);
}

export function markRead(ctx: Ctx, cmd: Cmd<'markRead'>, personId: string): Result {
  const n = ctx.s.notifications.find((x) => x.id === cmd.notificationId && x.personId === personId);
  if (!n) reject('unknown-notification', '通知が見つかりません');
  n.readAt ??= ctx.s.now;
  return ok('既読にしました。');
}
