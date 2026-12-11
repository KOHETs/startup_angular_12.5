import {
  type Actor, type Entry, type Notice, type Person, type State, type Track,
  actorLabel, clock, isActive, isWorkshop, labels, onsiteConfirmed, recruitment,
} from './event-state';
import { mainEntry, queue, seats } from './event-queries';

export function requireRule(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

export class Registration {
  readonly changes: string[] = [];
  constructor(readonly state: State) {}

  record(actor: Actor | 'system', action: string, from = 0) {
    const { state } = this;
    state.history.push({ id: ++state.seq, time: state.time, actor, action, changes: this.changes.slice(from) });
  }

  notice(person: Person, title: string, detail: string, offer?: Notice['offer']) {
    const { state } = this;
    state.notices.push({
      id: `${state.epoch}:notice:${++state.seq}`, person, title, detail, offer, read: false, time: state.time,
    });
    this.changes.push(`${actorLabel(person)}へ通知「${title}」`);
  }

  add(person: Person, track: Track, status: Entry['status']) {
    const order = ++this.state.seq;
    const entry: Entry = { id: `MT-${100 + order}`, order, person, track, status };
    this.state.entries.push(entry);
    if (status === 'applied') this.state.lotteryRevision++;
    this.changes.push(`${person} ${labels[track]} ${entry.id}`);
    return entry;
  }

  issue(entry: Entry, deadline: number, invitation = false) {
    const { state } = this;
    entry.status = 'offered';
    entry.offer = { id: `${state.epoch}:offer:${++state.seq}`, deadline };
    this.changes.push(`${entry.person}の${labels[entry.track]}を${clock(deadline)}まで取り置き`);
    this.notice(entry.person, invitation ? '登壇者・スタッフ招待' : '繰り上げ案内',
      `${labels[entry.track]}を${clock(deadline)}まで取り置きしています。`, entry.offer);
  }

  answer(entry: Entry, answer: NonNullable<Notice['answer']>) {
    const notice = this.state.notices.find(item => item.offer?.id === entry.offer?.id && item.offer);
    if (notice) notice.answer = answer;
    delete entry.offer;
  }

  end(entry: Entry, reason: string, answer: NonNullable<Notice['answer']> = '終了') {
    if (entry.status === 'applied') this.state.lotteryRevision++;
    if (entry.offer) this.answer(entry, answer);
    entry.status = 'ended';
    entry.reason = reason;
    this.changes.push(`${entry.person}の${labels[entry.track]}を解放（${reason}）`);
  }

  promote(track: Track) {
    const { state } = this;
    if (!recruitment(state) || track === 'reserved' || (state.onlineOnly && track !== 'online') ||
      (isWorkshop(track) && state.stopped.includes(track)) ||
      (track === 'onsite' && state.mode === 'lottery' && !state.published)) return;
    const waiting = queue(state, track);
    for (const entry of waiting.slice(0, seats(state, track).free)) {
      this.issue(entry, Math.min(state.time + 10, state.closeAt));
    }
  }

  releaseWorkshops(person: Person, reason: string, keep?: Track) {
    const freed = new Set<Track>();
    for (const entry of this.state.entries) {
      if (entry.person === person && isWorkshop(entry.track) && entry.track !== keep && isActive(entry)) {
        this.end(entry, reason);
        this.notice(person, 'ハンズオン申込終了', `${labels[entry.track]}：${reason}`);
        freed.add(entry.track);
      }
    }
    for (const track of freed) this.promote(track);
  }

  confirm(entry: Entry, title = '申込確定') {
    if (entry.offer) this.answer(entry, '承諾');
    entry.status = 'confirmed';
    this.changes.push(`${entry.person}の${labels[entry.track]}を確定`);
    this.notice(entry.person, title, `${labels[entry.track]}の申込番号は ${entry.id} です。`);
    if (isWorkshop(entry.track)) {
      this.releaseWorkshops(entry.person, `${labels[entry.track]}の参加確定`, entry.track);
    }
  }

  apply(person: Person, track: Exclude<Track, 'reserved'>) {
    const { state } = this;
    requireRule(recruitment(state), '現在は募集時間外です');
    requireRule(track === 'online' || !state.onlineOnly, '現地開催は中止されました');
    const current = mainEntry(state, person);
    if (isWorkshop(track)) {
      requireRule(current && onsiteConfirmed(current), '現地確定者のみ申し込めます');
      requireRule(!state.stopped.includes(track), 'このハンズオンは中止されました');
      requireRule(!state.entries.some(entry => entry.person === person && isWorkshop(entry.track) &&
        isActive(entry) && (entry.track === track || entry.status === 'confirmed')),
      '同じ枠に申込済みか、片方のハンズオンがすでに確定しています');
    } else {
      requireRule(!current, 'イベント本体に有効な申込があります');
    }
    if (track === 'onsite' && state.mode === 'lottery' && !state.published) {
      this.add(person, track, 'applied');
      return;
    }
    this.promote(track);
    const entry = this.add(person, track, 'waiting');
    if (seats(state, track).free > 0 && queue(state, track)[0]?.id === entry.id) this.confirm(entry);
  }

  cancel(person: Person, id: string) {
    const entry = this.state.entries.find(item => item.id === id && item.person === person && isActive(item));
    requireRule(entry, 'この申込はすでに終了しています');
    requireRule(!entry.checked, '受付済みの申込はキャンセルできません');
    requireRule(entry.status !== 'offered', '回答待ちの申込は案内から辞退してください');
    const leavesOnsite = onsiteConfirmed(entry);
    this.end(entry, '本人キャンセル');
    if (leavesOnsite) this.releaseWorkshops(person, '現地参加のキャンセル');
    this.promote(entry.track);
  }

  switchAttendance(person: Person, target: 'onsite' | 'online') {
    const { state } = this;
    requireRule(recruitment(state), '募集締切後は参加方法を変更できません');
    const current = mainEntry(state, person);
    requireRule(current?.status === 'confirmed' && current.track !== target, '変更できる確定申込がありません');
    requireRule(target !== 'onsite' || (!state.onlineOnly && (state.mode === 'first' || state.published)),
      '現地への変更は現地開催中で抽選公開後に可能です');
    requireRule(queue(state, target).length === 0 && seats(state, target).free > 0,
      '変更先に空席がないか、待っている人がいます。元の申込を維持しました');
    const wasOnsite = onsiteConfirmed(current);
    this.confirm(this.add(person, target, 'waiting'), '参加方法変更');
    this.end(current, '参加方法変更');
    if (wasOnsite) this.releaseWorkshops(person, 'オンラインへ変更');
    this.promote(current.track);
  }

  respond(person: Person, offerId: string, accept: boolean) {
    const { state } = this;
    const entry = state.entries.find(item => item.person === person && item.offer?.id === offerId);
    if (!entry) {
      const original = state.notices.find(item => item.person === person && item.offer?.id === offerId);
      throw new Error(original?.answer ? `この案内は「${original.answer}」です。通知ごとに回答できます` :
        'この案内は現在有効ではありません。最新の通知を確認してください');
    }
    requireRule(recruitment(state) && entry.offer && state.time < entry.offer.deadline, '案内の回答期限が過ぎました');
    if (accept) this.confirm(entry);
    else {
      this.end(entry, '案内を辞退', '辞退');
      this.promote(entry.track);
    }
  }

  advance(minutes: number) {
    const { state } = this;
    const target = state.time + minutes;
    while (state.time < target) {
      const cutoff = state.closeAt > state.time ? state.closeAt : Infinity;
      const offers = state.entries.filter(entry => entry.offer && entry.offer.deadline > state.time);
      const next = Math.min(cutoff, ...offers.map(entry => entry.offer!.deadline));
      if (next > target) break;
      state.time = next;
      const from = this.changes.length;
      const freed = new Set<Track>();
      for (const entry of state.entries) {
        if (entry.offer && entry.offer.deadline <= next) {
          this.end(entry, '回答期限切れ', '期限切れ');
          this.notice(entry.person, '期限切れ', `${labels[entry.track]}の回答期限が過ぎました。`);
          freed.add(entry.track);
        } else if (next === cutoff && (entry.status === 'waiting' || entry.status === 'applied')) {
          this.end(entry, '募集締切');
          this.notice(entry.person, '募集締切', `${labels[entry.track]}の申込を終了しました。`);
        }
      }
      for (const track of freed) this.promote(track);
      this.record('system', next === cutoff ? '募集締切' : '回答期限の処理', from);
    }
    state.time = target;
  }
}
