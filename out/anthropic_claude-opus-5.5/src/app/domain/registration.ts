import {
  ACTIVE,
  DomainError,
  STATUS_LABEL,
  activeMainEntry,
  confirm,
  confirmedOnsite,
  endEntry,
  execute,
  fillSlot,
  freeSeats,
  hhmm,
  isRecruiting,
  leaveOnsite,
  lotteryPending,
  markAnswered,
  seated,
  slotLabel,
  waitlist,
  who,
  Tx,
} from './core';
import { EventState, ONSITE_SLOTS, SlotKey } from './types';

const FILE = 'src/app/domain/registration.ts';

function requireRecruiting(tx: Tx, what: string): void {
  const s = tx.s;
  if (s.now < s.schedule.recruitStart) {
    throw new DomainError(`募集開始（${hhmm(s.schedule.recruitStart)}）前のため${what}できません`);
  }
  if (!isRecruiting(s)) {
    throw new DomainError(`募集締切（${hhmm(s.schedule.recruitEnd)}）を過ぎたため${what}できません`);
  }
}

function requireOpen(tx: Tx, slot: SlotKey): void {
  const sl = tx.s.slots[slot];
  if (sl.closed) throw new DomainError(`${sl.label}は受付を終了しています（${sl.closedReason ?? '終了'}）`);
}

/** Puts the entry at the tail of the waitlist (re-joining always goes to the tail). */
function enqueue(tx: Tx, personId: string, slot: SlotKey): string {
  const s = tx.s;
  const e = tx.newEntry(personId, slot, 'waiting');
  e.queueKey = 1_000_000 + s.seq;
  const pos = waitlist(s, slot).findIndex((w) => w.id === e.id) + 1;
  tx.effect(`${slotLabel(s, slot)}: ${who(s, personId)}（${e.id}）キャンセル待ち ${pos}番目`);
  tx.notify(personId, 'waiting', `${slotLabel(s, slot)}のキャンセル待ちに登録しました`, `現在 ${pos} 番目です（申込番号 ${e.id}）。`);
  return `キャンセル待ち ${pos} 番目で登録しました（${e.id}）`;
}

/** 現地一般 / オンライン への申込。先着枠は「空席あり かつ 待ちが居ない」時だけ即確定。 */
export function applyMain(state: EventState, personId: string, slot: 'general' | 'online') {
  return execute(state, who(state, personId), `${slotLabel(state, slot)}に申込`, `${FILE} › applyMain`, (tx) => {
    const s = tx.s;
    requireRecruiting(tx, '申し込み');
    requireOpen(tx, slot);
    const current = activeMainEntry(s, personId);
    if (current) {
      throw new DomainError(
        `すでに有効な申込があります: ${slotLabel(s, current.slot)}（${current.id}・${STATUS_LABEL[current.status]}）`,
        ['一人がイベント本体の申込（待ち・抽選応募・取り置きを含む）を同時に複数持つことはできません'],
      );
    }
    if (slot === 'general' && lotteryPending(s)) {
      const e = tx.newEntry(personId, slot, 'applied');
      tx.effect(`現地一般枠: ${who(s, personId)}（${e.id}）抽選に応募`);
      tx.notify(personId, 'lottery', '抽選に応募しました', `結果は運営の公開後に通知されます（申込番号 ${e.id}）。`);
      return `抽選に応募しました（${e.id}）`;
    }
    if (freeSeats(s, slot) > 0 && waitlist(s, slot).length === 0) {
      const e = tx.newEntry(personId, slot, 'confirmed');
      tx.effect(`${slotLabel(s, slot)}: ${who(s, personId)}（${e.id}）確定`);
      tx.notify(personId, 'confirmed', `${slotLabel(s, slot)}の参加が確定しました`, `申込番号 ${e.id}`);
      return `確定しました（${e.id}）`;
    }
    return enqueue(tx, personId, slot);
  });
}

/** 本人によるキャンセル（本体・ハンズオン・待ち・取り置き共通）。 */
export function cancelEntry(state: EventState, personId: string, entryId: string) {
  return execute(state, who(state, personId), `申込 ${entryId} をキャンセル`, `${FILE} › cancelEntry`, (tx) => {
    const s = tx.s;
    const e = s.entries.find((x) => x.id === entryId && x.personId === personId);
    if (!e) throw new DomainError('申込が見つかりません');
    if (e.checkedInAt !== undefined) {
      throw new DomainError('受付済みのため本人からはキャンセルできません', ['運営が受付を取り消した後であればキャンセルできます']);
    }
    if (!ACTIVE.includes(e.status)) throw new DomainError(`この申込はすでに「${STATUS_LABEL[e.status]}」です`);
    if (e.hold) markAnswered(s, e.hold.id);
    endEntry(tx, e, 'cancelled', '本人キャンセル');
    if (ONSITE_SLOTS.includes(e.slot)) leaveOnsite(tx, personId, '現地参加のキャンセルに伴い解放');
    fillSlot(tx, e.slot);
    return `${e.id} をキャンセルしました`;
  });
}

/**
 * 繰り上げ案内・招待の承諾。通知に書かれた holdId と、いま有効な hold を照合する。
 * 期限ちょうど（now === expiresAt）は不可。
 */
export function acceptHold(state: EventState, personId: string, entryId: string, holdId: string) {
  return execute(state, who(state, personId), `案内 ${holdId} を承諾`, `${FILE} › acceptHold`, (tx) => {
    const s = tx.s;
    const e = s.entries.find((x) => x.id === entryId && x.personId === personId);
    if (!e) throw new DomainError('申込が見つかりません');
    if (e.status !== 'offered' && e.status !== 'invited') {
      throw new DomainError(`この案内はもう有効ではありません（現在: ${STATUS_LABEL[e.status]}）`);
    }
    if (!e.hold || e.hold.id !== holdId) {
      throw new DomainError('古い通知からは承諾できません', [
        `通知の案内: ${holdId}`,
        `現在有効な案内: ${e.hold?.id ?? 'なし'}（新しい通知から承諾してください）`,
      ]);
    }
    if (s.now >= e.hold.expiresAt) {
      throw new DomainError(`回答期限 ${hhmm(e.hold.expiresAt)} を過ぎています（期限ちょうどの承諾は受け付けません）`);
    }
    requireRecruiting(tx, '承諾');
    requireOpen(tx, e.slot);
    markAnswered(s, holdId);
    confirm(tx, e);
    tx.notify(personId, 'confirmed', `${slotLabel(s, e.slot)}の参加が確定しました`, `申込番号 ${e.id}`);
    return `${slotLabel(s, e.slot)}が確定しました（${e.id}）`;
  });
}

export function declineHold(state: EventState, personId: string, entryId: string, holdId: string) {
  return execute(state, who(state, personId), `案内 ${holdId} を辞退`, `${FILE} › declineHold`, (tx) => {
    const s = tx.s;
    const e = s.entries.find((x) => x.id === entryId && x.personId === personId);
    if (!e || !e.hold || e.hold.id !== holdId || (e.status !== 'offered' && e.status !== 'invited')) {
      throw new DomainError('この案内はもう有効ではありません');
    }
    markAnswered(s, holdId);
    endEntry(tx, e, 'declined', '本人辞退');
    fillSlot(tx, e.slot);
    return '辞退しました';
  });
}

/**
 * 現地⇔オンラインの変更。変更先を確保できる場合だけ元の枠を手放す（できなければ何も変えない）。
 */
export function switchMode(state: EventState, personId: string, target: 'general' | 'online') {
  return execute(state, who(state, personId), `参加方法を${slotLabel(state, target)}へ変更`, `${FILE} › switchMode`, (tx) => {
    const s = tx.s;
    requireRecruiting(tx, '参加方法を変更');
    const cur = activeMainEntry(s, personId);
    if (!cur || cur.status !== 'confirmed') throw new DomainError('確定済みの申込だけが変更できます');
    if (cur.slot === target) throw new DomainError('すでにその参加方法です');
    requireOpen(tx, target);
    if (target === 'general' && lotteryPending(s)) {
      throw new DomainError('抽選枠への変更は抽選結果の公開後に限ります');
    }
    const queue = waitlist(s, target);
    if (queue.length > 0) {
      throw new DomainError(`${slotLabel(s, target)}には待っている人が ${queue.length} 人いるため、追い越して変更できません`, [
        '元の申込を維持しました',
      ]);
    }
    if (freeSeats(s, target) === 0) {
      throw new DomainError(`${slotLabel(s, target)}に空きがありません`, ['元の申込を維持しました']);
    }
    const next = tx.newEntry(personId, target, 'confirmed');
    tx.effect(`${slotLabel(s, target)}: ${who(s, personId)}（${next.id}）確定`);
    endEntry(tx, cur, 'cancelled', `${slotLabel(s, target)}へ変更`);
    if (ONSITE_SLOTS.includes(cur.slot)) leaveOnsite(tx, personId, 'オンラインへ変更のため解放');
    fillSlot(tx, cur.slot);
    tx.notify(personId, 'confirmed', `参加方法を${slotLabel(s, target)}に変更しました`, `新しい申込番号 ${next.id}`);
    return `${slotLabel(s, target)}に変更しました（${next.id}）`;
  });
}

/** 運営: 確保枠から登壇者・スタッフへ期限付き招待。承諾まで1席取り置き。 */
export function invite(state: EventState, staffId: string, personId: string, minutes: number) {
  return execute(state, who(state, staffId), `${who(state, personId)} を招待`, `${FILE} › invite`, (tx) => {
    const s = tx.s;
    requireRecruiting(tx, '招待');
    requireOpen(tx, 'reserved');
    const current = activeMainEntry(s, personId);
    if (current) {
      throw new DomainError(`${who(s, personId)} はすでに有効な申込があります（${slotLabel(s, current.slot)}・${STATUS_LABEL[current.status]}）`);
    }
    if (freeSeats(s, 'reserved') === 0) throw new DomainError('確保枠に空きがありません');
    const e = tx.newEntry(personId, 'reserved', 'invited');
    e.hold = { id: tx.nextId('O'), issuedAt: s.now, expiresAt: Math.min(s.now + minutes, s.schedule.recruitEnd) };
    tx.effect(`登壇者・スタッフ枠: ${who(s, personId)}（${e.id}）に招待（${hhmm(e.hold.expiresAt)}まで取り置き）`);
    tx.notify(personId, 'invite', '登壇者・スタッフとして招待されました', `${hhmm(e.hold.expiresAt)}より前に承諾してください（${e.id}）。`, {
      entryId: e.id,
      holdId: e.hold.id,
    });
    return `招待しました（${e.id}）`;
  });
}

/** 運営: 使われていない確保枠を一般枠へ移す。空いた一般席は先着待ち/抽選順位で案内。 */
export function transferReserved(state: EventState, staffId: string, count: number) {
  return execute(state, who(state, staffId), `確保枠 ${count} 席を一般枠へ移管`, `${FILE} › transferReserved`, (tx) => {
    const s = tx.s;
    if (!Number.isInteger(count) || count <= 0) throw new DomainError('1以上の席数を指定してください');
    const unused = freeSeats(s, 'reserved');
    if (count > unused) throw new DomainError(`未使用の確保枠は ${unused} 席です`);
    s.slots.reserved.capacity -= count;
    s.slots.general.capacity += count;
    tx.effect(`確保枠 定員 → ${s.slots.reserved.capacity}、現地一般枠 定員 → ${s.slots.general.capacity}`);
    fillSlot(tx, 'general');
    return `${count} 席を一般枠へ移しました`;
  });
}

/** 運営: 枠ごとの定員変更。減員で超過しても既存の席・取り置きは残す（freeSeats が 0 になり新規は止まる）。 */
export function setCapacity(state: EventState, staffId: string, slot: SlotKey, capacity: number) {
  return execute(state, who(state, staffId), `${slotLabel(state, slot)}の定員を ${capacity} に変更`, `${FILE} › setCapacity`, (tx) => {
    const s = tx.s;
    if (!Number.isInteger(capacity) || capacity < 0) throw new DomainError('0以上の整数を指定してください');
    s.slots[slot].capacity = capacity;
    const seatedNow = seated(s, slot);
    if (seatedNow > capacity) tx.effect(`${slotLabel(s, slot)}: 定員超過 ${seatedNow - capacity}（既存の確定・取り置きは維持、新規確定と繰り上げを停止）`);
    else tx.effect(`${slotLabel(s, slot)}: 定員 ${capacity}`);
    fillSlot(tx, slot);
    return '定員を変更しました';
  });
}

export function setGeneralMode(state: EventState, staffId: string, mode: 'fcfs' | 'lottery') {
  return execute(state, who(state, staffId), `現地一般枠を${mode === 'fcfs' ? '先着' : '抽選'}に設定`, `${FILE} › setGeneralMode`, (tx) => {
    const s = tx.s;
    if (s.now >= s.schedule.recruitStart) throw new DomainError('募集開始後は先着/抽選を変更できません');
    s.generalMode = mode;
    tx.effect(`現地一般枠: ${mode === 'fcfs' ? '先着' : '抽選'}`);
  });
}

// ---------------------------------------------------------------------------------------------
// Hands-on
// ---------------------------------------------------------------------------------------------

export function applyHandson(state: EventState, personId: string, slot: 'X' | 'Y') {
  return execute(state, who(state, personId), `${slotLabel(state, slot)}に申込`, `${FILE} › applyHandson`, (tx) => {
    const s = tx.s;
    requireRecruiting(tx, '申し込み');
    requireOpen(tx, slot);
    if (!confirmedOnsite(s, personId)) throw new DomainError('ハンズオンは現地参加が確定している人だけが申し込めます');
    const other: SlotKey = slot === 'X' ? 'Y' : 'X';
    if (s.entries.some((e) => e.personId === personId && e.slot === other && e.status === 'confirmed')) {
      throw new DomainError(`${slotLabel(s, other)}が確定済みです（確定できるのは片方だけ）`);
    }
    if (s.entries.some((e) => e.personId === personId && e.slot === slot && ACTIVE.includes(e.status))) {
      throw new DomainError(`${slotLabel(s, slot)}にはすでに申込があります`);
    }
    if (freeSeats(s, slot) > 0 && waitlist(s, slot).length === 0) {
      const e = tx.newEntry(personId, slot, 'confirmed');
      confirm(tx, e);
      tx.notify(personId, 'confirmed', `${slotLabel(s, slot)}が確定しました`, `申込番号 ${e.id}`);
      return `確定しました（${e.id}）`;
    }
    return enqueue(tx, personId, slot);
  });
}

/** 運営: ハンズオン中止。確定・待ち・回答待ちへ通知し、その枠の操作を終える。本体申込は維持。 */
export function cancelHandsonSession(state: EventState, staffId: string, slot: 'X' | 'Y', reason: string) {
  return execute(state, who(state, staffId), `${slotLabel(state, slot)}を中止`, `${FILE} › cancelHandsonSession`, (tx) => {
    const s = tx.s;
    if (!reason.trim()) throw new DomainError('中止の理由を入力してください');
    if (s.slots[slot].closed) throw new DomainError('すでに中止されています');
    tx.reason = reason;
    s.slots[slot].closed = true;
    s.slots[slot].closedReason = `中止: ${reason}`;
    for (const e of s.entries.filter((x) => x.slot === slot && ACTIVE.includes(x.status))) {
      if (e.hold) markAnswered(s, e.hold.id);
      endEntry(tx, e, 'ended', `ハンズオン中止: ${reason}`);
      tx.notify(e.personId, 'cancelled', `${slotLabel(s, slot)}は中止になりました`, `理由: ${reason}。イベント本体の申込はそのままです。`);
    }
    return `${slotLabel(s, slot)}を中止しました`;
  });
}
