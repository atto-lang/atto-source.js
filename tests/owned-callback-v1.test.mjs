import test from 'node:test';
import assert from 'node:assert/strict';
import {ownedCallback,ownedAsyncCallback} from '../src/owned-callback-v1.mjs';

test('argument failure preserves the owner and successful admission consumes all aliases',()=>{
  const value={n:40},events=[];
  const h=ownedCallback(value,(v,x)=>{events.push('body');return v.n+x;},
    v=>{assert.equal(v,value);events.push('drop');});
  const alias=h;
  assert.throws(()=>h.invoke(()=>{throw Error('operand');}),/operand/);
  assert.deepEqual(events,[]);
  assert.equal(alias.invoke(()=>2),42);
  assert.throws(()=>h.invoke(()=>events.push('unexpected')),/E_CAPTURE_UNAVAILABLE/);
  alias.drop();
  assert.deepEqual(events,['body','drop']);
});
test('body, operand and destructor cannot reenter or release an active capture',()=>{
  let calls=0;
  function probe(){
    calls++;
    assert.throws(()=>h.invoke(()=>1),/E_CAPTURE_UNAVAILABLE/);
    if(calls<3)assert.throws(h.drop,/E_CAPTURE_UNAVAILABLE/);
    else h.drop();
  }
  const h=ownedCallback({},probe,probe);
  h.invoke(probe);
  assert.equal(calls,3);
});
test('drop, body failure and cleanup failure release once and retain both causes',()=>{
  for(const mode of ['drop','return','throw'])for(const fails of [false,true]){
    let count=0;
    const primary=Error('body'),secondary=Error('release');
    const h=ownedCallback({},()=>{if(mode==='throw')throw primary;},
      ()=>{count++;if(fails)throw secondary;});
    const run=()=>mode==='drop'?h.drop():h.invoke(()=>1);
    if(mode==='throw'&&fails)assert.throws(run,e=>{
      assert.ok(e instanceof AggregateError);
      assert.deepEqual(e.errors,[primary,secondary]);return true;
    });
    else if(fails||mode==='throw')assert.throws(run,e=>e===(fails?secondary:primary));
    else run();
    h.drop();
    assert.equal(count,1);
    assert.throws(()=>h.invoke(()=>1),/E_CAPTURE_UNAVAILABLE/);
  }
});

test('suspended operand and body retain exclusive admission until settlement',async()=>{
  const events=[],arg=Promise.withResolvers(),gate=Promise.withResolvers();
  const h=ownedAsyncCallback([1,2].map(n=>({acquire:()=>n,release:v=>events.push(v)})),
    async(a,b,x)=>{events.push('body');await gate.promise;return a+b+x;});
  await assert.rejects(h.invoke(async()=>{throw Error('argument');}),/argument/);
  const pending=h.invoke(()=>arg.promise);
  const conflict=async()=>{
    assert.throws(h.drop,/E_CAPTURE_UNAVAILABLE/);
    await assert.rejects(h.invoke(()=>events.push('unexpected')),/E_CAPTURE_UNAVAILABLE/);
  };
  await conflict();
  assert.deepEqual(events,[]);
  arg.resolve(39);
  await conflict();
  assert.deepEqual(events,['body']);
  gate.resolve();
  assert.equal(await pending,42);
  h.drop();
  assert.deepEqual(events,['body',2,1]);
  await assert.rejects(h.invoke(()=>0),/E_CAPTURE_UNAVAILABLE/);
});
test('every partial acquisition rolls back its successful prefix exactly once',()=>{
  for(let stop=0;stop<4;stop++){
    const seen=[];
    const entries=[0,1,2,3].map(i=>({
      acquire(){if(i===stop)throw Error('acquire');return i;},
      release(v){seen.push(v);}
    }));
    assert.throws(()=>ownedAsyncCallback(entries,()=>0),/acquire/);
    assert.deepEqual(seen,[0,1,2,3].slice(0,stop).reverse());
  }
});
test('async failure retains primary error and all cleanup errors in unwind order',async()=>{
  const entries=[1,2].map(i=>({acquire:()=>i,release:v=>{throw Error('release '+v);}}));
  const h=ownedAsyncCallback(entries,async()=>{throw Error('failure');});
  entries[1].release=()=>{};
  await assert.rejects(h.invoke(()=>0),e=>{
    assert.deepEqual(e.errors.map(x=>x.message),['failure','release 2','release 1']);return true;
  });
  h.drop();
  const seen=[];
  const unused=ownedAsyncCallback([{acquire:()=>1,release:x=>seen.push(x)}],()=>0);
  unused.drop();unused.drop();
  assert.deepEqual(seen,[1]);
});
test('invalid capture descriptors fail before acquiring any resource',()=>{
  let count=0;
  const entry={acquire(){count++;},release(){}};
  for(const plan of [[],[entry,{}],Array(5).fill(entry),[entry,,entry]])
    assert.throws(()=>ownedAsyncCallback(plan,()=>0),TypeError);
  assert.equal(count,0);
});
