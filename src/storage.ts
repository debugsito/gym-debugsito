import type { Profile, SessionLog, ThemeId } from './types';

const PROFILE = 'ruta-profile-v2';
const LOGS = 'ruta-logs';
const LOG_LIMIT = 120;
const STREAK = 'ruta-streak';
const ONBOARD = 'ruta-onboard-step';

function uuid(): string {
  if (crypto.randomUUID) return crypto.randomUUID();
  return `c-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

const defaultProfile = (): Profile => ({
  programId: 'full3',
  weekStart: mondayISO(new Date()),
  onboarded: false,
  clientId: uuid(),
  theme: 'light',
  lang: 'es',
  mode30: false,
  kit: 'all',
  remindOn: false,
  remindHour: 18,
});

export function localISO(d: Date): string {
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${d.getFullYear()}-${month}-${day}`;
}

export function mondayISO(d: Date): string {
  const x = new Date(d);
  const day = (x.getDay() + 6) % 7;
  x.setDate(x.getDate() - day);
  return localISO(x);
}

export function todayISO(): string {
  return localISO(new Date());
}

export function loadProfile(): Profile {
  try {
    const raw = localStorage.getItem(PROFILE);
    if (!raw) return defaultProfile();
    const parsed = { ...defaultProfile(), ...JSON.parse(raw) } as Profile;
    if (!parsed.clientId) parsed.clientId = uuid();
    return parsed;
  } catch {
    return defaultProfile();
  }
}

export function saveProfile(p: Profile): void {
  localStorage.setItem(PROFILE, JSON.stringify(p));
}

export function loadLogs(): SessionLog[] {
  try {
    const raw = localStorage.getItem(LOGS);
    if (!raw) return [];
    const data = JSON.parse(raw);
    return Array.isArray(data) ? data : [];
  } catch {
    return [];
  }
}

export function saveLogs(logs: SessionLog[]): void {
  localStorage.setItem(LOGS, JSON.stringify(logs.slice(-LOG_LIMIT)));
}

export function mergeRestoredLogs(remote: SessionLog[]): SessionLog[] {
  const local = loadLogs();
  const localDates = new Set(local.map(log => log.date));
  const missing = remote.filter(log => !localDates.has(log.date));
  if (!missing.length) return [];

  // Keep drafts and queued uploads even when restored history reaches the device limit.
  const combined = [...local, ...missing].sort((a, b) => a.date.localeCompare(b.date));
  let excess = combined.length - LOG_LIMIT;
  const retained = combined.filter(log => {
    if (excess <= 0 || !log.synced || !log.completedAt) return true;
    excess--;
    return false;
  });
  const added = missing.filter(log => retained.includes(log));
  if (added.length) saveLogs(retained);
  return added;
}

export function upsertLog(log: SessionLog): void {
  const logs = loadLogs().filter((l) => !(l.date === log.date && l.programId === log.programId && l.dayId === log.dayId));
  logs.push(log);
  saveLogs(logs);
}

export function deleteLog(date: string, programId: string, dayId: string): void {
  saveLogs(loadLogs().filter((l) => !(l.date === date && l.programId === programId && l.dayId === dayId)));
}

export function clearLocalAppData(): void {
  localStorage.removeItem(PROFILE);
  localStorage.removeItem(LOGS);
  localStorage.removeItem(STREAK);
  localStorage.removeItem(ONBOARD);
  localStorage.removeItem('ruta-weight-hist-v1');
  localStorage.removeItem('ruta-prs-v1');
  localStorage.removeItem('ruta-ex-notes-v1');
  localStorage.removeItem('ruta-rest-prefs-v1');
}

export function loadStreak(): number {
  try {
    return Number(localStorage.getItem(STREAK) || '0') || 0;
  } catch {
    return 0;
  }
}

export function bumpStreak(): number {
  const n = loadStreak() + 1;
  localStorage.setItem(STREAK, String(n));
  return n;
}

export function loadOnboardStep(): number {
  try {
    return Number(localStorage.getItem(ONBOARD) || '0') || 0;
  } catch {
    return 0;
  }
}

export function saveOnboardStep(n: number): void {
  localStorage.setItem(ONBOARD, String(n));
}

export function imgUrl(path: string): string {
  return `https://raw.githubusercontent.com/yuhonas/free-exercise-db/main/exercises/${path}`;
}

export function applyTheme(theme: ThemeId): void {
  document.documentElement.dataset.theme = theme;
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) {
    meta.setAttribute(
      'content',
      theme === 'light' ? '#F5C400' : theme === 'omarchy' ? '#1a1b26' : '#12151A',
    );
  }
}

export function cycleTheme(cur: ThemeId): ThemeId {
  return cur === 'light' ? 'dark' : cur === 'dark' ? 'omarchy' : 'light';
}
