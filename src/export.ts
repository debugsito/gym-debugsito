import { loadNotes } from './notes';
import { loadPRs, savePRs } from './prs';
import {
  loadLogs,
  loadProfile,
  loadStreak,
  saveLogs,
  saveProfile,
} from './storage';
import type { Profile, SessionLog } from './types';
import { loadWeights, saveWeights, type WeightPoint } from './weights';

function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export function exportBackup(): void {
  const payload = {
    exportedAt: new Date().toISOString(),
    profile: loadProfile(),
    streak: loadStreak(),
    logs: loadLogs(),
    weights: loadWeights(),
    prs: loadPRs(),
    notes: loadNotes(),
  };
  downloadBlob(
    new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' }),
    `ruta-backup-${payload.exportedAt.slice(0, 10)}.json`,
  );
}

export function exportSessionsCsv(): void {
  const rows = [['date', 'programId', 'dayId', 'exerciseId', 'set', 'weightKg', 'reps', 'rir', 'done']];
  for (const log of loadLogs().filter((l) => l.completedAt)) {
    for (const [exerciseId, sets] of Object.entries(log.entries || {})) {
      sets.forEach((set, i) => {
        rows.push([
          log.date,
          log.programId,
          log.dayId,
          exerciseId,
          String(i + 1),
          set.weight == null ? '' : String(set.weight),
          set.reps == null ? '' : String(set.reps),
          set.rir == null ? '' : String(set.rir),
          set.done ? '1' : '0',
        ]);
      });
    }
  }
  const csv = rows.map((r) => r.map((c) => /[",\n]/.test(c) ? `"${c.replace(/"/g, '""')}"` : c).join(',')).join('\n');
  downloadBlob(new Blob([csv], { type: 'text/csv;charset=utf-8' }), `ruta-sessions-${new Date().toISOString().slice(0, 10)}.csv`);
}

type Backup = {
  profile?: Partial<Profile>;
  logs?: SessionLog[];
  weights?: WeightPoint[];
  prs?: ReturnType<typeof loadPRs>;
  notes?: Record<string, string>;
  streak?: number;
};

const record = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);
const text = (value: unknown) => typeof value === 'string';
const numeric = (value: unknown) => typeof value === 'number' && Number.isFinite(value);

function validLog(log: SessionLog): boolean {
  return record(log) && text(log.date) && text(log.programId) && text(log.dayId)
    && (log.completedAt == null || (text(log.completedAt) && Number.isFinite(Date.parse(log.completedAt))))
    && (log.startedAt == null || numeric(log.startedAt))
    && (log.step == null || Number.isInteger(log.step))
    && (log.weightKg == null || (numeric(log.weightKg) && log.weightKg >= 35 && log.weightKg <= 250))
    && (log.reviewedExercises == null || (Array.isArray(log.reviewedExercises) && log.reviewedExercises.every(text)))
    && (log.synced == null || typeof log.synced === 'boolean')
    && (log.swaps == null || (record(log.swaps) && Object.values(log.swaps).every(text)))
    && record(log.entries) && Object.values(log.entries).every(sets =>
      Array.isArray(sets) && sets.every(set => record(set) && typeof set.done === 'boolean'
        && (set.weight == null || numeric(set.weight)) && (set.reps == null || numeric(set.reps))
        && (set.rir == null || (Number.isInteger(set.rir) && set.rir >= 0 && set.rir <= 4))));
}

function validProfile(p: unknown): boolean {
  return record(p)
    && ['programId', 'weekStart', 'name', 'theme', 'lang', 'kit', 'unit', 'clientId', 'creationKey',
      'token', 'remoteId', 'friendCode', 'groupId'].every(k => p[k] == null || text(p[k]))
    && ['weightKg', 'goalKg', 'heightCm', 'weekGoal', 'remindHour'].every(k => p[k] == null || numeric(p[k]))
    && ['onboarded', 'mode30', 'remindOn', 'shareName', 'soundMuted', 'wakeLock', 'needsRebootstrap'].every(k => p[k] == null || typeof p[k] === 'boolean');
}

function validBackup(data: Backup): boolean {
  return record(data) && ['profile', 'logs', 'weights', 'prs', 'notes', 'streak'].some(k => Object.hasOwn(data, k))
    && (data.profile === undefined || validProfile(data.profile))
    && (data.logs === undefined || (Array.isArray(data.logs) && data.logs.every(validLog)))
    && (data.weights === undefined || (Array.isArray(data.weights) && data.weights.every(w =>
      record(w) && text(w.date) && numeric(w.kg))))
    && (data.prs === undefined || (record(data.prs) && Object.values(data.prs).every(pr =>
      record(pr) && text(pr.exerciseId) && text(pr.date) && numeric(pr.weight) && numeric(pr.reps))))
    && (data.notes === undefined || (record(data.notes) && Object.values(data.notes).every(text)))
    && (data.streak === undefined || (Number.isSafeInteger(data.streak) && data.streak >= 0));
}

function restoreProfile(imported: Partial<Profile>) {
  const local = loadProfile();
  const merged = { ...local, ...imported };
  if (local.token || (local.creationKey && !imported.token)) {
    for (const key of ['token', 'clientId', 'creationKey', 'remoteId', 'friendCode', 'groupId'] as const) {
      merged[key] = local[key];
    }
  }
  saveProfile(merged);
}

export function importBackup(raw: string): boolean {
  const undo = new Map<string, string | null>();
  function write(key: string, save: () => void) {
    const previous = localStorage.getItem(key);
    save();
    undo.set(key, previous);
  }
  try {
    const data: Backup = JSON.parse(raw);
    if (!validBackup(data)) return false;
    const { profile, logs, weights, prs, notes, streak } = data;
    if (profile) write('ruta-profile-v2', () => restoreProfile(profile));
    if (logs) write('ruta-logs', () => saveLogs(logs));
    if (weights) write('ruta-weight-hist-v1', () => saveWeights(weights));
    if (prs) write('ruta-prs-v1', () => savePRs(prs));
    if (notes) write('ruta-ex-notes-v1', () => localStorage.setItem('ruta-ex-notes-v1', JSON.stringify(notes)));
    if (streak !== undefined) write('ruta-streak', () => localStorage.setItem('ruta-streak', String(streak)));
    return true;
  } catch {
    for (const [key, previous] of [...undo].reverse()) {
      if (previous === null) localStorage.removeItem(key);
      else localStorage.setItem(key, previous);
    }
    return false;
  }
}
