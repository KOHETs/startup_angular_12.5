import { Injectable, signal } from '@angular/core';

export interface CodeReferenceItem {
  id: string;
  category: 'seats' | 'cascade' | 'stale_guard' | 'checkin' | 'time' | 'lottery';
  title: string;
  operation: string; // How to reproduce in UI
  filePath: string;
  functionName: string;
  lineOrLocation: string;
  designRationale: string;
  codeSnippet: string;
}

@Injectable({
  providedIn: 'root',
})
export class CodeReferenceService {
  // Active inspected item for modal/drawer
  selectedItem = signal<CodeReferenceItem | null>(null);

  readonly references: Record<string, CodeReferenceItem> = {
    'cascade-promotion': {
      id: 'cascade-promotion',
      category: 'cascade',
      title: 'ひとつの操作が複数の枠へ波及する処理 (キャンセル時の繰り上げとハンズオン自動解放)',
      operation: '参加者Aが現地一般枠をキャンセル、またはハンズオンXを確定する',
      filePath: 'src/app/core/services/meetup-store.service.ts',
      functionName: 'cancelMainRegistration / handleHandsonConfirmedCascade',
      lineOrLocation: 'MeetupStoreService.cancelMainRegistration() & handleHandsonConfirmedCascade()',
      designRationale:
        '参加者が現地枠をキャンセルすると、紐づくハンズオン(X/Y)の申込・待ち・取り置きも連鎖的に解放し、それぞれの空き枠で次点者への取り置き案内（10分または締切の早い方）を発行します。また、ハンズオンX確定時は同時刻のY枠を即座に解放してY枠の次点者へ繰り上げ案内を行います。各枠の独立性を保ちつつ、単一のストアトランザクション内で整合性を保証しています。',
      codeSnippet: `// 現地枠キャンセル時にハンズオンも連鎖解放し、次点者を繰り上げ
cancelMainRegistration(userId: string) {
  // 1. 現地枠解放 & 監査ログ記録
  // 2. ハンズオンX/Yの登録・待ち・取り置きを自動解放
  // 3. 現地一般枠の次点者へ取り置き案内 (10分期限)
  this.promoteNextInWaitlist('onsite-general');
  // 4. 解放された各ハンズオン枠でも次点者を繰り上げ
  this.promoteNextInWaitlist('handson-x');
  this.promoteNextInWaitlist('handson-y');
}`,
    },
    'stale-guard': {
      id: 'stale-guard',
      category: 'stale_guard',
      title: '古い操作を止める処理 (楽観的排他制御・期限判定・プレビュー指紋照合)',
      operation: '別パネル/別スタッフで先に受付または時間進行させた後、古い画面から承諾・開催変更・欠席扱いを実行',
      filePath: 'src/app/core/services/meetup-store.service.ts',
      functionName: 'acceptOffer / markAsAbsent / switchOnlineOnly',
      lineOrLocation: 'MeetupStoreService.acceptOffer() & markAsAbsent() & switchOnlineOnly()',
      designRationale:
        '画面表示時点と実行時点の状態乖離による不整合を防ぐため、各操作は最新ストア状態に対して「オファーID照合」「厳格な期限切れ判定（期限ちょうどは拒否）」「対象者フィンガープリント照合」「受付済みフラグの事前検査」を行います。条件を満たさない場合は状態変更を中断し、競合理由を画面に明示します。',
      codeSnippet: `// 期限ちょうどの承諾は拒否し、古い案内トークンも弾く
acceptOffer(userId: string, offerId: string) {
  const offer = this.getOffer(offerId);
  if (!offer || offer.status !== 'pending') return { ok: false, error: '案内が無効です' };
  // 期限ちょうどの承諾は受け付けない (>= は拒否)
  if (isTimeAfterOrEqual(currentTime, offer.expiresAt)) {
    return { ok: false, error: '案内期限を経過しているため承諾できません' };
  }
}`,
    },
    'seat-calculation': {
      id: 'seat-calculation',
      category: 'seats',
      title: '残席・超過数の計算 (定員変更と有効取り置きの保護)',
      operation: '運営パネルで定員を2から1へ削減、または確保枠を一般枠へ移管',
      filePath: 'src/app/core/services/meetup-store.service.ts',
      functionName: 'getSlotMetrics / changeCapacity',
      lineOrLocation: 'MeetupStoreService.getSlotMetrics()',
      designRationale:
        '確定者だけでなく「現在案内中の取り置き(offered)」も消費席として合算して残席を算出します。運営が定員を減らして現在占有数(確定+取り置き)を下回った場合でも、既存の確定者と有効な取り置きは保護し「超過数 (excess)」として可視化します。空席ができるまで新規確定と繰り上げを停止します。',
      codeSnippet: `getSlotMetrics(slotType: SlotType) {
  const confirmed = countConfirmed(slotType);
  const offered = countActiveOffers(slotType);
  const occupied = confirmed + offered;
  const available = Math.max(0, slot.capacity - occupied);
  const excess = Math.max(0, occupied - slot.capacity);
  return { capacity: slot.capacity, confirmed, offered, available, excess };
}`,
    },
    'time-cascade': {
      id: 'time-cascade',
      category: 'time',
      title: '時間進行時のイベント順序保証 (30分スキップ時の連続繰り上げ)',
      operation: 'ヘッダーの「+10分」「+30分」ボタンをクリック',
      filePath: 'src/app/core/services/meetup-store.service.ts',
      functionName: 'advanceTimeByMinutes',
      lineOrLocation: 'MeetupStoreService.advanceTimeByMinutes()',
      designRationale:
        '一度に10分や30分進めた場合、一括でジャンプするのではなく、途中で発生する「期限切れ」「繰り上げ発生」「募集締切」の各マイルストーンを実際の発生時刻順に順次シミュレートします。Cが18:10に期限切れ→Dに繰り上げ発生(18:20期限)→Dが18:20に期限切れ、という連続波及を正確に再現します。',
      codeSnippet: `advanceTimeByMinutes(minutes: number) {
  const targetTime = addMinutesToTime(currentTime, minutes);
  while (true) {
    const nextEvent = this.findNextChronologicalEvent(currentTime, targetTime);
    if (!nextEvent) { this.currentTime.set(targetTime); break; }
    this.currentTime.set(nextEvent.time);
    this.processEventAtCurrentTime(nextEvent);
  }
}`,
    },
    'bulk-checkin': {
      id: 'bulk-checkin',
      category: 'checkin',
      title: '一括受付の二重判定 (プレビュー時と実行時の再評価)',
      operation: '受付管理で申込番号を複数行貼り付けて「プレビュー」→「一括受付実行」',
      filePath: 'src/app/core/services/meetup-store.service.ts',
      functionName: 'previewBulkCheckin / executeBulkCheckin',
      lineOrLocation: 'MeetupStoreService.executeBulkCheckin()',
      designRationale:
        '貼り付けた申込番号を行ごとに「受付可能」「受付済み」「対象外」「不明」「入力内で重複」に分類します。プレビュー後に別スタッフが先に個別受付した場合に備え、実行ボタン押下時にも最新状態で再判定し、本当に受付可能な行だけを更新して結果を行ごとに報告します。',
      codeSnippet: `executeBulkCheckin(lines: string[], staffId: string) {
  // 実行時にも最新状態で再判定
  for (const line of lines) {
    const status = this.evaluateCheckinEligibility(line);
    if (status === 'eligible') {
      this.performCheckin(line, staffId);
    }
  }
}`,
    },
    'lottery-deterministic': {
      id: 'lottery-deterministic',
      category: 'lottery',
      title: '決定論的抽選プレビューと改変ガード',
      operation: '抽選管理タブでシードを入力して「抽選プレビュー」→応募者や定員変更後に公開試行',
      filePath: 'src/app/core/services/lottery.service.ts',
      functionName: 'generatePreview / isCurrentPreviewValid',
      lineOrLocation: 'LotteryService.generatePreview() & isCurrentPreviewValid()',
      designRationale:
        'シード値・定員・応募者リストに基づくMulberry32擬似乱数により、同一条件下では何度実行しても同一の当落および待ち順位を再現します。また、プレビュー後に応募者が追加・キャンセルされたり定員やシードが変更された場合はハッシュ不一致として公開をブロックします。',
      codeSnippet: `isCurrentPreviewValid(preview, applicants, capacity, seed) {
  const currentHash = this.computePreviewHash(applicants, capacity, seed);
  return preview.previewHash === currentHash;
}`,
    },
  };

  openReference(id: string) {
    const item = this.references[id];
    if (item) {
      this.selectedItem.set(item);
    }
  }

  closeReference() {
    this.selectedItem.set(null);
  }
}
