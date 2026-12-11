import { State } from './types';

/** 現地確定者の名簿CSV。画面の検索条件は使わず、常に全件を出す */
export function rosterCsv(d: State): string {
  const rows = d.entries
    .filter((e) => e.slot === 'onsite' && e.status === 'confirmed')
    .sort((a, b) => a.seq - b.seq)
    .map((e) => {
      const name = d.persons.find((p) => p.id === e.personId)?.name ?? e.personId;
      const receipt = e.checkedInAt !== undefined ? '受付済' : '未受付';
      return [e.id, name, receipt].map(csvCell).join(',');
    });
  return ['\uFEFF申込番号,氏名,受付状態', ...rows].join('\r\n') + '\r\n';
}

function csvCell(v: string): string {
  return /[",\r\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
}
