import test from 'node:test';
import assert from 'node:assert/strict';
import {setImmediate as turn} from 'node:timers/promises';
import {ActorCoordination} from '../src/actor-coordination.mjs';

const job=(operationId,lockId=1,actorGeneration=1)=>({
  operationId, lockId, actorId:7, actorGeneration, bytes:4
});
function setup(overrides={}) {
  const trace=[];
  const coordinator=new ActorCoordination(1,{
    acquire(t) { trace.push('claim'+t.operationId); return t.operationId; },
    release(g) { trace.push('release'+g); },
    publish(g,r,v) { trace.push('write'+g); return v; },
    ...overrides
  });
  return {trace,coordinator};
}

test('concurrent invocations progress on other keys while one key stays FIFO',async()=>{
  const {trace,coordinator:c}=setup();
  const gate=Promise.withResolvers();
  const first=c.run(job(1),()=>gate.promise);
  const second=c.run(job(2),write=>write(0,11));
  assert.equal(await c.run(job(3,2),write=>write(0,22)),22);
  assert.deepEqual(trace,['claim1','claim3','write3','release3']);
  gate.resolve();
  await first;
  assert.equal(await second,11);
  assert.deepEqual(trace.slice(4),['release1','claim2','write2','release2']);
});

test('retire during acquisition refunds a late grant and removes queued peers',async()=>{
  const gate=Promise.withResolvers();
  const {trace,coordinator:c}=setup({acquire:t=>t.operationId===1?gate.promise:t.operationId});
  const first=c.run(job(1),()=>assert.fail());
  const next=c.run(job(2),()=>assert.fail());
  const successor=c.run(job(3,1,2),write=>write(0,5));
  await turn();
  c.retire(7,1);
  await assert.rejects(next,{name:'AbortError'});
  gate.resolve(1);
  await assert.rejects(first,{name:'AbortError'});
  assert.equal(await successor,5);
  assert.deepEqual(trace,['release1','write3','release3']);
});

test('one publication per scope and no escaped write authority',async()=>{
  const {coordinator:c}=setup();
  let escaped;
  await c.run(job(1),write=>{
    escaped=write;
    const result=write(0,1);
    assert.throws(()=>write(0,2),/inactive/);
    return result;
  });
  assert.throws(()=>escaped(1,3),/inactive/);
});

test('quiesce waits for detached I/O and reports ambiguity on cancellation',async()=>{
  const gate=Promise.withResolvers();
  const {coordinator:c,trace}=setup({publish:()=>gate.promise});
  const result=c.run(job(1),async write=>{write(0,1);await gate.promise;});
  await turn();
  c.quiesce();
  assert.equal(c.drained,false);
  assert.throws(()=>c.run(job(2),()=>{}),/quiescing/);
  gate.resolve();
  await assert.rejects(result,{code:'E_COORDINATION_OUTCOME_UNKNOWN',operationId:1});
  assert.deepEqual(trace,['claim1','release1']);
  assert.equal(c.drained,true);
});

test('abort before dispatch skips admission and permits operation ID reuse',async()=>{
  const {coordinator:c,trace}=setup();
  const ac=new AbortController();
  const result=c.run(job(1),()=>assert.fail(),{signal:ac.signal});
  ac.abort();
  await assert.rejects(result,{name:'AbortError'});
  assert.deepEqual(trace,[]);
  await c.run(job(1),()=>42);
  assert.deepEqual(trace,['claim1','release1']);
});

test('compiled scalar sees only integer arguments, overflow cannot publish',async()=>{
  const {compileAttoScalarV1}=await import('../src/atto-scalar-v1.mjs');
  const {readFile}=await import('node:fs/promises');
  const source=await readFile(new URL('./fixtures/coordination/balance.atto',import.meta.url),'utf8');
  const {main}=await import('data:text/javascript,'+encodeURIComponent(compileAttoScalarV1(source)));
  const writes=[];
  const {coordinator:c,trace}=setup({
    snapshot:()=>({revision:8n,value:65n}),
    publish:(grant,revision,v)=>{writes.push([grant,revision,v]);return 9n;}
  });
  assert.equal(await c.runTransition(job(7),main,-20n),9n);
  await assert.rejects(c.runTransition(job(8),main,(1n<<63n)-1n),/OVERFLOW/);
  await assert.rejects(c.runTransition(job(9),()=>42,0n),/signed i64 output/);
  assert.deepEqual(writes,[[7,8n,45n]]);
  assert.deepEqual(trace,['claim7','release7','claim8','release8','claim9','release9']);
});

test('retirement during snapshot read prevents transition and releases grant',async()=>{
  const gate=Promise.withResolvers();
  const {coordinator:c,trace}=setup({snapshot:()=>gate.promise});
  const result=c.runTransition(job(1),()=>assert.fail(),1n);
  await turn();
  c.retire(7,1);
  gate.resolve({revision:1n,value:20n});
  await assert.rejects(result,{name:'AbortError'});
  assert.deepEqual(trace,['claim1','release1']);
});

test('a late actor reply cannot publish after retirement', async()=>{
  const gate=Promise.withResolvers(), started=Promise.withResolvers();
  const {coordinator:c,trace}=setup({snapshot:()=>({revision:9n,value:65n})});
  const result=c.runTransition(job(1),(balance,delta)=>{
    started.resolve();
    return gate.promise.then(()=>balance+delta);
  },5n);
  await started.promise;
  c.retire(7,1);
  gate.resolve();
  await assert.rejects(result,{name:'AbortError'});
  assert.deepEqual(trace,['claim1','release1']);
});

test('compiled balance crosses an actual Node actor mailbox under a grant',async()=>{
  const {spawnNodeActor}=await import('../src/actor-host.node.mjs');
  const {compileAttoScalarV1}=await import('../src/atto-scalar-v1.mjs');
  const {mkdtemp,readFile,writeFile,rm}=await import('node:fs/promises');
  const {pathToFileURL}=await import('node:url');
  const {tmpdir}=await import('node:os');
  const {join}=await import('node:path');
  const dir=await mkdtemp(join(tmpdir(),'actor-coord-'));
  let actor;
  try {
    const source=await readFile(new URL('./fixtures/coordination/balance.atto',import.meta.url),'utf8');
    const file=join(dir,'balance.mjs');
    await writeFile(file,compileAttoScalarV1(source));
    actor=spawnNodeActor({moduleUrl:pathToFileURL(file),mode:'call',exportName:'main'});
    await actor.ready;
    const {coordinator:c,trace}=setup({snapshot:()=>({revision:7n,value:65n})});
    const transition=(...args)=>actor.request({args});
    assert.equal(await c.runTransition(job(1),transition,10n),75n);
    await assert.rejects(c.runTransition(job(2),transition,(1n<<63n)-1n),/OVERFLOW/);
    assert.deepEqual(trace,['claim1','write1','release1','claim2','release2']);
  } finally {
    await actor?.close();
    await rm(dir,{recursive:true,force:true});
  }
});

test('detached snapshot retains the grant and blocks the next owner until settlement', async () => {
  for (const fail of [false, true]) {
    let finish;
    const {trace,coordinator} = setup({
      snapshot() {
        return new Promise((resolve,reject) => {
          finish = () => fail ? reject(new Error('read failed')) : resolve(1n);
        });
      }
    });
    const first = coordinator.run(job(1), (_publish,_signal,snapshot) => {
      snapshot().catch(() => {});
      return 1;
    });
    const second = coordinator.run(job(2), () => 2);
    await turn();
    assert.deepEqual(trace,['claim1']);
    assert.equal(coordinator.drained,false);
    finish();
    assert.equal(await first,1);
    assert.equal(await second,2);
    assert.deepEqual(trace,['claim1','release1','claim2','release2']);
    coordinator.quiesce();
    assert.equal(coordinator.drained,true);
  }
});

test('quiesce waits for every outstanding snapshot even if the body throws', async () => {
  const ends = [];
  const {trace,coordinator} = setup({
    snapshot() { return new Promise(resolve => ends.push(resolve)); }
  });
  const result = coordinator.run(job(1), (_publish,_signal,snapshot) => {
    snapshot();
    snapshot();
    throw new Error('body failed');
  });
  const failure = assert.rejects(result,/body failed/);
  await turn();
  assert.equal(ends.length,2);
  coordinator.quiesce();
  ends[1]();
  await turn();
  assert.equal(coordinator.drained,false);
  assert.deepEqual(trace,['claim1']);
  ends[0]();
  await failure;
  assert.equal(coordinator.drained,true);
  assert.deepEqual(trace,['claim1','release1']);
});
