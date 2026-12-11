/**
 * localStorage への保存・復元。設定・デモ時刻・申込・待ち順・取り置き・通知・履歴・受付状態を丸ごと復元する。
 * 別タブで操作した内容は storage イベント経由で他タブへ反映される。
 */
import { AppState } from './models';
import { buildPreset, PresetId } from './fixtures';

const KEY = 'tech-event-hub:state:v1';
const PRESET_KEY = 'tech-event-hub:preset:v1';

export function saveState(s: AppState): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(s));
    localStorage.setItem(PRESET_KEY, currentPresetId());
  } catch {
    /* プライベートモード等では保存を諦める */
  }
}

export function loadState(): AppState | null {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as AppState;
    if (parsed?.schemaVersion !== 1 || !Array.isArray(parsed.applications)) return null;
    return parsed;
  } catch {
    return null;
  }
}

function currentPresetId(): string {
  try {
    return localStorage.getItem(PRESET_KEY) ?? 'standard';
  } catch {
    return 'standard';
  }
}

export function clearAndBuild(preset: PresetId): AppState {
  try {
    localStorage.removeItem(KEY);
    localStorage.setItem(PRESET_KEY, preset);
  } catch {
    /* ignore */
  }
  return buildPreset(preset);
}

export function initialOrRestored(): { state: AppState; preset: PresetId } {
  const restored = loadState();
  if (restored) return { state: restored, preset: (currentPresetId() as PresetId) ?? 'standard' };
  return { state: buildPreset('standard'), preset: 'standard' };
}

/** 別タブ同期(storage イベント) */
export function onExternalChange(cb: () => void): () => void {
  const handler = (e: StorageEvent) => {
    if (e.key === KEY || e.key === null) cb();
  };
  window.addEventListener('storage', handler);
  return () => window.removeEventListener('storage', handler);
}
