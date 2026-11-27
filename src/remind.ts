import { loadLogs, todayISO } from './storage';
import type { Profile } from './types';

let timerId: number | null = null;

export function trainedToday(): boolean {
  const d = todayISO();
  return loadLogs().some((l) => l.date === d && l.completedAt);
}

export function reminderDue(profile: Profile): boolean {
  if (profile.remindHour == null) return false;
  if (trainedToday()) return false;
  const now = new Date();
  return now.getHours() > profile.remindHour ||
    (now.getHours() === profile.remindHour && now.getMinutes() >= 0);
}

export async function ensureNotifyPermission(): Promise<boolean> {
  if (!('Notification' in window)) return false;
  if (Notification.permission === 'granted') return true;
  if (Notification.permission === 'denied') return false;
  const res = await Notification.requestPermission();
  return res === 'granted';
}

export function clearReminderSchedule(): void {
  if (timerId != null) {
    window.clearTimeout(timerId);
    timerId = null;
  }
}

/** Schedule one notification while the tab stays open. */
export function scheduleReminder(profile: Profile, title: string, body: string): void {
  clearReminderSchedule();
  if (profile.remindHour == null || !profile.remindOn) return;
  if (!('Notification' in window) || Notification.permission !== 'granted') return;
  if (trainedToday()) return;

  const now = new Date();
  const target = new Date();
  target.setHours(profile.remindHour, 0, 0, 0);
  if (target.getTime() <= now.getTime()) {
    // already past — fire once shortly if not trained
    target.setTime(now.getTime() + 1500);
  }
  const delay = Math.min(target.getTime() - now.getTime(), 12 * 3600 * 1000);
  timerId = window.setTimeout(() => {
    timerId = null;
    if (trainedToday()) return;
    try {
      new Notification(title, { body, tag: 'ruta-remind', silent: false });
    } catch {
      /* ignore */
    }
  }, Math.max(0, delay));
}
