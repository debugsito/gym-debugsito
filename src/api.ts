/** Cliente de la API RUTA (progreso en server). */
import type { SessionLog } from './types';

export type RemoteWeight = { date: string; kg: number };

export type RemoteUser = {
  id: string;
  name: string;
  heightCm?: number;
  weightKg?: number;
  goalKg?: number;
  programId?: string;
  sessions?: number;
  shareName?: boolean;
  friendCode?: string;
  groupId?: string;
  weights?: RemoteWeight[];
};

export type PulseMate = {
  name: string;
  sessions: number;
  id: string;
  trainedToday?: boolean;
  sessions7d?: number;
};

export type Pulse = {
  sessions7d: number;
  athletes: number;
  board: PulseMate[];
  group?: PulseMate[];
  groupSessions7d?: number;
};

export class ApiError extends Error {
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
  readonly status: number;
}

async function req<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`/api${path}`, {
    signal: AbortSignal.timeout(10000),
    ...init,
    headers: {
      Accept: 'application/json',
      ...(init?.body ? { 'Content-Type': 'application/json' } : {}),
      ...(init?.headers || {}),
    },
  });
  if (!res.ok) throw new ApiError(res.status, `HTTP ${res.status}`);
  const data = (await res.json()) as T & { ok?: boolean; error?: string };
  if (data.ok === false) {
    throw new ApiError(res.status, data.error || `HTTP ${res.status}`);
  }
  return data;
}

export function bootstrap(body: {
  clientId: string;
  creationKey?: string;
  name: string;
  heightCm: number;
  weightKg: number;
  goalKg?: number | null;
  shareName?: boolean;
  programId: string;
}, token?: string) {
  return req<{ ok: true; token: string; user: RemoteUser }>('/bootstrap', {
    method: 'POST',
    headers: token ? { Authorization: `Bearer ${token}` } : {},
    body: JSON.stringify(body),
  });
}

type RemoteSession = Pick<SessionLog, 'date' | 'programId' | 'dayId'> & {
  entries?: SessionLog['entries'];
  durationSec: number;
  ts: number;
};

export function fetchMe(token: string) {
  return req<{ ok: true; user: RemoteUser; sessions: RemoteSession[]; weights?: RemoteWeight[] }>(
    '/me', { headers: { Authorization: `Bearer ${token}` } },
  );
}

export function postWeight(
  token: string,
  body: { weightKg: number; date?: string } | { weights: RemoteWeight[] },
) {
  return req<{ ok: true; user: RemoteUser; weights: RemoteWeight[] }>('/weight', {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
    body: JSON.stringify(body),
  });
}

export function postSession(
  token: string,
  body: {
    date: string;
    programId: string;
    dayId: string;
    dayLabel: string;
    setsDone: number;
    durationSec: number;
    weightKg?: number;
    entries?: SessionLog['entries'];
  },
) {
  return req<{ ok: true; session: RemoteSession }>('/session', {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
    body: JSON.stringify(body),
  });
}

export function fetchPulse(groupId?: string, token?: string) {
  const q = groupId && token ? `?group=${encodeURIComponent(groupId)}` : '';
  return req<Pulse & { ok: true }>(`/pulse${q}`, {
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  });
}

export function joinFriend(token: string, code: string) {
  return req<{ ok: true; user: RemoteUser; groupId: string }>('/join', {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
    body: JSON.stringify({ code: code.trim().toUpperCase() }),
  });
}

export function leaveFriend(token: string) {
  return req<{ ok: true; user: RemoteUser; groupId: string }>('/leave', {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
    body: '{}',
  });
}
