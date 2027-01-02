import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createRecord} from '../src/reversible-record-host.mjs';
import {lowerLayout} from '../src/rir2-layout.mjs';

const owned={ownership:'owned',mutable:true};
const word=(value,mutable=true)=>({...owned,kind:'scalar',mutable,value,type:'mod64'});
function layout() {
  return {...owned,kind:'record',fields:[
    {name:'pair',node:{...owned,kind:'array',length:2,items:[word(1n),word(2n)]}},
    {name:'tag',node:word(3n,false)},
    {name:'mail',node:word(0n,false)}
  ]};
}
const steps=[{op:'a',dst:'pair[0]',src:'mail'},{op:'x',dst:'pair[1]',src:'pair[0]'}];
const artifact=lowerLayout(layout(),steps);
assert.equal(artifact.rir,'RIR2 64 04\na0003\nx0100\n');
const mod=await import('data:text/javascript,'+encodeURIComponent(artifact.module));
const actor=(opts,bindings=mod)=>createRecord(layout(),steps,bindings,opts);

test('ordered inverse delivery is bound to the exact private checkpoint',()=>{
  const a=actor({capacity:2});
  const origin=a.snapshot();
  a.send(4n);a.send(6n);
  assert.throws(()=>a.forkRecovery(),/checkpoint/);
  assert.throws(()=>a.send(9n),/full/);
  assert.equal(a.snapshot().bytes,30);
  a.dispatch();a.dispatch();
  const point=a.snapshot();
  assert.deepEqual({...point.fields},{'pair[0]':11n,'pair[1]':12n,tag:3n});
  assert.throws(()=>{point.fields.tag=0n;});
  const b=a.forkRecovery();
  a.send(-5n);a.dispatch();
  const live=a.snapshot();
  assert.throws(()=>b.send(4n),/mismatch/);
  b.send(6n);
  assert.throws(()=>b.send(6n),/mismatch/);
  b.send(4n);
  assert.throws(()=>b.send(4n),/exhausted/);
  b.dispatch();
  assert.equal(b.snapshot().fields['pair[0]'],5n);
  b.dispatch();
  assert.equal(b.snapshot().remaining,0);
  assert.deepEqual(b.snapshot().fields,origin.fields);
  assert.deepEqual(a.rollback().fields,origin.fields);
  assert.deepEqual(a.snapshot(),live);
});

test('invalid mail, capacity, cancellation and hidden alias isolation',()=>{
  for(const n of [0,4097,1.5]) assert.throws(()=>actor({historyCapacity:n}));
  let retained;
  const a=actor({historyCapacity:2},{...mod,forward(r){retained=r;mod.forward(r);}});
  for(const x of [1,1n<<63n,-(1n<<63n)-1n]) assert.throws(()=>a.send(x));
  a.send(-(1n<<63n));a.send(0n);
  assert.throws(()=>a.send(0n),/exhausted/);
  a.dispatch();
  const prior=a.snapshot();
  retained.fill(0n);
  assert.deepEqual(a.snapshot(),prior);
  assert.equal(a.cancel(),1);
  assert.equal(a.snapshot().bytes,0);
  assert.throws(()=>a.dispatch(),/stopped/);
  assert.throws(()=>a.forkRecovery(),/stopped/);
});

test('failed speculative turn aborts pending messages without partial publication',()=>{
  let a;
  for(const forward of [r=>{r[3]=1n;},r=>{r[2]=0n;},r=>{r[0]=7n;throw Error('fault');},
                        ()=>a.dispatch()]) {
    a=actor({}, {...mod,forward});
    const start=a.snapshot();
    a.send(5n);a.send(2n);
    assert.throws(()=>a.dispatch());
    assert.deepEqual(a.snapshot().fields,start.fields);
    assert.deepEqual(a.snapshot().failure,{kind:'panic',delivered:0,discarded:1});
    assert.equal(a.snapshot().bytes,0);
  }
  const bad=actor({}, {...mod,inverse(){}});
  bad.send(3n);bad.dispatch();
  const before=bad.snapshot();
  assert.throws(()=>bad.rollback(),/inverse mismatch/);
  assert.deepEqual(bad.snapshot(),before);
});

test('bounded journal restores all record leaves after 4096 signed messages',()=>{
  const a=actor({historyCapacity:4096});
  const origin=a.snapshot();
  for(let i=0;i<4096;i++) {
    a.send(BigInt.asIntN(64,BigInt(i)*0x9e3779b97f4a7c15n));
    a.dispatch();
  }
  assert.throws(()=>a.send(0n),/exhausted/);
  const restored=a.rollback();
  assert.equal(restored.delivered,4096);
  assert.deepEqual(restored.fields,origin.fields);
  assert.equal(a.snapshot().delivered,4096);
});
