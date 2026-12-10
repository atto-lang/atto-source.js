import test from 'node:test';
import assert from 'node:assert/strict';
import {BufferedStdioHost} from '../src/buffered-stdio-host.mjs';

// Host implementation differential, not guest or full u64 implementation evidence.
// Explicit lengths come from an independent encoder for well-formed inputs.
const encoder = new TextEncoder();
const vectors = ['', 'a', 'é', '€', '😀', 'a😀', 'abcdefgh', '\ud800', 'x\udc00'];
const length = text => text.isWellFormed() ? BigInt(encoder.encode(text).length) : null;

test('bounded immediate admission matches independent capacity and atomic rejection oracle', () => {
  let histories = 0, transitions = 0, accepted = 0, pressure = 0, invalid = 0, oversized = 0;
  let sinkCalls = 0;
  for (let cap = 1; cap <= 8; cap++) for (let slots = 1; slots <= 3; slots++) {
    for (const first of vectors) for (const second of vectors) for (const third of vectors) {
      const host = new BufferedStdioHost(() => { sinkCalls++; }, slots, cap);
      let bytes = 0n, records = 0;
      for (const text of [first, second, third]) {
        const before = host.accounting;
        const n = length(text);
        const result = host.tryAdmitImmediate(text);
        if (n === null) {
          assert.deepEqual(result, {ok:false, code:'INVALID_RECORD'}); invalid++;
        } else if (n > BigInt(cap)) {
          assert.deepEqual(result, {ok:false, code:'OVERSIZE'}); oversized++;
        } else if (records === slots || bytes + n > BigInt(cap)) {
          assert.equal(result, null); pressure++;
        } else {
          assert.deepEqual(result, {ok:true}); bytes += n; records++; accepted++;
        }
        if (!result?.ok) assert.deepEqual(host.accounting, before);
        assert.deepEqual(host.accounting, {acceptedRecords:records, acceptedBytes:Number(bytes),
          pendingRecords:0, pendingBytes:0});
        transitions++;
      }
      // Same synchronous turn: no scheduled drain can have entered the sink.
      host.abort();
      assert.deepEqual(host.accounting, {acceptedRecords:0, acceptedBytes:0,
        pendingRecords:0, pendingBytes:0});
      histories++;
    }
  }
  assert.equal(sinkCalls, 0);
  assert.ok(accepted && pressure && invalid && oversized);
  console.log(JSON.stringify({histories, transitions, accepted, pressure, invalid, oversized}));
});
