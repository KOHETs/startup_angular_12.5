export const slots = ['general', 'guest', 'online', 'X', 'Y'] as const;
export type Slot = (typeof slots)[number];
export const labels: Record<Slot, string> = {
  general: '現地一般',
  guest: '登壇者・スタッフ',
  online: 'オンライン',
  X: 'ハンズオン X',
  Y: 'ハンズオン Y',
};
export const people: Record<string, string> = {
  A: '佐藤 葵',
  B: '佐藤 葵',
  C: '高橋 蓮',
  D: '鈴木 凛',
  E: '伊藤 悠',
  F: '田中 澪',
  G: '小林 陽',
  H: '渡辺 空',
};
export const keys = Object.keys(people);
export type Status =
  '確定' | '待ち' | '回答待ち' | '抽選応募' | '終了' | '欠席';
export interface Entry {
  id: number;
  p: string;
  slot: Slot;
  status: Status;
  until?: number;
  endedBecause?: string;
  checked: boolean;
  day?: boolean;
}
export interface Notice {
  id: number;
  p: string;
  body: string;
  read: boolean;
  offer?: number;
  answered?: boolean;
}
export interface State {
  epoch: string;
  now: number;
  start: number;
  close: number;
  desk: number;
  release: number;
  cap: Record<Slot, number>;
  seq: number;
  entries: Entry[];
  notes: Notice[];
  log: { at: number; actor: string; body: string }[];
  mode: string;
  seed: string;
  published: boolean;
  drawVersion: number;
  revision: number;
  venue: string;
  onlineOnly: boolean;
  stopped: Slot[];
  daySeats: number;
}
export const time = (m: number) =>
  [Math.floor(m / 60) % 24, m % 60]
    .map((x) => String(x).padStart(2, '0'))
    .join(':');
export const numberOf = (e: Entry) => 'MB-' + String(e.id).padStart(4, '0');
export const active = (e: Entry) => e.status !== '終了' && e.status !== '欠席';
export const workshop = (k: Slot) => k === 'X' || k === 'Y';
function requireThat(ok: unknown, msg: string): asserts ok {
  if (!ok) throw new Error(msg);
}
export class Desk {
  constructor(
    public s: State,
    public actor: string,
  ) {}
  static create(scene = 'normal'): State {
    const s: State = {
      epoch: crypto.randomUUID(),
      now: 1080,
      start: 1050,
      close: 1140,
      desk: 1150,
      release: 1170,
      cap: { general: 2, guest: 1, online: 2, X: 1, Y: 1 },
      seq: 0,
      entries: [],
      notes: [],
      log: [],
      mode: scene === 'lottery' ? '抽選' : '先着',
      seed: 'meetbase',
      published: false,
      drawVersion: 0,
      revision: 0,
      venue: '渋谷テックラウンジ',
      onlineOnly: false,
      stopped: [],
      daySeats: 0,
    };
    const d = new Desk(s, 'システム');
    if (scene === 'lottery') {
      s.now = 1040;
      for (const p of ['A', 'B', 'C', 'D']) d.add(p, 'general', '抽選応募');
    } else {
      for (const [p, k, st] of [
        ['A', 'general', '確定'],
        ['B', 'general', '確定'],
        ['C', 'general', '待ち'],
        ['D', 'general', '待ち'],
        ['E', 'online', '確定'],
        ['A', 'X', '確定'],
        ['B', 'Y', '確定'],
      ] as const)
        d.add(p, k, st);
      if (scene === 'desk') d.advance(90);
    }
    return s;
  }
  log(body: string) {
    this.s.log.push({ at: this.s.now, actor: this.actor, body });
  }
  note(p: string, body: string, offer?: number) {
    this.s.notes.push({ id: ++this.s.seq, p, body, read: false, offer });
    this.log(p + ' に通知 · ' + body);
  }
  rows(k: Slot) {
    return this.s.entries.filter((e) => e.slot === k && active(e));
  }
  main(p: string) {
    return this.s.entries.find(
      (e) => e.p === p && !workshop(e.slot) && active(e),
    );
  }
  occupied(k: Slot) {
    return this.rows(k).filter((e) => ['確定', '回答待ち'].includes(e.status))
      .length;
  }
  free(k: Slot) {
    return Math.max(0, this.s.cap[k] - this.occupied(k));
  }
  open() {
    return this.s.now >= this.s.start && this.s.now < this.s.close;
  }
  available(k: Slot) {
    return (
      !this.s.stopped.includes(k) && (!this.s.onlineOnly || k === 'online')
    );
  }
  add(p: string, k: Slot, status: Status) {
    const e: Entry = { id: ++this.s.seq, p, slot: k, status, checked: false };
    if (status === '抽選応募') this.s.drawVersion++;
    this.s.entries.push(e);
    this.log(p + ' · ' + labels[k] + ' に' + status);
    if (status === '確定') this.note(p, labels[k] + ' の参加が確定しました');
    return e;
  }
  fill(k: Slot) {
    if (!this.open() || !this.available(k)) return;
    for (const e of this.rows(k).filter((x) => x.status === '待ち')) {
      if (!this.free(k)) break;
      e.status = '回答待ち';
      e.until = Math.min(this.s.now + 10, this.s.close);
      this.note(
        e.p,
        labels[k] + ' の繰り上げ案内 · ' + time(e.until) + 'まで',
        e.id,
      );
    }
  }
  end(e: Entry, why: string) {
    if (e.status === '抽選応募') this.s.drawVersion++;
    e.endedBecause = why;
    e.status = '終了';
    this.log(e.p + ' · ' + labels[e.slot] + ' 解放（' + why + '）');
  }
  clearHands(p: string, except?: Slot) {
    for (const e of this.s.entries.filter(
      (x) => x.p === p && workshop(x.slot) && active(x) && x.slot !== except,
    )) {
      this.end(e, '参加条件の変更');
      this.fill(e.slot);
    }
  }
  apply(p: string, k: Slot) {
    requireThat(
      this.open() && this.available(k) && k !== 'guest',
      'この枠は申込期間外、または募集終了です',
    );
    if (workshop(k)) {
      const main = this.main(p);
      requireThat(
        main?.status === '確定' && main.slot !== 'online',
        '現地参加の確定が必要です',
      );
      requireThat(
        !this.s.entries.some(
          (e) =>
            e.p === p &&
            workshop(e.slot) &&
            active(e) &&
            (e.slot === k || e.status === '確定'),
        ),
        '同時刻の確定または同じ枠の申込があります',
      );
    } else requireThat(!this.main(p), 'イベント本体の有効な申込があります');
    this.fill(k);
    const status =
      k === 'general' && this.s.mode === '抽選' && !this.s.published
        ? '抽選応募'
        : this.free(k)
          ? '確定'
          : '待ち';
    this.add(p, k, status);
    if (workshop(k) && status === '確定') this.clearHands(p, k);
  }
  cancel(id: number, p: string) {
    const e = this.s.entries.find((x) => x.id === id && x.p === p && active(x));
    requireThat(e && !e.checked, '受付済み、または申込が終了しています');
    this.end(e, 'キャンセル');
    if (!workshop(e.slot)) this.clearHands(p);
    this.fill(e.slot);
  }
  respond(p: string, notice: number, yes: boolean) {
    const n = this.s.notes.find((x) => x.id === notice && x.p === p);
    const e = this.s.entries.find((x) => x.id === n?.offer);
    requireThat(n && e, 'この案内は存在しません');
    requireThat(!n.answered, 'この案内は回答済みです');
    requireThat(
      e.status === '回答待ち',
      'この案内は終了しています（' + (e.endedBecause || e.status) + '）',
    );
    requireThat(this.open() && this.s.now < e.until!, 'この案内は期限切れです');
    n.answered = true;
    n.read = true;
    if (yes) {
      e.status = '確定';
      this.note(p, labels[e.slot] + ' の参加が確定しました');
      if (workshop(e.slot)) this.clearHands(p, e.slot);
    } else {
      this.end(e, '辞退');
      this.fill(e.slot);
    }
  }
  advance(minutes: number) {
    const end = this.s.now + minutes;
    while (this.s.now < end) {
      const deadlines = this.s.entries
        .filter((e) => e.status === '回答待ち' && e.until! > this.s.now)
        .map((e) => e.until!);
      this.s.now = Math.min(
        end,
        ...deadlines,
        ...[this.s.close].filter((t) => t > this.s.now),
      );
      for (const e of this.s.entries.filter(
        (e) => e.status === '回答待ち' && e.until! <= this.s.now,
      )) {
        this.end(e, '期限切れ');
        this.note(e.p, labels[e.slot] + ' の案内が期限切れになりました');
      }
      if (this.s.now === this.s.close)
        for (const e of this.s.entries.filter(
          (e) => active(e) && e.status !== '確定',
        ))
          this.end(e, '募集締切');
      for (const k of slots) this.fill(k);
    }
    this.log('デモ時刻を ' + minutes + ' 分進めました');
  }
  switchRoute(p: string, k: 'online' | 'general') {
    const e = this.main(p);
    requireThat(
      this.open() &&
        this.available(k) &&
        e?.status === '確定' &&
        e.slot !== k &&
        !e.checked,
      '参加方法を変更できません',
    );
    requireThat(
      this.free(k) &&
        !this.rows(k).some((x) => x.status === '待ち') &&
        (k !== 'general' || this.s.mode === '先着' || this.s.published),
      '変更先が満席・待ちあり・抽選未公開です',
    );
    this.cancel(e.id, p);
    this.add(p, k, '確定');
  }
  capacity(k: Slot, n: number) {
    requireThat(Number.isSafeInteger(n) && n >= 0, '定員は0以上の整数です');
    requireThat(this.available(k), '中止済みの枠です');
    if (k === 'general' && this.s.cap[k] !== n) this.s.drawVersion++;
    this.s.cap[k] = n;
    this.log(labels[k] + ' の定員を ' + n + ' に変更');
    this.fill(k);
  }
  transfer() {
    requireThat(
      this.available('guest') && this.free('guest') > 0,
      '移管できる確保枠がありません',
    );
    this.capacity('guest', this.s.cap.guest - 1);
    this.capacity('general', this.s.cap.general + 1);
  }
  invite(p: string, minutes: number) {
    requireThat(
      this.open() &&
        this.available('guest') &&
        this.free('guest') &&
        !this.main(p) &&
        Number.isInteger(minutes) &&
        minutes > 0,
      '空席、対象者の申込、招待期限を確認してください',
    );
    const e = this.add(p, 'guest', '回答待ち');
    e.until = Math.min(this.s.now + minutes, this.s.close);
    this.note(p, '登壇者・スタッフ招待 · ' + time(e.until) + 'まで', e.id);
  }
  stop(k: Slot) {
    requireThat(workshop(k) && this.available(k), '中止済みです');
    this.s.stopped.push(k);
    for (const e of this.rows(k)) {
      this.end(e, 'ハンズオン中止');
      this.note(e.p, labels[k] + ' は中止になりました');
    }
    this.log(labels[k] + ' 中止');
  }
  setMode(mode: string) {
    requireThat(this.s.now < this.s.start, '方式の変更は募集開始前までです');
    if (this.s.mode === mode) return;
    this.s.drawVersion++;
    this.s.mode = mode;
    this.rows('general').forEach((e, i) => {
      e.status =
        mode === '抽選' ? '抽選応募' : i < this.s.cap.general ? '確定' : '待ち';
      this.note(e.p, '募集方式を' + mode + 'に変更 · ' + e.status);
    });
    this.log('一般枠を' + mode + '方式に変更');
  }
  setSeed(seed: string) {
    requireThat(!this.s.published, '公開済みです');
    if (this.s.seed === seed) return;
    this.s.seed = seed;
    this.s.drawVersion++;
    this.log('抽選シード変更');
  }
  lottery() {
    const list = this.rows('general')
      .filter((e) => e.status === '抽選応募')
      .sort((a, b) => a.p.localeCompare(b.p));
    let h = 2166136261;
    for (const c of this.s.seed) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
    for (let i = list.length - 1; i > 0; i--) {
      h = (Math.imul(h, 1664525) + 1013904223) >>> 0;
      const j = h % (i + 1);
      [list[i], list[j]] = [list[j], list[i]];
    }
    return {
      version: this.s.drawVersion,
      seed: this.s.seed,
      cap: this.s.cap.general,
      ids: list.map((e) => e.id),
    };
  }
  publish(snapshot: string) {
    if (this.s.published) return;
    const draw = this.lottery();
    requireThat(
      this.s.mode === '抽選' &&
        this.available('general') &&
        this.open() &&
        JSON.stringify(draw) === snapshot,
      '応募者・定員・シードまたは募集状態が変わりました。再プレビューしてください',
    );
    this.s.published = true;
    const ordered = draw.ids.map((id) =>
      this.s.entries.find((e) => e.id === id)!,
    );
    this.s.entries = this.s.entries
      .filter((e) => !draw.ids.includes(e.id))
      .concat(ordered);
    ordered.forEach((e, i) => {
      e.status = i < draw.cap ? '確定' : '待ち';
      this.note(
        e.p,
        '抽選結果 · ' +
          (e.status === '確定'
            ? '当選'
            : 'キャンセル待ち ' + (i - draw.cap + 1) + '番'),
      );
    });
    this.log('抽選結果を公開');
  }
  impact(kind: string) {
    return this.s.entries
      .filter((e) => active(e) && (kind === 'venue' || e.slot !== 'online'))
      .map((e) => ({ id: e.id, p: e.p, slot: e.slot, status: e.status }));
  }
  change(kind: string, value: string, preview: string, revision: number) {
    const rows = this.impact(kind);
    requireThat(
      JSON.stringify(rows) === preview,
      '対象者または申込状態が変わりました。再プレビューしてください',
    );
    requireThat(value.trim(), '会場名または変更理由を入力してください');
    if (kind === 'venue' && this.s.venue === value) return;
    requireThat(
      this.s.revision === revision,
      '開催情報が更新されました。再プレビューしてください',
    );
    if (kind === 'venue') {
      this.s.venue = value;
    } else {
      requireThat(
        this.s.now < this.s.desk && !this.s.onlineOnly,
        '受付開始後または変更済みです',
      );
      this.s.onlineOnly = true;
      for (const e of this.s.entries.filter(
        (e) => active(e) && e.slot !== 'online',
      ))
        this.end(e, value);
    }
    this.s.revision++;
    const body = (kind === 'venue' ? '会場変更 · ' : '現地開催中止 · ') + value;
    this.log(body);
    for (const p of new Set(rows.map((r) => r.p))) this.note(p, body);
  }
  deskReason(e?: Entry) {
    if (!e) return '不明';
    if (e.checked && active(e)) return '受付済み';
    if (this.s.now < this.s.desk) return '対象外（受付開始前）';
    if (e.slot === 'online' || workshop(e.slot) || e.status !== '確定')
      return '対象外（' + labels[e.slot] + '・' + e.status + '）';
    return '受付可能';
  }
  batch(input: string, execute = false) {
    const seen = new Set<string>();
    return input
      .split(/\r?\n/)
      .map((t) => t.trim())
      .filter(Boolean)
      .map((id) => {
        const e = this.s.entries.find((x) => numberOf(x) === id);
        let result = seen.has(id) ? '入力内で重複' : this.deskReason(e);
        seen.add(id);
        if (execute && e && result === '受付可能') {
          e.checked = true;
          this.log(e.p + ' · ' + id + ' 受付');
          result = '受付完了';
        }
        return { id, result };
      });
  }
  undo(id: number, reason: string) {
    const e = this.s.entries.find((x) => x.id === id);
    requireThat(
      e?.checked && reason.trim(),
      '受付状態と取消理由を確認してください',
    );
    e.checked = false;
    this.log(e.p + ' 受付取消 · ' + reason);
  }
  absent(id: number, reason: string) {
    const e = this.s.entries.find((x) => x.id === id);
    requireThat(e, 'この申込は存在しません');
    requireThat(!e.checked, '受付済みに変わったため欠席にできません');
    requireThat(
      this.s.now >= this.s.release &&
        e.status === '確定' &&
        e.slot === 'general' &&
        !e.day,
      '欠席扱いの対象外です',
    );
    requireThat(reason.trim(), '欠席理由を入力してください');
    e.status = '欠席';
    this.clearHands(e.p);
    this.s.daySeats++;
    this.log(e.p + ' 欠席 → 当日受付枠へ移管 · ' + reason);
  }
  walkin(p: string) {
    requireThat(
      this.s.daySeats > 0 &&
        this.free('general') &&
        this.s.now >= this.s.release &&
        !this.main(p) &&
        !this.s.entries.some((e) => e.p === p && e.status === '欠席'),
      '当日枠がないか、対象外の参加者です',
    );
    const e = this.add(p, 'general', '確定');
    e.checked = true;
    e.day = true;
    this.s.daySeats--;
    this.log(p + ' 当日受付');
  }
}
