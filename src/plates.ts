/** Gym-floor weight helpers — 2.5 kg increments. */

export function roundToPlate(kg: number, step = 2.5): number {
  if (!Number.isFinite(kg) || kg <= 0) return 0;
  return Math.round(kg / step) * step;
}

export function parseWeight(raw: string, step = 2.5): number | null {
  const value = raw.trim().replace(',', '.');
  if (!/^(?:\d+(?:\.\d*)?|\.\d+)$/.test(value)) return null;
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0) return null;
  if (n === 0) return 0;
  return Math.round(roundToPlate(n, step) * 10) / 10;
}

/** Suggest next load up/down by one plate step. */
export function nudgeWeight(kg: number | null, dir: 1 | -1, step = 2.5): number {
  const base = kg && kg > 0 ? kg : 0;
  return Math.max(step, Math.round((base + dir * step) * 10) / 10);
}

/** Plates available per side (kg), heaviest first. */
export const PLATE_SIZES = [25, 20, 15, 10, 5, 2.5, 1.25] as const;

/** Fewest standard plates on each side for an exact, balanced load. */
export function platesFor(totalKg: number, barKg = 20): { side: number[] } | null {
  if (!Number.isFinite(totalKg) || !Number.isFinite(barKg) || barKg < 0 || totalKg < barKg) return null;
  const pairs = Math.round((totalKg - barKg) / 2.5);
  if (barKg + pairs * 2.5 !== totalKg) return null;
  let perSide = pairs * 1.25;
  // A pasted weight must never allocate an unbounded list on the gym floor.
  if (perSide > 25 * 10_000) return null;
  const side: number[] = [];
  for (const plate of PLATE_SIZES) {
    const count = Math.floor(perSide / plate);
    for (let i = 0; i < count; i++) side.push(plate);
    perSide -= count * plate;
  }
  return { side };
}

/** Human label e.g. "2×10 + 1×2.5" for one side (mirrored). */
export function formatPlates(side: number[]): string {
  if (!side.length) return '—';
  const counts = new Map<number, number>();
  for (const p of side) counts.set(p, (counts.get(p) || 0) + 1);
  return [...counts.entries()]
    .map(([p, n]) => (n > 1 ? `${n}×${p}` : `${p}`))
    .join(' + ');
}
