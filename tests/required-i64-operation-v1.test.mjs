import test from 'node:test';
import assert from 'node:assert/strict';
import {SelectableI64Channel as C} from '../src/selectable-i64-channel.mjs';
import {createRequiredOperationScope as scope} from '../src/required-operation-scope-v1.mjs';
import {startRequiredI64Read as read,startRequiredI64Write as write} from '../src/required-i64-operation-v1.mjs';
const tick=()=>new Promise(r=>setTimeout(r,2));
async function until(f){for(let i=0;i<500;i++){if(f())return;await tick();}throw Error('pending operation timeout');}

test('empty read returns immediately; discard has no completion Promise; required scope drains',async()=>{
  const s=scope(),ch=new C(1),p=read(s,ch);const done=s.seal();
  try{assert.equal(Object.hasOwn(p,'completion'),false);assert.equal(s.pending,1);
    assert.equal(ch.pendingReaders,1);assert.equal(p.retired,false);ch.tryWrite(7n);
    await until(()=>p.retired);assert.equal(ch.size,0);assert.equal(p.outcome,'ok');
    assert.equal((await done).failures,0);assert.equal(ch.pendingReaders,0);
  }finally{p.cancel();}
});
test('join elides payload; capture retains exact signed i64',async()=>{
  const s=scope(),ch=new C(1),a=read(s,ch,'join');
  try{ch.tryWrite(1n);assert.deepEqual(await a.completion,{kind:'ok'});
    const b=read(s,ch,'value');try{ch.tryWrite(-(1n<<63n));
      assert.deepEqual(await b.completion,{kind:'ok',value:-(1n<<63n)});
      assert.equal(b.retired,true);assert.equal((await s.seal()).failures,0);
    }finally{b.cancel();}
  }finally{a.cancel();}
});
test('full write does not suspend caller; waits for capacity; cancellation retains queue',async()=>{
  const s=scope(),ch=new C(1);ch.tryWrite(9n);const a=write(s,ch,8n,'join');
  try{assert.equal(ch.pendingWriters,1);assert.equal(a.outcome,null);assert.equal(ch.tryRead().value,9n);
    assert.deepEqual(await a.completion,{kind:'ok'});assert.equal(ch.tryRead().value,8n);
    ch.tryWrite(1n);const b=write(s,ch,2n);try{assert.equal(b.cancel(),true);assert.equal(b.cancel(),false);
      assert.equal(ch.pendingWriters,0);assert.equal(ch.tryRead().value,1n);await tick();assert.equal(ch.size,0);
    }finally{b.cancel();}
    assert.equal((await s.seal()).failures,0);
  }finally{a.cancel();}
});
test('EOF and closed write report failure; no discarded error is silently successful',async()=>{
  const s=scope(),ch=new C(1);const a=read(s,ch,'join');ch.close();
  try{const ar=await a.completion;assert.equal(ar.kind,'fault');assert.equal(ar.error.message,'E_CHANNEL_EOF');
    const b=write(s,ch,5n);try{await until(()=>b.retired);assert.equal(b.outcome,'fault');
      const d=await s.seal();assert.equal(d.failures,2);assert.equal(d.firstFailure,ar.error);
    }finally{b.cancel();}
  }finally{a.cancel();}
});
test('postcommit reentrant cancellation loses and physical retirement waits for notification',async()=>{
  const s=scope(),ch=new C(1);ch.tryWrite(4n);let p,called=false;
  const blocker=ch.subscribeWritable(()=>{assert.equal(p.outcome,'ok');assert.equal(p.cancel(),false);
    assert.equal(p.retired,false);assert.equal(s.pending,1);called=true;});
  p=read(s,ch,'value');try{assert.deepEqual(await p.completion,{kind:'ok',value:4n});
    assert.equal(called,true);assert.equal(p.retired,true);assert.equal((await s.seal()).failures,0);
  }finally{p.cancel();blocker.close();}
});
test('quota and subscription admission failures preserve pending work and release debt',async()=>{
  const s=scope(1),ch=new C(1,{maxWaiters:1}),block=ch.subscribeReadable(()=>{});
  const a=read(s,ch,'join');try{assert.equal((await a.completion).kind,'fault');assert.equal(s.pending,0);
    block.close();const b=read(s,ch);try{assert.throws(()=>read(s,ch),/E_OPERATION_QUOTA/);
      assert.equal(ch.pendingReaders,1);assert.equal(b.cancel(),true);assert.equal(ch.pendingReaders,0);
    }finally{b.cancel();}assert.equal((await s.seal()).failures,1);
  }finally{a.cancel();block.close();}
});
