export type Exercise = {
  id: string;
  name: string;
  level: string | null;
  equipment: string | null;
  primaryMuscles: string[];
  secondaryMuscles: string[];
  category: string;
  mechanic: string | null;
  force: string | null;
  instructions: string[];
  images: string[];
};

export type Slot = {
  exerciseId: string;
  sets: number;
  reps: string;
  restSec: number;
  note?: string;
  tip?: string;
  /** Same key → superserie with the paired slot. */
  superset?: string;
};

export type DayPlan = {
  id: string;
  label: string;
  focus: string;
  goal: string;
  warmup: string[];
  cooldown: string[];
  slots: Slot[];
  cardioMin?: number;
};

export type Program = {
  id: string;
  name: string;
  blurb: string;
  daysPerWeek: number;
  level: 'principiante' | 'intermedio' | 'avanzado';
  forWho: string;
  howItWorks: string[];
  progression: string[];
  days: DayPlan[];
};

export type SetLog = {
  weight: number | null;
  reps: number | null;
  done: boolean;
  /** Reps in reserve (RIR), 0–4. */
  rir?: number | null;
};

export type SessionPhase = 'warmup' | 'prep' | 'work' | 'done';

export type SessionLog = {
  date: string;
  programId: string;
  dayId: string;
  entries: Record<string, SetLog[]>;
  swaps?: Record<string, string>;
  step?: number;
  phase?: SessionPhase;
  restUntil?: number;
  weightKg?: number;
  reviewedExercises?: string[];
  warmupDone?: boolean;
  startedAt?: number;
  completedAt?: string;
  synced?: boolean;
  skippedCardio?: boolean;
};

export type ThemeId = 'light' | 'dark' | 'omarchy';
export type Lang = 'es' | 'en';

export type Profile = {
  programId: string;
  weekStart: string;
  name?: string;
  weightKg?: number;
  goalKg?: number;
  heightCm?: number;
  onboarded?: boolean;
  clientId?: string;
  creationKey?: string;
  token?: string;
  remoteId?: string;
  theme?: ThemeId;
  lang?: Lang;
  mode30?: boolean;
  shareName?: boolean;
  friendCode?: string;
  groupId?: string;
  /** Equipment available today: all | barbell | dumbbell | body | cable */
  kit?: 'all' | 'barbell' | 'dumbbell' | 'body' | 'cable';
  /** Local hour 0–23 for training reminder */
  remindHour?: number;
  remindOn?: boolean;
  soundMuted?: boolean;
  weekGoal?: number;
  /** Keep screen awake during session (default true). */
  wakeLock?: boolean;
  /** Bootstrap failed (5xx/network) after local onboard — retry from Yo. */
  needsRebootstrap?: boolean;
  /** Floor load unit. Body-weight log stays kg. */
  unit?: 'kg' | 'lb';
};
