export function timeToMinutes(timeStr: string): number {
  const parts = timeStr.split(':');
  if (parts.length !== 2) return 0;
  const hours = parseInt(parts[0], 10) || 0;
  const minutes = parseInt(parts[1], 10) || 0;
  return hours * 60 + minutes;
}

export function minutesToTime(totalMinutes: number): string {
  const normalized = Math.max(0, totalMinutes);
  const hours = Math.floor(normalized / 60) % 24;
  const minutes = normalized % 60;
  const hh = hours.toString().padStart(2, '0');
  const mm = minutes.toString().padStart(2, '0');
  return `${hh}:${mm}`;
}

export function addMinutesToTime(timeStr: string, minutesToAdd: number): string {
  return minutesToTime(timeToMinutes(timeStr) + minutesToAdd);
}

export function compareTimeStr(t1: string, t2: string): number {
  return timeToMinutes(t1) - timeToMinutes(t2);
}

export function isTimeBefore(t1: string, t2: string): boolean {
  return timeToMinutes(t1) < timeToMinutes(t2);
}

export function isTimeBeforeOrEqual(t1: string, t2: string): boolean {
  return timeToMinutes(t1) <= timeToMinutes(t2);
}

export function isTimeAfter(t1: string, t2: string): boolean {
  return timeToMinutes(t1) > timeToMinutes(t2);
}

export function isTimeAfterOrEqual(t1: string, t2: string): boolean {
  return timeToMinutes(t1) >= timeToMinutes(t2);
}

export function minTimeStr(t1: string, t2: string): string {
  return isTimeBefore(t1, t2) ? t1 : t2;
}
