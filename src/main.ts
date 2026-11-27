import './style.css';
import {
  ApiError,
  bootstrap,
  fetchMe,
  fetchPulse,
  joinFriend,
  leaveFriend,
  postSession,
  postWeight,
  type Pulse,
} from './api';
import { exportBackup, exportSessionsCsv, importBackup } from './export';
import { pendingSyncCount, recentSessions, sessionSetsDone, sessionVolume, volumeByDay } from './history';
import { detectLang, getLang, setLang, t, type Lang } from './i18n';
import { levelLabel, localizedGuide, localizedProgram, localizedPrograms } from './localize';
import { blurbFor, displayName, equipmentLabel, muscleLabel, NAME_ES } from './names-es';
import { stepsFor } from './steps-es';
import { getNote, setNote } from './notes';
import { formatPlates, nudgeWeight, parseWeight, platesFor, roundToPlate } from './plates';
import { displayToKg, kgToDisplay, unitLabel, type WeightUnit } from './units';
import {
  applyProgressionPrefill,
  deloadSuggestion,
  earnedProgression,
  suggestedWeight,
} from './progress';
import { checkAndRecordPR, sessionRecords, topPRs } from './prs';
import { dayIndexForStreak, programById } from './programs';
import {
  clearReminderSchedule,
  ensureNotifyPermission,
  reminderDue,
  scheduleReminder,
  trainedToday,
} from './remind';
import { isMuted, playRestBeep, setMuted } from './sound';
import {
  applyTheme,
  bumpStreak,
  clearLocalAppData,
  cycleTheme,
  deleteLog,
  imgUrl,
  loadLogs,
  mergeRestoredLogs,
  saveLogs,
  localISO,
  loadProfile,
  loadStreak,
  saveProfile,
  todayISO,
  upsertLog,
} from './storage';
import type { Exercise, Profile, SessionLog, SetLog, Slot, ThemeId } from './types';
import { preferredRest, saveRestPref } from './restprefs';
import { releaseWakeLock, requestWakeLock } from './wakelock';
import { loadWeights, logWeight, mergeWeights, sparkSvg } from './weights';

type Tab = 'hoy' | 'rutina' | 'guia' | 'yo';
type Phase = 'warmup' | 'prep' | 'work' | 'done';
type EquipFilter = 'all' | 'dumbbell' | 'barbell' | 'body only' | 'cable';
type Kit = NonNullable<Profile['kit']>;

let deferredInstall: BeforeInstallPromptEvent | null = null;
let bumpToastShown = new Set<string>();
let lastPrToast = '';
let finishing = false;
let hiddenAt: number | null = null;
let hiddenAccumMs = 0;
let warmupTimerLeft = 0;
let warmupTimerId: number | null = null;

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

const IMG = 'https://raw.githubusercontent.com/yuhonas/free-exercise-db/main/exercises/';

let exercises: Exercise[] = [];
let byId = new Map<string, Exercise>();
const profile = loadProfile();
setLang(detectLang(profile.lang));
let tab: Tab = 'hoy';
let phase: Phase = 'warmup';
let step = 0;
let prepLeft = 0;
let prepTimer: number | null = null;
let session: SessionLog | null = null;
let promptedSwap = '';
let restLeft = 0;
let pendingWorkSeconds = 0;
let restUntil = 0;
let restTimer: number | null = null;
let clockTimer: number | null = null;
let guideOpen: string | null = localizedGuide()[0]?.id ?? null;
let libQuery = '';
let equipFilter: EquipFilter = 'all';
let busy = false;
let resumedOnce = false;

const app = document.querySelector<HTMLDivElement>('#app')!;
setMuted(!!profile.soundMuted);

function esc(s: string) {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function program() {
  return localizedProgram(profile.programId);
}

function todayDay() {
  const p = program();
  return p.days[dayIndexForStreak(p, loadStreak())] ?? p.days[0];
}

function isCardioSlot(slot: Slot): boolean {
  const id = slot.exerciseId.toLowerCase();
  return (
    id.includes('elliptical') ||
    id.includes('treadmill') ||
    id.includes('walking') ||
    id.includes('rope_jump') ||
    (slot.reps.includes('min') && slot.sets === 1 && slot.restSec === 0)
  );
}

/** 30-min mode: first 4 slots, shorter rest. Also honor skipped cardio. */
function activeSlots(day = todayDay()): Slot[] {
  let slots = day.slots;
  if (session?.skippedCardio || profile.mode30) {
    slots = slots.filter((s) => !isCardioSlot(s));
  }
  if (!profile.mode30) return slots;
  return slots.slice(0, 4).map((s) => ({
    ...s,
    restSec: Math.min(s.restSec, 60),
    sets: Math.min(s.sets, 3),
  }));
}

function persistSession(extra?: Partial<SessionLog>) {
  if (!session) ensureSession();
  const log = session!;
  Object.assign(log, extra);
  log.step = step;
  log.phase = phase;
  if (restUntil) log.restUntil = restUntil;
  else delete log.restUntil;
  upsertLog(log);
  return log;
}

async function cacheDayImages(log: SessionLog) {
  if (!import.meta.env.PROD || !navigator.serviceWorker) return;
  const urls = activeSlots().flatMap((slot, i) =>
    (byId.get(slotExerciseId(i, slot, log))?.images ?? []).map(imgUrl));
  if (!urls.length) return;
  const registration = await navigator.serviceWorker.ready;
  registration.active?.postMessage({ type: 'CACHE_URLS', urls: [...new Set(urls)] });
}

function weekSessionsCount(): number {
  const logs = loadLogs();
  const today = new Date();
  const monday = new Date(today);
  monday.setDate(today.getDate() - ((today.getDay() + 6) % 7));
  monday.setHours(0, 0, 0, 0);
  return logs.filter((l) => {
    if (!l.completedAt) return false;
    const d = new Date(l.date + 'T12:00:00');
    return d >= monday;
  }).length;
}

function slotExerciseId(i: number, slot: Slot, log: SessionLog) {
  return log.swaps?.[String(i)] || slot.exerciseId;
}

function exLabel(id: string) {
  return displayName(id, byId.get(id)?.name);
}

function ensureSession(): SessionLog {
  const day = todayDay();
  const date = todayISO();
  const dayKey = profile.mode30 ? `${day.id}-30` : day.id;
  if (
    session &&
    session.programId === profile.programId &&
    session.dayId === dayKey &&
    (session.date === date || (session.warmupDone && !session.completedAt))
  ) {
    return session;
  }
  const existing = loadLogs().find(
    (l) => l.date === date && l.programId === profile.programId && l.dayId === dayKey,
  );
  if (existing) {
    session = existing;
    const slots = activeSlots(day);
    const next = slots.findIndex((slot, i) =>
      existing.entries[slotExerciseId(i, slot, existing)]?.some((set) => !set.done),
    );
    step = existing.step ?? Math.max(0, next === -1 ? 0 : next);
    if (existing.completedAt) phase = 'done';
    else if (existing.phase === 'prep' || existing.phase === 'work' || existing.phase === 'done')
      phase = existing.phase === 'prep' ? 'work' : existing.phase;
    else if (existing.warmupDone) phase = 'work';
    else phase = 'warmup';
    if (phase === 'work' && existing.restUntil) {
      restUntil = existing.restUntil;
      const left = Math.ceil((restUntil - Date.now()) / 1000);
      if (left > 0 && !restTimer) startRest(left);
    }
    if (!resumedOnce && existing.warmupDone && !existing.completedAt) {
      resumedOnce = true;
      window.setTimeout(() => toast(t('resumed')), 500);
    }
    return session;
  }
  const slots = activeSlots(day);
  const entries: Record<string, SetLog[]> = {};
  for (const slot of slots) {
    entries[slot.exerciseId] = Array.from({ length: slot.sets }, () => ({
      weight: null,
      reps: null,
      done: false,
    }));
  }
  session = {
    date,
    programId: profile.programId,
    dayId: dayKey,
    entries,
    warmupDone: false,
    startedAt: Date.now(),
    phase: 'warmup',
    step: 0,
  };
  phase = 'warmup';
  step = 0;
  return session;
}

function estimateMinutes(slots: Slot[]) {
  let sec = 8 * 60;
  for (const s of slots) sec += s.sets * setSeconds(s) + Math.max(0, s.sets - 1) * s.restSec;
  const m = Math.max(20, Math.round(sec / 60));
  return profile.mode30 ? Math.min(m, 32) : m;
}

function setSeconds(slot: Slot): number {
  const duration = /^(\d+)(?:[–-](\d+))?\s*(min|s)$/.exec(slot.reps);
  if (!duration) return 45;
  const midpoint = (Number(duration[1]) + Number(duration[2] ?? duration[1])) / 2;
  return midpoint * (duration[3] === 'min' ? 60 : 1);
}

function paintEta() {
  const el = document.querySelector('[data-remaining]');
  if (el) {
    const rest = Math.max(0, (restUntil - Date.now()) / 1000);
    el.textContent = t('timeLeft', { n: Math.ceil((pendingWorkSeconds + rest) / 60) });
  }
}

function paintWorkProgress(slots: Slot[], log: SessionLog) {
  let doneSets = 0;
  let totalSets = 0;
  pendingWorkSeconds = 0;
  slots.forEach((slot, i) => {
    const id = slotExerciseId(i, slot, log);
    const sets = log.entries[id] || [];
    const done = sets.filter(s => s.done).length;
    const total = sets.length || slot.sets;
    const left = total - done;
    doneSets += done;
    totalSets += total;
    pendingWorkSeconds += left * setSeconds(slot) + Math.max(0, left - 1) * preferredRest(id, slot.restSec);
    const button = document.querySelector<HTMLElement>(`[data-jump="${i}"]`)!;
    button.classList.toggle('is-done', done === total);
    button.querySelector('[data-count]')!.textContent = `${done === total ? '✓ ' : ''}${done}/${total}`;
  });
  document.querySelector<HTMLElement>('.progress-bar i')!.style.width = `${100 * doneSets / totalSets}%`;
  paintEta();
}

function exerciseHistory(exerciseId: string, current: SessionLog): SessionLog[] {
  return loadLogs()
    .filter(l => l.completedAt && l.entries[exerciseId]?.some(set => set.done)
      && !(l.date === current.date && l.programId === current.programId && l.dayId === current.dayId))
    .sort((a, b) => b.date.localeCompare(a.date) || Date.parse(b.completedAt!) - Date.parse(a.completedAt!))
    .slice(0, 4);
}

function exerciseHistoryRows(history: SessionLog[], exerciseId: string): string {
  if (!history.length) return `<p class="lede">${esc(t('exHistoryEmpty'))}</p>`;
  const rows = history.map(log => {
    const sets = log.entries[exerciseId].filter(set => set.done)
      .map(set => {
        const base = formatSet(set.weight, set.reps) || '✓';
        return set.rir != null ? `${base} RIR${set.rir}` : base;
      }).join(' · ');
    return `<li>${esc(t('exHistoryRow', { date: log.date, sets }))}</li>`;
  });
  return `<ul class="ex-history__list">${rows.join('')}</ul>`;
}

function paintPlatesHint(weight: number | null) {
  const el = document.querySelector<HTMLElement>('[data-plates-hint]');
  if (!el) return;
  const load = weight == null ? null : platesFor(weight);
  let plates = weight == null ? t('platesNeed') : t('platesUnavailable');
  if (load) plates = load.side.length ? t('platesPerSide', { plates: formatPlates(load.side) }) : t('platesBare');
  const unit = loadUnit();
  const base = t('platesHint', { bar: 20, plates });
  el.textContent = unit === 'lb' && weight != null && weight > 0
    ? `${base} · ≈${weight} kg`
    : base;
}

function paintSetsFromLog(log: SessionLog, exerciseId: string, index?: number) {
  const sets = log.entries[exerciseId];
  const rows = index === undefined ? '.set-row' : `.set-row[data-si="${index}"]`;
  document.querySelectorAll<HTMLElement>(rows).forEach(row => {
    const entry = sets[Number(row.dataset.si)];
    const weight = row.querySelector<HTMLInputElement>('[data-field="weight"]')!;
    const reps = row.querySelector<HTMLInputElement>('[data-field="reps"]')!;
    if (document.activeElement !== weight) weight.value = displayLoad(entry.weight);
    if (document.activeElement !== reps) reps.value = String(entry.reps ?? '');
    const button = row.querySelector<HTMLButtonElement>('[data-toggle-done]')!;
    button.setAttribute('aria-pressed', String(entry.done));
    button.textContent = entry.done ? '✓' : '○';
    row.classList.toggle('is-done', entry.done);
    const block = row.closest('.set-block');
    block?.querySelectorAll<HTMLButtonElement>('[data-rir]').forEach((chip) => {
      const v = chip.dataset.rir === '' ? null : Number(chip.dataset.rir);
      const on = (entry.rir ?? null) === v;
      chip.setAttribute('aria-pressed', String(on));
      chip.classList.toggle('is-on', on);
    });
  });
  const activeSi = sets.findIndex((s) => !s.done);
  document.querySelectorAll<HTMLElement>('.set-block').forEach((block, i) => {
    const rirRow = block.querySelector<HTMLElement>('.rir-row');
    if (!rirRow) return;
    const idle = activeSi >= 0 ? i !== activeSi : true;
    rirRow.classList.toggle('is-idle', idle);
    rirRow.hidden = idle;
    rirRow.setAttribute('aria-hidden', String(idle));
  });
  const focusSi = index ?? (activeSi >= 0 ? activeSi : 0);
  const focusW = sets[focusSi]?.weight ?? null;
  paintPlatesHint(focusW);
  document.querySelector('[data-sets-done]')!.textContent = t('setsDone', {
    done: sets.filter(set => set.done).length, sets: sets.length,
  });
  document.querySelector('[data-live-vol]')!.textContent = t('liveVol', { v: sessionVolume(log) });
  paintWorkProgress(activeSlots(), log);
  paintFloorAction();
}

function fmtClock(ms: number) {
  const s = Math.max(0, Math.floor(ms / 1000));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${m}:${String(r).padStart(2, '0')}`;
}

function stopRest() {
  if (restTimer !== null) window.clearInterval(restTimer);
  restTimer = null;
  restLeft = 0;
  restUntil = 0;
  paintTimer();
}

function endRestEarly() {
  stopRest();
  restUntil = Date.now();
  persistSession();
  paintTimer();
}

function startRest(sec: number) {
  if (restTimer) window.clearInterval(restTimer);
  restUntil = Date.now() + sec * 1000;
  restLeft = sec;
  if (session) {
    session.restUntil = restUntil;
    upsertLog(session);
  }
  paintTimer();
  restTimer = window.setInterval(() => {
    restLeft = Math.max(0, Math.ceil((restUntil - Date.now()) / 1000));
    if (restLeft <= 0) {
      restLeft = 0;
      if (restTimer) window.clearInterval(restTimer);
      restTimer = null;
      buzz([40, 40, 80]);
      playRestBeep();
    }
    paintTimer();
  }, 1000);
}

function paintTimer() {
  paintEta();
  paintFloorAction();
  const summary = document.querySelector<HTMLElement>('[data-rest-clock]');
  if (summary) summary.textContent = restLeft ? fmtClock(restLeft * 1000) : '—';
  const el = document.querySelector<HTMLElement>('[data-timer]');
  if (!el) return;
  if (restLeft <= 0 && !restTimer) {
    el.classList.remove('is-on');
    return;
  }
  el.classList.add('is-on');
  el.querySelector('[data-timer-digits]')!.textContent = fmtClock(restLeft * 1000);
}

function paintSessionClock() {
  const el = document.querySelector<HTMLElement>('[data-sess-clock]');
  if (!el || !session?.startedAt) return;
  const end = session.completedAt ? Date.parse(session.completedAt) : Date.now();
  const pause = hiddenAt != null ? Date.now() - hiddenAt : 0;
  el.textContent = fmtClock(end - session.startedAt - hiddenAccumMs - pause);
}

function clearToast() {
  document.querySelector('.toast')?.remove();
}

function toast(msg: string) {
  clearToast();
  const el = document.createElement('div');
  el.className = 'toast';
  el.setAttribute('role', 'status');
  el.textContent = msg;
  document.body.appendChild(el);
  window.setTimeout(() => el.remove(), 2200);
}

function buzz(pattern: number | number[] = 30) {
  try {
    navigator.vibrate?.(pattern);
  } catch {
    /* ignore */
  }
}

function paintFloorAction() {
  const action = document.querySelector<HTMLButtonElement>('[data-floor-action]');
  if (!action) return;
  const complete = !document.querySelector('.set-row:not(.is-done)');
  action.classList.toggle('is-complete', complete);
  document.querySelector('[data-next]')!.classList.toggle('is-complete', complete);
  const status = document.querySelector<HTMLElement>('[data-floor-status]')!;
  const resting = restUntil > Date.now();
  const restReady = restUntil > 0 && restUntil <= Date.now();
  const message = complete ? t('exerciseDone') : restReady ? t('restFinished') : '';
  if (status.textContent !== message) status.textContent = message;
  action.hidden = !complete && !restReady && !resting;
  action.textContent = complete
    ? t(action.dataset.last ? 'closeout' : 'nextExercise')
    : resting && !restReady
      ? t('skipRestNext')
      : t('nextSet');
  const restBtn = document.querySelector<HTMLButtonElement>('[data-rest]');
  if (restBtn) {
    const sec = Number(restBtn.dataset.rest) || 60;
    const pending = !!document.querySelector('.set-row:not(.is-done)');
    restBtn.textContent = resting || !pending ? t('restBtn', { sec }) : t('restMark', { sec });
  }
}

function wireDialog(dlg: HTMLDialogElement) {
  if (dlg.dataset.wired === '1') return;
  dlg.dataset.wired = '1';
  dlg.addEventListener('click', (e) => {
    if (e.target === dlg) dlg.close();
  });
}

function prefetchImages(ids: string[]) {
  for (const id of ids) {
    const path = byId.get(id)?.images?.[0];
    if (!path) continue;
    const img = new Image();
    img.decoding = 'async';
    img.src = imgUrl(path);
  }
}

function monthDotsHtml(): string {
  const logs = loadLogs();
  const now = new Date();
  const y = now.getFullYear();
  const m = now.getMonth();
  const daysInMonth = new Date(y, m + 1, 0).getDate();
  const cells: string[] = [];
  for (let d = 1; d <= daysInMonth; d++) {
    const iso = localISO(new Date(y, m, d));
    const done = logs.some((l) => l.date === iso && l.completedAt);
    const isToday = iso === todayISO();
    cells.push(
      `<i class="monthdot ${done ? 'is-done' : ''} ${isToday ? 'is-today' : ''}" title="${iso}"></i>`,
    );
  }
  return `<div class="monthdots" aria-label="${esc(t('monthStreak'))}">${cells.join('')}</div>`;
}

function loadUnit(): WeightUnit {
  return profile.unit === 'lb' ? 'lb' : 'kg';
}

function displayLoad(kg: number | null | undefined): string {
  if (kg == null) return '';
  return String(kgToDisplay(kg, loadUnit()));
}

function parseLoad(raw: string): number | null {
  if (loadUnit() === 'kg') return parseWeight(raw);
  const value = raw.trim().replace(',', '.');
  if (!/^(?:\d+(?:\.\d*)?|\.\d+)$/.test(value)) return null;
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0) return null;
  if (n === 0) return 0;
  return roundToPlate(displayToKg(n, 'lb'));
}

function goHome() {
  if (prepTimer) window.clearInterval(prepTimer);
  prepTimer = null;
  if (phase === 'prep') {
    phase = 'work';
    persistSession({ phase: 'work', step });
  }
  tab = 'hoy';
  if (session?.completedAt) phase = 'done';
  else if (session?.warmupDone) phase = 'work';
  else phase = 'warmup';
  render();
  scrollTop();
}

function bandMsg() {
  const day = todayDay();
  if (tab === 'hoy') {
    if (phase === 'warmup') return t('warmup');
    if (phase === 'prep') return t('prep');
    if (phase === 'done') return t('sessionDone');
    return `${day.label} · ${step + 1}/${activeSlots(day).length}`;
  }
  if (tab === 'rutina') return t('fullProgram');
  if (tab === 'guia') return t('guideLib');
  return profile.name ? `${t('hello')}, ${profile.name}` : t('yourProfile');
}

function themeLabel(th: ThemeId) {
  return th === 'light' ? t('themeLight') : th === 'dark' ? t('themeDark') : t('themeOmarchy');
}

function cycleLang(): Lang {
  return getLang() === 'es' ? 'en' : 'es';
}

function applyLang(l: Lang) {
  profile.lang = l;
  setLang(l);
  saveProfile(profile);
}

function paintStatusBar() {
  const bar = document.querySelector<HTMLElement>('.status-bar');
  if (!bar) return;
  const parts: string[] = [];
  if (!navigator.onLine) parts.push(t('offline'));
  if (profile.onboarded && !profile.token) parts.push(t('syncFicha'));
  const pending = pendingSyncCount();
  if (pending > 0) {
    parts.push(t('pendingSync', { n: pending }));
    if (!profile.token && !profile.onboarded) parts.push(t('syncProfile'));
    else if (profile.token && syncFailure !== undefined) parts.push(syncFailure
      ? t('syncHttp', { status: syncFailure }) : t('syncNetwork'));
  }
  bar.textContent = parts.join(' · ');
  if (profile.onboarded && !profile.token && navigator.onLine) {
    const retry = document.createElement('button');
    retry.type = 'button';
    retry.textContent = t('retryFicha');
    retry.disabled = busy;
    retry.onclick = () => void retryBootstrap();
    bar.append(' ', retry);
  } else if (pending && profile.token && syncFailure !== undefined && navigator.onLine) {
    const retry = document.createElement('button');
    retry.type = 'button';
    retry.textContent = t('retry');
    retry.disabled = syncing;
    retry.onclick = () => void syncPending();
    bar.append(' ', retry);
  }
  bar.hidden = !parts.length;
}

function renderShell(body: string) {
  const day = todayDay();
  const eta = estimateMinutes(activeSlots(day));
  const theme = profile.theme || 'light';
  const lang = getLang();
  app.innerHTML = `
    <header class="band" role="banner">
      <button type="button" class="band__icon" data-home title="${esc(t('home'))}" aria-label="${esc(t('home'))}">⌂</button>
      <div class="band__brand">Ruta</div>
      <div class="band__msg">${esc(bandMsg())}</div>
      <button type="button" class="band__lang" data-lang-cycle title="${esc(t('lang'))}" aria-label="${esc(t('lang'))}">${lang === 'es' ? 'ES' : 'EN'}</button>
      <button type="button" class="band__theme" data-theme-cycle title="${esc(t('theme'))}">${themeLabel(theme)}</button>
      <div class="band__eta"${tab === 'hoy' && phase === 'work' ? ' data-remaining' : ''}>~${eta}m</div>
    </header>
    <div class="status-bar" role="status" hidden></div>
    <main class="shell">${body}</main>
    <div class="timer" data-timer>
      <div>
        <div class="timer__label">${esc(t('rest'))}</div>
        <div class="timer__digits" data-timer-digits role="timer">0:00</div>
      </div>
      <button type="button" class="btn btn--ghost timer__skip" data-adjust-rest="-15" aria-label="${esc(t('lessRest'))}">−15 s</button>
      <button type="button" class="btn btn--ghost timer__skip" data-adjust-rest="15" aria-label="${esc(t('moreRest'))}">+15 s</button>
      <button type="button" class="btn timer__end" data-skip-rest-end>${esc(t('endRest'))}</button>
    </div>
    <nav class="nav" aria-label="${esc(t('navMain'))}">
      <button type="button" data-tab="hoy" aria-current="${tab === 'hoy' ? 'page' : 'false'}"><span class="picto picto--hoy"></span>${esc(t('tabHoy'))}</button>
      <button type="button" data-tab="rutina" aria-current="${tab === 'rutina' ? 'page' : 'false'}"><span class="picto picto--sem"></span>${esc(t('tabRutina'))}</button>
      <button type="button" data-tab="guia" aria-current="${tab === 'guia' ? 'page' : 'false'}"><span class="picto picto--lib"></span>${esc(t('tabGuia'))}</button>
      <button type="button" data-tab="yo" aria-current="${tab === 'yo' ? 'page' : 'false'}"><span class="picto picto--yo"></span>${esc(t('tabYo'))}</button>
    </nav>
    <dialog class="dialog" data-dialog><div class="dialog__body" data-dialog-body></div></dialog>
  `;
  paintStatusBar();
  paintTimer();
  paintSessionClock();
  if (clockTimer) window.clearInterval(clockTimer);
  clockTimer = window.setInterval(paintSessionClock, 1000);
  bindChrome();
}

function decimal(raw: string): number {
  const value = raw.trim().replace(',', '.');
  return /^(?:\d+(?:\.\d*)?|\.\d+)$/.test(value) ? Number(value) : NaN;
}

function invalid(input: HTMLInputElement, message: string) {
  input.setCustomValidity(message);
  input.reportValidity();
  input.setCustomValidity('');
}

function readProfileFields(form: HTMLFormElement) {
  const field = (key: string) => form.elements.namedItem(key) as HTMLInputElement;
  const name = field('name').value.trim().normalize('NFC');
  if (!/^[\p{L}\p{N} ._'’\-]{2,24}$/u.test(name)) {
    invalid(field('name'), t('invalidName'));
    return;
  }
  const heightCm = decimal(field('height').value);
  const weightKg = decimal(field('weight').value);
  const goalKg = field('goal').value.trim() ? decimal(field('goal').value) : undefined;
  for (const [key, value, min, max] of [
    ['height', heightCm, 120, 230], ['weight', weightKg, 35, 250], ['goal', goalKg, 35, 250],
  ] as const) {
    if (value !== undefined && !(value >= min && value <= max)) {
      invalid(field(key), t('rangeError', { min, max }));
      return;
    }
  }
  return { name, heightCm, weightKg, goalKg, shareName: field('shareName').checked };
}

function shareField() {
  return `<label><input type="checkbox" name="shareName" ${profile.shareName ? 'checked' : ''} /> ${esc(t('publicName'))}</label>`;
}

async function bootstrapWithRetry(
  fields: { name: string; heightCm: number; weightKg: number; goalKg?: number; shareName: boolean },
  programId: string,
) {
  if (!profile.token && !profile.creationKey) {
    profile.creationKey = Array.from(crypto.getRandomValues(new Uint8Array(32)), b => b.toString(16).padStart(2, '0')).join('');
    saveProfile(profile);
  }
  const body = {
    ...fields,
    creationKey: profile.creationKey,
    goalKg: fields.goalKg ?? null,
    programId,
    clientId: profile.clientId || '',
  };
  let last: unknown;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      return await bootstrap(body, profile.token);
    } catch (error) {
      last = error;
      if (error instanceof ApiError && error.status < 500) throw error;
      if (attempt < 2) await new Promise((r) => window.setTimeout(r, 350 * (attempt + 1)));
    }
  }
  throw last;
}

async function retryBootstrap() {
  if (busy || !profile.onboarded || profile.token) return;
  if (profile.name == null || profile.heightCm == null || profile.weightKg == null) {
    tab = 'yo';
    render();
    return;
  }
  busy = true;
  paintStatusBar();
  try {
    const res = await bootstrapWithRetry(
      {
        name: profile.name,
        heightCm: profile.heightCm,
        weightKg: profile.weightKg,
        goalKg: profile.goalKg,
        shareName: !!profile.shareName,
      },
      profile.programId,
    );
    Object.assign(profile, {
      token: res.token,
      creationKey: undefined,
      needsRebootstrap: false,
      remoteId: res.user.id,
      friendCode: res.user.friendCode,
      groupId: res.user.groupId,
    });
    saveProfile(profile);
    toast(t('saved'));
    void syncPending();
    void pullRemoteSessions();
  } catch (error) {
    if (error instanceof ApiError && error.status < 500) toast(t('saveRejected'));
    else {
      profile.needsRebootstrap = true;
      saveProfile(profile);
      toast(t('syncFicha'));
    }
  } finally {
    busy = false;
    paintStatusBar();
    if (tab === 'yo') render();
  }
}

async function saveProfileForm(form: HTMLFormElement, onboarding: boolean) {
  if (busy) return;
  const fields = readProfileFields(form);
  if (!fields) return;
  const programId = String(new FormData(form).get('program') || profile.programId);
  const button = form.querySelector<HTMLButtonElement>('button[type="submit"]')!;
  busy = true;
  button.disabled = true;
  button.textContent = t('saving');
  let message = onboarding ? t('readyGo', { name: fields.name }) : t('saved');
  let synced = false;
  try {
    const res = await bootstrapWithRetry(fields, programId);
    Object.assign(profile, {
      token: res.token,
      creationKey: undefined,
      needsRebootstrap: false,
      remoteId: res.user.id,
      friendCode: res.user.friendCode,
      groupId: res.user.groupId,
    });
    synced = true;
  } catch (error) {
    if (error instanceof ApiError && error.status < 500) {
      toast(t('saveRejected'));
      return;
    }
    profile.needsRebootstrap = true;
    message = t('offlineLocal');
  } finally {
    busy = false;
    button.disabled = false;
    button.textContent = onboarding ? t('startTrain') : t('save');
  }
  Object.assign(profile, fields, { programId, onboarded: true });
  saveProfile(profile);
  logWeight(fields.weightKg);
  if (synced) void syncWeightLog(fields.weightKg);
  if (onboarding) tab = 'hoy';
  toast(message);
  if (synced) {
    void syncPending();
    void pullRemoteSessions();
  }
  render();
}

function rerenderWithFormValues() {
  const controls = () => Array.from(app.querySelectorAll<HTMLInputElement | HTMLSelectElement>('form input, form select'));
  const drafts = controls().map(el => ({ value: el.value, checked: el instanceof HTMLInputElement && el.checked }));
  render();
  controls().forEach((el, i) => {
    if (!drafts[i]) return;
    el.value = drafts[i].value;
    if (el instanceof HTMLInputElement) el.checked = drafts[i].checked;
  });
}

function renderOnboard() {
  applyTheme(profile.theme || 'light');
  app.innerHTML = `
    <header class="band">
      <div class="band__brand">Ruta</div>
      <div class="band__msg">${esc(t('setupBand'))}</div>
      <button type="button" class="band__lang" data-lang-cycle>${getLang() === 'es' ? 'ES' : 'EN'}</button>
      <button type="button" class="band__theme" data-theme-cycle>${themeLabel(profile.theme || 'light')}</button>
      <div class="band__eta">${esc(t('setupEta'))}</div>
    </header>
    <main class="shell onboard">
      <h1 class="hero-gate__title" style="max-width:14ch">${esc(t('setupTitle'))}</h1>
      <p class="lede lede--lg">${esc(t('setupLede'))}</p>
      <form class="fast-form" data-boot>
        <div class="field"><label for="n">${esc(t('name'))}</label><input id="n" name="name" required minlength="2" maxlength="24" autocomplete="nickname" placeholder="${esc(t('name'))}" value="${esc(profile.name || '')}" /></div>
        <div class="row2">
          <div class="field"><label for="h">${esc(t('height'))}</label><input id="h" name="height" required inputmode="numeric" placeholder="cm" value="${profile.heightCm ?? ''}" /></div>
          <div class="field"><label for="w">${esc(t('weight'))}</label><input id="w" name="weight" required inputmode="decimal" placeholder="kg" value="${profile.weightKg ?? ''}" /></div>
        </div>
        <div class="field"><label for="g">${esc(t('goal'))}</label><input id="g" name="goal" inputmode="decimal" placeholder="kg" value="${profile.goalKg ?? ''}" /></div>
        <div class="field"><label for="p">${esc(t('program'))}</label>
          <select id="p" name="program">
            ${localizedPrograms().map((x) => `<option value="${x.id}" ${x.id === profile.programId ? 'selected' : ''}>${esc(x.name)} · ${esc(levelLabel(x.level))}</option>`).join('')}
          </select>
        </div>
        ${shareField()}
        <button type="submit" class="btn btn--block" ${busy ? 'disabled' : ''}>${busy ? esc(t('saving')) : esc(t('startTrain'))}</button>
      </form>
      <p class="disclaimer">${esc(t('setupHint'))}</p>
      <p class="disclaimer">${esc(t('medicalDisclaimer'))}</p>
    </main>
  `;
  document.querySelector<HTMLButtonElement>('[data-lang-cycle]')!.onclick = () => {
    if (busy) return;
    applyLang(cycleLang());
    rerenderWithFormValues();
  };
  document.querySelector<HTMLButtonElement>('[data-theme-cycle]')!.onclick = () => {
    if (busy) return;
    profile.theme = cycleTheme(profile.theme || 'light');
    saveProfile(profile);
    rerenderWithFormValues();
  };
  document.querySelector<HTMLFormElement>('[data-boot]')!.onsubmit = e => {
    e.preventDefault();
    void saveProfileForm(e.currentTarget as HTMLFormElement, true);
  };
}

function clocksHtml() {
  const started = session?.startedAt || Date.now();
  return `
    <div class="session-clock">
      <div class="session-clock__box"><strong data-sess-clock>${fmtClock(Date.now() - started)}</strong><span>${esc(t('session'))}</span></div>
      <div class="session-clock__box"><strong data-rest-clock>${restLeft > 0 ? fmtClock(restLeft * 1000) : '—'}</strong><span>${esc(t('rest'))}</span></div>
    </div>`;
}

function kitOptions(): { id: Kit; label: string }[] {
  return [
    { id: 'all', label: t('kitAll') },
    { id: 'barbell', label: t('kitBarbell') },
    { id: 'dumbbell', label: t('kitDumbbell') },
    { id: 'body', label: t('kitBody') },
    { id: 'cable', label: t('kitCable') },
  ];
}

function kitMatches(ex: Exercise | undefined, kit: Kit = profile.kit || 'all'): boolean {
  if (!ex || kit === 'all') return true;
  const eq = (ex.equipment || '').toLowerCase();
  if (kit === 'body') return eq.includes('body') || eq === '' || eq.includes('none');
  if (kit === 'barbell') return eq.includes('barbell') || eq.includes('olympic');
  if (kit === 'dumbbell') return eq.includes('dumbbell');
  if (kit === 'cable') return eq.includes('cable') || eq.includes('machine');
  return true;
}

// Estos ejercicios se hacen en el piso, aun si hoy se eligió barra, polea o mancuernas.
const floorExercises = new Set([
  'Bodyweight_Squat', 'Bodyweight_Walking_Lunge', 'Cross-Body_Crunch', 'Crunch_-_Hands_Overhead',
  'Crunches', 'Crossover_Reverse_Lunge', 'Freehand_Jump_Squat', 'Mountain_Climbers', 'Oblique_Crunches',
  'Oblique_Crunches_-_On_The_Floor', 'Plank', 'Pushups',
]);

function kitGap(ex?: Exercise) {
  return !!ex && !floorExercises.has(ex.id) && !kitMatches(ex);
}

function kitHtml(heading = true): string {
  const cur = profile.kit || 'all';
  return `
    ${heading ? `<h2 class="section-title">${esc(t('kitToday'))}</h2>` : ''}
    <div class="toc toc--tight">
      ${kitOptions()
        .map(
          (k) =>
            `<button type="button" class="chip" data-kit="${k.id}" aria-pressed="${cur === k.id}">${esc(k.label)}</button>`,
        )
        .join('')}
    </div>
    <p class="disclaimer">${esc(t('kitHint'))}</p>`;
}

function remindBannerHtml(): string {
  if (!reminderDue(profile) || phase !== 'warmup') return '';
  return `<div class="callout callout--tip" data-remind-banner>
    <strong>${esc(t('remindTitle'))}</strong>
    <p>${esc(t('remindBanner'))}</p>
    <button type="button" class="btn" data-go-train style="margin-top:0.5rem">${esc(t('train'))}</button>
  </div>`;
}

function alreadyDoneHtml(): string {
  if (phase !== 'warmup' || !trainedToday()) return '';
  return `<div class="callout">
    <strong>${esc(t('alreadyDone'))}</strong>
    <p>${esc(t('startAnother'))}</p>
  </div>`;
}

function activeDraft(): {
  log: SessionLog;
  stepIndex: number;
  exerciseId: string;
  setsDone: number;
} | null {
  const day = todayDay();
  const dayKey = profile.mode30 ? `${day.id}-30` : day.id;
  const date = todayISO();
  const match = (l: SessionLog) =>
    l.date === date && l.programId === profile.programId && l.dayId === dayKey
    && !l.completedAt
    && (!!l.warmupDone || sessionSetsDone(l) > 0 || l.phase === 'work' || l.phase === 'prep');
  const log = (session && match(session) ? session : loadLogs().find(match)) || null;
  if (!log) return null;
  const slots = activeSlots(day);
  if (!slots.length) return null;
  const next = slots.findIndex((slot, i) =>
    log.entries[slotExerciseId(i, slot, log)]?.some((set) => !set.done),
  );
  const saved = Number.isInteger(log.step) ? Math.min(slots.length - 1, Math.max(0, log.step!)) : -1;
  // Prefer where the athlete left (roadmap jump), else first incomplete.
  const stepIndex = saved >= 0 ? saved : next >= 0 ? next : 0;
  const exerciseId = slotExerciseId(stepIndex, slots[stepIndex], log);
  return { log, stepIndex, exerciseId, setsDone: sessionSetsDone(log) };
}

function inProgressBannerHtml(): string {
  if (tab === 'hoy') return '';
  const draft = activeDraft();
  if (!draft) return '';
  return `<div class="callout callout--tip">
    <strong>${esc(t('sessionInProgress'))}</strong>
    <p>${esc(t('resumeChip', {
      n: draft.stepIndex + 1,
      name: exLabel(draft.exerciseId),
      sets: draft.setsDone,
    }))}</p>
    <button type="button" class="btn" data-resume-session style="margin-top:0.5rem">${esc(t('resumeNow'))}</button>
  </div>`;
}

function lastTimeStripHtml(slots: Slot[], log: SessionLog): string {
  const rows = slots.map((slot, i) => {
    const id = slotExerciseId(i, slot, log);
    const prev = exerciseHistory(id, log)[0];
    if (!prev) return '';
    const sets = prev.entries[id].filter((s) => s.done)
      .map((s) => formatSet(s.weight, s.reps) || '✓')
      .join(' · ');
    return `<li><strong>${esc(exLabel(id))}</strong> · ${esc(sets)}</li>`;
  }).filter(Boolean);
  if (!rows.length) return '';
  return `<details class="fold"><summary>${esc(t('lastTimeStrip'))}</summary>
    <ul class="ex-history__list">${rows.join('')}</ul></details>`;
}

function wireResumeBanner() {
  document.querySelectorAll<HTMLButtonElement>('[data-resume-session]').forEach((btn) => {
    btn.onclick = () => {
      const draft = activeDraft();
      tab = 'hoy';
      if (draft) {
        session = draft.log;
        phase = 'work';
        step = draft.stepIndex;
        persistSession({ phase: 'work', step });
      }
      render();
      scrollTop();
    };
  });
}

function warmupHistoryHtml() {
  return weekDotsHtml() + monthDotsHtml() + alreadyDoneHtml();
}

function installBannerHtml(): string {
  if (!deferredInstall || profile.onboarded === false) return '';
  return `<div class="callout" data-install>
    <strong>${esc(t('installApp'))}</strong>
    <p>${esc(t('installHint'))}</p>
    <button type="button" class="btn" data-install-btn style="margin-top:0.5rem">${esc(t('installApp'))}</button>
  </div>`;
}

function renderWarmup() {
  const p = program();
  const day = todayDay();
  const slots = activeSlots(day);
  const log = ensureSession();
  const gaps = slots.map((slot, i) => byId.get(slotExerciseId(i, slot, log)))
    .filter((ex): ex is Exercise => !!ex && kitGap(ex));
  renderShell(`
    ${clocksHtml()}
    <div data-warmup-history>${warmupHistoryHtml()}</div>
    ${remindBannerHtml()}
    ${installBannerHtml()}
    <section class="hero-gate">
      <div class="hero-gate__label">${esc(profile.name || t('athlete'))} · ${esc(p.name)}${profile.mode30 ? ' · 30′' : ''}</div>
      <h1 class="hero-gate__title">${esc(day.label)}</h1>
      <p class="hero-gate__meta">${esc(day.focus)} · ~${estimateMinutes(slots)} min</p>
    </section>
    <div class="callout"><strong>${esc(t('todayGoal'))}</strong><p>${esc(day.goal)}</p></div>
    ${kitHtml()}
    ${gaps.length ? `<aside class="callout"><strong>${esc(t('kitGaps'))}</strong>
      <p>${esc(t('kitGapsHint'))}</p>
      <p>${esc(t('kitGapsSwap'))}</p>
      <ul>${gaps.map(ex => `<li>${esc(exLabel(ex.id))} · ${esc(equipmentLabel(ex.equipment))}</li>`).join('')}</ul></aside>` : ''}
    <h2 class="section-title">${esc(t('warmupTitle'))}</h2>
    <ol class="steps steps--warm">${day.warmup.map((w) => `<li>${esc(w)}</li>`).join('')}</ol>
    <div class="cta-row">
      <button type="button" class="btn btn--ghost" data-warmup-timer>${
        warmupTimerLeft > 0
          ? esc(
              t('warmupTimerRun', {
                m: Math.floor(warmupTimerLeft / 60),
                s: String(warmupTimerLeft % 60).padStart(2, '0'),
              }),
            )
          : esc(t('warmupTimer'))
      }</button>
    </div>
    <button type="button" class="btn btn--block" data-warmup-done>${esc(t('warmupDone'))}</button>
    <button type="button" class="btn btn--ghost btn--block" data-skip-warmup style="margin-top:0.5rem">${esc(t('skipWarmup'))}</button>
    ${lastTimeStripHtml(slots, log)}
    <details class="fold"${gaps.length ? ' open' : ''}><summary>${esc(t('previewToday'))}</summary>
      <ol class="preview-list">
        ${slots
          .map((slot, i) => {
            const id = slotExerciseId(i, slot, log);
            const ok = !kitGap(byId.get(id));
            const blurb = blurbFor(id, byId.get(id)?.instructions);
            return `<li><strong>${i + 1}. ${esc(exLabel(id))}</strong> — ${slot.sets}×${esc(slot.reps)}${ok ? '' : ` · <em>${esc(t('needSwap'))}</em>`}${blurb ? `<br><span class="slot__spec">${esc(blurb)}</span>` : ''}</li>`;
          })
          .join('')}
      </ol>
    </details>
  `);
  document.querySelectorAll<HTMLButtonElement>('[data-kit]').forEach((b) => {
    b.onclick = () => {
      profile.kit = (b.dataset.kit as Kit) || 'all';
      saveProfile(profile);
      render();
    };
  });
  document.querySelector<HTMLButtonElement>('[data-go-train]')?.addEventListener('click', () => {
    document.querySelector<HTMLButtonElement>('[data-warmup-done]')?.click();
  });
  document.querySelector<HTMLButtonElement>('[data-install-btn]')?.addEventListener('click', async () => {
    if (!deferredInstall) return;
    await deferredInstall.prompt();
    deferredInstall = null;
    render();
  });
  const beginWork = (withPrep: boolean) => {
    const log = ensureSession();
    log.warmupDone = true;
    log.startedAt = log.startedAt || Date.now();
    log.phase = withPrep ? 'prep' : 'work';
    upsertLog(log);
    void cacheDayImages(log);
    if (withPrep) startPrep();
    else {
      phase = 'work';
      step = 0;
      render();
      scrollTop();
    }
  };
  document.querySelector<HTMLButtonElement>('[data-warmup-done]')!.onclick = () => {
    stopWarmupTimer();
    beginWork(true);
  };
  document.querySelector<HTMLButtonElement>('[data-skip-warmup]')!.onclick = () => {
    stopWarmupTimer();
    toast(t('skipWarmup'));
    beginWork(false);
  };
  document.querySelector<HTMLButtonElement>('[data-warmup-timer]')!.onclick = () => {
    if (warmupTimerLeft > 0) {
      stopWarmupTimer();
      render();
      return;
    }
    startWarmupTimer(5 * 60);
  };
}

function stopWarmupTimer() {
  if (warmupTimerId != null) {
    window.clearInterval(warmupTimerId);
    warmupTimerId = null;
  }
  warmupTimerLeft = 0;
}

function startWarmupTimer(sec: number) {
  stopWarmupTimer();
  warmupTimerLeft = sec;
  const tick = () => {
    const btn = document.querySelector<HTMLButtonElement>('[data-warmup-timer]');
    if (btn) {
      btn.textContent = t('warmupTimerRun', {
        m: Math.floor(warmupTimerLeft / 60),
        s: String(warmupTimerLeft % 60).padStart(2, '0'),
      });
    }
    if (warmupTimerLeft <= 0) {
      stopWarmupTimer();
      buzz(40);
      toast(t('warmupTimerDone'));
      if (btn) btn.textContent = t('warmupTimer');
      return;
    }
    warmupTimerLeft -= 1;
  };
  tick();
  warmupTimerId = window.setInterval(tick, 1000);
}

function startPrep() {
  phase = 'prep';
  prepLeft = 3;
  const deadline = Date.now() + 3000;
  render();
  if (prepTimer) window.clearInterval(prepTimer);
  prepTimer = window.setInterval(() => {
    prepLeft = Math.max(0, Math.ceil((deadline - Date.now()) / 1000));
    if (prepLeft <= 0) {
      if (prepTimer) window.clearInterval(prepTimer);
      prepTimer = null;
      phase = 'work';
      step = 0;
      try {
        navigator.vibrate?.(60);
      } catch {
        /* ignore */
      }
      render();
      scrollTop();
      return;
    }
    const n = document.querySelector('[data-prep]');
    if (n) n.textContent = String(prepLeft);
  }, 1000);
}

function renderPrep() {
  const slots = activeSlots();
  renderShell(`
    <div class="prep">
      <p class="hero-gate__label">${esc(t('startsIn'))}</p>
      <div class="prep__n" data-prep>${prepLeft}</div>
      <p class="lede">${esc(t('firstEx'))} <strong>${esc(exLabel(slots[0].exerciseId))}</strong></p>
      <button type="button" class="btn btn--ghost" data-skip-prep>${esc(t('skipCount'))}</button>
    </div>
  `);
  document.querySelector<HTMLButtonElement>('[data-skip-prep]')!.onclick = () => {
    if (prepTimer) window.clearInterval(prepTimer);
    prepTimer = null;
    phase = 'work';
    render();
  };
}

function renderWork() {
  const p = program();
  const day = todayDay();
  const slots = activeSlots(day);
  const log = ensureSession();
  step = Math.min(Math.max(0, step), slots.length - 1);
  const slot = slots[step];
  const eid = slotExerciseId(step, slot, log);
  if (!log.entries[eid]) {
    log.entries[eid] = Array.from({ length: slot.sets }, () => ({
      weight: null,
      reps: null,
      done: false,
    }));
  }
  const ex = byId.get(eid);
  const sets = log.entries[eid];
  const doneN = sets.filter((s) => s.done).length;
  const imgSrc = ex?.images?.[0] ? imgUrl(ex.images[0]) : '';
  const img = imgSrc
    ? `<button type="button" class="coach-img-btn" data-zoom-img="${esc(imgSrc)}" aria-label="${esc(t('zoomPhoto'))}">
         <img class="coach-img" src="${esc(imgSrc)}" alt="" width="640" height="360" loading="eager" decoding="async" />
       </button>`
    : '';
  const next = slots[step + 1];
  const nextId = next ? slotExerciseId(step + 1, next, log) : null;
  if (nextId) prefetchImages([nextId]);
  const prog = applyProgressionPrefill(eid, slot, sets);
  if (prog.filled) {
    upsertLog(log);
    if (prog.bumped && !bumpToastShown.has(eid)) {
      bumpToastShown.add(eid);
      window.setTimeout(() => toast(t('bumpSuggest', { w: prog.weight ?? '' })), 400);
    }
  } else if (fillLastWeights(eid, sets)) {
    upsertLog(log);
  }
  const kitOk = !kitGap(ex);
  const unit = loadUnit();
  const bumpW = suggestedWeight(eid, slot);
  const bumpHint =
    earnedProgression(eid, slot) && bumpW
      ? `<div class="callout callout--tip"><strong>+2.5 kg</strong><p>${esc(t('bumpSuggest', { w: displayLoad(bumpW) }))}</p></div>`
      : '';
  const deload = deloadSuggestion(eid, slot);
  const deloadHint = deload
    ? `<div class="callout"><strong>−10%</strong><p>${esc(t('deloadHint', { w: displayLoad(deload.weight) }))}</p></div>`
    : '';
  const pairIdx = slots.findIndex((s, i) => i !== step && s.superset && s.superset === slot.superset);
  const pairId = pairIdx >= 0 ? slotExerciseId(pairIdx, slots[pairIdx], log) : '';
  const ssHint = pairId
    ? `<div class="callout callout--tip"><strong>${esc(t('supersetWith', { name: exLabel(pairId) }))}</strong><p>${esc(t('supersetHint'))}</p></div>`
    : '';
  const hasCardioLeft = todayDay().slots.some(isCardioSlot) && !log.skippedCardio && !profile.mode30;
  const skipCardioBtn = hasCardioLeft
    ? `<button type="button" class="btn btn--ghost btn--block" data-skip-cardio style="margin-top:0.5rem">${esc(t('skipCardio'))}</button>`
    : '';
  const restSec = preferredRest(eid, slot.restSec);
  const muscle = muscleLabel(ex?.primaryMuscles?.[0]);
  const howSteps = stepsFor(eid, ex?.instructions, getLang());
  const history = exerciseHistory(eid, log);
  const lastSets = history[0]?.entries[eid] ?? [];
  const reviewed = doneN > 0 || log.reviewedExercises?.includes(eid);
  const isBarbell = !!ex && kitMatches(ex, 'barbell');
  const showRirHelp = !log.reviewedExercises?.length;

  renderShell(`
    <div class="work-scroll" role="region" tabindex="0" aria-label="${esc(t('coach'))}">
      ${clocksHtml()}
      ${roadmapHtml(slots, log)}
      <p class="progress-line"><span>${esc(t('exerciseN', { n: step + 1, total: slots.length }))}</span><span><span data-live-vol>${esc(t('liveVol', { v: sessionVolume(log) }))}</span> · <span data-sets-done>${esc(t('setsDone', { done: doneN, sets: sets.length }))}</span></span></p>
      <div class="progress-bar" aria-hidden="true"><i></i></div>
      <section class="coach">
        <div class="hero-gate__label">${esc(day.label)} · ${esc(p.name)}</div>
        <h1 class="hero-gate__title">${esc(exLabel(eid))}</h1>
        <p class="hero-gate__meta">${slot.sets}×${esc(slot.reps)} · <span data-coach-rest>${restSec}s</span>${slot.note && eid === slot.exerciseId ? ` · ${esc(slot.note)}` : ''}${muscle ? ` · <span class="badge">${esc(muscle)}</span>` : ''}</p>
        ${kitOk ? '' : `<div class="callout"><strong>${esc(t('kitToday'))}</strong><p>${esc(t('needSwap'))}</p></div>`}
        ${bumpHint}
        ${deloadHint}
        ${ssHint}
        ${img}
        ${(() => {
          const blurb = blurbFor(eid, ex?.instructions);
          return blurb ? `<p class="lede lede--lg">${esc(blurb)}</p>` : '';
        })()}
        ${reviewed ? `<p class="lede tip-inline"><strong>${esc(t('tip'))}:</strong> ${esc((eid === slot.exerciseId && slot.tip) || t('tipDefault'))}</p>` : ''}
        <details class="fold how-fold"${reviewed ? '' : ' open'}>
          <summary>${esc(t('howTo'))} <span class="how-fold__n">${esc(t('stepsN', { n: howSteps.length }))}</span></summary>
          <div class="callout callout--tip"><strong>${esc(t('tip'))}</strong><p>${esc((eid === slot.exerciseId && slot.tip) || t('tipDefault'))}</p></div>
          <ol class="steps steps--howto">${howSteps.map((l) => `<li>${esc(l)}</li>`).join('')}</ol>
        </details>
        <details class="fold ex-history"><summary>${esc(t('exHistory'))}</summary>
          <div data-ex-history="${esc(eid)}">${exerciseHistoryRows(history, eid)}</div>
        </details>
      </section>
      <details class="fold"><summary>${esc(t('sessionOptions'))}</summary>
        <form class="fast-form" data-note>
          <input type="hidden" name="eid" value="${esc(eid)}" />
          <div class="field"><label for="ex-note">${esc(t('notes'))}</label>
            <input id="ex-note" name="note" maxlength="280" placeholder="${esc(t('notesPh'))}" value="${esc(getNote(eid))}" />
          </div>
          <button type="submit" class="btn btn--ghost">${esc(t('save'))}</button>
        </form>
        <p class="disclaimer">${esc(t('tapDoneFill'))}</p>
        <button type="button" class="btn btn--ghost btn--block" data-undo-set style="margin-bottom:0.75rem">${esc(t('undoSet'))}</button>
        <p class="section-title" style="margin-bottom:0.4rem">${esc(t('restQuick'))}</p>
        <div class="toc toc--tight">
          ${[45, 60, 90].map((sec) => `<button type="button" class="chip" data-rest-chip="${sec}">${sec}s</button>`).join('')}
          <button type="button" class="chip" data-fill-last>${esc(t('lastWeights'))}</button>
          <button type="button" class="chip" data-copy-prev>${esc(t('copyPrev'))}</button>
        </div>
      </details>
      <div class="cta-row">
        <button type="button" class="btn btn--ghost" data-swap-gate="${step}">${esc(t('change'))}</button>
        <button type="button" class="btn btn--ghost" data-prev ${step === 0 ? 'disabled' : ''}>${esc(t('prev'))}</button>
        <button type="button" class="btn btn--dark" data-next>${
          step >= slots.length - 1
            ? esc(t('closeout'))
            : esc(t('next', { name: exLabel(nextId || '') }))
        }</button>
      </div>
      ${skipCardioBtn}
      ${wakeToggleHtml()}
    </div>
    <section class="floor-dock">
      ${pairId ? `<p class="ss-dock" data-ss-dock>${esc(t('supersetWith', { name: exLabel(pairId) }))}</p>` : ''}
      <h2 class="section-title">${esc(t('sets'))}${showRirHelp ? ` <small id="rir-help">${esc(t('rirHelp'))}</small>` : ''}</h2>
      <div class="sets">
        ${sets
          .map((s, si) => {
            const prev = lastSets[si];
            const values = prev?.done ? formatSet(prev.weight, prev.reps) : '';
            const hint = values ? `<span class="set-hint" id="hint-${si}">${esc(t('lastWas', { values }))}</span>` : '';
            const rir = s.rir ?? null;
            const activeSi = sets.findIndex((x) => !x.done);
            const rirIdle = activeSi >= 0 ? si !== activeSi : true;
            const rirChips = [null, 0, 1, 2, 3, 4].map((v) => {
              const label = v === null ? t('rirNone') : String(v);
              const on = rir === v;
              const val = v === null ? '' : String(v);
              return `<button type="button" class="rir-chip${on ? ' is-on' : ''}" data-rir="${val}" aria-pressed="${on}" aria-label="${esc(t('rir'))} ${esc(label)}">${esc(label)}</button>`;
            }).join('');
            const rirSummary = s.done && s.rir != null
              ? `<span class="set-hint set-hint--rir">RIR ${s.rir}</span>`
              : '';
            return `
          <div class="set-block">
          <div class="set-row${s.done ? ' is-done' : ''}" data-ex="${esc(eid)}" data-si="${si}">
            <span>S${si + 1}</span>
            <button type="button" class="plate" data-nudge="down" aria-label="${esc(t('minusPlate'))}">−</button>
            <input inputmode="decimal" placeholder="${esc(unitLabel(unit))}" aria-label="${esc(t('weight'))}"${hint ? ` aria-describedby="hint-${si}"` : ''} value="${displayLoad(s.weight)}" data-field="weight" />
            <button type="button" class="plate" data-nudge="up" aria-label="${esc(t('plusPlate'))}">+</button>
            <input inputmode="numeric" placeholder="${esc(t('phReps'))}" aria-label="${esc(t('repsLabel'))}" value="${s.reps ?? ''}" data-field="reps" />
            <button type="button" class="done" aria-pressed="${s.done}" aria-label="${esc(t('markSet', { n: si + 1 }))}" data-toggle-done>${s.done ? '✓' : '○'}</button>
          </div>
          <div class="rir-row${rirIdle ? ' is-idle' : ''}" role="group" aria-label="S${si + 1} · ${esc(t('rir'))}" aria-describedby="rir-help" title="${esc(t('rirHelp'))}"${rirIdle ? ' hidden aria-hidden="true"' : ''}><span class="rir-row__lab">${esc(t('rir'))}</span>${rirChips}</div>
          ${rirSummary}
          ${hint}
          </div>`;
          })
          .join('')}
      </div>
      ${isBarbell ? `<p class="plates-hint" data-plates-hint></p>
        <div class="toc toc--tight plates-presets" data-plate-presets>
          ${[40, 60, 80, 100, 120].map((kg) =>
            `<button type="button" class="chip" data-plate-kg="${kg}">${esc(displayLoad(kg))} ${esc(unitLabel(unit))}</button>`,
          ).join('')}
        </div>` : ''}
      <div class="floor-controls">
        <span role="status" data-floor-status></span>
        <button type="button" class="btn" data-rest="${restSec}" ${restSec ? '' : 'disabled'}>${esc(t('restMark', { sec: restSec }))}</button>
        <button type="button" class="btn" data-floor-action ${next ? '' : 'data-last="1"'} hidden></button>
      </div>
    </section>
  `);

  document.querySelector<HTMLButtonElement>('[data-skip-cardio]')?.addEventListener('click', () => {
    stopRest();
    log.skippedCardio = true;
    persistSession({ skippedCardio: true, phase: 'work', step });
    toast(t('cardioSkipped'));
    render();
  });
  document.querySelector<HTMLButtonElement>('[data-prev]')!.onclick = () => {
    buzz(20);
    stopRest();
    step = Math.max(0, step - 1);
    persistSession({ phase: 'work', step });
    render();
    scrollTop();
  };
  document.querySelector<HTMLButtonElement>('[data-next]')!.onclick = () => {
    buzz(25);
    stopRest();
    if (step >= slots.length - 1) {
      clearToast();
      phase = 'done';
      persistSession({ phase: 'done', step });
      render();
      scrollTop();
      return;
    }
    step += 1;
    persistSession({ phase: 'work', step });
    render();
    scrollTop();
  };
  document.querySelectorAll<HTMLButtonElement>('[data-rest]').forEach((b) => {
    b.onclick = () => {
      const sec = Number(b.dataset.rest) || 60;
      if (restUntil > Date.now()) {
        startRest(sec);
        return;
      }
      const pending = document.querySelector<HTMLElement>('.set-row:not(.is-done)');
      if (pending) {
        pending.querySelector<HTMLButtonElement>('[data-toggle-done]')?.click();
        return;
      }
      startRest(sec);
    };
  });
  document.querySelectorAll<HTMLButtonElement>('[data-plate-kg]').forEach((b) => {
    b.onclick = () => {
      const kg = Number(b.dataset.plateKg);
      if (!Number.isFinite(kg)) return;
      const log = ensureSession();
      const row = document.querySelector<HTMLElement>('.set-row:not(.is-done)')
        || document.querySelector<HTMLElement>('.set-row');
      if (!row) return;
      const ex = row.dataset.ex!;
      const si = Number(row.dataset.si);
      const entry = log.entries[ex]?.[si];
      if (!entry) return;
      entry.weight = kg;
      row.querySelector<HTMLInputElement>('[data-field="weight"]')!.value = displayLoad(kg);
      upsertLog(log);
      paintPlatesHint(kg);
      document.querySelector<HTMLElement>('[data-live-vol]')!.textContent = t('liveVol', { v: sessionVolume(log) });
    };
  });
  document.querySelectorAll<HTMLButtonElement>('[data-swap-gate]').forEach((b) => {
    b.onclick = () => openSwap(Number(b.dataset.swapGate));
  });
  document.querySelector<HTMLButtonElement>('[data-undo-set]')!.onclick = () => {
    const log = ensureSession();
    const sets = log.entries[eid];
    if (!sets) return;
    for (let i = sets.length - 1; i >= 0; i--) {
      if (sets[i].done) {
        if (!log.reviewedExercises?.includes(eid)) (log.reviewedExercises ??= []).push(eid);
        sets[i].done = false;
        upsertLog(log);
        toast(t('undid'));
        paintSetsFromLog(log, eid, i);
        return;
      }
    }
  };
  document.querySelector<HTMLButtonElement>('[data-zoom-img]')?.addEventListener('click', () => {
    const src = document.querySelector<HTMLButtonElement>('[data-zoom-img]')?.dataset.zoomImg;
    if (!src) return;
    openZoom(src, exLabel(eid));
  });
  document.querySelector<HTMLButtonElement>('[data-copy-prev]')?.addEventListener('click', () => {
    const log = ensureSession();
    const sets = log.entries[eid];
    if (!sets) return;
    const target = sets.find((s) => !s.done && s.weight == null) ?? sets.find((s) => !s.done);
    if (!target) return;
    const ti = sets.indexOf(target);
    const prev = sets.slice(0, ti).reverse().find((s) => s.weight != null);
    if (!prev) {
      toast(t('noResults'));
      return;
    }
    target.weight = prev.weight;
    target.reps = prev.reps;
    target.rir = prev.rir ?? null;
    upsertLog(log);
    toast(t('copiedSet'));
    paintSetsFromLog(log, eid, ti);
  });
  document.querySelectorAll<HTMLButtonElement>('[data-jump]').forEach((b) => {
    b.onclick = () => {
      const to = Number(b.dataset.jump);
      if (!Number.isFinite(to)) return;
      stopRest();
      step = Math.max(0, Math.min(slots.length - 1, to));
      persistSession({ phase: 'work', step });
      render();
      scrollTop();
    };
  });
  paintPlatesHint((sets.find(s => !s.done) ?? sets[0])?.weight ?? null);
  paintWorkProgress(slots, log);
  wireSets(slot);
  document.querySelector<HTMLButtonElement>('[data-floor-action]')!.onclick = () => {
    const row = document.querySelector<HTMLElement>('.set-row:not(.is-done)');
    if (!row) {
      document.querySelector<HTMLButtonElement>('[data-next]')!.click();
      return;
    }
    stopRest();
    persistSession();
    row.querySelector<HTMLInputElement>('[data-field="weight"]')?.focus();
  };
  const swapKey = [log.date, log.programId, log.dayId, step, eid, profile.kit].join('/');
  if (!kitOk && promptedSwap !== swapKey) {
    // Callout in coach already warns; avoid toast spam across jumps.
    promptedSwap = swapKey;
  }
}

function roadmapHtml(slots: Slot[], log: SessionLog): string {
  return `<details class="fold roadmap">
    <summary>${esc(t('roadmapJump'))}</summary>
    <nav aria-label="${esc(t('roadmapJump'))}">
      ${slots.map((slot, i) => {
        const id = slotExerciseId(i, slot, log);
        return `<button type="button" class="roadmap__item" data-jump="${i}" ${i === step ? 'aria-current="step"' : ''}>
          <span>${i + 1}. ${esc(exLabel(id))}</span><span data-count></span>
        </button>`;
      }).join('')}
    </nav>
  </details>`;
}

function openZoom(src: string, title: string) {
  const dlg = document.querySelector<HTMLDialogElement>('[data-dialog]')!;
  const body = document.querySelector<HTMLElement>('[data-dialog-body]')!;
  body.innerHTML = `
    <img class="zoom-img" src="${esc(src)}" alt="" />
    <h3>${esc(title)}</h3>
    <button type="button" class="btn btn--block" data-close-dlg>${esc(t('close'))}</button>`;
  wireDialog(dlg);
  body.querySelector<HTMLButtonElement>('[data-close-dlg]')!.onclick = () => dlg.close();
  dlg.showModal();
}

/** Prefill empty sets from the most recent completed log for this exercise. */
function fillLastWeights(exerciseId: string, sets: SetLog[]): boolean {
  if (sets.some((s) => s.weight != null || s.reps != null)) return false;
  const logs = loadLogs()
    .slice()
    .reverse()
    .filter((l) => l.completedAt && l.entries[exerciseId]);
  for (const log of logs) {
    const prev = log.entries[exerciseId];
    const used = prev.filter((s) => s.weight != null || s.reps != null);
    if (!used.length) continue;
    for (let i = 0; i < sets.length; i++) {
      const src = used[Math.min(i, used.length - 1)];
      sets[i].weight = src.weight;
      sets[i].reps = src.reps;
    }
    return true;
  }
  return false;
}

function wireFillLast(slot: Slot) {
  document.querySelector<HTMLButtonElement>('[data-fill-last]')?.addEventListener('click', () => {
    const log = ensureSession();
    const eid = document.querySelector<HTMLElement>('.set-row')?.dataset.ex;
    if (!eid || !log.entries[eid]) return;
    const filled = log.entries[eid].map(set => ({ ...set, weight: null, reps: null }));
    const prog = applyProgressionPrefill(eid, slot, filled);
    if (!prog.filled && !fillLastWeights(eid, filled)) return;
    log.entries[eid] = filled;
    upsertLog(log);
    toast(prog.bumped ? t('filledBump') : t('filledLast'));
    paintSetsFromLog(log, eid);
  });
}

function weekDotsHtml(): string {
  const logs = loadLogs();
  const today = new Date();
  const monday = new Date(today);
  monday.setDate(today.getDate() - ((today.getDay() + 6) % 7));
  const labels = getLang() === 'en' ? ['M', 'T', 'W', 'T', 'F', 'S', 'S'] : ['L', 'M', 'X', 'J', 'V', 'S', 'D'];
  const cells = labels.map((lab, i) => {
    const d = new Date(monday);
    d.setDate(monday.getDate() + i);
    const iso = localISO(d);
    const done = logs.some((l) => l.date === iso && l.completedAt);
    const isToday = iso === todayISO();
    return `<span class="weekdot ${done ? 'is-done' : ''} ${isToday ? 'is-today' : ''}" title="${done ? t('doneDay') : t('skipDay')}">${lab}</span>`;
  });
  const goal = profile.weekGoal || program().daysPerWeek;
  const n = weekSessionsCount();
  return `
    <div class="weekdots" aria-label="${esc(t('weekDots'))}">${cells.join('')}</div>
    <p class="disclaimer">${esc(t('myWeekGoalN', { n, goal }))}</p>`;
}

function weekVolHtml(): string {
  const days = volumeByDay(7);
  const max = Math.max(1, ...days.map((d) => d.volume));
  const total = days.reduce((a, d) => a + d.volume, 0);
  const labels = getLang() === 'en' ? ['M', 'T', 'W', 'T', 'F', 'S', 'S'] : ['L', 'M', 'X', 'J', 'V', 'S', 'D'];
  // volumeByDay ends with today; map weekday letter from each date
  const bars = days
    .map((d) => {
      const wd = new Date(d.date + 'T12:00:00').getDay();
      const lab = labels[(wd + 6) % 7];
      const h = Math.max(d.volume ? 12 : 4, Math.round((d.volume / max) * 64));
      return `<div class="volbar" title="${d.date}: ${d.volume}"><i style="height:${h}px"></i><span>${lab}</span></div>`;
    })
    .join('');
  return `
    <h2 class="section-title">${esc(t('weekVol'))}</h2>
    ${total ? `<div class="volbars" aria-label="${esc(t('weekVol'))}">${bars}</div>
      <p class="disclaimer">${esc(t('kgReps', { v: total }))}</p>` : `<p class="lede">${esc(t('weekVolEmpty'))}</p>`}`;
}

function wireSets(slot: Slot) {
  const volume = document.querySelector<HTMLElement>('[data-live-vol]')!;
  function saveSet(log: SessionLog) {
    upsertLog(log);
    volume.textContent = t('liveVol', { v: sessionVolume(log) });
  }
  document.querySelectorAll<HTMLElement>('.set-row').forEach((row) => {
    const ex = row.dataset.ex!;
    const si = Number(row.dataset.si);
    row.querySelectorAll<HTMLInputElement>('input').forEach((input) => {
      if (input.dataset.field === 'weight') {
        input.oninput = input.onfocus = () => paintPlatesHint(parseLoad(input.value));
      }
      input.onchange = () => {
        const log = ensureSession();
        const entry = log.entries[ex][si];
        const field = input.dataset.field as 'weight' | 'reps';
        const v = input.value.trim();
        if (field === 'weight') {
          if (!v) {
            entry.weight = null;
            saveSet(log);
            paintPlatesHint(null);
            return;
          }
          const rounded = parseLoad(v);
          if (rounded == null) {
            input.value = displayLoad(entry.weight);
            paintPlatesHint(entry.weight);
            toast(t('invalidSet'));
            return;
          }
          entry.weight = rounded;
          input.value = displayLoad(rounded);
          saveSet(log);
          paintPlatesHint(rounded);
          return;
        }
        const value = decimal(v);
        if (v && !(Number.isFinite(value) && Number.isInteger(value) && value > 0)) {
          input.value = String(entry.reps ?? '');
          toast(t('invalidSet'));
          return;
        }
        entry.reps = v ? value : null;
        saveSet(log);
      };
    });
    row.querySelectorAll<HTMLButtonElement>('[data-nudge]').forEach((b) => {
      b.onclick = () => {
        const log = ensureSession();
        const entry = log.entries[ex][si];
        const dir = b.dataset.nudge === 'up' ? 1 : -1;
        entry.weight = nudgeWeight(entry.weight, dir);
        row.querySelector<HTMLInputElement>('[data-field="weight"]')!.value = displayLoad(entry.weight);
        saveSet(log);
        paintPlatesHint(entry.weight);
      };
    });
    row.closest('.set-block')?.querySelectorAll<HTMLButtonElement>('[data-rir]').forEach((chip) => {
      chip.onclick = () => {
        const log = ensureSession();
        const entry = log.entries[ex][si];
        const raw = chip.dataset.rir ?? '';
        entry.rir = raw === '' ? null : Number(raw);
        upsertLog(log);
        paintSetsFromLog(log, ex, si);
      };
    });
    row.querySelector<HTMLButtonElement>('[data-toggle-done]')!.onclick = () => {
      let filledAll = false;
      const log = ensureSession();
      const entry = log.entries[ex][si];
      // Commit visible inputs before ✓ (mobile often skips blur/onchange).
      if (!entry.done) {
        const wInput = row.querySelector<HTMLInputElement>('[data-field="weight"]');
        const rInput = row.querySelector<HTMLInputElement>('[data-field="reps"]');
        const wRaw = wInput?.value.trim() || '';
        const rRaw = rInput?.value.trim() || '';
        if (wRaw) {
          const rounded = parseLoad(wRaw);
          if (rounded == null) {
            if (wInput) wInput.value = displayLoad(entry.weight);
            toast(t('invalidSet'));
            return;
          }
          entry.weight = rounded;
          if (wInput) wInput.value = displayLoad(rounded);
        }
        if (rRaw) {
          const value = decimal(rRaw);
          if (!(Number.isFinite(value) && Number.isInteger(value) && value > 0)) {
            if (rInput) rInput.value = String(entry.reps ?? '');
            toast(t('invalidSet'));
            return;
          }
          entry.reps = value;
        }
      }
      // Un toque: si faltan kg/reps, copiá de la serie anterior / última sesión
      if (!entry.done && (entry.weight == null || entry.reps == null)) {
        const prev = log.entries[ex].slice(0, si).reverse().find((s) => s.weight != null || s.reps != null);
        if (prev) {
          if (entry.weight == null) entry.weight = prev.weight;
          if (entry.reps == null) entry.reps = prev.reps;
          if (entry.rir == null && prev.rir != null) entry.rir = prev.rir;
        } else if (entry.weight == null) {
          filledAll = fillLastWeights(ex, log.entries[ex]);
        }
        if (entry.reps == null) {
          const hist = exerciseHistory(ex, log)[0]?.entries[ex]?.find((s) => s.reps != null);
          const fromRange = /^(\d+)/.exec(slot.reps);
          entry.reps = hist?.reps ?? (fromRange ? Number(fromRange[1]) : null);
        }
      }
      entry.done = !entry.done;
      if (!log.reviewedExercises?.includes(ex)) {
        (log.reviewedExercises ??= []).push(ex);
        document.querySelector<HTMLDetailsElement>('.how-fold')!.open = false;
      }
      if (restUntil && restUntil <= Date.now()) {
        stopRest();
        delete log.restUntil;
      }
      upsertLog(log);
      paintSetsFromLog(log, ex, filledAll ? undefined : si);
      if (entry.done) {
        const pr = checkAndRecordPR(ex, entry.weight, entry.reps, log.date);
        if (pr) {
          const key = `${pr.exerciseId}:${pr.weight}x${pr.reps}`;
          if (key !== lastPrToast) {
            lastPrToast = key;
            toast(t('newPr', { name: exLabel(ex), w: pr.weight, r: pr.reps }));
          }
        }
        const allDone = log.entries[ex].every((s) => s.done);
        if (allDone) {
          document.querySelector<HTMLButtonElement>('[data-floor-action]')?.focus({ preventScroll: true });
        } else {
          const sec = preferredRest(ex, slot.restSec);
          if (sec) startRest(sec);
        }
      }
    };
  });
  document.querySelectorAll<HTMLButtonElement>('[data-rest-chip]').forEach((b) => {
    b.onclick = () => {
      const sec = Number(b.dataset.restChip) || 60;
      const eid = document.querySelector<HTMLElement>('.set-row')?.dataset.ex;
      if (eid) {
        saveRestPref(eid, sec);
        const rest = document.querySelector<HTMLButtonElement>('[data-rest]')!;
        rest.dataset.rest = String(sec);
        rest.textContent = t('restBtn', { sec });
        rest.disabled = false;
        document.querySelector<HTMLElement>('[data-coach-rest]')!.textContent = `${sec}s`;
        paintWorkProgress(activeSlots(), ensureSession());
        toast(t('restSaved'));
      }
      startRest(sec);
    };
  });
  wireFillLast(slot);
  document.querySelector<HTMLFormElement>('[data-note]')?.addEventListener('submit', (e) => {
    e.preventDefault();
    const fd = new FormData(e.currentTarget as HTMLFormElement);
    const eid = String(fd.get('eid') || '');
    setNote(eid, String(fd.get('note') || ''));
    toast(t('notesSaved'));
  });
}

function formatSet(weight: number | null, reps: number | null): string {
  const unit = loadUnit();
  const load = weight == null ? '' : `${kgToDisplay(weight, unit).toLocaleString(getLang())} ${unitLabel(unit)}`;
  return [load, reps == null ? '' : `${reps} reps`].filter(Boolean).join(' × ');
}

async function shareSession(dayLabel: string, setsDone: number, dur: number, records: string[]) {
  const text = t('shareText', {
    day: dayLabel,
    sets: setsDone,
    dur: fmtClock(dur * 1000),
    name: profile.name || 'RUTA',
    program: program().name,
  }) + (records.length ? `\n${t('sessionPrs')}\n${records.join('\n')}` : '');
  try {
    if (navigator.share) {
      await navigator.share({ title: 'RUTA', text });
      return;
    }
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') return;
  }
  try {
    await navigator.clipboard.writeText(text);
    toast(t('shareOk'));
  } catch {
    toast(text);
  }
}

let syncing = false;
let syncFailure: number | undefined;

async function syncWeightLog(kg: number, date = todayISO()) {
  if (!profile.token) return;
  try {
    const res = await postWeight(profile.token, { weightKg: kg, date });
    if (res.weights?.length) mergeWeights(res.weights);
  } catch {
    /* Local weight history remains the source offline. */
  }
}

async function pullRemoteSessions() {
  const token = profile.token;
  if (!token) return;
  try {
    const { sessions, weights, user } = await fetchMe(token);
    if (profile.token !== token) return;
    const remoteWeights = weights?.length ? weights : user.weights;
    const localWeights = loadWeights();
    if (remoteWeights?.length) {
      mergeWeights(remoteWeights);
      const merged = loadWeights();
      if (merged.length > remoteWeights.length) {
        try {
          const res = await postWeight(token, { weights: merged });
          if (res.weights?.length) mergeWeights(res.weights);
        } catch {
          /* Keep local series if upload fails. */
        }
      }
    } else if (localWeights.length) {
      try {
        const res = await postWeight(token, { weights: localWeights });
        if (res.weights?.length) mergeWeights(res.weights);
      } catch {
        /* Offline or API down — local history stays. */
      }
    }
    if (user.weightKg != null && profile.weightKg !== user.weightKg) {
      profile.weightKg = user.weightKg;
      saveProfile(profile);
    }
    const restored: SessionLog[] = [];
    for (const remote of sessions) {
      if (!remote.entries) continue;
      // ts is the upload time. An offline upload may arrive days after the workout.
      const upload = new Date(remote.ts * 1000);
      const end = localISO(upload) === remote.date ? upload : new Date(remote.date + 'T12:00:00');
      restored.push({
        date: remote.date, programId: remote.programId, dayId: remote.dayId, entries: remote.entries,
        startedAt: end.getTime() - remote.durationSec * 1000, completedAt: end.toISOString(),
        phase: 'done', synced: true,
      });
    }
    const added = mergeRestoredLogs(restored);
    if (tab === 'yo') paintProfileHistory();
    if (!added.length) return;
    // A warm-up preview can exist in memory before the first local save.
    if (phase === 'warmup' && added.some(log => log.date === session?.date
        && log.programId === session.programId && log.dayId === session.dayId)) {
      session = null;
      if (tab === 'hoy') render();
    }
    const history = document.querySelector<HTMLElement>('[data-ex-history]');
    if (history && session) {
      const eid = history.dataset.exHistory!;
      history.innerHTML = exerciseHistoryRows(exerciseHistory(eid, session), eid);
    }
    const warmup = document.querySelector('[data-warmup-history]');
    if (warmup) {
      warmup.innerHTML = warmupHistoryHtml();
      if (trainedToday()) document.querySelector('[data-remind-banner]')?.remove();
    }
  } catch {
    /* The local history remains available offline. */
  }
}

async function syncPending() {
  if (syncing || !profile.token) return;
  syncing = true;
  paintStatusBar();
  try {
    while (profile.token) {
      const log = loadLogs().find(l => l.completedAt && !l.synced);
      if (!log?.completedAt) break;
      const day = programById(log.programId).days.find(d => d.id === log.dayId.replace(/-30$/, ''));
      await postSession(profile.token, {
        date: log.date, programId: log.programId, dayId: log.dayId, dayLabel: day?.label || log.dayId,
        weightKg: log.weightKg,
        setsDone: Object.values(log.entries).flat().filter(set => set.done).length,
        durationSec: log.startedAt ? Math.max(0, Math.round((Date.parse(log.completedAt) - log.startedAt) / 1000)) : 0,
        entries: log.entries,
      });
      // Import or deletion can replace this record while the upload is in flight.
      const logs = loadLogs();
      const snapshot = JSON.stringify(log);
      const current = logs.find(l => !l.synced && l.date === log.date && JSON.stringify(l) === snapshot);
      if (current) {
        current.synced = true;
        saveLogs(logs);
        paintStatusBar();
      }
    }
    if (tab === 'yo') void refreshCommunity();
    syncFailure = undefined;
  } catch (error) {
    syncFailure = error instanceof ApiError ? error.status : 0;
  } finally {
    syncing = false;
    paintStatusBar();
  }
}

function renderDone() {
  const day = todayDay();
  const log = ensureSession();
  const setsDone = Object.values(log.entries)
    .flat()
    .filter((s) => s.done).length;
  const dur = log.startedAt ? Math.max(0, Math.round(((log.completedAt ? Date.parse(log.completedAt) : Date.now()) - log.startedAt) / 1000)) : 0;
  const records = sessionRecords(log).map(pr => ({
    name: exLabel(pr.exerciseId), values: formatSet(pr.weight, pr.reps),
  }));
  const prBlock = records.length
    ? `<h2 class="section-title">${esc(t('sessionPrs'))}</h2>
       <ul class="pr-list">${records.map(pr => `<li><span>${esc(pr.name)}</span><strong>${esc(pr.values)}</strong></li>`).join('')}</ul>`
    : '';
  renderShell(`
    ${clocksHtml()}
    <section class="hero-gate">
      <div class="hero-gate__label">${esc(t('closeout'))}</div>
      <h1 class="hero-gate__title">${esc(t('sessionComplete'))}</h1>
      <p class="hero-gate__meta">${setsDone} ${esc(t('sets').toLowerCase())} · ${fmtClock(dur * 1000)} · ${esc(t('kgReps', { v: sessionVolume(log) }))}</p>
    </section>
    ${prBlock}
    <h2 class="section-title">${esc(t('cooldown'))}</h2>
    <ol class="steps steps--warm">${day.cooldown.map((c) => `<li>${esc(c)}</li>`).join('')}</ol>
    <div class="callout"><strong>${esc(t('tracking'))}</strong><p>${esc(t('trackingP'))}</p></div>
    <p class="disclaimer">${esc(t('medicalDisclaimer'))}</p>
    <form class="fast-form" data-finish>
      <label class="check"><input type="checkbox" data-cooldown-ack required ${log.completedAt ? 'checked disabled' : ''} />
        ${esc(t('cooldownAck'))}</label>
      <div class="field"><label for="close-kg">${esc(t('closeWeight'))}</label>
        <input id="close-kg" name="weight" inputmode="decimal" ${log.completedAt ? 'disabled' : ''} /></div>
      <button type="submit" class="btn btn--block" ${log.completedAt ? 'disabled' : ''}>${esc(t('finish'))}</button>
    </form>
    <button type="button" class="btn btn--ghost btn--block" data-share style="margin-top:0.5rem">${esc(t('share'))}</button>
    <button type="button" class="btn btn--ghost btn--block" data-back-work ${log.completedAt ? 'disabled' : ''} style="margin-top:0.5rem">${esc(t('backEx'))}</button>
  `);
  if (!log.completedAt) {
    window.setTimeout(() => {
      const box = document.querySelector<HTMLInputElement>('[data-cooldown-ack]');
      if (!box || box.disabled || box.checked || !box.isConnected) return;
      box.checked = true;
      toast(t('cooldownAck'));
    }, 10000);
  }
  document.querySelector<HTMLButtonElement>('[data-share]')!.onclick = () => {
    void shareSession(day.label, setsDone, dur, records.map(pr => `${pr.name} · ${pr.values}`));
  };
  document.querySelector<HTMLFormElement>('[data-finish]')?.addEventListener('submit', e => {
    e.preventDefault();
    if (log.completedAt || finishing) return;
    const weight = (e.currentTarget as HTMLFormElement).elements.namedItem('weight') as HTMLInputElement;
    if (weight.value.trim()) {
      const kg = decimal(weight.value);
      if (!(kg >= 35 && kg <= 250)) {
        invalid(weight, t('rangeError', { min: 35, max: 250 }));
        return;
      }
      log.weightKg = Math.round(kg * 10) / 10;
      profile.weightKg = log.weightKg;
      saveProfile(profile);
      logWeight(log.weightKg, log.date);
      void syncWeightLog(log.weightKg, log.date);
    }
    finishing = true;
    log.completedAt = new Date().toISOString();
    log.synced = false;
    upsertLog(log);
    bumpStreak();
    stopRest();
    void releaseWakeLock();
    clearReminderSchedule();
    session = null;
    phase = 'warmup';
    step = 0;
    tab = 'yo';
    toast(t(profile.token ? 'savedPhoneLater' : 'savedPhone'));
    render();
    scrollTop();
    finishing = false;
    void syncPending();
  });
  document.querySelector<HTMLButtonElement>('[data-back-work]')!.onclick = () => {
    phase = 'work';
    render();
  };
}

function renderHoy() {
  ensureSession();
  if (!session?.startedAt) {
    session!.startedAt = Date.now();
    upsertLog(session!);
  }
  if (phase === 'warmup') renderWarmup();
  else if (phase === 'prep') renderPrep();
  else if (phase === 'done') renderDone();
  else renderWork();
}

function renderRutina() {
  const p = program();
  const todayIdx = dayIndexForStreak(p, loadStreak());
  renderShell(`
    ${inProgressBannerHtml()}
    <h1 class="page-title">${esc(t('tabRutina'))}</h1>
    <p class="lede lede--lg"><strong>${esc(p.name)}</strong> · ${esc(levelLabel(p.level))}</p>
    <div class="toggle-row">
      <button type="button" class="btn ${profile.mode30 ? 'btn--dark' : 'btn--ghost'}" data-mode30 aria-pressed="${!!profile.mode30}">
        ${esc(t('mode30'))}: ${esc(profile.mode30 ? t('mode30On') : t('mode30Off'))}
      </button>
    </div>
    <p class="disclaimer">${esc(t('mode30Hint'))}</p>
    <div class="callout"><strong>${esc(t('forWho'))}</strong><p>${esc(p.forWho)}</p></div>
    <h2 class="section-title">${esc(t('howWorks'))}</h2>
    <ol class="steps">${p.howItWorks.map((x) => `<li>${esc(x)}</li>`).join('')}</ol>
    ${p.days
      .map((d, i) => {
        const active = i === todayIdx;
        const slots = profile.mode30
          ? d.slots.slice(0, 4).map((s) => ({ ...s, restSec: Math.min(s.restSec, 60), sets: Math.min(s.sets, 3) }))
          : d.slots;
        return `<article class="day-card ${active ? 'is-today' : ''}">
          <header><span class="day-card__n">${String(i + 1).padStart(2, '0')}</span>
          <div><h3>${esc(d.label)}${active ? ` · ${esc(t('today'))}` : ''}</h3>
          <p class="slot__spec">${esc(d.focus)} · ~${estimateMinutes(slots)} min</p></div></header>
          <p>${esc(d.goal)}</p>
          <ol class="preview-list">${slots
            .map((s, si) => {
              const blurb = blurbFor(s.exerciseId, byId.get(s.exerciseId)?.instructions);
              return `<li>${si + 1}. <strong>${esc(exLabel(s.exerciseId))}</strong> — ${s.sets}×${esc(s.reps)}${blurb ? `<br><span class="slot__spec">${esc(blurb)}</span>` : ''}</li>`;
            })
            .join('')}</ol>
          ${active ? `<button type="button" class="btn" data-go-hoy>${esc(t('train'))}</button>` : ''}
        </article>`;
      })
      .join('')}
    <h2 class="section-title">${esc(t('changeProgram'))}</h2>
    <div class="pick-list">${localizedPrograms().map(
      (prog) => `<button type="button" class="program" data-program="${prog.id}" aria-pressed="${prog.id === p.id}">
        <span class="program__name">${esc(prog.name)}</span>
        <span class="program__meta">${prog.daysPerWeek}× · ${esc(levelLabel(prog.level))}</span></button>`,
    ).join('')}</div>
  `);
  document.querySelector<HTMLButtonElement>('[data-mode30]')!.onclick = () => {
    profile.mode30 = !profile.mode30;
    saveProfile(profile);
    stopRest();
    session = null;
    phase = 'warmup';
    step = 0;
    toast(profile.mode30 ? t('mode30On') : t('mode30Off'));
    render();
  };
  document.querySelector<HTMLButtonElement>('[data-go-hoy]')?.addEventListener('click', () => {
    tab = 'hoy';
    render();
  });
  document.querySelectorAll<HTMLButtonElement>('[data-program]').forEach((b) => {
    b.onclick = () => {
      if (!window.confirm(t('changeProgramQ'))) return;
      profile.programId = b.dataset.program || 'full3';
      saveProfile(profile);
      stopRest();
      session = null;
      phase = 'warmup';
      step = 0;
      render();
    };
  });
}

function matchesEquip(e: Exercise, f: EquipFilter): boolean {
  if (f === 'all') return true;
  const eq = (e.equipment || '').toLowerCase();
  if (f === 'body only') return eq.includes('body') || eq === '';
  return eq.includes(f);
}

function searchKey(text: string) {
  return text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().trim();
}

function libraryResults() {
  const q = searchKey(libQuery);
  const list = exercises.filter(e => matchesEquip(e, equipFilter) &&
    (!q || [e.name, NAME_ES[e.id] || '', blurbFor(e.id, e.instructions), equipmentLabel(e.equipment), muscleLabel(e.primaryMuscles[0])].some(text => searchKey(text).includes(q))));
  return list
    .slice(0, 40)
    .map((e) => {
      const img = e.images[0]
        ? `<img src="${esc(IMG + e.images[0])}" alt="" loading="lazy" width="72" height="72" />`
        : '<div class="lib-ph"></div>';
      const meta = [muscleLabel(e.primaryMuscles[0]), equipmentLabel(e.equipment)].filter(Boolean).join(' · ');
      const blurb = blurbFor(e.id, e.instructions);
      return `<button type="button" class="swap-card" data-howto="${esc(e.id)}">${img}<span class="swap-card__text"><strong>${esc(exLabel(e.id))}</strong>${blurb ? `<span class="blurb">${esc(blurb)}</span>` : ''}${meta ? `<span class="lib-meta">${esc(meta)}</span>` : ''}</span></button>`;
    })
    .join('') || `<p role="status">${esc(t('noResults'))}</p>`;
}

function renderGuia() {
  const guide = localizedGuide();
  const section = guide.find((g) => g.id === guideOpen) || guide[0];
  const filters: { id: EquipFilter; label: string }[] = [
    { id: 'all', label: t('filterAll') },
    { id: 'dumbbell', label: t('filterDumbbell') },
    { id: 'barbell', label: t('filterBarbell') },
    { id: 'body only', label: t('filterBody') },
    { id: 'cable', label: t('filterCable') },
  ];
  renderShell(`
    ${inProgressBannerHtml()}
    <h1 class="page-title">${esc(t('guide'))}</h1>
    <div class="toc">
      ${guide.map((g) => `<button type="button" class="chip" data-guide="${g.id}" aria-pressed="${g.id === guideOpen}">${esc(g.title)}</button>`).join('')}
      <button type="button" class="chip" data-guide="lib" aria-pressed="${guideOpen === 'lib'}">${esc(t('withPhoto'))}</button>
      <button type="button" class="chip" data-guide="roadmap" aria-pressed="${guideOpen === 'roadmap'}">${esc(t('roadmap'))}</button>
    </div>
    ${
      guideOpen === 'lib'
        ? `<p class="section-title" style="margin-bottom:0.5rem">${esc(t('equipment'))}</p>
        <div class="toc toc--tight">
          ${filters.map((f) => `<button type="button" class="chip" data-equip="${f.id}" aria-pressed="${equipFilter === f.id}">${esc(f.label)}</button>`).join('')}
        </div>
        <input class="search" type="search" aria-label="${esc(t('searchPh'))}" placeholder="${esc(t('searchPh'))}" value="${esc(libQuery)}" data-search />
        <div data-library-results>${libraryResults()}</div>`
        : guideOpen === 'roadmap'
          ? `<article class="guide-block"><h2 class="section-title">${esc(t('roadmap'))}</h2>
            <ol class="steps steps--howto">
              <li>${getLang() === 'es' ? 'Pasos “Cómo se hace” en español (no el dataset en inglés).' : 'Spanish how-to steps (not raw English dataset).'}</li>
              <li>${getLang() === 'es' ? 'Abrí «Ejercicios de la sesión» y tocá el ejercicio que querés hacer.' : 'Open Session exercises and tap the exercise you want to do.'}</li>
              <li>${getLang() === 'es' ? 'Debajo de cada serie podés ver cuánto levantaste la última vez.' : '“Last kg×reps” hint under each set.'}</li>
              <li>${getLang() === 'es' ? 'La banda muestra cuánto falta. Podés ajustar el descanso de 15 en 15 segundos.' : 'The header shows time remaining. Adjust your rest in 15-second steps.'}</li>
              <li>${getLang() === 'es' ? 'Volumen 7 días y PRs del cierre en Yo / fin de sesión.' : '7-day volume and session PRs on Me / closeout.'}</li>
            </ol></article>`
          : `<article class="guide-block"><h2 class="section-title">${esc(section.title)}</h2>
            ${section.body.map((b) => `<p class="guide-p">${esc(b)}</p>`).join('')}
            ${section.steps ? `<ol class="steps">${section.steps.map((s) => `<li>${esc(s)}</li>`).join('')}</ol>` : ''}
            </article>
            <button type="button" class="btn" data-go-hoy>${esc(t('goTrain'))}</button>`
    }
  `);
  document.querySelectorAll<HTMLButtonElement>('[data-guide]').forEach((b) => {
    b.onclick = () => {
      guideOpen = b.dataset.guide || localizedGuide()[0].id;
      render();
    };
  });
  document.querySelectorAll<HTMLButtonElement>('[data-equip]').forEach((b) => {
    b.onclick = () => {
      equipFilter = (b.dataset.equip as EquipFilter) || 'all';
      render();
    };
  });
  document.querySelector<HTMLButtonElement>('[data-go-hoy]')?.addEventListener('click', () => {
    tab = 'hoy';
    render();
  });
  const search = document.querySelector<HTMLInputElement>('[data-search]');
  const results = document.querySelector<HTMLElement>('[data-library-results]');
  if (search && results) {
    search.oninput = () => {
      libQuery = search.value;
      results.innerHTML = libraryResults();
    };
    results.onclick = e => {
      const id = (e.target as Element).closest<HTMLButtonElement>('[data-howto]')?.dataset.howto;
      if (id) openHowTo(id);
    };
  }
}

async function refreshCommunity() {
  const community = document.querySelector<HTMLElement>('[data-community]');
  const group = document.querySelector<HTMLElement>('[data-group-board]');
  if (!community || !group) return;
  const rows = (board: Pulse['board']) =>
    board
      .map(
        (row) =>
          `<li><span>${esc(row.name)}${row.trainedToday ? ' · ✓' : ''}</span><strong>${row.sessions7d ?? row.sessions}</strong></li>`,
      )
      .join('');
  try {
    const pulse = await fetchPulse(profile.groupId, profile.token);
    if (pulse.group?.length) {
      const todayNames = pulse.group.filter((g) => g.trainedToday).map((g) => g.name);
      const goal = Math.max(3, pulse.group.length * 2);
      const n = pulse.groupSessions7d ?? pulse.group.reduce((a, g) => a + (g.sessions7d || 0), 0);
      group.innerHTML = `
        <h3 class="section-title">${esc(t('friendsToday'))}</h3>
        <p class="lede">${todayNames.length ? esc(todayNames.join(', ')) : esc(t('friendsNoneToday'))}</p>
        <p class="disclaimer">${esc(t('weekGoal'))}: ${esc(t('weekGoalN', { n, goal }))}</p>
        <ul class="pulse-board">${rows(pulse.group)}</ul>
        ${pulse.group.length > 1 ? `<button type="button" class="btn btn--ghost" data-leave-group>${esc(t('leaveGroup'))}</button>` : ''}`;
      group.querySelector<HTMLButtonElement>('[data-leave-group]')?.addEventListener('click', async e => {
        if (!profile.token || !window.confirm(t('leaveGroupQ'))) return;
        const button = e.currentTarget as HTMLButtonElement;
        button.disabled = true;
        try {
          const res = await leaveFriend(profile.token);
          profile.groupId = res.groupId;
          saveProfile(profile);
          toast(t('leftGroup'));
          render();
        } catch {
          toast(t('leaveGroupFail'));
          button.disabled = false;
        }
      });
    } else {
      group.innerHTML = '';
    }
    const summary = t('pulseSummary', { sessions: pulse.sessions7d, athletes: pulse.athletes });
    community.innerHTML = `<p class="lede">${esc(summary)}</p><ul class="pulse-board">${rows(pulse.board.slice(0, 8)) || `<li>${esc(t('pulseEmpty'))}</li>`}</ul>`;
  } catch {
    community.textContent = t('pulseUnavailable');
  }
}

function historyDay(programId: string, dayId: string) {
  const p = localizedProgram(programId);
  const day = p.id === programId ? p.days.find(d => d.id === dayId.replace(/-30$/, '')) : undefined;
  return (day?.label || t('session')) + (dayId.endsWith('-30') ? ' · 30 min' : '');
}

function paintProfileHistory() {
  const list = document.querySelector<HTMLElement>('[data-history-list]');
  if (!list) return;
  const sessions = recentSessions(14);
  const last = sessions[0];
  document.querySelector('[data-last-session]')!.innerHTML = last
    ? `<p class="lede">${esc(t('lastSession'))}: <strong>${esc(last.date)}</strong> · ${last.setsDone} · ${last.volume}</p>` : '';
  document.querySelector('[data-week-volume]')!.innerHTML = weekVolHtml();
  document.querySelector('[data-week-goal-count]')!.textContent = t('myWeekGoalN', {
    n: weekSessionsCount(), goal: profile.weekGoal || program().daysPerWeek,
  });
  const spark = document.querySelector('.spark-wrap');
  if (spark) spark.innerHTML = sparkSvg(loadWeights());
  list.innerHTML = sessions.map(s => `
    <li><span>${esc(s.date)} · ${esc(historyDay(s.programId, s.dayId))} · ${s.setsDone} · ${s.volume}</span>
      <button type="button" class="btn btn--ghost" style="min-height:36px;padding:0.35rem 0.55rem"
        data-del-log data-date="${esc(s.date)}" data-program="${esc(s.programId)}" data-day="${esc(s.dayId)}">${esc(t('deleteLog'))}</button>
    </li>`).join('') || `<li class="pr-empty">${esc(t('historyEmpty'))}</li>`;
}

const yoSections = new Set<string>();

function renderYo() {
  const section = (key: Parameters<typeof t>[0]) =>
    `<details class="fold yo-section" data-yo-section="${key}" ${yoSections.has(key) ? 'open' : ''}><summary>${esc(t(key))}</summary>`;
  const b =
    profile.weightKg && profile.heightCm
      ? profile.weightKg / (profile.heightCm / 100) ** 2
      : null;
  const weights = loadWeights();
  const prs = topPRs(6);
  const code = profile.friendCode || '······';
  const rebootstrap = profile.onboarded && !profile.token
    ? `<div class="callout"><strong>${esc(t('syncFicha'))}</strong>
        <button type="button" class="btn btn--block" data-retry-ficha style="margin-top:0.5rem">${esc(t('retryFicha'))}</button>
      </div>`
    : '';
  const draft = activeDraft();
  const draftHtml = draft
    ? `<div class="callout callout--tip">
        <strong>${esc(t('sessionInProgress'))}</strong>
        <p>${esc(t('resumeChip', {
          n: draft.stepIndex + 1,
          name: exLabel(draft.exerciseId),
          sets: draft.setsDone,
        }))}</p>
        <button type="button" class="btn btn--block" data-resume-session style="margin-top:0.5rem">${esc(t('resumeNow'))}</button>
      </div>`
    : inProgressBannerHtml();
  renderShell(`
    <h1 class="page-title">${esc(profile.name || t('yourProfile'))}</h1>
    ${rebootstrap}
    ${draftHtml}
    <div data-last-session></div>
    <div class="kpis">
      <div class="kpi"><strong>${loadStreak()}</strong><span>${esc(t('sessions'))}</span></div>
      <div class="kpi"><strong>${profile.weightKg ?? '—'}</strong><span>${esc(t('kg'))}</span></div>
      <div class="kpi"><strong>${b ? b.toFixed(1) : '—'}</strong><span>${esc(t('bmi'))}</span></div>
    </div>
    <div data-week-volume></div>
    <p class="section-title" style="margin:0.75rem 0 0.35rem">${esc(t('unitToggle'))}</p>
    <div class="toc toc--tight">
      <button type="button" class="chip" data-unit="kg" aria-pressed="${loadUnit() === 'kg'}">${esc(t('unitKg'))}</button>
      <button type="button" class="chip" data-unit="lb" aria-pressed="${loadUnit() === 'lb'}">${esc(t('unitLb'))}</button>
    </div>
    <button type="button" class="btn btn--ghost btn--block" data-export-csv style="margin-top:0.5rem">${esc(t('exportCsv'))}</button>

    ${section('kitToday')}
    ${kitHtml(false)}
    ${wakeToggleHtml()}
    <h2 class="section-title">${esc(t('mode30'))}</h2>
    <button type="button" class="btn ${profile.mode30 ? 'btn--dark' : 'btn--ghost'} btn--block" data-mode30>
      ${esc(profile.mode30 ? t('mode30On') : t('mode30Off'))}
    </button>

    <h2 class="section-title">${esc(t('myWeekGoal'))}</h2>
    <form class="fast-form row2" data-week-goal>
      <div class="field"><label for="week-goal">${esc(t('weekGoalLabel'))}</label>
        <input id="week-goal" name="goal" inputmode="numeric" min="1" max="7" value="${profile.weekGoal || program().daysPerWeek}" />
      </div>
      <button type="submit" class="btn" style="align-self:end">${esc(t('save'))}</button>
    </form>
    <p class="disclaimer" data-week-goal-count></p>

    </details>
    ${section('remindTitle')}
    <form class="fast-form" data-remind>
      <label class="check"><input type="checkbox" name="on" ${profile.remindOn ? 'checked' : ''} /> ${esc(t('remindOn'))}</label>
      <div class="field"><label for="remind-h">${esc(t('remindHour'))}</label>
        <input id="remind-h" name="hour" inputmode="numeric" min="0" max="23" value="${profile.remindHour ?? 18}" />
      </div>
      <button type="submit" class="btn">${esc(t('remindEnable'))}</button>
    </form>
    <button type="button" class="btn btn--ghost btn--block" data-mute style="margin-top:0.5rem">${esc(isMuted() ? t('soundOff') : t('soundOn'))}</button>
    </details>

    ${section('history')}
    <ul class="pr-list" data-history-list></ul>

    <h2 class="section-title">${esc(t('weightLog'))}</h2>
    <div class="spark-wrap">${sparkSvg(weights)}</div>
    <form class="fast-form row2" data-log-weight style="margin-top:0.75rem">
      <div class="field"><label for="edit-kg">${esc(t('weight'))}</label><input id="edit-kg" name="kg" inputmode="decimal" required placeholder="${profile.weightKg ?? 75}" /></div>
      <button type="submit" class="btn" style="align-self:end">${esc(t('logWeight'))}</button>
    </form>

    <h2 class="section-title">${esc(t('prs'))}</h2>
    <ul class="pr-list">
      ${
        prs.length
          ? prs
              .map(
                (pr) =>
                  `<li><span>${esc(exLabel(pr.exerciseId))}</span><strong>${pr.weight}×${pr.reps}</strong></li>`,
              )
              .join('')
          : `<li class="pr-empty">${esc(t('noPrs'))}</li>`
      }
    </ul>

    </details>
    ${section('friends')}
    <div class="friend-code">
      <div><span class="hero-gate__label">${esc(t('yourCode'))}</span><strong class="friend-code__val">${esc(code)}</strong></div>
      <button type="button" class="btn btn--ghost" data-copy-code>${esc(t('copyCode'))}</button>
    </div>
    <form class="fast-form row2" data-join style="margin-top:0.75rem">
      <div class="field"><label for="edit-code">${esc(t('joinFriend'))}</label><input id="edit-code" name="code" maxlength="6" placeholder="ABC123" style="text-transform:uppercase" /></div>
      <button type="submit" class="btn" style="align-self:end">${esc(t('join'))}</button>
    </form>
    <div data-group-board></div>
    </details>
    ${section('community')}
    <div data-community><p class="lede">${esc(t('pulseLoading'))}</p></div>

    </details>
    ${section('foldProfile')}
    <form class="fast-form" data-save-me>
      <div class="field"><label for="edit-name">${esc(t('name'))}</label><input id="edit-name" name="name" value="${esc(profile.name || '')}" maxlength="24" /></div>
      <div class="row2">
        <div class="field"><label for="edit-height">${esc(t('height'))}</label><input id="edit-height" name="height" inputmode="numeric" value="${profile.heightCm ?? ''}" /></div>
        <div class="field"><label for="edit-weight">${esc(t('weight'))}</label><input id="edit-weight" name="weight" inputmode="decimal" value="${profile.weightKg ?? ''}" /></div>
      </div>
      <div class="field"><label for="edit-goal">${esc(t('goal'))}</label><input id="edit-goal" name="goal" inputmode="decimal" value="${profile.goalKg ?? ''}" /></div>
      ${shareField()}
      <button type="submit" class="btn">${esc(t('save'))}</button>
    </form>
    <div class="cta-row">
      <button type="button" class="btn btn--ghost" data-lang-cycle>${esc(t('lang'))}: ${getLang() === 'es' ? 'ES' : 'EN'}</button>
      <button type="button" class="btn btn--ghost" data-theme-cycle>${esc(t('theme'))}: ${themeLabel(profile.theme || 'light')}</button>
    </div>
    <button type="button" class="btn btn--ghost btn--block" data-reset style="margin-top:0.5rem">${esc(t('resetIntro'))}</button>
    <button type="button" class="btn btn--ghost btn--block" data-export style="margin-top:0.5rem">${esc(t('exportData'))}</button>
    <label class="btn btn--ghost btn--block" style="margin-top:0.5rem;display:flex;align-items:center;justify-content:center;cursor:pointer">
      ${esc(t('importData'))}
      <input type="file" accept="application/json,.json" data-import hidden />
    </label>
    ${deferredInstall ? `<button type="button" class="btn btn--ghost btn--block" data-install-btn style="margin-top:0.5rem">${esc(t('installApp'))}</button>` : ''}

    <p class="disclaimer">${esc(t('themeNote'))}</p>
    </details>
    <p class="disclaimer">${esc(t('medicalDisclaimer'))}</p>
  `);

  document.querySelectorAll<HTMLDetailsElement>('[data-yo-section]').forEach(details => {
    details.ontoggle = () => {
      if (!details.isConnected) return;
      if (details.open) yoSections.add(details.dataset.yoSection!);
      else yoSections.delete(details.dataset.yoSection!);
    };
  });
  document.querySelector<HTMLButtonElement>('[data-retry-ficha]')?.addEventListener('click', () => {
    void retryBootstrap();
  });
  void refreshCommunity();
  document.querySelectorAll<HTMLButtonElement>('[data-kit]').forEach((b) => {
    b.onclick = () => {
      profile.kit = (b.dataset.kit as Kit) || 'all';
      saveProfile(profile);
      render();
    };
  });
  document.querySelector<HTMLFormElement>('[data-week-goal]')!.onsubmit = (e) => {
    e.preventDefault();
    const fd = new FormData(e.currentTarget as HTMLFormElement);
    const g = Math.min(7, Math.max(1, Number(fd.get('goal')) || 3));
    profile.weekGoal = g;
    saveProfile(profile);
    toast(t('saved'));
    render();
  };
  document.querySelector<HTMLButtonElement>('[data-mute]')!.onclick = () => {
    profile.soundMuted = !profile.soundMuted;
    setMuted(!!profile.soundMuted);
    saveProfile(profile);
    toast(profile.soundMuted ? t('soundOff') : t('soundOn'));
    render();
  };
  document.querySelector<HTMLButtonElement>('[data-export]')!.onclick = () => {
    exportBackup();
    toast(t('exportOk'));
  };
  document.querySelectorAll<HTMLButtonElement>('[data-export-csv]').forEach((b) => {
    b.onclick = () => {
      exportSessionsCsv();
      toast(t('exportCsvOk'));
    };
  });
  document.querySelectorAll<HTMLButtonElement>('[data-unit]').forEach((b) => {
    b.onclick = () => {
      profile.unit = b.dataset.unit === 'lb' ? 'lb' : 'kg';
      saveProfile(profile);
      toast(unitLabel(loadUnit()));
      render();
    };
  });
  document.querySelector<HTMLInputElement>('[data-import]')!.onchange = async (e) => {
    const file = (e.target as HTMLInputElement).files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      if (!importBackup(text)) {
        toast(t('importFail'));
        return;
      }
      stopRest();
      session = null;
      phase = 'warmup';
      step = 0;
      Object.assign(profile, loadProfile());
      setMuted(!!profile.soundMuted);
      setLang(detectLang(profile.lang));
      toast(t('importOk'));
      render();
      void pullRemoteSessions();
      void syncPending();
    } catch {
      toast(t('importFail'));
    }
  };
  document.querySelector<HTMLFormElement>('[data-remind]')!.onsubmit = async (e) => {
    e.preventDefault();
    const fd = new FormData(e.currentTarget as HTMLFormElement);
    const on = fd.get('on') === 'on';
    const hour = Math.min(23, Math.max(0, Number(fd.get('hour')) || 18));
    if (on) {
      const ok = await ensureNotifyPermission();
      if (!ok) {
        toast(t('remindDenied'));
        profile.remindOn = false;
        saveProfile(profile);
        render();
        return;
      }
    }
    profile.remindOn = on;
    profile.remindHour = hour;
    saveProfile(profile);
    scheduleReminder(profile, t('remindNotifTitle'), t('remindNotifBody'));
    toast(t('remindSaved'));
    render();
  };
  document.querySelector<HTMLButtonElement>('[data-install-btn]')?.addEventListener('click', async () => {
    if (!deferredInstall) return;
    await deferredInstall.prompt();
    deferredInstall = null;
    render();
  });
  document.querySelector<HTMLButtonElement>('[data-mode30]')!.onclick = () => {
    profile.mode30 = !profile.mode30;
    saveProfile(profile);
    stopRest();
    session = null;
    toast(profile.mode30 ? t('mode30On') : t('mode30Off'));
    render();
  };

  document.querySelector<HTMLFormElement>('[data-log-weight]')!.onsubmit = (e) => {
    e.preventDefault();
    const fd = new FormData(e.currentTarget as HTMLFormElement);
    const kg = decimal(String(fd.get('kg') || ''));
    if (!(kg >= 35 && kg <= 250)) {
      invalid((e.currentTarget as HTMLFormElement).elements.namedItem('kg') as HTMLInputElement,
        t('rangeError', { min: 35, max: 250 }));
      return;
    }
    profile.weightKg = kg;
    saveProfile(profile);
    logWeight(kg);
    void syncWeightLog(kg);
    toast(t('weightLogged'));
    render();
  };

  document.querySelector<HTMLButtonElement>('[data-copy-code]')!.onclick = async () => {
    if (!profile.friendCode) return;
    const msg = t('inviteMsg', { code: profile.friendCode });
    try {
      await navigator.clipboard.writeText(msg);
      toast(t('inviteSent'));
    } catch {
      try {
        await navigator.clipboard.writeText(profile.friendCode);
        toast(t('copied'));
      } catch {
        toast(profile.friendCode);
      }
    }
  };
  paintProfileHistory();
  document.querySelector<HTMLElement>('[data-history-list]')!.onclick = event => {
    const b = (event.target as Element).closest<HTMLButtonElement>('[data-del-log]');
    if (!b) return;
    if (!window.confirm(t('deleteLogQ'))) return;
    deleteLog(b.dataset.date || '', b.dataset.program || '', b.dataset.day || '');
    if (session?.date === b.dataset.date && session?.programId === b.dataset.program && session?.dayId === b.dataset.day) {
      session = null;
    }
    toast(t('deleted'));
    render();
  };

  document.querySelector<HTMLFormElement>('[data-join]')!.onsubmit = async (e) => {
    e.preventDefault();
    const fd = new FormData(e.currentTarget as HTMLFormElement);
    const code = String(fd.get('code') || '')
      .trim()
      .toUpperCase();
    if (!code || !profile.token) {
      toast(t('joinFail'));
      return;
    }
    try {
      const res = await joinFriend(profile.token, code);
      profile.groupId = res.groupId;
      profile.friendCode = res.user.friendCode || profile.friendCode;
      saveProfile(profile);
      toast(t('joinOk'));
      render();
    } catch {
      toast(t('joinFail'));
    }
  };

  document.querySelector<HTMLFormElement>('[data-save-me]')!.onsubmit = e => {
    e.preventDefault();
    void saveProfileForm(e.currentTarget as HTMLFormElement, false);
  };
  document.querySelector<HTMLButtonElement>('[data-reset]')!.onclick = () => {
    if (!window.confirm(t('resetQ'))) return;
    profile.onboarded = false;
    saveProfile(profile);
    render();
  };
  const clearBtn = document.createElement('button');
  clearBtn.type = 'button';
  clearBtn.className = 'btn btn--ghost btn--block';
  clearBtn.style.marginTop = '0.5rem';
  clearBtn.textContent = t('clearData');
  clearBtn.onclick = () => {
    if (!window.confirm(t('clearDataQ'))) return;
    clearLocalAppData();
    location.reload();
  };
  document.querySelector('[data-yo-section="foldProfile"]')?.appendChild(clearBtn);
}

function openHowTo(id: string) {
  const ex = byId.get(id);
  if (!ex) return;
  const dlg = document.querySelector<HTMLDialogElement>('[data-dialog]')!;
  const body = document.querySelector<HTMLElement>('[data-dialog-body]')!;
  const img = ex.images[0] ? `<img src="${esc(IMG + ex.images[0])}" alt="" />` : '';
  const muscle = muscleLabel(ex.primaryMuscles[0]);
  const how = stepsFor(id, ex.instructions, getLang());
  body.innerHTML = `
    ${img}
    <h3>${esc(exLabel(id))}</h3>
    ${muscle ? `<p class="hero-gate__meta"><span class="badge">${esc(muscle)}</span></p>` : ''}
    ${(() => {
      const blurb = blurbFor(id, ex.instructions);
      return blurb ? `<p class="lede">${esc(blurb)}</p>` : '';
    })()}
    <p class="section-title">${esc(t('howTo'))}</p>
    <ol class="steps steps--howto">${how.map((i) => `<li>${esc(i)}</li>`).join('')}</ol>
    <button type="button" class="btn" data-close>${esc(t('close'))}</button>
  `;
  wireDialog(dlg);
  dlg.showModal();
  body.querySelector<HTMLButtonElement>('[data-close]')!.onclick = () => dlg.close();
  body.querySelector<HTMLButtonElement>('[data-close]')?.focus();
}

function openSwap(gateIndex: number) {
  const slots = activeSlots();
  const slot = slots[gateIndex];
  const log = ensureSession();
  const fromId = slotExerciseId(gateIndex, slot, log);
  const from = byId.get(fromId);
  const muscle = from?.primaryMuscles[0];
  const kit = profile.kit || 'all';
  const candidates = exercises
    .filter((e) => !slots.some((item, i) => slotExerciseId(i, item, log) === e.id))
    .filter((e) => !muscle || e.primaryMuscles.includes(muscle))
    .filter((e) => kitMatches(e, kit))
    .slice(0, 20);
  const dlg = document.querySelector<HTMLDialogElement>('[data-dialog]')!;
  const body = document.querySelector<HTMLElement>('[data-dialog-body]')!;
  body.innerHTML = `
    <div class="swap-head">
      <h3>${esc(t('swapTitle'))}</h3>
      <button type="button" class="btn btn--ghost" data-close>${esc(t('cancel'))}</button>
    </div>
    <p class="lede">${esc(t('swapLede'))}</p>
    ${candidates.length ? '' : `<p>${esc(t('swapEmpty'))}</p>`}
    <div class="swap-list">
      ${candidates
        .map((e) => {
          const img = e.images[0]
            ? `<img src="${esc(IMG + e.images[0])}" alt="" loading="lazy" width="72" height="72" />`
            : '<div class="lib-ph"></div>';
          const blurb = blurbFor(e.id, e.instructions);
          return `<button type="button" class="swap-card" data-pick="${esc(e.id)}">${img}<span class="swap-card__text"><strong>${esc(exLabel(e.id))}</strong>${blurb ? `<span class="blurb">${esc(blurb)}</span>` : ''}</span></button>`;
        })
        .join('')}
    </div>
  `;
  wireDialog(dlg);
  dlg.showModal();
  body.querySelector<HTMLButtonElement>('[data-close]')!.onclick = () => dlg.close();
  body.querySelector<HTMLButtonElement>('[data-close]')?.focus();
  body.querySelectorAll<HTMLButtonElement>('[data-pick]').forEach((b) => {
    b.onclick = () => {
      const to = b.dataset.pick!;
      const gi = gateIndex;
      const log2 = ensureSession();
      const slot2 = activeSlots()[gi];
      stopRest();
      delete log2.restUntil;
      log2.swaps = { ...(log2.swaps || {}), [String(gi)]: to };
      log2.entries[to] ??= Array.from({ length: slot2.sets }, () => ({ weight: null, reps: null, done: false }));
      upsertLog(log2);
      void cacheDayImages(log2);
      dlg.close();
      toast(t('nowEx', { name: exLabel(to) }));
      render();
    };
  });
}

function scrollTop() {
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

function wakeToggleHtml() {
  const supported = !!navigator.wakeLock;
  return `<label class="check"><input type="checkbox" data-wake ${profile.wakeLock !== false && supported ? 'checked' : ''} ${supported ? '' : 'disabled'} />
    ${esc(t(supported ? 'wakePref' : 'wakeUnavailable'))}</label>`;
}

function updateWakeLock() {
  if (profile.onboarded && profile.wakeLock !== false && tab === 'hoy' && (phase === 'work' || phase === 'prep')) {
    void requestWakeLock();
  } else {
    void releaseWakeLock();
  }
}

function bindChrome() {
  const wake = document.querySelector<HTMLInputElement>('[data-wake]');
  if (wake) wake.onchange = () => {
    profile.wakeLock = wake.checked;
    saveProfile(profile);
    updateWakeLock();
  };
  document.querySelectorAll<HTMLButtonElement>('[data-tab]').forEach((b) => {
    b.onclick = () => {
      clearToast();
      if (phase === 'prep' && b.dataset.tab !== 'hoy') {
        if (prepTimer !== null) window.clearInterval(prepTimer);
        prepTimer = null;
        phase = 'work';
      }
      if ((phase === 'work' || phase === 'prep') && session && !session.completedAt) {
        session.warmupDone = true;
        persistSession({ phase: 'work', step, warmupDone: true });
      }
      tab = b.dataset.tab as Tab;
      render();
      if (tab === 'yo') void pullRemoteSessions();
      scrollTop();
    };
  });
  document.querySelector<HTMLButtonElement>('[data-home]')?.addEventListener('click', goHome);
  document.querySelectorAll<HTMLButtonElement>('[data-lang-cycle]').forEach((b) => {
    b.onclick = () => {
      if (busy) return;
      applyLang(cycleLang());
      rerenderWithFormValues();
    };
  });
  document.querySelectorAll<HTMLButtonElement>('[data-theme-cycle]').forEach((b) => {
    b.onclick = () => {
      profile.theme = cycleTheme(profile.theme || 'light');
      saveProfile(profile);
      applyTheme(profile.theme);
      rerenderWithFormValues();
    };
  });
  document.querySelectorAll<HTMLButtonElement>('[data-adjust-rest]').forEach(button => {
    button.onclick = () => {
      const left = Math.ceil((restUntil - Date.now()) / 1000) + Number(button.dataset.adjustRest);
      if (left > 0) startRest(left);
      else endRestEarly();
    };
  });
  document.querySelector<HTMLButtonElement>('[data-skip-rest-end]')!.onclick = endRestEarly;
}

function render() {
  applyTheme(profile.theme || 'light');
  setLang(detectLang(profile.lang));
  if (!profile.onboarded) {
    void releaseWakeLock();
    renderOnboard();
    return;
  }
  if (tab === 'hoy') renderHoy();
  else if (tab === 'rutina') renderRutina();
  else if (tab === 'guia') renderGuia();
  else renderYo();
  wireResumeBanner();
  updateWakeLock();
}

function registerPwa() {
  if (!('serviceWorker' in navigator)) return;
  if (import.meta.env.PROD) void navigator.serviceWorker.register('/sw.js').catch(() => {
    /* The session still works without offline caching. */
  });
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferredInstall = e as BeforeInstallPromptEvent;
  });
}

async function boot() {
  applyTheme(profile.theme || 'light');
  // Español por defecto; EN solo si el usuario lo eligió en Yo.
  if (profile.lang !== 'en') {
    profile.lang = 'es';
    saveProfile(profile);
  }
  setLang(detectLang(profile.lang));
  registerPwa();
  if (!profile.kit) profile.kit = 'all';
  app.innerHTML = `<header class="band"><div class="band__brand">Ruta</div><div class="band__msg">${esc(t('loading'))}</div><div class="band__eta">···</div></header>`;
  try {
    const res = await fetch('/exercises.json');
    exercises = (await res.json()) as Exercise[];
    byId = new Map(exercises.map((e) => [e.id, e]));
  } catch (e) {
    app.innerHTML = `<main class="shell"><h1>${esc(t('loadErr'))}</h1><p>${esc(String(e))}</p>
      <button type="button" class="btn" data-retry>${esc(t('retry'))}</button></main>`;
    document.querySelector<HTMLButtonElement>('[data-retry]')!.onclick = () => location.reload();
    return;
  }
  window.addEventListener('online', () => {
    toast(t('onlineAgain'));
    void pullRemoteSessions();
    paintStatusBar();
    void syncPending();
  });
  window.addEventListener('offline', () => {
    toast(t('offline'));
    paintStatusBar();
  });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden' && tab === 'hoy' && (phase === 'work' || phase === 'prep')) {
      hiddenAt = Date.now();
    } else if (document.visibilityState === 'visible') {
      if (hiddenAt != null) {
        hiddenAccumMs += Date.now() - hiddenAt;
        hiddenAt = null;
      }
      updateWakeLock();
    }
  });
  window.addEventListener('keydown', (e) => {
    if (tab !== 'hoy' || phase !== 'work') return;
    if (e.defaultPrevented || e.repeat || e.ctrlKey || e.altKey || e.metaKey || e.isComposing) return;
    if (document.querySelector('dialog[open]')) return;
    const tag = (e.target as HTMLElement)?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
    if (e.key === 'r' || e.key === 'R') {
      document.querySelector<HTMLButtonElement>('[data-rest]')?.click();
    }
    if (e.key === 'n' || e.key === 'N') {
      document.querySelector<HTMLButtonElement>('[data-next]')?.click();
    }
  });
  void pullRemoteSessions();
  void syncPending();
  scheduleReminder(profile, t('remindNotifTitle'), t('remindNotifBody'));
  if (trainedToday()) clearReminderSchedule();
  render();
}

void boot();
