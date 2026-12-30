// Geometry only. This grants no actor, worker, or device memory authority.
const MAX_ROWS = (1n << 64n) - 1n;
const MAX_WORKERS = 0xffffffff;

export function splitRows(rows, workers, worker) {
  if (typeof rows !== 'bigint' || rows < 0n || rows > MAX_ROWS ||
      !Number.isInteger(workers) || workers < 1 || workers > MAX_WORKERS ||
      !Number.isInteger(worker) || worker < 0 || worker >= workers) {
    throw new RangeError('invalid parallel partition dimensions');
  }
  const p = BigInt(workers), q = rows / p, r = rows % p;
  const boundary = i => q * i + (r * i) / p;
  const w = BigInt(worker);
  return Object.freeze({begin: boundary(w), end: boundary(w + 1n)});
}
