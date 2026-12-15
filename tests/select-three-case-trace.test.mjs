import test from 'node:test';
import {SelectArbiter} from '../src/select-runtime.mjs';

function need(ok) { if (!ok) throw new Error('three-case arbiter oracle mismatch'); }

test('three-case exhaustive late-arm and conditional commit trace', () => {
  let edges = 0;
  for (let trace = 0; trace < 100000; trace++) {
    const arbiter = new SelectArbiter(3);
    const regs = [0,1,2].map(i => arbiter.registerCase(i));
    const armed = [false,false,false], revoked = [0,0,0];
    let terminal = -1, callbacks = 0, expectedCalls = 0, bits = trace;
    function arm(i) {
      if (armed[i]) return;
      armed[i] = true;
      regs[i].arm(() => revoked[i]++);
    }
    function verify() {
      need(arbiter.winner === (terminal >= 0 ? terminal : null));
      need(arbiter.cancelled === (terminal === -2));
      need(callbacks === expectedCalls);
      need(arbiter.retainedRevokerCount === (terminal === -1 ? armed.filter(Boolean).length : 0));
      for (let i=0;i<3;i++) {
        need(regs[i].isWinner === (terminal === i));
        need(revoked[i] === (terminal !== -1 && terminal !== i && armed[i] ? 1 : 0));
      }
    }
    for (let step=0;step<5;step++) {
      const op=bits%10; bits=Math.floor(bits/10);
      if(op<3) arm(op);
      else if(op<9) {
        const i=(op-3)%3, success=op>=6, pending=terminal===-1;
        if(pending) expectedCalls++;
        need(regs[i].tryWin(() => {callbacks++; return success;}) === (pending && success));
        if(pending && success) terminal=i;
      } else {
        const pending=terminal===-1;
        need(arbiter.cancel()===pending);
        if(pending) terminal=-2;
      }
      verify(); edges++;
    }
    if(terminal===-1) {need(arbiter.cancel()); terminal=-2;}
    for(let i=0;i<3;i++) arm(i);
    verify();
  }
  need(edges===500000);
  console.log('SELECT_THREE_CASE_TRACE_PASS traces=100000 transitions='+edges);
});

test('winning revoker released only on successful commit', () => {
  const arbiter = new SelectArbiter(2);
  const winner = arbiter.registerCase(0), loser = arbiter.registerCase(1);
  let winnerCalls = 0, loserCalls = 0;
  winner.arm(() => winnerCalls++); loser.arm(() => loserCalls++);
  need(arbiter.retainedRevokerCount === 2);
  need(!winner.tryWin(() => false)); need(arbiter.retainedRevokerCount === 2);
  try { winner.tryWin(() => { throw Error('failed'); }); } catch (e) { need(e.message === 'failed'); }
  need(arbiter.retainedRevokerCount === 2);
  need(winner.tryWin()); need(arbiter.retainedRevokerCount === 0);
  need(winnerCalls === 0 && loserCalls === 1);
  winner.arm(() => winnerCalls++); need(arbiter.retainedRevokerCount === 0);
  need(!arbiter.cancel() && winnerCalls === 0);
  console.log('JS_WINNER_REVOKER_RELEASE_PASS');
});
