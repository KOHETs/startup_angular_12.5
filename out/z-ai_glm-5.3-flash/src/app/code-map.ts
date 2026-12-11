/**
 * 「画面の挙動 → 対応するコード」の対応表。
 * 画面内の「履歴・コード対応表」タブと README の両方で同じデータを使う。
 */
export interface CodeMapRow {
  area: string;
  behavior: string;
  code: string;
}

export const CODE_MAP: CodeMapRow[] = [
  { area: '全体', behavior: 'デモ時刻の前進(+1/+10/+30分)。途中の期限切れ・次の案内を発生時刻順に処理', code: 'src/app/core/engine.ts › advanceTime' },
  { area: '全体', behavior: '今のフェーズ(募集開始前/募集中/締切後/受付中)と残席の計算', code: 'src/app/core/engine.ts › phases / slotStats' },
  { area: '全体', behavior: '状態の保存・復元・別タブ同期・初期化', code: 'src/app/core/storage.ts › saveState / loadState / onExternalChange' },
  { area: '全体', behavior: 'デモデータ(標準・抽選・受付)の定義', code: 'src/app/core/fixtures.ts › buildPreset' },
  { area: '募集', behavior: '先着申込(空席→確定/満席→待ち)。オンラインは先着固定', code: 'src/app/core/engine.ts › applyToSlot' },
  { area: '募集', behavior: '複数ルート(現地/オンライン/招待/抽選応募)の重複禁止', code: 'src/app/core/engine.ts › hasActiveBodyApplication' },
  { area: '募集', behavior: 'キャンセル → 枠の解放 → 待ち先頭への案内(1案内=1席取り置き)', code: 'src/app/core/engine.ts › cancelApplication / runPromotions / createHold' },
  { area: '募集', behavior: '案内の承諾/辞退。期限ちょうどの承諾は拒否。古い通知からの承諾も拒否', code: 'src/app/core/engine.ts › respondToOffer' },
  { area: '募集', behavior: '参加方法の変更(現地⇔オンライン)。追い越し禁止・失敗時は元の枠を維持', code: 'src/app/core/engine.ts › changeParticipation' },
  { area: '募集', behavior: '現地を離れたときのハンズオン解放と各枠の繰り上げ', code: 'src/app/core/engine.ts › leaveOnsite' },
  { area: '抽選', behavior: 'シード付き抽選(同応募者/定員/シードなら同じ結果)', code: 'src/app/core/lottery.ts › drawLottery / fingerprint' },
  { area: '抽選', behavior: 'プレビュー作成と、応募者・定員・シードが変わった後の公開拒否', code: 'src/app/core/engine.ts › previewLottery / publishLottery' },
  { area: '抽選', behavior: '公開: 当選確定・落選を抽選順位の待ちへ。再公開の拒否(二重通知防止)', code: 'src/app/core/engine.ts › publishLottery' },
  { area: '招待', behavior: '確保枠への期限付き招待(承諾まで席を取り置き)', code: 'src/app/core/engine.ts › invite' },
  { area: '招待', behavior: '未使用確保枠の一般枠への移管(空き席は待ち列順に案内)', code: 'src/app/core/engine.ts › moveReservedToGeneral' },
  { area: 'ハンズオン', behavior: '現地確定者のみ申込。両枠で待ち/案内OK・確定は片方(確定で他方解放+繰り上げ)', code: 'src/app/core/engine.ts › applyHandsOn / confirmHandsonSideEffects' },
  { area: 'ハンズオン', behavior: 'ハンズオンだけのキャンセル/運営による中止(確定・待ち・回答待ちへ通知)', code: 'src/app/core/engine.ts › cancelHandsOn / cancelHandsOnSlot' },
  { area: '定員', behavior: '枠ごとの定員変更。減員の超過表示と、空席までの新規確定・繰り上げ停止', code: 'src/app/core/engine.ts › changeCapacity' },
  { area: '開催変更', behavior: '会場変更のお知らせ: 下書き→プレビュー(見える内容+対象)→公開(重複通知なし)', code: 'src/app/core/engine.ts › saveVenueDraft / previewVenueNotice / publishVenueNotice' },
  { area: '開催変更', behavior: '現地取りやめ→オンラインのみ: 影響プレビュー・対象変化で再確認・理由を履歴に残す', code: 'src/app/core/engine.ts › affectedByOnlineOnly / previewOnlineOnly / commitOnlineOnly' },
  { area: '当日受付', behavior: '番号/名前検索でチェックイン(同姓同名は番号で特定)。二重受付は人数不変', code: 'src/app/core/engine.ts › checkInByAppNumber / checkInStatusOf' },
  { area: '当日受付', behavior: '一括受付: 受付可能/受付済み/対象外/不明/入力内重複の分類と実行時再判定', code: 'src/app/core/engine.ts › classifyBatch / batchCheckIn' },
  { area: '当日受付', behavior: '現地確定者全員のCSV出力(検索条件に影響されない)', code: 'src/app/core/engine.ts › attendanceCsv' },
  { area: '当日受付', behavior: '受付取消(理由添え)。受付済み本人のキャンセル禁止', code: 'src/app/core/engine.ts › revokeCheckIn / cancelApplication' },
  { area: '当日枠', behavior: '未受付の一般参加者を欠席扱い→空き席を当日受付枠へ(待ち列は再開しない)', code: 'src/app/core/engine.ts › markAbsent / daySlotInfo / confirmWalkIn' },
  { area: '当日枠', behavior: '欠席者の復活(当日受付枠が埋まったら定員超過で拒否)', code: 'src/app/core/engine.ts › restoreFromAbsent' },
  { area: '古い画面', behavior: '準備時の文脈(トークン/対象/fingerprint)で確定時に最新状態と突き合わせ', code: 'src/app/views/stale-demo.view.ts › StalePanel / engine.ts 内の stale 判定' },
  { area: '通知', behavior: 'アプリ内通知(既読と回答済みは別管理)', code: 'src/app/core/engine.ts › notify / 通知モデルは src/app/core/models.ts' },
  { area: '履歴', behavior: '誰がいつ何をしたか+枠・案内への波及(例: Aのキャンセル→解放→Cへ案内)', code: 'src/app/core/engine.ts › log(各操作の effects)' },
];
