import { checkinStarted, EventState, fmt, phaseOf, walkinStarted } from '../domain';

export interface PhaseSummary {
  title: string;
  next: string;
  participant: string[];
  staff: string[];
}

/** 「募集・受付で今できる操作」を時刻から説明する。実際の可否はドメイン側が最終判定する。 */
export function phaseSummary(s: EventState): PhaseSummary {
  const c = s.config;
  const left = (t: number) => `あと ${t - s.now} 分（${fmt(t)}）`;
  const phase = phaseOf(s);
  if (phase === 'before-open') {
    return {
      title: '募集開始前',
      next: `募集開始まで ${left(c.openAt)}`,
      participant: ['申込はまだできません'],
      staff: ['現地一般枠の方式（先着/抽選）を選ぶ', '日程の設定', '登壇者・スタッフの招待', '定員変更・確保枠の移管', '会場変更のお知らせ', '現地開催の取りやめ'],
    };
  }
  if (phase === 'open') {
    return {
      title: s.onlineOnly ? '募集中（オンラインのみ）' : '募集中',
      next: `募集締切まで ${left(c.closeAt)}`,
      participant: ['申込（先着/抽選/待ち）', 'キャンセル', '現地⇄オンライン変更', 'ハンズオン申込', '案内の承諾・辞退'],
      staff: ['抽選のプレビュー・公開', '招待・確保枠の移管・定員変更', '会場変更の公開', '現地開催の取りやめ', 'ハンズオン中止'],
    };
  }
  if (!checkinStarted(s)) {
    return {
      title: '募集締切後（受付開始前）',
      next: `受付開始まで ${left(c.checkinAt)}`,
      participant: ['確定者はキャンセルのみ', '新規申込・変更・繰り上げ・未回答の案内の承諾は終了'],
      staff: ['会場変更の公開', '現地開催の取りやめ（受付開始前まで）', '定員変更（繰り上げはしない）'],
    };
  }
  if (!walkinStarted(s)) {
    return {
      title: '受付中',
      next: `当日枠の開放可能まで ${left(c.walkinAt)}`,
      participant: ['確定者はキャンセル（受付済みは不可）'],
      staff: ['申込番号・名前で検索して受付', '一括受付', '名簿CSV出力', '受付の取消（理由付き）'],
    };
  }
  return {
    title: '受付中（当日枠を開放可能）',
    next: '当日枠の開放可能時刻を過ぎました',
    participant: ['確定者はキャンセル（受付済みは不可）'],
    staff: ['受付・一括受付・CSV', '未受付の一般参加者を欠席扱い（理由付き）', '当日受付枠で未申込者を確定・受付'],
  };
}
