import assert from 'node:assert/strict';
import test from 'node:test';
import { ProxyStreamCreditLedgerV1 as Ledger } from '../src/proxy-stream-credit-ledger-v1.mjs';

test('all four-operation histories, two directions, heterogeneous windows', () => {
  let histories = 0, checks = 0;
  for (let budget = 0; budget <= 3; budget++) {
    for (let code = 0; code < 65536; code++) {
      const l = new Ledger(2, BigInt(budget));
      const windows = [budget, Math.max(0, budget - 1)];
      const handles = windows.map((w,i) => l.open(i, 1n, BigInt(w)));
      const model = windows.map(w => ({ w, sent: 0, ack: 0, phase: 0 }));
      let x = code;
      for (let step = 0; step < 4; step++) {
        const op = x % 16; x = Math.floor(x / 16);
        const i = op >> 3, k = op & 7, s = model[i], h = handles[i];
        const total = () => model.reduce((sum,m) => sum + m.sent - m.ack, 0);
        let want, got;
        if (k < 3) {
          want = s.phase === 0 && k > 0 && s.sent - s.ack + k <= s.w && total() + k <= budget;
          got = l.reserve(h, BigInt(k)); if (want) s.sent += k;
        } else if (k < 6) {
          const n = k - 3;
          want = s.phase === 0 && s.ack <= n && n <= s.sent;
          got = l.ack(h, BigInt(n)); if (want) s.ack = n;
        } else if (k === 6) {
          want = s.phase !== 2; got = l.beginClose(h); if (want) s.phase = 1;
        } else {
          want = s.phase === 1; got = l.retireAfterDisposal(h); if (want) { s.phase = 2; s.ack = s.sent; }
        }
        assert.equal(got, want, `budget=${budget} history=${code} step=${step}`);
        assert.equal(l.outstanding, BigInt(total()));
        assert.equal(l.size, model.filter(m => m.phase !== 2).length);
        checks++;
      }
      histories++;
    }
  }
  console.log(`${histories} histories; ${checks} transitions`);
});

test('unsigned overflow, malformed inputs, handle fencing and reuse', () => {
  const max = (1n << 63n) - 1n, u64 = (1n << 64n) - 1n;
  const l = new Ledger(1, max), foreign = new Ledger(1, max);
  const a = l.open(0, 1n, max), f = foreign.open(0, 1n, max);
  assert.ok(a && f);
  for (const bad of [f, {}, null, structuredClone(a), 1n]) assert.equal(l.reserve(bad, 1n), false);
  for (const bad of [1, -1n, u64 + 1n, '1', NaN, null]) {
    assert.equal(l.reserve(a,bad), false); assert.equal(l.ack(a,bad), false);
  }
  assert.equal(l.reserve(a,max), true); assert.equal(l.ack(a,max), true);
  assert.equal(l.reserve(a,max), true); assert.equal(l.ack(a,u64-1n), true);
  assert.equal(l.reserve(a,1n), true); assert.equal(l.reserve(a,1n), false);
  assert.equal(l.ack(a,u64), true); assert.equal(l.ack(a,u64), true);
  assert.equal(l.ack(a,u64-1n), false); assert.equal(l.retireAfterDisposal(a), false);
  assert.equal(l.beginClose(a), true); assert.equal(l.open(0,1n,1n), null);
  assert.equal(l.retireAfterDisposal(a), true);
  const b = l.open(0,1n,1n);
  assert.ok(b); assert.equal(l.reserve(a,1n), false); assert.equal(l.reserve(b,1n), true);
  assert.equal(l.beginClose(b), true); assert.equal(l.ack(b,1n), false);
  assert.equal(l.outstanding, 1n); assert.equal(l.retireAfterDisposal(b), true);
  assert.equal(l.outstanding, 0n); assert.equal(l.retireAfterDisposal(b), false);
  assert.equal(l.open('0',1n,1n), null); assert.equal(l.open(0,1,1n), null);
  assert.throws(() => new Ledger(1,max+1n), RangeError);
});

test('duplicate IDs remain reserved through close, even with spare slots', () => {
  const l = new Ledger(3, 3n);
  const a = l.open(0, 1n, 2n);
  assert.ok(a); assert.equal(l.open(0,1n,1n), null);
  assert.ok(l.open(1,1n,1n));
  assert.equal(l.beginClose(a), true);
  assert.equal(l.open(0,1n,1n), null);
  assert.equal(l.retireAfterDisposal(a), true);
  assert.ok(l.open(0,1n,1n));
});
