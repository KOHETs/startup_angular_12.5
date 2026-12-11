import { EventStore } from './event-store';
import { mainEntry } from './event-queries';

describe('デモ状態の保存境界', () => {
  it('別の画面の最新操作を反映し、古い欠席確認を拒否する', async () => {
    const first = new EventStore();
    await first.reset('desk');
    const second = new EventStore();
    const snapshot = first.state();
    const id = mainEntry(snapshot, 'F')!.id;
    await second.run('staff2', { kind: 'check', id }, snapshot.epoch);

    await expectAsync(first.run('staff1', { kind: 'absent', id, reason: '不在' }, snapshot.epoch))
      .toBeRejectedWithError(/受付済み/);
    expect(mainEntry(first.state(), 'F')?.checked).toBeTrue();
    expect(new EventStore().state().history.at(-1)?.actor).toBe('staff2');
  });

  it('保存後の時計・申込・取り置き・通知・履歴を読み戻す', async () => {
    const store = new EventStore();
    await store.reset('standard');
    const epoch = store.state().epoch;
    const id = mainEntry(store.state(), 'A')!.id;
    await store.run('A', { kind: 'cancel', id }, epoch);
    await store.run('C', { kind: 'advance', minutes: 1 }, epoch);
    const restored = new EventStore().state();
    expect(restored.time).toBe(1081);
    expect(mainEntry(restored, 'C')?.offer?.deadline).toBe(1090);
    expect(restored.notices.some(item => item.person === 'C' && item.title === '繰り上げ案内')).toBeTrue();
    expect(restored.history.some(item => item.actor === 'A')).toBeTrue();
  });

  it('データの切り替え前に開いた操作では同じ申込番号を変更できない', async () => {
    const store = new EventStore();
    await store.reset('desk');
    const epoch = store.state().epoch;
    const id = mainEntry(store.state(), 'F')!.id;
    await new EventStore().reset('desk');

    await expectAsync(store.run('staff1', { kind: 'check', id }, epoch)).toBeRejectedWithError(/切り替わりました/);
    expect(mainEntry(store.state(), 'F')?.checked).toBeUndefined();
  });
});
