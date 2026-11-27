import type { SessionLog, SetLog, Slot } from './types';
import { loadLogs } from './storage';

const BUMP = 2.5;

/** Parse top of range from "8–10" / "8-10" / "10" / "30–45s". */
export function topRepTarget(reps: string): number | null {
  const m = reps.match(/(\d+)\s*[–\-]\s*(\d+)/);
  if (m) return Number(m[2]);
  const single = reps.match(/^(\d+)\s*$/);
  return single ? Number(single[1]) : null;
}

function lastCompletedSets(exerciseId: string): SetLog[] | null {
  const logs = loadLogs()
    .slice()
    .reverse()
    .filter((l) => l.completedAt && l.entries[exerciseId]);
  for (const log of logs) {
    const sets = log.entries[exerciseId]?.filter((s) => s.done && s.weight != null);
    if (sets?.length) return sets;
  }
  return null;
}

/** True if last session hit top of rep range on every working set. */
export function earnedProgression(exerciseId: string, slot: Slot): boolean {
  const top = topRepTarget(slot.reps);
  if (top == null) return false;
  const sets = lastCompletedSets(exerciseId);
  if (!sets || sets.length < slot.sets) return false;
  return sets.slice(0, slot.sets).every((s) => (s.reps ?? 0) >= top && (s.weight ?? 0) > 0);
}

export function suggestedWeight(exerciseId: string, slot: Slot): number | null {
  const sets = lastCompletedSets(exerciseId);
  if (!sets?.length) return null;
  const lastW = Math.max(...sets.map((s) => s.weight ?? 0));
  if (lastW <= 0) return null;
  if (!earnedProgression(exerciseId, slot)) return lastW;
  return Math.round((lastW + BUMP) * 10) / 10;
}

/** Prefill empty sets with last weight/reps, bumping +2.5 kg if progression earned. */
export function applyProgressionPrefill(
  exerciseId: string,
  slot: Slot,
  sets: SetLog[],
): { filled: boolean; bumped: boolean; weight: number | null } {
  if (sets.some((s) => s.weight != null || s.reps != null)) {
    return { filled: false, bumped: false, weight: null };
  }
  const prev = lastCompletedSets(exerciseId);
  if (!prev?.length) return { filled: false, bumped: false, weight: null };
  const bumped = earnedProgression(exerciseId, slot);
  const w = suggestedWeight(exerciseId, slot);
  if (w == null) return { filled: false, bumped: false, weight: null };
  for (let i = 0; i < sets.length; i++) {
    const src = prev[Math.min(i, prev.length - 1)];
    sets[i].weight = w;
    sets[i].reps = bumped ? null : src.reps;
  }
  return { filled: true, bumped, weight: w };
}

export function lastSessionForExercise(exerciseId: string): SessionLog | null {
  return (
    loadLogs()
      .slice()
      .reverse()
      .find((l) => l.completedAt && l.entries[exerciseId]) || null
  );
}

function minRepTarget(reps: string): number | null {
  const m = reps.match(/(\d+)\s*[–\-]\s*(\d+)/);
  if (m) return Number(m[1]);
  const single = reps.match(/^(\d+)\s*$/);
  return single ? Number(single[1]) : null;
}

function failedMin(sets: SetLog[], min: number, expectedSets: number): boolean {
  const done = sets.filter((s) => s.done && s.weight != null);
  if (done.length < expectedSets) return false;
  return done.slice(0, expectedSets).every((s) => (s.reps ?? 0) > 0 && (s.reps ?? 0) < min);
}

/** Two completed sessions in a row under the min of the rep range → suggest −10%. */
export function deloadSuggestion(
  exerciseId: string,
  slot: Slot,
): { weight: number; reason: 'deload' } | null {
  const min = minRepTarget(slot.reps);
  if (min == null) return null;
  const logs = loadLogs()
    .slice()
    .reverse()
    .filter((l) => l.completedAt && l.entries[exerciseId])
    .slice(0, 2);
  if (logs.length < 2) return null;
  if (!logs.every((l) => failedMin(l.entries[exerciseId], min, slot.sets))) return null;
  const lastW = Math.max(...(logs[0].entries[exerciseId].map((s) => s.weight ?? 0)));
  if (lastW <= 0) return null;
  return { weight: Math.round(lastW * 0.9 * 10) / 10, reason: 'deload' };
}
