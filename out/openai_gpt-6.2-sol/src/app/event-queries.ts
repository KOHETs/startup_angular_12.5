import {
  type Entry, type Person, type State, type Track,
  isActive, onsiteConfirmed,
} from './event-state';

export function seats(state: State, track: Track) {
  const entries = state.entries.filter(entry => entry.track === track);
  const confirmed = entries.filter(entry => entry.status === 'confirmed').length;
  const held = entries.filter(entry => entry.status === 'offered').length;
  const remaining = state.capacity[track] - confirmed - held;
  return { confirmed, held, free: Math.max(0, remaining), excess: Math.max(0, -remaining) };
}

export function queue(state: State, track: Track) {
  return state.entries.filter(entry => entry.track === track && entry.status === 'waiting')
    .sort((left, right) => left.order - right.order);
}

export function mainEntry(state: State, person: Person) {
  return state.entries.find(entry => entry.person === person &&
    (entry.track === 'onsite' || entry.track === 'online' || entry.track === 'reserved') && isActive(entry));
}

export function daySeats(state: State) {
  const absent = state.entries.filter(entry => entry.status === 'absent').length;
  const occupied = state.entries.filter(entry => entry.walkIn && entry.status === 'confirmed').length;
  return Math.max(0, Math.min(absent - occupied, seats(state, 'onsite').free));
}

function rank(seed: number, person: Person) {
  let hash = 2166136261;
  for (const character of `${seed}:${person}`) {
    hash = Math.imul(hash ^ character.charCodeAt(0), 16777619);
  }
  hash ^= hash >>> 16;
  hash = Math.imul(hash, 0x85ebca6b);
  hash ^= hash >>> 13;
  hash = Math.imul(hash, 0xc2b2ae35);
  return (hash ^ (hash >>> 16)) >>> 0;
}

export function lotteryPreview(state: State) {
  const applicants = state.entries.filter(entry => entry.track === 'onsite' && entry.status === 'applied');
  const ordered = applicants.sort((a, b) => rank(state.seed, a.person) - rank(state.seed, b.person) ||
    a.person.localeCompare(b.person));
  const winners = seats(state, 'onsite').free;
  return {
    token: JSON.stringify([state.epoch, state.lotteryRevision, state.seed, state.capacity.onsite, ordered.map(e => e.id)]),
    rows: ordered.map((entry, index) => ({
      id: entry.id, person: entry.person, result: index < winners ? '当選' : '待ち',
      place: index < winners ? null : index - winners + 1,
    })),
  };
}

export function onlinePreview(state: State) {
  const entries = state.entries.filter(entry => entry.track !== 'online' && isActive(entry));
  const recipients = [...new Set(entries.map(entry => entry.person))];
  return {
    token: JSON.stringify([state.epoch, entries.map(entry => [entry.id, entry.person, entry.track, entry.status, entry.offer?.id])]),
    entries, recipients,
  };
}

export function venueRecipients(state: State) {
  return [...new Set(state.entries.filter(entry => entry.track !== 'online' && isActive(entry))
    .map(entry => entry.person))].sort();
}

export function checkInIssue(state: State, entry: Entry) {
  if (state.time < state.checkAt) return '受付開始前です';
  if (entry.checked) return '受付済み';
  if (entry.track === 'online') return 'オンライン枠です';
  if (entry.status === 'absent') return '欠席扱い済みです';
  if (entry.status === 'waiting') return 'キャンセル待ちです';
  if (entry.status === 'offered') return '案内への回答待ちです';
  if (entry.status === 'ended') return entry.reason ? `申込終了：${entry.reason}` : '申込は終了しています';
  if (!onsiteConfirmed(entry)) return '現地確定者ではありません';
  return '';
}

export function absenceIssue(state: State, entry: Entry) {
  if (state.onlineOnly) return '現地開催は中止されました';
  if (state.time < state.walkAt) return '当日枠の開放前です';
  if (entry.checked) return 'すでに受付済みです';
  if (entry.status === 'absent') return 'すでに欠席扱いです';
  if (entry.track !== 'onsite' || entry.status !== 'confirmed' || entry.walkIn) {
    return '未受付の一般参加者のみ対象です';
  }
  return '';
}

export function bulkPreview(state: State, text: string) {
  const seen = new Set<string>();
  return text.split(/\r?\n/).map((line, index) => ({ number: index + 1, id: line.trim().toUpperCase() }))
    .filter(row => row.id !== '').map(row => {
      const entry = state.entries.find(item => item.id === row.id);
      const issue = entry && checkInIssue(state, entry);
      const status = seen.has(row.id) ? '入力内で重複' : !entry ? '不明' :
        issue === '受付済み' ? issue : issue ? '対象外' : '受付可能';
      seen.add(row.id);
      return { ...row, status, detail: issue ?? '' };
    });
}
