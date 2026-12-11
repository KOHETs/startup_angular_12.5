import { reject } from './core';
import { EventState, PersonId, Result } from './types';

/**
 * 既読にする。既読は「見たかどうか」だけを表し、回答状況(answer)には触れない。
 * 履歴・rev は進めない（運営の操作履歴に載せる出来事ではないため）。
 */
export function markRead(s: EventState, a: { personId: PersonId; notificationId?: string }): Result<{ marked: number }> {
  const targets = s.notifications.filter((n) => n.personId === a.personId && !n.read && (!a.notificationId || n.id === a.notificationId));
  if (a.notificationId && targets.length === 0 && !s.notifications.some((n) => n.id === a.notificationId && n.personId === a.personId)) {
    return reject(s, 'unknown-notification', '通知が見つかりません');
  }
  targets.forEach((n) => (n.read = true));
  return { ok: true, data: { marked: targets.length }, rev: s.rev };
}
