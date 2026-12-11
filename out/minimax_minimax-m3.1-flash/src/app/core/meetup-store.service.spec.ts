import { TestBed } from '@angular/core/testing';
import { MeetupStore } from './meetup-store.service';
import { Application, Offer } from './meetup.models';

describe('MeetupStore', () => {
  let store: MeetupStore;

  beforeEach(() => {
    localStorage.clear();
    TestBed.configureTestingModule({});
    store = TestBed.inject(MeetupStore);
    store.resetDemo();
    store.setActor('staff-1');
  });

  it('期限ちょうどの案内承諾を拒否する', () => {
    const a = applicationFor('A', 'local-general');
    store.setActor('A');
    expect(store.cancelApplication(a.id).ok).toBe(true);

    const offer = latestOffer('C');
    expect(offer.expiresAt).toBe(1090);
    store.setActor('staff-1');
    store.advanceClock(10);
    store.setActor('C');

    const result = store.acceptOffer(offer.id);
    expect(result.ok).toBe(false);
    expect(result.message).toContain('期限');
    expect(store.state().offers.find((item) => item.id === offer.id)?.status).toBe('expired');
  });

  it('30分進めた間に連続繰り上げを発生時刻順に処理する', () => {
    const a = applicationFor('A', 'local-general');
    store.setActor('A');
    store.cancelApplication(a.id);

    store.setActor('staff-1');
    store.advanceClock(30);

    const expirations = store
      .state()
      .history.filter((entry) => entry.action === '期限処理')
      .map((entry) => entry.at);
    expect(expirations).toEqual([1090, 1100, 1110]);

    const offers = store.state().offers.filter((offer) => offer.scope === 'event');
    expect(offers.filter((offer) => offer.status === 'expired')).toHaveLength(3);
    const active = offers.find((offer) => offer.status === 'active');
    expect(active?.participantId).toBe('D');
    expect(active?.createdAt).toBe(1110);
    expect(active?.expiresAt).toBe(1120);
  });

  it('満席の枠へ変更できない場合は元の申込を維持する', () => {
    const before = applicationFor('E', 'online');
    store.setActor('E');

    const result = store.changeParticipation('E', 'local-general');

    expect(result.ok).toBe(false);
    expect(result.message).toContain('元の申込');
    const after = store.state().applications.find((item) => item.id === before.id);
    expect(after?.status).toBe('confirmed');
    expect(after?.trackId).toBe('online');
    expect(
      store.state().applications.filter(
        (item) => item.participantId === 'E' && item.scope === 'event' && item.status === 'confirmed',
      ),
    ).toHaveLength(1);
  });

  it('片側のハンズオン確定で別枠の取り置きを解放する', () => {
    store.issueInvitation('F');
    store.setActor('F');
    store.acceptOffer(latestOffer('F').id);

    store.setActor('B');
    store.cancelApplication(applicationFor('B', 'hands-on-y').id);
    store.setActor('F');
    store.applyHandsOn('F', 'hands-on-y');

    store.setActor('B');
    store.applyHandsOn('B', 'hands-on-x');
    store.applyHandsOn('B', 'hands-on-y');

    store.setActor('A');
    store.cancelApplication(applicationFor('A', 'hands-on-x').id);
    store.setActor('F');
    store.cancelApplication(applicationFor('F', 'hands-on-y').id);

    const xOffer = latestOffer('B', 'hands-on-x');
    const yOffer = latestOffer('B', 'hands-on-y');
    expect(xOffer.status).toBe('active');
    expect(yOffer.status).toBe('active');

    store.setActor('B');
    const result = store.acceptOffer(xOffer.id);

    expect(result.ok).toBe(true);
    expect(store.state().applications.find((item) => item.id === xOffer.applicationId)?.status).toBe('confirmed');
    expect(store.state().applications.find((item) => item.id === yOffer.applicationId)?.status).toBe('cancelled');
    expect(store.state().offers.find((offer) => offer.id === yOffer.id)?.status).toBe('cancelled');
  });

  it('応募者・定員・シードが変わった古い抽選プレビューを公開しない', () => {
    store.loadLotteryDemo();
    store.setActor('staff-1');
    const preview = store.previewLottery(['F', 'G', 'H'], 42);
    expect(preview.ok).toBe(true);

    store.changeCapacity('local-general', 1);
    const publish = store.publishLottery((preview.data as { id: string }).id);

    expect(publish.ok).toBe(false);
    expect(publish.message).toContain('公開できません');
    expect(store.state().publishedDraw).toBeNull();
  });

  it('同じ応募者・定員・シードなら同じ抽選結果になる', () => {
    store.loadLotteryDemo();
    const first = store.previewLottery(['F', 'G', 'H'], 42).data as { winners: string[]; losers: string[] };
    const second = store.previewLottery(['F', 'G', 'H'], 42).data as { winners: string[]; losers: string[] };

    expect(first.winners).toEqual(second.winners);
    expect(first.losers).toEqual(second.losers);
  });

  it('抽選公開を繰り返しても結果と通知を重複させない', () => {
    store.loadLotteryDemo();
    const preview = store.previewLottery(['F', 'G', 'H'], 42).data as { id: string };
    expect(store.publishLottery(preview.id).ok).toBe(true);
    const notificationCount = store.state().notifications.length;
    const historyCount = store.state().history.length;

    const second = store.publishLottery(preview.id);

    expect(second.ok).toBe(true);
    expect(store.state().notifications).toHaveLength(notificationCount);
    expect(store.state().history).toHaveLength(historyCount);
  });

  it('プレビュー後に対象者が替わった古い会場変更プレビューを公開しない', () => {
    const preview = store.previewVenue('online-only', '現地は中止しオンラインのみで開催します。');
    expect(preview.ok).toBe(true);

    store.setActor('A');
    store.cancelApplication(applicationFor('A', 'local-general').id);
    store.setActor('staff-1');
    const publish = store.publishVenue((preview.data as { id: string }).id);

    expect(publish.ok).toBe(false);
    expect(publish.message).toContain('対象が変わりました');
    expect(store.state().publishedVenueChange).toBeNull();
  });

  it('一括受付を再実行しても人数を増やさず最新状態を表示する', () => {
    store.advanceClock(70);
    const input = 'G-0001\nG-0002\nO-0005';
    const first = store.executeBulkCheckin(input);
    expect(first.ok).toBe(true);
    expect(store.state().applications.filter((application) => application.checkedIn)).toHaveLength(2);

    const second = store.executeBulkCheckin(input);

    expect(second.ok).toBe(true);
    const rows = second.data as Array<{ status: string; label: string }>;
    expect(rows.map((row) => row.status)).toEqual(['already', 'already', 'excluded']);
    expect(rows.map((row) => row.label)).toEqual(['受付済み', '受付済み', '対象外']);
    expect(store.state().applications.filter((application) => application.checkedIn)).toHaveLength(2);
  });

  it('確認画面を開いた後に別スタッフが受付したら欠席扱いにできない', () => {
    store.advanceClock(90);
    const a = applicationFor('A', 'local-general');
    const preview = store.previewAbsence(a.id, '連絡なし');
    expect(preview.ok).toBe(true);

    store.setActor('staff-2');
    expect(store.checkInByCode(a.code).ok).toBe(true);
    const result = store.markAbsent(a.id, '連絡なし', (preview.data as { fingerprint: string }).fingerprint);

    expect(result.ok).toBe(false);
    expect(store.state().applications.find((item) => item.id === a.id)?.status).toBe('confirmed');
    expect(store.state().applications.find((item) => item.id === a.id)?.checkedIn).toBe(true);
  });

  it('募集締切で待ち・取り置きを終了し確定者は維持する', () => {
    store.setActor('A');
    store.cancelApplication(applicationFor('A', 'local-general').id);
    store.setActor('staff-1');
    store.advanceClock(60);

    expect(store.state().now).toBe(1140);
    expect(store.state().applications.find((item) => item.participantId === 'B' && item.trackId === 'local-general')?.status).toBe('confirmed');
    expect(store.state().applications.filter((item) => item.status === 'waiting')).toHaveLength(0);
    expect(store.state().applications.filter((item) => item.status === 'reserved')).toHaveLength(0);
    expect(store.state().offers.filter((offer) => offer.status === 'active')).toHaveLength(0);
  });

  it('同じ参加者へイベント本体の有効な申込を二重に作れない', () => {
    store.setActor('F');
    const first = store.applyEvent('F', 'local-general');
    const second = store.applyEvent('F', 'online');

    expect(first.ok).toBe(true);
    expect(second.ok).toBe(false);
    expect(second.message).toContain('すでに');
    expect(
      store.state().applications.filter(
        (item) => item.participantId === 'F' && item.scope === 'event' && ['confirmed', 'waiting', 'reserved', 'lottery'].includes(item.status),
      ),
    ).toHaveLength(1);
  });

  it('当日枠を別人に使ったら元の欠席参加者を定員超過で復活させない', () => {
    store.advanceClock(90);
    const a = applicationFor('A', 'local-general');
    expect(store.markAbsent(a.id, '連絡なし').ok).toBe(true);
    expect(store.admitSameDay('F').ok).toBe(true);

    const result = store.admitSameDay('A');

    expect(result.ok).toBe(false);
    expect(result.message).toContain('復活');
    expect(store.state().applications.filter((item) => item.trackId === 'same-day' && item.status === 'confirmed')).toHaveLength(1);
  });

  it('設定保存で発行済み案内の回答期限を変更しない', () => {
    store.issueInvitation('F', 30);
    const offer = latestOffer('F');
    expect(offer.expiresAt).toBe(1110);

    const result = store.updateSettings({ ...store.state().settings });

    expect(result.ok).toBe(true);
    expect(store.state().offers.find((item) => item.id === offer.id)?.expiresAt).toBe(1110);
  });

  it('参加者が運営操作を実行できない', () => {
    store.setActor('A');

    expect(store.changeCapacity('local-general', 9).ok).toBe(false);
    expect(store.checkInByCode('G-0002').ok).toBe(false);
    expect(store.previewLottery(['F'], 42).ok).toBe(false);
    expect(store.state().tracks['local-general'].capacity).toBe(2);
    expect(store.state().applications.find((item) => item.code === 'G-0002')?.checkedIn).toBe(false);
  });

  it('オンラインのみ開催へ切り替えた後は当日受付枠を使えない', () => {
    const preview = store.previewVenue('online-only', '現地開催を中止します。');
    expect(store.publishVenue((preview.data as { id: string }).id).ok).toBe(true);
    store.advanceClock(90);

    const result = store.admitSameDay('F');

    expect(result.ok).toBe(false);
    expect(result.message).toContain('オンラインのみ');
    expect(store.state().tracks['same-day'].cancelled).toBe(true);
  });

  it('抽選公開後の新規申込を未処理の抽選応募にしない', () => {
    store.loadLotteryDemo();
    const preview = store.previewLottery(['F', 'G', 'H'], 42).data as { id: string };
    expect(store.publishLottery(preview.id).ok).toBe(true);
    store.advanceClock(30);
    store.setActor('E');

    const result = store.applyEvent('E', 'local-general');
    const application = store
      .state()
      .applications.find((item) => item.participantId === 'E' && item.scope === 'event');

    expect(result.ok).toBe(true);
    expect(application?.status).toBe('waiting');
    expect(application?.requeued).toBe(true);
  });

  it('公開済み抽選で再待機した人は公開順位の末尾へ移る', () => {
    store.loadLotteryDemo();
    const preview = store.previewLottery(['F', 'G', 'H'], 42).data as { id: string };
    expect(store.publishLottery(preview.id).ok).toBe(true);
    const draw = store.state().publishedDraw!;
    const winnerId = draw.winners[0];
    const loserId = draw.losers[0];
    store.advanceClock(30);
    store.setActor('E');
    expect(store.applyEvent('E', 'local-general').ok).toBe(true);

    store.setActor(winnerId);
    store.cancelApplication(applicationFor(winnerId, 'local-general').id);
    const loserOffer = latestOffer(loserId);
    expect(loserOffer.status).toBe('active');

    store.setActor(loserId);
    expect(store.declineOffer(loserOffer.id).ok).toBe(true);

    const eOffer = latestOffer('E');
    expect(eOffer.status).toBe('active');
    expect(
      store.state().applications.find((item) => item.participantId === loserId && item.status === 'waiting')?.requeued,
    ).toBe(true);
  });

  it('壊れたlocalStorageを復元した時は初期状態へ戻す', () => {
    TestBed.resetTestingModule();
    localStorage.setItem('angular-meetup-hub-state-v1', JSON.stringify({ revision: 1, applications: [] }));

    const restored = TestBed.inject(MeetupStore);

    expect(restored.state().applications.length).toBe(7);
    expect(restored.state().offers.length).toBe(0);
    expect(restored.state().now).toBe(1080);
  });

  it('CSVは検索条件に依存せず現地確定者全員を返す', () => {
    const csv = store.buildLocalCheckinCsv();
    expect(csv).toContain('申込番号,名前,受付状態');
    expect(csv).toContain('G-0001');
    expect(csv).toContain('G-0002');
    expect(csv).not.toContain('O-0005');
  });

  function applicationFor(participantId: string, trackId: Application['trackId']): Application {
    const application = store
      .state()
      .applications.find(
        (item) =>
          item.participantId === participantId &&
          item.scope === (trackId.startsWith('hands-on') ? 'hands-on' : 'event') &&
          item.trackId === trackId &&
          item.status !== 'cancelled',
      );
    if (!application) {
      throw new Error(`Application not found: ${participantId}/${trackId}`);
    }
    return application;
  }

  function latestOffer(participantId: string, trackId?: Offer['trackId']): Offer {
    const offer = store
      .state()
      .offers.filter((item) => item.participantId === participantId && (!trackId || item.trackId === trackId))
      .sort((left, right) => right.createdAt - left.createdAt || right.id.localeCompare(left.id))[0];
    if (!offer) {
      throw new Error(`Offer not found: ${participantId}`);
    }
    return offer;
  }
});
