import test from 'node:test';
import assert from 'node:assert/strict';
import { ActorTerminalDrainGate } from '../src/actor-terminal-drain.mjs';
const next = [[1,-1,-1,-1,-1,-1],[-1,2,5,-1,-1,-1],[-1,-1,-1,3,-1,-1],[-1,-1,-1,-1,4,5],[-1,-1,-1,-1,-1,-1],[-1,-1,-1,-1,-1,-1]];
const prefixes = [[],[0],[0,1],[0,1,3],[0,1,3,4],[0,2]];
function check(state,event,expected) {
  const gate = new ActorTerminalDrainGate();
  for (const prior of prefixes[state]) assert.equal(gate.apply(prior), true);
  assert.equal(gate.phase,state);
  const target = expected < 0 ? state : expected;
  assert.equal(gate.apply(event),expected >= 0);
  assert.equal(gate.phase,target);
  assert.equal(gate.refundable,target === 4);
}
test('complete terminal-drain byte domain and JS representation boundaries', () => {
  let accepted=0,pairs=0,extra=0;
  for(let state=0;state<6;state++) for(let event=0;event<256;event++) {
    const expected=event<6?next[state][event]:-1;
    check(state,event,expected); accepted+=Number(expected>=0); pairs++;
  }
  let coercions=0;
  const coercible={ [Symbol.toPrimitive]() { coercions++; throw Error('must not coerce'); } };
  const rejected=[-1,-0.5,0.5,5.5,256,65535,65536,0x80000000,0xffffffff,NaN,Infinity,-Infinity,Number.MAX_SAFE_INTEGER,undefined,null,false,true,'0','1','5',0n,1n,Symbol('event'),new Number(0),[],coercible];
  for(let state=0;state<6;state++) {
    for(const event of rejected){check(state,event,-1);extra++;}
    // JavaScript strict numerical equality intentionally identifies -0 with 0.
    check(state,-0,next[state][0]);extra++;
  }
  assert.equal(coercions,0);
  assert.equal(accepted,6); assert.equal(pairs,1536); assert.equal(extra,162);
  console.log(`PASS JS byte-domain pairs=${pairs} accepted=${accepted} extra=${extra} coercions=${coercions}`);
});
