/** Remember preferred rest seconds per exercise. */

const KEY = 'ruta-rest-prefs-v1';

export function loadRestPrefs(): Record<string, number> {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return {};
    const data = JSON.parse(raw);
    return data && typeof data === 'object' ? data : {};
  } catch {
    return {};
  }
}

export function preferredRest(exerciseId: string, fallback: number): number {
  const v = loadRestPrefs()[exerciseId];
  return typeof v === 'number' && v >= 15 && v <= 300 ? v : fallback;
}

export function saveRestPref(exerciseId: string, sec: number): void {
  if (!(sec >= 15 && sec <= 300)) return;
  const all = loadRestPrefs();
  all[exerciseId] = sec;
  localStorage.setItem(KEY, JSON.stringify(all));
}
