import { describe, expect, it } from 'vitest';
import { MeetupEngine, MainSignup } from './meetup-engine';

const fresh = () => new MeetupEngine(undefined, false);

describe('MeetupEngine waitlist and stale-operation rules', () => {
  it('refuses an offer at its exact deadline and promotes the next person', () => {
    const app = fresh();
    app.cancel('A');
    const c = app.signupFor('C')!;
    const oldToken = c.offerToken;
    expect(c.offerUntil).toBe(18 * 60 + 10);
    app.advance(10);
    expect(app.acceptOffer('C', oldToken)).toBe(false);
    expect(app.state.signups.find((item) => item.personId === 'C')?.status).toBe('cancelled');
    expect(app.signupFor('D')?.status).toBe('offered');
  });

  it('processes multiple offer expirations in chronological order during a 30-minute jump', () => {
    const app = fresh();
    app.apply('F', 'onsite');
    app.apply('G', 'onsite');
    app.cancel('A');
    app.advance(30);
    expect(app.state.log.filter((entry) => entry.message.includes('案内が期限切れ')).map((entry) => entry.at).sort((a, b) => a - b)).toEqual([18 * 60 + 10, 18 * 60 + 20, 18 * 60 + 30]);
    expect(app.signupFor('G')?.status).toBe('offered');
    expect(app.signupFor('G')?.offerUntil).toBe(18 * 60 + 40);
  });

  it('keeps the original online registration when the full onsite mode cannot be reserved', () => {
    const app = fresh();
    expect(app.switchMode('E', 'onsite')).toBe(false);
    expect(app.signupFor('E')).toMatchObject({ mode: 'online', status: 'confirmed' });
  });

  it('releases a participant’s other workshop and promotes its waiting person after accepting an offer', () => {
    const app = fresh();
    expect(app.applyWorkshop('B', 'X')).toBe(true); // Wait while holding Y.
    expect(app.cancelWorkshop('A', 'X')).toBe(true);
    expect(app.state.workshops.find((item) => item.personId === 'B' && item.workshop === 'X')?.status).toBe('offered');
    expect(app.applyWorkshop('A', 'Y')).toBe(true);
    expect(app.acceptWorkshop('B', 'X')).toBe(true);
    expect(app.state.workshops.find((item) => item.personId === 'B' && item.workshop === 'Y')?.status).toBe('cancelled');
    expect(app.state.workshops.find((item) => item.personId === 'A' && item.workshop === 'Y')?.status).toBe('offered');
  });

  it('rejects an old lottery preview after applicants or capacity changes', () => {
    const app = fresh();
    app.state.signups.forEach((item) => { if (item.mode === 'onsite') item.status = 'cancelled'; });
    app.state.allocation = 'lottery';
    app.apply('A', 'onsite'); app.apply('B', 'onsite'); app.apply('C', 'onsite');
    const first = app.previewLottery();
    expect(app.previewLottery()).toEqual(first);
    app.state.capacity.onsite += 1;
    expect(app.publishLottery(first.fingerprint)).toBe(false);
    const current = app.previewLottery();
    expect(app.publishLottery(current.fingerprint)).toBe(true);
    expect(app.state.notices.filter((notice) => notice.title.startsWith('抽選結果')).length).toBe(3);
    expect(app.publishLottery(current.fingerprint)).toBe(false);
  });

  it('rejects an event-change preview when the affected set changes', () => {
    const app = fresh();
    const preview = app.onsiteImpact();
    app.cancel('A');
    expect(app.endOnsite(preview.fingerprint, '会場設備の都合')).toBe(false);
    expect(app.state.mode).toBe('onsite');
    const refreshed = app.onsiteImpact();
    expect(app.endOnsite(refreshed.fingerprint, '会場設備の都合')).toBe(true);
    expect(app.signupFor('E')?.status).toBe('confirmed');
  });

  it('rechecks every batch row on rerun and keeps duplicate input rows visible', () => {
    const app = fresh();
    app.advance(70);
    const input = 'M-0001\nM-0002\nM-0001\nM-9999';
    expect(app.previewBatch(input).map((row) => row.status)).toEqual(['受付可能', '受付可能', '入力内で重複', '不明']);
    expect(app.runBatch(input).map((row) => row.result)).toEqual(['受付完了', '受付完了', '入力内で重複', '不明']);
    expect(app.runBatch(input).map((row) => row.result)).toEqual(['受付済み', '受付済み', '入力内で重複', '不明']);
    expect(app.state.signups.filter((item) => item.checkedIn)).toHaveLength(2);
  });

  it('refuses a no-show confirmation made stale by another staff member checking in first', () => {
    const app = fresh();
    app.advance(90);
    const b = app.state.signups.find((item) => item.personId === 'B') as MainSignup;
    const oldVersion = b.version;
    expect(app.checkIn(b.id)).toBe(true);
    expect(app.markAbsent(b.id, oldVersion, '遅刻')).toBe(false);
    expect(b.checkedIn).toBe(true);
    expect(b.status).toBe('confirmed');
  });
});
