import {Worker} from 'node:worker_threads';
import {splitRows} from './parallel-partition.mjs';

// Host-only Node implementation. Input must remain stable during snapshot.
// Workers are bounded and joined at each level; no worker may publish a
// partial result. This is not an actor scheduler or device authority.
export async function fixedTreeSumNode(values, workers = 1) {
  if (!(values instanceof Float64Array) || !Number.isInteger(workers) || workers < 1 || workers > 32) {
    throw new RangeError('invalid Node fixed-tree reduction input');
  }
  let level = new Float64Array(new SharedArrayBuffer(values.byteLength));
  level.set(values);
  if (level.length === 0) return 0;
  while (level.length > 1) {
    const pairs = Math.floor(level.length / 2);
    const next = new Float64Array(new SharedArrayBuffer((pairs + level.length % 2) * 8));
    const jobs = [];
    let launchError;
    try {
      for (let w = 0; w < workers; w++) {
        const {begin, end} = splitRows(BigInt(pairs), workers, w);
        if (begin === end) continue;
        const child = new Worker(new URL('./fixed-tree-f64-worker.node.mjs', import.meta.url), {
          workerData: {input: level.buffer, output: next.buffer, begin: Number(begin), end: Number(end)}
        });
        jobs.push(new Promise((resolve, reject) => {
          let failure;
          child.once('error', err => { failure = err; });
          child.once('exit', code => {
            if (failure || code !== 0) reject(failure || new Error(`reduction worker exited ${code}`));
            else resolve();
          });
        }));
      }
    } catch (err) { launchError = err; }
    const results = await Promise.allSettled(jobs);
    if (launchError) throw launchError;
    const failure = results.find(result => result.status === 'rejected');
    if (failure) throw failure.reason;
    if (level.length % 2) next[pairs] = level[level.length - 1];
    level = next;
  }
  return level[0];
}
