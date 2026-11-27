import type { SessionLog } from './types';
import { loadLogs } from './storage';

export type PR = {
  exerciseId: string;
  weight: number;
  reps: number;
  date: string;
};

const KEY = 'ruta-prs-v1';

export function loadPRs(): Record<string, PR> {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return computeFromLogs();
    return JSON.parse(raw) as Record<string, PR>;
  } catch {
    return {};
  }
}

export function savePRs(prs: Record<string, PR>): void {
  localStorage.setItem(KEY, JSON.stringify(prs));
}

function computeFromLogs(): Record<string, PR> {
  const out: Record<string, PR> = {};
  for (const log of loadLogs()) {
    mergeLogInto(out, log);
  }
  savePRs(out);
  return out;
}

function beatsRecord(weight: number, reps: number, best?: PR): boolean {
  return !best || weight > best.weight || (weight === best.weight && reps > best.reps);
}

function mergeLogInto(out: Record<string, PR>, log: SessionLog): void {
  for (const [eid, sets] of Object.entries(log.entries)) {
    for (const s of sets) {
      if (!s.done || s.weight == null || s.weight <= 0 || s.reps == null || s.reps <= 0) continue;
      if (beatsRecord(s.weight, s.reps, out[eid])) {
        out[eid] = { exerciseId: eid, weight: s.weight, reps: s.reps, date: log.date };
      }
    }
  }
}

export function sessionRecords(session: SessionLog): PR[] {
  const previous: Record<string, PR> = {};
  const end = session.completedAt ? Date.parse(session.completedAt) : Date.now();
  for (const log of loadLogs()) {
    const sameSession = log.date === session.date && log.programId === session.programId && log.dayId === session.dayId;
    if (!sameSession && log.completedAt && Date.parse(log.completedAt) <= end) mergeLogInto(previous, log);
  }
  // Older backups may retain a best lift after its session log was removed.
  for (const pr of Object.values(loadPRs())) {
    const best = previous[pr.exerciseId];
    if (pr.date < session.date && beatsRecord(pr.weight, pr.reps, best)) {
      previous[pr.exerciseId] = pr;
    }
  }
  const records = { ...previous };
  mergeLogInto(records, session);
  return Object.values(records).filter(pr => pr !== previous[pr.exerciseId]);
}

/** Returns new PR if this set beats previous, else null. */
export function checkAndRecordPR(
  exerciseId: string,
  weight: number | null,
  reps: number | null,
  date: string,
): PR | null {
  if (weight == null || weight <= 0 || reps == null || reps <= 0) return null;
  const prs = loadPRs();
  if (!beatsRecord(weight, reps, prs[exerciseId])) return null;
  const pr: PR = { exerciseId, weight, reps, date };
  prs[exerciseId] = pr;
  savePRs(prs);
  return pr;
}

export function topPRs(n = 6): PR[] {
  return Object.values(loadPRs())
    .sort((a, b) => b.weight - a.weight)
    .slice(0, n);
}
