import test from 'node:test';
import {SelectArbiter} from '../src/select-runtime.mjs';

function check(condition, message) { if (!condition) throw new Error(message); }
function hostile() {
  return {toString() { throw new Error('coercion must not execute'); },
    valueOf() { throw new Error('coercion must not execute'); }};
}
function revoked() { const p = Proxy.revocable({}, {}); p.revoke(); return p.proxy; }

for (const [label, make] of [['object', hostile], ['revoked proxy', revoked]]) {
  for (const terminal of ['win', 'cancel']) {
    test(terminal + ' drains every losing revoker despite ' + label, () => {
      const arbiter = new SelectArbiter(4);
      const [a,b,c,d] = [0,1,2,3].map(i => arbiter.registerCase(i));
      let effects = 0;
      b.arm(() => { throw make(); });
      c.arm(() => { effects++; });
      if (terminal === 'win') check(a.tryWin(), 'win failed');
      else check(arbiter.cancel(), 'cancel failed');
      check(effects === 1, 'later revoker lost');
      check(arbiter.winner === (terminal === 'win' ? 0 : null), 'wrong winner');
      check(arbiter.cancelled === (terminal === 'cancel'), 'wrong terminal');
      const failure = arbiter.cleanupFailure;
      check(failure instanceof Error, 'failure not retained');
      d.arm(() => { effects++; throw make(); });
      check(effects === 2, 'late revoker lost');
      check(arbiter.cleanupFailure === failure, 'first failure replaced');
      check(!c.tryWin(), 'terminal committed again');
      check(!arbiter.cancel(), 'terminal cancelled again');
    });
  }
  test('first failure from late arm: ' + label, () => {
    const arbiter = new SelectArbiter(2);
    const a = arbiter.registerCase(0), b = arbiter.registerCase(1);
    check(a.tryWin(), 'win failed');
    b.arm(() => { throw make(); });
    check(arbiter.cleanupFailure instanceof Error, 'late failure not retained');
    check(arbiter.winner === 0, 'winner changed');
  });
}
test('ordinary Error identity and primitive message retained', () => {
  for (const error of [new Error('identity'), 'primitive']) {
    const arbiter = new SelectArbiter(2);
    const a = arbiter.registerCase(0), b = arbiter.registerCase(1);
    b.arm(() => { throw error; });
    check(a.tryWin(), 'win failed');
    const failure = arbiter.cleanupFailure;
    if (error instanceof Error) check(failure === error, 'Error identity lost');
    else check(failure.message === error, 'primitive message lost');
    let caught = null;
    try { arbiter.throwIfCleanupFailed(); } catch (e) { caught = e; }
    check(caught === failure, 'throwIfCleanupFailed lost identity');
  }
});
