import { DomainError, execute, hhmm, who } from './core';
import { EventState, Schedule } from './types';

const FILE = 'src/app/domain/settings.ts';

export const SCHEDULE_LABEL: Record<keyof Schedule, string> = {
  recruitStart: '募集開始',
  recruitEnd: '募集締切',
  checkinStart: '受付開始',
  releaseAt: '当日枠の開放可能時刻',
};

export function setSchedule(state: EventState, staffId: string, key: keyof Schedule, minute: number) {
  return execute(state, who(state, staffId), `${SCHEDULE_LABEL[key]}を ${hhmm(minute)} に変更`, `${FILE} › setSchedule`, (tx) => {
    const s = tx.s;
    const next = { ...s.schedule, [key]: minute };
    if (!(next.recruitStart < next.recruitEnd && next.recruitEnd <= next.checkinStart && next.checkinStart <= next.releaseAt)) {
      throw new DomainError('募集開始 < 募集締切 ≤ 受付開始 ≤ 当日枠開放 の順にしてください');
    }
    // Moving a milestone across "now" would skip the cascade that time.ts runs at that moment.
    if (s.schedule[key] <= s.now || minute <= s.now) {
      throw new DomainError(`過ぎた時刻・現在時刻（${hhmm(s.now)}）以前への変更はできません`);
    }
    s.schedule = next;
    tx.effect(`${SCHEDULE_LABEL[key]}: ${hhmm(minute)}`);
  });
}

/** 既読は「回答済み」とは別。案内を読んだだけでは席は確定しない。履歴には残さない。 */
export function markNoticeRead(state: EventState, personId: string, noticeId: string): EventState {
  const n = state.notices.find((x) => x.id === noticeId && x.personId === personId);
  if (!n || n.read) return state;
  const next = structuredClone(state);
  next.notices.find((x) => x.id === noticeId)!.read = true;
  next.version += 1;
  return next;
}
