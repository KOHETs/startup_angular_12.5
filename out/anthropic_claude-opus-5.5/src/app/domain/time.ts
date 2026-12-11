import { DomainError, endEntry, execute, fillSlot, hhmm, slotLabel, Tx, who } from './core';
import { Entry, EventState } from './types';

const FILE = 'src/app/domain/time.ts';

function nextHoldDeadline(s: EventState): { at: number; entry: Entry } | undefined {
  let best: { at: number; entry: Entry } | undefined;
  for (const e of s.entries) {
    if ((e.status === 'offered' || e.status === 'invited') && e.hold) {
      if (!best || e.hold.expiresAt < best.at || (e.hold.expiresAt === best.at && e.hold.id < best.entry.hold!.id)) {
        best = { at: e.hold.expiresAt, entry: e };
      }
    }
  }
  return best;
}

function expireHold(tx: Tx, e: Entry): void {
  const s = tx.s;
  const label = slotLabel(s, e.slot);
  const kind = e.status === 'invited' ? '招待' : '繰り上げ案内';
  endEntry(tx, e, 'expired', `${kind}の期限切れ`);
  tx.notify(e.personId, 'expired', `${label}の${kind}が期限切れになりました`, '並び直す場合は最後尾になります。');
  fillSlot(tx, e.slot);
}

/** 募集締切: 新規・変更・繰り上げ・未回答の承諾を止め、待ちと取り置きを終える。確定は維持。 */
function closeRecruitment(tx: Tx): void {
  const s = tx.s;
  s.recruitClosed = true;
  tx.effect(`募集締切（${hhmm(s.schedule.recruitEnd)}）: 待ち・取り置きを終了、確定者は維持`);
  for (const e of s.entries) {
    if (e.status === 'waiting' || e.status === 'offered' || e.status === 'invited') {
      endEntry(tx, e, 'ended', '募集締切');
      tx.notify(e.personId, 'expired', `${slotLabel(s, e.slot)}の募集が締め切られました`, `${e.status === 'waiting' ? '待ち' : '取り置き'}は終了しました。`);
    }
  }
}

/**
 * デモ時刻を進める。途中で起きる期限切れ・締切を「発生時刻の早い順」に1件ずつ処理し、
 * その処理で新しく出た案内（期限 = 発生時刻 + 10分）も同じループで拾う。
 */
export function advanceTime(state: EventState, actorId: string, minutes: number) {
  return execute(state, who(state, actorId), `デモ時刻を ${minutes} 分進める`, `${FILE} › advanceTime`, (tx) => {
    const s = tx.s;
    if (!Number.isInteger(minutes) || minutes <= 0) throw new DomainError('1分以上を指定してください');
    const target = s.now + minutes;
    const from = s.now;
    for (;;) {
      const hold = nextHoldDeadline(s);
      const deadline = !s.recruitClosed && s.schedule.recruitEnd <= target ? s.schedule.recruitEnd : undefined;
      const holdAt = hold && hold.at <= target ? hold.at : undefined;
      if (holdAt === undefined && deadline === undefined) break;
      // Holds expiring exactly at the deadline are processed first so their notice says "expired".
      if (holdAt !== undefined && (deadline === undefined || holdAt <= deadline)) {
        s.now = Math.max(s.now, holdAt);
        expireHold(tx, hold!.entry);
      } else {
        s.now = deadline!;
        closeRecruitment(tx);
      }
    }
    s.now = target;
    return `${hhmm(from)} → ${hhmm(target)}（途中の処理 ${tx.effects.length} 件）`;
  });
}
