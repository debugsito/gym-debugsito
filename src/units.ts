/** Display unit for barbell/dumbbell loads. Body weight stays kg on the server. */

export type WeightUnit = 'kg' | 'lb';

const LB_PER_KG = 2.2046226218;

export function kgToDisplay(kg: number, unit: WeightUnit): number {
  if (unit === 'lb') return Math.round(kg * LB_PER_KG * 10) / 10;
  return Math.round(kg * 10) / 10;
}

export function displayToKg(value: number, unit: WeightUnit): number {
  if (unit === 'lb') return Math.round((value / LB_PER_KG) * 10) / 10;
  return Math.round(value * 10) / 10;
}

export function unitLabel(unit: WeightUnit): string {
  return unit === 'lb' ? 'lb' : 'kg';
}
