/** Lightweight node-less checks — run with: npx tsx src/progress.test.ts */
import { topRepTarget } from './progress';
import { nudgeWeight, parseWeight, roundToPlate } from './plates';

function assert(cond: unknown, msg: string) {
  if (!cond) throw new Error(msg);
}

assert(topRepTarget('8–10') === 10, 'top of en-dash range');
assert(topRepTarget('8-10') === 10, 'top of hyphen range');
assert(topRepTarget('10') === 10, 'single rep');
assert(topRepTarget('30–45s') === 45, 'timed range');
assert(roundToPlate(72) === 72.5 || roundToPlate(72) === 70 || roundToPlate(72.4) === 72.5, 'plate round');
assert(roundToPlate(71.2) === 70 || roundToPlate(71.2) === 72.5, 'nearby plate');
assert(parseWeight('72,5') === 72.5, 'comma decimal');
assert(nudgeWeight(60, 1) === 62.5, 'nudge up');
assert(nudgeWeight(60, -1) === 57.5, 'nudge down');

console.log('progress/plates tests OK');
