import assert from 'node:assert/strict';
import test from 'node:test';
import {Worker} from 'node:worker_threads';
import {joinReductionWorker} from '../src/fixed-tree-worker-join.node.mjs';

const prelude = `const {parentPort} = require('node:worker_threads');`;
const receipt = `parentPort.postMessage({kind:'range-complete',begin:2,end:4});`;
const run = source => joinReductionWorker(new Worker(prelude + source, {eval:true}), 2, 4);

test('worker completion requires one matching receipt and successful exit', async () => {
  await run(receipt);
  for (const source of [
    '',
    receipt + receipt,
    `parentPort.postMessage({kind:'range-complete',begin:2,end:3});`,
    `parentPort.postMessage(null);`,
    `parentPort.postMessage({kind:'other',begin:2,end:4});`,
    receipt + 'process.exit(1);',
    receipt + `throw new Error('failure after receipt');`,
  ]) await assert.rejects(run(source));
});
