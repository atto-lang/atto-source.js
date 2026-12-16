import test from 'node:test';

// Keep the standalone exhaustive reference entry points runnable directly,
// and include them in the ordinary `npm test` (*.test.mjs) inventory.
test('assigned-cell schedule reference and mutation controls', async () => {
  await import('./ssa-assigned-cell-reference-v1.mjs');
});

test('typed transfer reference and malformed payload controls', async () => {
  await import('./ssa-typed-transfer-reference-v1.mjs');
});
