const KEY = 'ruta-ex-notes-v1';

export function loadNotes(): Record<string, string> {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return {};
    const data = JSON.parse(raw);
    return data && typeof data === 'object' ? data : {};
  } catch {
    return {};
  }
}

export function getNote(exerciseId: string): string {
  return loadNotes()[exerciseId] || '';
}

export function setNote(exerciseId: string, text: string): void {
  const all = loadNotes();
  const trimmed = text.trim().slice(0, 280);
  if (!trimmed) delete all[exerciseId];
  else all[exerciseId] = trimmed;
  localStorage.setItem(KEY, JSON.stringify(all));
}
