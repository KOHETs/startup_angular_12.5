import {
  type Actor, type Entry, type Person, type State, type Track, type Workshop,
  actorLabel, clock, isActive, isStaff, labels, recruitment,
} from './event-state';
import {
  absenceIssue, bulkPreview, checkInIssue, daySeats, lotteryPreview, mainEntry,
  onlinePreview, seats, venueRecipients,
} from './event-queries';
import { Registration, requireRule } from './registration';

export type Command =
  | { kind: 'advance'; minutes: 1 | 10 | 30 }
  | { kind: 'apply'; track: Exclude<Track, 'reserved'> }
  | { kind: 'cancel'; id: string }
  | { kind: 'switch'; track: 'onsite' | 'online' }
  | { kind: 'respond'; id: string; accept: boolean }
  | { kind: 'read'; id: string }
  | { kind: 'mode'; mode: State['mode'] }
  | { kind: 'seed'; seed: number }
  | { kind: 'lottery'; token: string }
  | { kind: 'invite'; person: Person; minutes: number }
  | { kind: 'transfer'; count: number }
  | { kind: 'capacity'; track: Track; count: number }
  | { kind: 'stop'; track: Workshop }
  | { kind: 'draft'; text: string }
  | { kind: 'venue'; token: string }
  | { kind: 'onlineOnly'; token: string; reason: string }
  | { kind: 'check'; id: string }
  | { kind: 'undo'; id: string; reason: string }
  | { kind: 'bulk'; text: string }
  | { kind: 'absent'; id: string; reason: string }
  | { kind: 'walkIn'; person: Person };

export interface Result {
  message: string;
  rows?: ReturnType<typeof bulkPreview>;
}

export function venuePreview(state: State) {
  const recipients = venueRecipients(state);
  return { text: state.venueDraft, recipients, token: JSON.stringify([state.epoch, state.venueDraftRevision, state.venueDraft, recipients]) };
}

function reasonText(value: string) {
  const text = value.trim();
  requireRule(text, '理由を入力してください');
  return text;
}

function checkIn(registration: Registration, entry: Entry) {
  entry.checked = true;
  registration.changes.push(`${actorLabel(entry.person)} ${entry.id} を受付`);
}

const findEntry = (state: State, id: string) => {
  const entry = state.entries.find(item => item.id === id);
  requireRule(entry, '申込番号が見つかりません');
  return entry;
};

export function execute(state: State, actor: Actor, command: Command): Result {
  const registration = new Registration(state);
  const complete = (message: string, rows?: Result['rows']) => {
    registration.record(actor, message);
    return { message, rows };
  };

  if (command.kind === 'advance') {
    registration.advance(command.minutes);
    registration.record(actor, `時計を${command.minutes}分進めました（${clock(state.time)}）`,
      registration.changes.length);
    return { message: `デモ時刻 ${clock(state.time)}` };
  }
  if (!isStaff(actor)) {
    switch (command.kind) {
      case 'apply':
        registration.apply(actor, command.track);
        return complete(`${labels[command.track]}に申し込みました`);
      case 'cancel':
        registration.cancel(actor, command.id);
        return complete('申込をキャンセルしました');
      case 'switch':
        registration.switchAttendance(actor, command.track);
        return complete(`${labels[command.track]}へ変更しました`);
      case 'respond':
        registration.respond(actor, command.id, command.accept);
        return complete(command.accept ? '案内を承諾しました' : '案内を辞退しました');
      case 'read': {
        const notice = state.notices.find(item => item.id === command.id && item.person === actor);
        requireRule(notice, '通知が見つかりません');
        if (notice.read) return { message: '既読です' };
        notice.read = true;
        registration.changes.push(`通知「${notice.title}」`);
        return complete('通知を既読にしました');
      }
      default:
        throw new Error('運営スタッフ専用の操作です');
    }
  }

  switch (command.kind) {
    case 'mode':
      requireRule(state.time < state.openAt, '募集開始後は方式を変更できません');
      if (state.mode !== command.mode) {
        state.mode = command.mode;
        state.lotteryRevision++;
      }
      return complete(command.mode === 'first' ? '現地一般を先着方式に設定しました' : '現地一般を抽選方式に設定しました');
    case 'seed':
      requireRule(state.mode === 'lottery' && !state.published && state.time < state.closeAt,
        '公開後または募集締切後はシードを変更できません');
      requireRule(Number.isSafeInteger(command.seed), 'シードは整数で入力してください');
      if (state.seed !== command.seed) {
        state.seed = command.seed;
        state.lotteryRevision++;
      }
      return complete(`抽選シードを ${command.seed} に設定しました`);
    case 'lottery': {
      if (state.published) return { message: '抽選結果は公開済みです' };
      requireRule(state.mode === 'lottery' && recruitment(state) && !state.onlineOnly, '現在は抽選結果を公開できません');
      const preview = lotteryPreview(state);
      requireRule(preview.token === command.token, '応募者・定員・シードが変わりました。最新の結果を確認してください');
      requireRule(preview.rows.length > 0, '抽選応募者がいません');
      for (const row of preview.rows) {
        const entry = findEntry(state, row.id);
        entry.order = ++state.seq;
        if (row.result === '当選') registration.confirm(entry, '抽選結果：当選');
        else {
          entry.status = 'waiting';
          registration.changes.push(`${entry.person}を抽選の待ち${row.place}番に登録`);
          registration.notice(entry.person, '抽選結果：キャンセル待ち', `${row.place}番で待ち登録しました。`);
        }
      }
      state.published = true;
      return complete('抽選結果を公開しました');
    }
    case 'invite': {
      requireRule(recruitment(state) && !state.onlineOnly, '現在は現地招待を送れません');
      requireRule(!mainEntry(state, command.person), '対象者に有効なイベント申込があります');
      requireRule(seats(state, 'reserved').free > 0, '招待用の空席がありません');
      requireRule(Number.isSafeInteger(command.minutes) && command.minutes > 0, '招待期限を正の整数で指定してください');
      const entry = registration.add(command.person, 'reserved', 'waiting');
      registration.issue(entry, Math.min(state.closeAt, state.time + command.minutes), true);
      return complete('登壇者・スタッフ招待を送りました');
    }
    case 'transfer':
      requireRule(!state.onlineOnly, '現地開催は中止されました');
      requireRule(Number.isSafeInteger(command.count) && command.count > 0 && command.count <= seats(state, 'reserved').free,
        '移管数が未使用の確保枠数を超えています');
      requireRule(Number.isSafeInteger(state.capacity.onsite + command.count), '移管後の定員が上限を超えます');
      state.capacity.reserved -= command.count;
      state.capacity.onsite += command.count;
      state.lotteryRevision++;
      registration.changes.push(`登壇者・スタッフ枠から現地一般に ${command.count} 席を移管`);
      registration.promote('onsite');
      return complete('確保枠を現地一般へ移管しました');
    case 'capacity':
      requireRule(Number.isSafeInteger(command.count) && command.count >= 0, '定員は0以上の整数で入力してください');
      if (state.capacity[command.track] !== command.count) {
        if (command.track === 'onsite') state.lotteryRevision++;
        registration.changes.push(`${labels[command.track]} ${state.capacity[command.track]} → ${command.count} 席`);
        state.capacity[command.track] = command.count;
        registration.promote(command.track);
      }
      return complete(`${labels[command.track]}の定員を保存しました`);
    case 'stop':
      if (state.stopped.includes(command.track)) return { message: 'このハンズオンは中止済みです' };
      state.stopped.push(command.track);
      for (const entry of state.entries.filter(item => item.track === command.track && isActive(item))) {
        registration.end(entry, 'ハンズオン中止');
        registration.notice(entry.person, 'ハンズオン中止', `${labels[entry.track]}は中止になりました。`);
      }
      return complete(`${labels[command.track]}を中止しました`);
    case 'draft':
      requireRule(!state.onlineOnly, '現地開催は中止されました');
      if (state.venueDraft !== command.text.trim()) {
        state.venueDraft = command.text.trim();
        state.venueDraftRevision++;
      }
      return complete('会場変更の下書きを保存しました');
    case 'venue': {
      if (state.publishedVenueTokens.includes(command.token)) return { message: 'このお知らせは公開済みです' };
      requireRule(!state.onlineOnly, '現地開催は中止されました');
      const preview = venuePreview(state);
      requireRule(preview.text && preview.token === command.token,
        '会場または通知対象が変わりました。最新のプレビューを確認してください');
      state.venue = preview.text;
      state.publishedVenueTokens.push(command.token);
      for (const person of preview.recipients) {
        registration.notice(person, '会場変更', `新しい会場は「${preview.text}」です。`);
      }
      return complete(`会場を「${preview.text}」に変更しました`);
    }
    case 'onlineOnly': {
      requireRule(!state.onlineOnly, '別の操作でオンラインのみに切り替わりました');
      requireRule(state.time < state.checkAt, '受付開始時刻を過ぎたため現地開催を中止できません');
      const preview = onlinePreview(state);
      requireRule(preview.token === command.token, '対象の申込が変わりました。最新の対象を再確認してください');
      const reason = reasonText(command.reason);
      state.onlineOnly = true;
      state.stopped = ['x', 'y'];
      for (const entry of preview.entries) registration.end(entry, reason);
      for (const person of preview.recipients) {
        registration.notice(person, '現地開催中止',
          `${reason}。${recruitment(state) ? '募集締切までオンラインへ申し込めます。' : '現在は募集時間外です。'}`);
      }
      return complete(`オンラインのみに変更（${reason}）`);
    }
    case 'check': {
      const entry = findEntry(state, command.id);
      const issue = checkInIssue(state, entry);
      requireRule(!issue, issue);
      checkIn(registration, entry);
      return complete('チェックインしました');
    }
    case 'undo': {
      const entry = findEntry(state, command.id);
      requireRule(entry.checked, 'この申込は現在受付されていません');
      const reason = reasonText(command.reason);
      entry.checked = false;
      registration.changes.push(`${entry.person} ${entry.id} の受付状態を未受付に変更`);
      return complete(`受付を取り消しました（${reason}）`);
    }
    case 'bulk': {
      const rows = bulkPreview(state, command.text);
      let count = 0;
      for (const row of rows) {
        if (row.status === '受付可能') {
          checkIn(registration, findEntry(state, row.id));
          count++;
        }
      }
      const result = rows.map(row => row.status === '受付可能' ? { ...row, status: '受付完了' } : row);
      return count > 0 ? complete(`${count}件を一括受付しました`, result) : { message: '新しい受付は0件です', rows: result };
    }
    case 'absent': {
      const entry = findEntry(state, command.id);
      const issue = absenceIssue(state, entry);
      requireRule(!issue, `欠席扱いにできません。${issue}`);
      const reason = reasonText(command.reason);
      registration.end(entry, reason);
      entry.status = 'absent';
      registration.releaseWorkshops(entry.person, '当日の欠席');
      registration.changes.push(`現地一般の当日受付枠：${daySeats(state)} 席`);
      registration.notice(entry.person, '当日の欠席扱い', reason);
      return complete(`欠席扱いにしました（${reason}）`);
    }
    case 'walkIn': {
      requireRule(!state.onlineOnly && state.time >= state.walkAt && daySeats(state) > 0, '利用できる当日受付枠がありません');
      requireRule(!state.entries.some(entry => entry.person === command.person &&
        (entry.track === 'onsite' || entry.track === 'online' || entry.track === 'reserved')),
      '過去にイベント申込がある人は当日受付枠を利用できません');
      const entry = registration.add(command.person, 'onsite', 'waiting');
      entry.walkIn = true;
      registration.confirm(entry, '当日受付枠で申込確定');
      checkIn(registration, entry);
      return complete('当日受付枠で確定・受付しました');
    }
    default:
      throw new Error('参加者本人として操作してください');
  }
}
