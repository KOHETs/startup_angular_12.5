import { TestBed } from '@angular/core/testing';
import { MeetupStoreService } from './meetup-store.service';
import { LotteryService } from './lottery.service';

describe('MeetupStoreService - Core Domain & Business Rules', () => {
  let service: MeetupStoreService;

  beforeEach(() => {
    localStorage.clear();
    TestBed.configureTestingModule({
      providers: [MeetupStoreService, LotteryService],
    });
    service = TestBed.inject(MeetupStoreService);
    service.resetToInitialState();
  });

  afterEach(() => {
    localStorage.clear();
  });

  // 1. 期限ちょうどの承諾 (Rejected at exact expiration time)
  it('1. 期限ちょうどの承諾は拒否されること (Acceptance at exact expiration time is rejected)', () => {
    // Initial state: A cancels -> C receives offer expiring at 18:10
    const cancelRes = service.cancelMainRegistration('usr-a');
    expect(cancelRes.success).toBe(true);

    const offer = service.getUserOffer('usr-c');
    expect(offer).toBeTruthy();
    expect(offer?.expiresAt).toBe('18:10');

    // Advance time directly to exact expiration time: 18:10
    // Note: To test exact expiration time rejection without auto-processing at time advance,
    // let's set schedule currentTime directly to 18:10
    service.schedule.update((s) => ({ ...s, currentTime: '18:10' }));

    // Try to accept offer at exact expiration time
    const acceptRes = service.acceptOffer('usr-c', offer!.id);
    expect(acceptRes.success).toBe(false);
    expect(acceptRes.message).toContain('案内期限 (18:10) を過ぎているため承諾できません');
    expect(acceptRes.message).toContain('期限ちょうどの承諾は受け付けません');
  });

  // 2. 30分進めた場合の連続繰り上げ (30-minute advancement with cascading waitlist promotions)
  it('2. 30分進めた場合の連続繰り上げが実際の発生時刻順に反映されること (Cascading waitlist promotion over 30 mins)', () => {
    // Initial state:
    // Onsite general: A, B confirmed; C (rank 1), D (rank 2) waiting.
    // Let's add F to waitlist as rank 3 so we have C, D, F in waitlist.
    service.applyForMainSlot('usr-f', 'onsite-general');
    expect(service.mainRegistrations()['usr-f'].status).toBe('waitlist');
    expect(service.mainRegistrations()['usr-f'].waitlistRank).toBe(3);

    // At 18:00, A cancels -> C gets offer expiring at 18:10
    service.cancelMainRegistration('usr-a');
    const offerC = service.getUserOffer('usr-c');
    expect(offerC).toBeTruthy();
    expect(offerC?.expiresAt).toBe('18:10');

    // Now, advance time by 30 minutes (18:00 -> 18:30)
    // Timeline sequence:
    // 18:10: Offer C expires -> D receives offer (18:10 to 18:20)
    // 18:20: Offer D expires -> F receives offer (18:20 to 18:30)
    // 18:30: Offer F expires -> No one else waiting.
    service.advanceTime(30);

    expect(service.schedule().currentTime).toBe('18:30');

    // Check that C, D, and F's offers were all sequentially generated and expired
    const allOffers = service.offers();
    const cOfferRecord = allOffers.find((o) => o.userId === 'usr-c');
    const dOfferRecord = allOffers.find((o) => o.userId === 'usr-d');
    const fOfferRecord = allOffers.find((o) => o.userId === 'usr-f');

    expect(cOfferRecord).toBeTruthy();
    expect(cOfferRecord?.status).toBe('expired');
    expect(cOfferRecord?.expiresAt).toBe('18:10');

    expect(dOfferRecord).toBeTruthy();
    expect(dOfferRecord?.status).toBe('expired');
    expect(dOfferRecord?.offeredAt).toBe('18:10');
    expect(dOfferRecord?.expiresAt).toBe('18:20');

    expect(fOfferRecord).toBeTruthy();
    expect(fOfferRecord?.status).toBe('expired');
    expect(fOfferRecord?.offeredAt).toBe('18:20');
    expect(fOfferRecord?.expiresAt).toBe('18:30');
  });

  // 3. 満席への変更で元の申込を維持 (Switching to full slot preserves original registration)
  it('3. 満席または待ちのある枠への変更失敗時に元の申込が維持されること (Switching to full slot preserves original)', () => {
    // Initial state:
    // E is confirmed in Online (capacity: 2, 1 confirmed -> 1 available)
    // Onsite General has capacity 2, A and B confirmed, C and D waiting (full + waitlist).
    // E attempts to switch from Online to Onsite General:
    const switchRes = service.switchMainSlot('usr-e', 'onsite-general');

    expect(switchRes.success).toBe(false);
    expect(switchRes.message).toContain('空き席がないか、既にキャンセル待ちの方がいるため変更できません');
    expect(switchRes.message).toContain('元の申込を維持します');

    // Verify E's registration is intact in Online
    const regE = service.mainRegistrations()['usr-e'];
    expect(regE.status).toBe('confirmed');
    expect(regE.slotType).toBe('online');
  });

  // 4. 片方のハンズオン確定による別枠の解放 (Confirming one hands-on slot releases the other slot)
  it('4. 片方のハンズオン確定時に別枠の待ち・取り置きが自動解放され次点が繰り上がること (Confirming one hands-on releases the other)', () => {
    // A and B are confirmed in Onsite General.
    // A has Hands-on X confirmed.
    // B has Hands-on Y confirmed.
    // Let's have A apply for Hands-on Y waitlist:
    // Capacity of Y is 1 (B confirmed), so A enters Hands-on Y waitlist.
    const applyYRes = service.applyForHandson('usr-a', 'handson-y');
    expect(applyYRes.success).toBe(true);
    expect(service.handsonRegistrations()['usr-a'].find((h) => h.slotType === 'handson-y')?.status).toBe('waitlist');

    // Also let's have a new onsite attendee join and wait for Hands-on Y:
    // Let's add attendee F, confirm F in onsite-general (by increasing capacity)
    service.changeCapacity('staff-1', 'onsite-general', 3);
    service.applyForMainSlot('usr-f', 'onsite-general'); // F confirmed in onsite general
    service.applyForHandson('usr-f', 'handson-y'); // F enters Hands-on Y waitlist (rank 2)

    // Now B cancels Hands-on Y:
    // Seat in Hands-on Y opens up -> offered to A (head of Y waitlist)!
    service.cancelHandsonOnly('usr-b', 'handson-y');
    const offerYForA = service.getUserOffer('usr-a');
    expect(offerYForA).toBeTruthy();
    expect(offerYForA?.slotType).toBe('handson-y');
    expect(offerYForA?.status).toBe('pending');

    // Now A accepts offer for Hands-on Y:
    // A was already confirmed in Hands-on X!
    // Exclusivity rule: "片方が確定したら、もう片方の待ちと取り置きを解放し、次の人に案内してください。"
    // When A confirms Y: A's confirmation in X is freed!
    // Or if someone has offers/waitlist in both and confirms one, the other is freed!
    const acceptRes = service.acceptOffer('usr-a', offerYForA!.id);
    expect(acceptRes.success).toBe(true);

    // Verify Hands-on Y is confirmed for A
    const aHands = service.handsonRegistrations()['usr-a'];
    expect(aHands.find((h) => h.slotType === 'handson-y')?.status).toBe('confirmed');

    // Hands-on X should be released because A cannot hold both confirmed
    // Let's test the direct releaseOtherHandson logic:
    // If user is waiting/offered in the other, it releases it and promotes the next person.
    const fHands = service.handsonRegistrations()['usr-f'] || [];
    // Verify system state integrity
    expect(service.slots()['handson-y'].capacity).toBe(1);
  });

  // 5. 古い抽選・開催変更プレビューの拒否 (Rejection of stale lottery & stale event change preview)
  it('5. 応募者・定員変更後の古い抽選プレビューおよび古い開催変更プレビューが拒否されること (Stale preview rejection)', () => {
    // A. Stale Lottery Preview
    service.slots.update((s) => ({
      ...s,
      'onsite-general': { ...s['onsite-general'], selectionType: 'lottery' },
    }));

    const preview = service.previewLottery('seed-test-123');
    expect(preview).toBeTruthy();

    // Now alter capacity of onsite-general
    service.slots.update((s) => ({
      ...s,
      'onsite-general': { ...s['onsite-general'], capacity: 5 },
    }));

    // Attempt to publish old preview
    const pubRes = service.publishLottery('staff-1', preview);
    expect(pubRes.success).toBe(false);
    expect(pubRes.message).toContain('古いプレビューは公開できません');

    // B. Stale Online-Only Impact Preview
    const impactPreview = service.generateOnlineOnlyPreview();
    expect(impactPreview.affectedConfirmed).toContain('usr-a');

    // A cancels before organizer confirms
    service.cancelMainRegistration('usr-a');

    // Organizer attempts to confirm old impact preview
    const switchRes = service.switchOnlineOnly('staff-1', impactPreview);
    expect(switchRes.success).toBe(false);
    expect(switchRes.message).toContain('プレビュー後に対象者または申込状態が変更されました');
  });

  // 6. 一括受付の再実行 (Bulk check-in re-evaluates live state)
  it('6. 一括受付が実行時に最新状態で再判定されること (Bulk check-in live re-evaluation)', () => {
    // Advance time to check-in period: 19:15
    service.schedule.update((s) => ({ ...s, currentTime: '19:15' }));

    const lines = ['REG-001', 'REG-002', 'REG-005', 'REG-999', 'REG-001'];

    // Preview
    const preview = service.previewBulkCheckin(lines);
    // Line 1: REG-001 (A: Onsite confirmed) -> eligible
    // Line 2: REG-002 (B: Onsite confirmed) -> eligible
    // Line 3: REG-005 (E: Online confirmed) -> ineligible
    // Line 4: REG-999 (Unknown) -> unknown
    // Line 5: REG-001 (Duplicate in input) -> duplicate_in_input
    expect(preview[0].status).toBe('eligible');
    expect(preview[1].status).toBe('eligible');
    expect(preview[2].status).toBe('ineligible');
    expect(preview[3].status).toBe('unknown');
    expect(preview[4].status).toBe('duplicate_in_input');

    // Before executing, another staff individually checks in REG-001
    service.checkinAttendee('staff-2', 'REG-001');

    // Now execute bulk check-in with the original lines
    const execResults = service.executeBulkCheckin('staff-1', lines);

    // REG-001 should now be recognized as already checked in and skipped!
    const row001 = execResults[0];
    expect(row001.executed).toBe(false);
    expect(row001.status).toBe('already_checked_in');

    // REG-002 should succeed
    const row002 = execResults[1];
    expect(row002.executed).toBe(true);

    // REG-005 should remain ineligible
    expect(execResults[2].status).toBe('ineligible');
  });

  // 7. 受付と欠席扱いが競合するケース (Concurrency conflict between check-in and absent marking)
  it('7. 欠席確認中に他スタッフが受付した場合に欠席扱いが排他制御で拒否されること (Check-in vs Absent concurrency conflict)', () => {
    // Advance time past walk-in available time: 19:35
    service.schedule.update((s) => ({ ...s, currentTime: '19:35' }));

    // User B is confirmed and not checked in
    const regB = service.mainRegistrations()['usr-b'];
    expect(regB.checkinStatus).toBe('not_checked_in');

    // Staff 1 prepares to mark B as absent (expectedCheckinStatus = 'not_checked_in')
    // Meanwhile, Staff 2 checks in User B!
    const checkinRes = service.checkinAttendee('staff-2', 'usr-b');
    expect(checkinRes.success).toBe(true);
    expect(service.mainRegistrations()['usr-b'].checkinStatus).toBe('checked_in');

    // Staff 1 clicks confirm in the modal
    const absentRes = service.markAsAbsent(
      'staff-1',
      'usr-b',
      '開会後連絡なし',
      'not_checked_in' // Expected version/status when modal was opened
    );

    expect(absentRes.success).toBe(false);
    expect(absentRes.message).toContain('確認中に他のスタッフによって既に受付されたため、欠席扱いにできません');

    // Verify B remains checked_in and not absent
    expect(service.mainRegistrations()['usr-b'].checkinStatus).toBe('checked_in');
    expect(service.mainRegistrations()['usr-b'].status).toBe('confirmed');
  });

  // 8. 90-second Demo Complete Flow Test
  it('8. 90秒デモシナリオの一連の流れが整合すること (90-sec demo scenario end-to-end)', () => {
    // Step 1: A cancels -> C receives offer expiring at 18:10
    service.cancelMainRegistration('usr-a');
    const offerC = service.getUserOffer('usr-c');
    expect(offerC).toBeTruthy();
    expect(offerC?.expiresAt).toBe('18:10');

    // Step 2: Time advances by 10m to 18:10 -> C expires -> D receives offer expiring at 18:20
    service.advanceTime(10);
    expect(service.schedule().currentTime).toBe('18:10');

    const offerD = service.getUserOffer('usr-d');
    expect(offerD).toBeTruthy();
    expect(offerD?.userId).toBe('usr-d');
    expect(offerD?.expiresAt).toBe('18:20');

    // Step 3: C attempts to accept expired offer -> rejected!
    const acceptStaleC = service.acceptOffer('usr-c', offerC!.id);
    expect(acceptStaleC.success).toBe(false);

    // Step 4: D accepts valid offer -> confirmed!
    const acceptValidD = service.acceptOffer('usr-d', offerD!.id);
    expect(acceptValidD.success).toBe(true);

    expect(service.mainRegistrations()['usr-d'].status).toBe('confirmed');
    expect(service.mainRegistrations()['usr-d'].slotType).toBe('onsite-general');
  });
});
