import {execFileSync} from 'node:child_process';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,readFileSync,writeFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {compile_reversible_counter as compile} from '../src/transpile-worker.mjs';
import {createCounter} from '../src/reversible-counter-host.mjs';

const source=readFileSync(new URL('reversible-counter.atto',import.meta.url),'utf8');
const artifact=compile(source);
const expected='RIR2 64 02\na0001\nx0001\n';
assert.equal(artifact.rir,expected);
assert.equal(artifact.certificate,'INV2 64 02\nx0001\ns0001\n');
const dir=mkdtempSync(join(tmpdir(),'counter-'));
async function load() {
  const path=join(dir,'counter.mjs');
  try {
    writeFileSync(path,artifact.module);
    if(process.env.RIR2_CHECKER) {
      const input=join(dir,'expected.rir'), proof=join(dir,'counter.inv');
      writeFileSync(input,expected);
      writeFileSync(proof,artifact.certificate);
      execFileSync(process.env.RIR2_CHECKER,[input,proof,path]);
    }
    return await import(pathToFileURL(path));
  } finally { rmSync(dir,{recursive:true,force:true}); }
}
const mod=await load();

test('deny destructive, effectful and ambiguous state transitions',()=>{
  for(const [a,b] of [['serial',''],['critical-write','critical-read'],['s.value ^^=','s.value ='],
    ['wrapping_add','checked_add'],['mail.value','s.value'],['s.value ^^=','send(); s.value ^^='],
    ['s.value ^^= mail.value;', 's.value ^^= mail.value;'.repeat(64)]])
    assert.throws(()=>compile(source.replace(a,b)));
  assert.throws(()=>compile(source+' end'));
  assert.equal(compile(source.replace('wrapping_add','wrapping_sub')).rir,expected.replace('a0001','s0001'));
});

test('capacity, order, closure, private recovery and discarded work',()=>{
  const a=createCounter(mod,2);
  assert.equal(a.dispatch(),false);
  for(const bad of [1,1n<<63n,-(1n<<63n)-1n]) assert.throws(()=>a.send(bad));
  a.send(1n);a.send(2n);
  assert.throws(()=>a.forkRecovery(),/checkpoint/);
  assert.throws(()=>a.send(3n),/full/);
  assert.equal(a.snapshot().bytes,30);
  a.dispatch();
  assert.equal(a.snapshot().value,3n);
  a.dispatch();
  assert.equal(a.snapshot().value,7n);
  const branch=a.forkRecovery();
  branch.send(2n);branch.send(1n);
  assert.throws(()=>branch.send(1n),/exhausted/);
  assert.throws(()=>branch.forkRecovery(),/checkpoint/);
  branch.dispatch();branch.dispatch();
  assert.equal(branch.snapshot().value,1n);
  assert.equal(a.snapshot().value,7n);
  a.send(9n);
  assert.equal(a.cancel(),1);
  assert.equal(a.snapshot().bytes,0);
  assert.throws(()=>a.dispatch(),/stopped/);
  assert.throws(()=>a.send(1n),/stopped/);
});

test('failed turn never publishes scratch state and closes pending work',()=>{
  let a; for(const forward of [r=>{r[0]=55n;throw Error('fault');},r=>{r[1]=0n;},()=>a.dispatch()]) {
    a=createCounter({...mod,forward});
    a.send(5n);a.send(8n);
    assert.throws(()=>a.dispatch());
    assert.equal(a.snapshot().value,1n);
    assert.deepEqual(a.snapshot().failure,{kind:'panic',delivered:0,discarded:1});
    assert.equal(a.snapshot().bytes,0);
    assert.throws(()=>a.forkRecovery(),/stopped/);
  }
});

test('one million DATA messages and one million private inverse deliveries',()=>{
  const N=1_000_000,capacity=32;
  const live=createCounter(mod,capacity);
  // Independent test-only state oracle. Never accessible to the two lanes.
  const states=new BigInt64Array(N+1);
  states[0]=1n;
  function amount(i) {
    const x=BigInt.asUintN(64,BigInt(i)*0x9e3779b97f4a7c15n);
    return BigInt.asIntN(64,(x<<17n)|(x>>47n));
  }
  for(let i=1;i<=N;i+=capacity) {
    for(let j=i;j<i+capacity;j++) {
      const m=amount(j);
      live.send(m);
      states[j]=(states[j-1]+m)^m;
    }
    for(let j=i;j<i+capacity;j++) {
      assert.equal(live.dispatch(),true);
      assert.equal(live.snapshot().value,states[j]);
    }
  }
  const checkpoint=live.snapshot();
  assert.equal(checkpoint.delivered,N);
  assert.equal(checkpoint.value,769974851575993129n);
  const fork=live.forkRecovery();
  for(let i=N;i>0;i-=capacity) {
    for(let j=i;j>i-capacity;j--) fork.send(amount(j));
    for(let j=i;j>i-capacity;j--) {
      assert.equal(fork.dispatch(),true);
      assert.equal(fork.snapshot().value,states[j-1]);
    }
  }
  assert.equal(fork.snapshot().remaining,0);
  assert.equal(fork.snapshot().delivered,N);
  assert.equal(fork.snapshot().bytes,0);
  assert.equal(fork.snapshot().value,1n);
  assert.deepEqual(live.snapshot(),checkpoint);
});
