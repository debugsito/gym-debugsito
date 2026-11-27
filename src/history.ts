import { loadLogs } from './storage';
import type { SessionLog } from './types';

export type SessionSummary = {
  date: string;
  programId: string;
  dayId: string;
  setsDone: number;
  volume: number;
  durationSec: number;
  synced?: boolean;
};

export function sessionVolume(log: SessionLog): number {
  let v = 0;
  for (const sets of Object.values(log.entries)) {
    for (const s of sets) {
      if (s.done && s.weight != null && s.reps != null) v += s.weight * s.reps;
    }
  }
  return Math.round(v * 100) / 100;
}

export function sessionSetsDone(log: SessionLog): number {
  return Object.values(log.entries)
    .flat()
    .filter((s) => s.done).length;
}

export function recentSessions(limit = 14): SessionSummary[] {
  return loadLogs()
    .filter((l) => l.completedAt)
    .slice()
    .sort((a, b) => (b.completedAt || b.date).localeCompare(a.completedAt || a.date))
    .slice(0, limit)
    .map((l) => {
      const dur =
        l.startedAt && l.completedAt
          ? Math.max(0, Math.round((new Date(l.completedAt).getTime() - l.startedAt) / 1000))
          : 0;
      return {
        date: l.date,
        programId: l.programId,
        dayId: l.dayId,
        setsDone: sessionSetsDone(l),
        volume: sessionVolume(l),
        durationSec: dur,
        synced: l.synced,
      };
    });
}

export function pendingSyncCount(): number {
  return loadLogs().filter((l) => l.completedAt && !l.synced).length;
}

/** Volumen (kg·reps) por día ISO de los últimos `days` días (incluye hoy). */
export function volumeByDay(days = 7): { date: string; volume: number }[] {
  const logs = loadLogs().filter((l) => l.completedAt);
  const out: { date: string; volume: number }[] = [];
  const today = new Date();
  for (let i = days - 1; i >= 0; i--) {
    const d = new Date(today);
    d.setDate(today.getDate() - i);
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    const iso = `${y}-${m}-${day}`;
    const vol = logs.filter((l) => l.date === iso).reduce((acc, l) => acc + sessionVolume(l), 0);
    out.push({ date: iso, volume: Math.round(vol) });
  }
  return out;
}
