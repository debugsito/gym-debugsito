import { formatPlates, nudgeWeight, parseWeight, platesFor, roundToPlate } from './plates';

function assert(cond: unknown, msg: string) {
  if (!cond) throw new Error(msg);
}

assert(roundToPlate(70) === 70, '70');
assert(roundToPlate(71) === 70 || roundToPlate(71) === 72.5, '71 nearby');
assert(roundToPlate(71.3) === 72.5, '71.3→72.5');
assert(roundToPlate(0) === 0, 'zero');
assert(parseWeight('') === null || parseWeight('x') === null, 'bad');
assert(parseWeight('80') === 80, '80');
assert(parseWeight('82,5') === 82.5, 'comma');
assert(nudgeWeight(null, 1) === 2.5, 'null up');
assert(nudgeWeight(100, -1) === 97.5, '100 down');
assert(nudgeWeight(2.5, -1) === 2.5, 'floor');
assert(JSON.stringify(platesFor(20)) === JSON.stringify({ side: [] }), 'bar only');
assert(JSON.stringify(platesFor(100)) === JSON.stringify({ side: [25, 15] }), '100→25+15/side');
assert(JSON.stringify(platesFor(60)) === JSON.stringify({ side: [20] }), '60→20/side');
assert(formatPlates([25, 10, 10]) === '25 + 2×10', 'format');
assert(platesFor(82.5)?.side.join(',') === '25,5,1.25', '82.5 solvable');
assert(platesFor(71) === null, 'odd load');

console.log('plates.test OK');
