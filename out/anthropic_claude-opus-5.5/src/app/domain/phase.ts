import { hhmm, isRecruiting } from './core';
import { EventState } from './types';

export interface PhaseItem {
  label: string;
  open: boolean;
  why: string;
}

/** 画面上部の「今できる操作」。各コマンドの入口チェックと同じ条件を並べたもの。 */
export function phaseSummary(s: EventState): { phase: string; items: PhaseItem[] } {
  const sc = s.schedule;
  const recruiting = isRecruiting(s);
  const phase =
    s.now < sc.recruitStart
      ? '募集開始前'
      : recruiting
        ? '募集中'
        : s.now < sc.checkinStart
          ? '募集締切後・受付開始前'
          : s.now < sc.releaseAt
            ? '当日受付中'
            : '当日受付中（当日枠開放後）';
  return {
    phase,
    items: [
      { label: '先着/抽選の選択', open: s.now < sc.recruitStart, why: `${hhmm(sc.recruitStart)} の募集開始まで` },
      { label: '新規申込・参加方法変更', open: recruiting, why: `${hhmm(sc.recruitStart)}〜${hhmm(sc.recruitEnd)}` },
      { label: '繰り上げ案内・承諾', open: recruiting, why: `${hhmm(sc.recruitEnd)} の締切まで` },
      { label: 'オンラインのみへ変更', open: s.now < sc.checkinStart && !s.onsiteCancelled, why: `${hhmm(sc.checkinStart)} の受付開始まで` },
      { label: '受付（チェックイン）', open: s.now >= sc.checkinStart && !s.onsiteCancelled, why: `${hhmm(sc.checkinStart)} から` },
      { label: '欠席扱い・当日受付枠', open: s.now >= sc.releaseAt && !s.onsiteCancelled, why: `${hhmm(sc.releaseAt)} から` },
    ],
  };
}
