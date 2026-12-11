import { Component, ChangeDetectorRef, inject } from '@angular/core';
import { FormsModule } from '@angular/forms';
import {
  Desk,
  State,
  Slot,
  Entry,
  people,
  slots,
  keys,
  labels,
  time,
  numberOf,
  workshop,
  active,
} from './model';
import { Icon } from './icon';
const store = 'meetbase-event-v1';
@Component({
  selector: 'app-root',
  imports: [FormsModule, Icon],
  templateUrl: './app.html',
})
export class App {
  private cd = inject(ChangeDetectorRef);
  d = new Desk(this.read(), '運営 1');
  page = '概要';
  actor = '運営 1';
  menu = false;
  msg = '';
  problem = false;
  keys = keys;
  people = people;
  slots = slots;
  labels = labels;
  time = time;
  num = numberOf;
  workshop = workshop;
  nav = [
    ['概要', 'grid'],
    ['募集管理', 'ticket'],
    ['開催変更', 'flag'],
    ['当日受付', 'desk'],
    ['操作履歴', 'activity'],
  ];
  slotIcons = ['users', 'ticket', 'monitor', 'layers', 'layers'];
  colors = ['blue', 'purple', 'cyan', 'amber', 'pink'];
  target = 'F';
  minutes = 10;
  slot: Slot = 'general';
  count = 2;
  query = '';
  bulk = '';
  batchRows: { id: string; result: string }[] = [];
  draw = '';
  order = '';
  kind = 'venue';
  value = '';
  preview?: {
    kind: string;
    value: string;
    revision: number;
    rows: ReturnType<Desk['impact']>;
  };
  recipients = '';
  reason = '';
  absence?: number;
  clockDraft: string[] = [];
  drawSeed = '';
  modal = '';
  source = '';
  snippet = '';
  resetScene = '';
  constructor() {
    if (!localStorage.getItem(store)) this.save(this.s);
    this.drawSeed = this.s.seed;
    window.addEventListener('storage', (e) => {
      if (e.key === store) {
        const latest = this.read();
        if (latest.epoch !== this.s.epoch) {
          this.absence = undefined;
          this.draw = '';
          this.preview = undefined;
          this.batchRows = [];
          this.modal = '';
          this.msg = 'デモが初期化されました。操作対象を再確認してください';
          this.problem = true;
        }
        this.drawSeed = latest.seed;
        this.d = new Desk(latest, this.actor);
        this.cd.markForCheck();
      }
    });
  }
  read(): State {
    const raw = localStorage.getItem(store);
    return raw ? JSON.parse(raw) : Desk.create();
  }
  save(s: State) {
    localStorage.setItem(store, JSON.stringify(s));
  }
  get s() {
    return this.d.s;
  }
  get staff() {
    return !keys.includes(this.actor);
  }
  get phase() {
    return this.d.open()
      ? '募集中'
      : this.s.now < this.s.start
        ? '募集開始前'
        : this.s.now >= this.s.desk
          ? '受付中'
          : '募集締切';
  }
  get totals() {
    const main = this.s.entries.filter((e) => !workshop(e.slot));
    return [
      main.filter((e) => e.status === '確定' && e.slot !== 'online').length,
      main.filter((e) => e.status === '確定' && e.slot === 'online').length,
      main.filter((e) => e.status === '待ち').length,
      main.filter((e) => e.status === '回答待ち').length,
    ];
  }
  get counts() {
    return this.slots.map((k) => ({
      k,
      used: this.d.occupied(k),
      waiting: this.d.rows(k).filter((e) => e.status === '待ち').length,
      cap: this.s.cap[k],
    }));
  }
  get mine() {
    return this.s.entries.filter((e) => e.p === this.actor && active(e));
  }
  get notices() {
    return this.s.notes
      .filter((n) => n.p === this.actor)
      .slice()
      .reverse();
  }
  get search() {
    return this.s.entries.filter(
      (e) =>
        !workshop(e.slot) &&
        (numberOf(e).includes(this.query.trim().toUpperCase()) ||
          people[e.p].includes(this.query.trim()) ||
          e.p === this.query.trim()),
    );
  }
  go(p: string) {
    this.page = p;
    this.menu = false;
    this.msg = '';
    this.modal = '';
  }
  identity(p: string) {
    this.actor = p;
    this.d.actor = p;
    this.go(this.staff ? '概要' : '参加者ページ');
    this.absence = undefined;
  }
  async run(fn: (d: Desk) => void, message = '操作を反映しました') {
    const epoch = this.s.epoch,
      actor = this.actor;
    try {
      await navigator.locks.request(store, () => {
        const d = new Desk(this.read(), actor);
        if (epoch !== d.s.epoch)
          throw Error('デモデータが切り替わりました。再確認してください');
        if (actor !== this.actor) throw Error('操作する人が変わりました');
        fn(d);
        this.save(d.s);
        this.d = d;
      });
      this.problem = false;
      this.msg = message;
    } catch (e) {
      this.d = new Desk(this.read(), this.actor);
      this.msg = (e as Error).message;
      this.problem = true;
    }
    this.cd.markForCheck();
  }
  reset() {
    this.modal = '';
    const scene = this.resetScene;
    return this.run((d) => {
      d.s = Desk.create(scene);
      this.draw = '';
      this.preview = undefined;
      this.batchRows = [];
      this.absence = undefined;
      this.actor = '運営 1';
      this.go(
        scene === 'desk'
          ? '当日受付'
          : scene === 'lottery'
            ? '募集管理'
            : '概要',
      );
      this.drawSeed = d.s.seed;
    }, 'デモデータを読み込みました');
  }
  advance(n: number) {
    return this.run((d) => d.advance(n), n + '分進めました');
  }
  cancel(id: number) {
    return this.run(
      (d) => d.cancel(id, this.actor),
      '申込をキャンセルしました',
    );
  }
  apply(k: Slot) {
    return this.run((d) => d.apply(this.actor, k));
  }
  route(k: 'online' | 'general') {
    return this.run((d) => d.switchRoute(this.actor, k));
  }
  reply(n: number, yes: boolean) {
    return this.run((d) => d.respond(this.actor, n, yes));
  }
  readNote(n: number) {
    return this.run((d) => {
      const item = d.s.notes.find((i) => i.p === this.actor && i.id === n);
      if (item) item.read = true;
    }, '既読にしました');
  }
  capacity() {
    return this.run((d) => d.capacity(this.slot, this.count));
  }
  transfer() {
    return this.run((d) => d.transfer());
  }
  invite() {
    return this.run((d) => d.invite(this.target, this.minutes));
  }
  stop(k: Slot) {
    return this.run((d) => d.stop(k));
  }
  mode(m: string) {
    return this.run((d) => d.setMode(m));
  }
  seed() {
    return this.run((d) => d.setSeed(this.drawSeed));
  }
  lottery() {
    const l = this.d.lottery();
    this.draw = JSON.stringify(l);
    this.order = l.ids
      .map(
        (id, i) =>
          i +
          1 +
          '位 ' +
          this.s.entries.find((e) => e.id === id)!.p +
          '（' +
          (i < l.cap ? '当選' : '待ち') +
          '）',
      )
      .join('　');
  }
  publish() {
    return this.run((d) => d.publish(this.draw));
  }
  impact() {
    const rows = this.d.impact(this.kind);
    this.preview = {
      kind: this.kind,
      value: this.value,
      revision: this.s.revision,
      rows,
    };
    this.recipients =
      rows
        .map((r) => r.p + ' · ' + labels[r.slot] + ' / ' + r.status)
        .join('、') || '対象なし';
  }
  async change() {
    const p = this.preview;
    if (!p) return;
    await this.run((d) => {
      if (p.kind !== this.kind || p.value !== this.value)
        throw Error('下書きが変わりました。再プレビューしてください');
      d.change(this.kind, this.value, JSON.stringify(p.rows), p.revision);
      this.preview = undefined;
    }, '開催変更を公開しました');
    if (this.problem && this.preview) {
      this.impact();
      this.msg += ' 最新の内容を表示しました。';
      this.cd.markForCheck();
    }
  }
  batch(execute: boolean) {
    if (execute)
      return this.run((d) => {
        this.batchRows = d.batch(this.bulk, true);
      }, '一括受付を再判定しました');
    this.batchRows = this.d.batch(this.bulk);
    return Promise.resolve();
  }
  check(e: Entry) {
    return this.run((d) => {
      const r = d.batch(numberOf(e), true)[0];
      if (r.result !== '受付完了') throw Error(r.result);
    }, '受付しました');
  }
  undo(id: number) {
    return this.run((d) => d.undo(id, this.reason));
  }
  absent() {
    const id = this.absence!;
    this.absence = undefined;
    return this.run((d) => d.absent(id, this.reason), '欠席を反映しました');
  }
  walkin() {
    return this.run((d) => d.walkin(this.target));
  }
  csv() {
    const rows = this.s.entries.filter(
      (e) => !workshop(e.slot) && e.slot !== 'online' && e.status === '確定',
    );
    const blob = new Blob(
      [
        '\ufeff申込番号,名前,受付状態\r\n' +
          rows
            .map((e) =>
              [
                numberOf(e),
                people[e.p],
                e.checked ? '受付済み' : '未受付',
              ].join(','),
            )
            .join('\r\n'),
      ],
      { type: 'text/csv;charset=utf-8' },
    );
    const url = URL.createObjectURL(blob),
      a = document.createElement('a');
    a.href = url;
    a.download = 'meetbase-checkin.csv';
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  settings() {
    this.clockDraft = [
      this.s.start,
      this.s.close,
      this.s.desk,
      this.s.release,
    ].map(time);
    this.go('デモ設定');
  }
  setTimes() {
    const t = this.clockDraft.map((x) => {
      const [h, m] = x.split(':').map(Number);
      return h * 60 + m;
    });
    return this.run((d) => {
      if (
        t.some((x) => !Number.isFinite(x)) ||
        !(t[0] < t[1] && t[1] <= t[2] && t[2] <= t[3]) ||
        d.s.now >= d.s.close ||
        t[1] <= d.s.now ||
        (d.s.now >= d.s.start && t[0] > d.s.now)
      )
        throw Error(
          '時刻の順序を確認してください。経過済みの募集期間は巻き戻せません',
        );
      [d.s.start, d.s.close, d.s.desk, d.s.release] = t;
      for (const e of d.s.entries.filter((e) => e.status === '回答待ち'))
        e.until = Math.min(e.until!, t[1]);
      d.log('イベント時刻を変更');
    });
  }
  async code(name: string) {
    this.snippet = '読み込み中…';
    this.source = 'src/model.ts · Desk.' + name;
    this.modal = 'コード';
    const txt = await (await fetch('source/model.ts')).text();
    const lines = txt.split('\n');
    const i = lines.findIndex((x) => x.startsWith('  ' + name + '('));
    let j = i + 1;
    while (j < lines.length && !/^  \w+\(|^}/.test(lines[j])) j++;
    this.snippet = lines
      .slice(i, j)
      .map((x, n) => i + n + 1 + '  ' + x)
      .join('\n');
    this.cd.markForCheck();
  }
}
