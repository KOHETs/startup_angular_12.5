import { ActorId, PersonId, StaffId } from './types';

export interface Person {
  id: PersonId;
  name: string;
}

/** A と B は同姓同名（名前だけでは受付対象を一意に決められないケースを試すため）。 */
export const PEOPLE: Person[] = [
  { id: 'A', name: '田中 太郎' },
  { id: 'B', name: '田中 太郎' },
  { id: 'C', name: '鈴木 花子' },
  { id: 'D', name: '佐藤 健' },
  { id: 'E', name: '高橋 美咲' },
  { id: 'F', name: '伊藤 翔' },
  { id: 'G', name: '渡辺 結衣' },
  { id: 'H', name: '山本 蓮' },
];

export const STAFF: { id: StaffId; name: string }[] = [
  { id: 'S1', name: '運営スタッフ1（山口）' },
  { id: 'S2', name: '運営スタッフ2（小林）' },
];

export const PERSON_IDS: PersonId[] = PEOPLE.map((p) => p.id);

export function personName(id: PersonId): string {
  return PEOPLE.find((p) => p.id === id)?.name ?? id;
}

/** 画面・履歴用の短い表示（例: "A 田中 太郎"） */
export function personLabel(id: PersonId): string {
  return `${id} ${personName(id)}`;
}

export function isStaff(id: ActorId): id is StaffId {
  return id === 'S1' || id === 'S2';
}

export function actorLabel(id: ActorId): string {
  if (id === 'SYS') return 'システム';
  if (isStaff(id)) return STAFF.find((s) => s.id === id)?.name ?? id;
  return `参加者${id}`;
}
