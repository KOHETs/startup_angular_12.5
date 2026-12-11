import { EventStore, STORAGE_KEY } from './event-store';

describe('EventStore(保存・復元・別タブ)', () => {
  beforeEach(() => localStorage.clear());

  it('再読み込み後に、時刻・申込・待ち順・取り置き・通知・履歴を復元する', () => {
    const first = new EventStore();
    first.dispatch({ kind: 'participant', id: 'A' }, { type: 'cancelEntry', entryId: 'R-0001' });
    first.dispatch({ kind: 'system' }, { type: 'advanceTime', minutes: 1 });

    const reloaded = new EventStore();
    expect(reloaded.state()).toEqual(first.state());
    expect(reloaded.state().offers.filter((o) => o.status === 'pending')).toHaveLength(1);
  });

  it('別タブの変更をまだ受け取っていないタブからの操作も、保存済みの最新状態で判定する', () => {
    const tabA = new EventStore();
    const tabB = new EventStore();
    tabB.dispatch({ kind: 'participant', id: 'A' }, { type: 'cancelEntry', entryId: 'R-0001' });
    // tabA never got a storage event: its signal still shows A as confirmed.
    expect(tabA.state().entries.find((e) => e.id === 'R-0001')!.status).toBe('confirmed');

    const stale = tabA.dispatch(
      { kind: 'participant', id: 'A' },
      { type: 'cancelEntry', entryId: 'R-0001' },
    );
    expect(stale.ok).toBe(false);
    expect(tabA.state().entries.find((e) => e.id === 'R-0001')!.status).toBe('ended');
  });

  it('初期状態に戻せる。壊れた保存データは標準シナリオで始める', () => {
    const store = new EventStore();
    store.dispatch({ kind: 'participant', id: 'A' }, { type: 'cancelEntry', entryId: 'R-0001' });
    store.reset('standard');
    expect(store.state().entries.find((e) => e.id === 'R-0001')!.status).toBe('confirmed');
    expect(store.state().history.some((op) => op.command === 'cancelEntry')).toBe(false);

    localStorage.setItem(STORAGE_KEY, '{broken');
    expect(new EventStore().state().scenario).toBe('standard');
  });
});
