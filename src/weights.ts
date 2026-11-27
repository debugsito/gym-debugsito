import { todayISO } from './storage';

export type WeightPoint = { date: string; kg: number };

const KEY = 'ruta-weight-hist-v1';

export function loadWeights(): WeightPoint[] {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return [];
    const data = JSON.parse(raw);
    return Array.isArray(data) ? data : [];
  } catch {
    return [];
  }
}

export function saveWeights(points: WeightPoint[]): void {
  localStorage.setItem(KEY, JSON.stringify(points.slice(-90)));
}

export function logWeight(kg: number, date = todayISO()): WeightPoint[] {
  const pts = loadWeights().filter((p) => p.date !== date);
  pts.push({ date, kg: Math.round(kg * 10) / 10 });
  pts.sort((a, b) => a.date.localeCompare(b.date));
  saveWeights(pts);
  return pts;
}

/** Merge remote series into local (prefer newer kg per date, keep union). */
export function mergeWeights(remote: WeightPoint[]): WeightPoint[] {
  const map = new Map<string, number>();
  for (const p of loadWeights()) map.set(p.date, p.kg);
  for (const p of remote) {
    if (!p?.date || !(p.kg >= 35 && p.kg <= 250)) continue;
    map.set(p.date, Math.round(p.kg * 10) / 10);
  }
  const pts = [...map.entries()]
    .map(([date, kg]) => ({ date, kg }))
    .sort((a, b) => a.date.localeCompare(b.date));
  saveWeights(pts);
  return pts;
}

/** Tiny SVG sparkline — no chart lib. */
export function sparkSvg(points: WeightPoint[], w = 280, h = 56): string {
  if (points.length < 2) {
    return `<svg class="spark" viewBox="0 0 ${w} ${h}" width="100%" height="${h}" aria-hidden="true"></svg>`;
  }
  const vals = points.map((p) => p.kg);
  const min = Math.min(...vals);
  const max = Math.max(...vals);
  const span = Math.max(0.5, max - min);
  const coords = points.map((p, i) => {
    const x = (i / (points.length - 1)) * (w - 8) + 4;
    const y = h - 6 - ((p.kg - min) / span) * (h - 14);
    return `${x.toFixed(1)},${y.toFixed(1)}`;
  });
  const last = coords[coords.length - 1].split(',');
  return `<svg class="spark" viewBox="0 0 ${w} ${h}" width="100%" height="${h}" role="img" aria-label="weight trend">
    <polyline fill="none" stroke="currentColor" stroke-width="2.5" stroke-linejoin="round" stroke-linecap="round" points="${coords.join(' ')}" />
    <circle cx="${last[0]}" cy="${last[1]}" r="4" fill="var(--yellow)" stroke="var(--ink)" stroke-width="1.5" />
  </svg>`;
}
