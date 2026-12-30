import {splitRows} from './parallel-partition.mjs';

// Host reference: pair adjacent nodes, promote an odd final node unchanged.
// Worker count changes only range assignment, not floating-point association.
// Input is snapshotted; callers must not concurrently mutate its storage.
export function fixedTreeSum(values, workers = 1) {
  if (!(values instanceof Float64Array) || !Number.isInteger(workers) || workers < 1 || workers > 256) {
    throw new RangeError('invalid fixed-tree reduction input');
  }
  let level = new Float64Array(values);
  if (level.length === 0) return 0;
  while (level.length > 1) {
    const pairs = Math.floor(level.length / 2);
    const next = new Float64Array(pairs + level.length % 2);
    for (let w = 0; w < workers; w++) {
      const {begin, end} = splitRows(BigInt(pairs), workers, w);
      for (let i = Number(begin); i < Number(end); i++) next[i] = level[2*i] + level[2*i+1];
    }
    if (level.length % 2) next[pairs] = level[level.length-1];
    level = next;
  }
  return level[0];
}
