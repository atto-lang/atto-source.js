import test from 'node:test';
import assert from 'node:assert/strict';
import {SupervisorMiddlewarePolicySlot as Slot} from '../src/supervisor-middleware-policy-slot.mjs';

test('bounded independent ledger: six operations, six positions, four capacity pairs', () => {
  let checks = 0;
  for (const G of [1,2]) for (const P of [1,2]) for (let seq=0; seq<6**6; seq++) {
    const slot = new Slot(42n,1n,1n,G,P);
    const held = [null,null], ledger = new Map();
    let gen = 1n, sealed = false, code = seq;
    for (let pos=0; pos<6; pos++, code=Math.floor(code/6)) {
      const op = code%6;
      if (op<2 && held[op]===null) {
        const allowed = !sealed && ledger.size<P;
        const receipt = slot.acquire();
        assert.equal(receipt!==null,allowed);
        if (allowed) { held[op]=receipt; ledger.set(receipt,gen); }
      } else if (op>=2 && op<4 && held[op-2]!==null) {
        const r=held[op-2];
        assert.equal(slot.releaseAfterCleanup({...r}),false);
        assert.equal(slot.releaseAfterCleanup(r),true);
        ledger.delete(r); held[op-2]=null;
        assert.equal(slot.releaseAfterCleanup(r),false);
        assert.equal(slot.policy(r),undefined);
      } else if (op===4) {
        const allowed=!sealed && new Set(ledger.values()).size<G;
        assert.equal(slot.publish(gen-1n,gen+1n),false);
        assert.equal(slot.publish(gen,gen+1n),allowed);
        if (allowed) gen++;
      } else if (op===5) { slot.seal(); sealed=true; }
      const retained=new Set(ledger.values()); if(!sealed) retained.add(gen);
      assert.equal(slot.generation,gen); assert.equal(slot.sealed,sealed);
      assert.equal(slot.activePins,ledger.size); assert.equal(slot.retainedGenerations,retained.size);
      assert.equal(slot.drained,sealed&&ledger.size===0);
      for(let g=1n;g<=gen;g++) assert.equal(slot.retains(g),retained.has(g));
      for(const [r,g] of ledger) assert.equal(slot.policy(r),g);
      checks++;
    }
  }
  assert.equal(checks,1119744);
  console.log(`checked ${checks} bounded operation prefixes`);
});

test('exact i64 generations, overflow, stale receipt and cross-slot rejection', () => {
  const max=(1n<<63n)-1n, start=max-1n;
  const a=new Slot(1n,start,'old',2,2), b=new Slot(1n,start,'other',2,2);
  const old=a.acquire(), foreign=b.acquire();
  assert.equal(a.policy(foreign),undefined); assert.equal(a.releaseAfterCleanup(foreign),false);
  assert.equal(a.publish(Number(start),'bad'),false);
  assert.equal(a.publish(start,'new'),true); assert.equal(a.generation,max);
  assert.equal(a.publish(max,'overflow'),false); assert.equal(a.policy(old),'old');
  assert.equal(a.releaseAfterCleanup(old),true);
  const next=a.acquire(); assert.equal(next.serial,2n); assert.equal(next.generation,max);
  assert.equal(a.releaseAfterCleanup(old),false); assert.equal(a.policy(next),'new');
  assert.equal(a.releaseAfterCleanup({...next}),false);
  assert.equal(a.releaseAfterCleanup(new Proxy(next,{get(){throw Error('no access');}})),false);
  a.seal(); a.seal(); assert.equal(a.acquire(),null); assert.equal(a.drained,false);
  assert.equal(a.releaseAfterCleanup(next),true); assert.equal(a.drained,true);
  assert.equal(a.retainedGenerations,0);
});

test('invalid constructor inputs and publication leave existing state intact', () => {
  for(const [s,g,p,G,P] of [[0n,1n,1,1,1],[1n,0n,1,1,1],[1,1n,1,1,1],
    [1n,1,1,1,1],[1n,1n,null,1,1],[1n,1n,1,0,1],[1n,1n,1,1,65537],
    [1n,1n,1,1,1.5],[1n,1n<<63n,1,1,1]]) assert.throws(()=>new Slot(s,g,p,G,P),TypeError);
  const a=new Slot(1n,1n,false,1,1); const r=a.acquire();
  assert.equal(a.policy(r),false); assert.equal(a.publish(1n,null),false);
  assert.equal(a.generation,1n); assert.equal(a.activePins,1);
  assert.equal(a.releaseAfterCleanup(r),true); assert.equal(a.publish(1n,0),true);
  const next=a.acquire(); assert.equal(a.policy(next),0); assert.equal(a.releaseAfterCleanup(r),false);
});

test('asynchronous observer settlement is independent of explicit owner cleanup', async () => {
  for(const action of ['resolve','reject']) for(const oldFirst of [true,false]) {
    const a=new Slot(1n,1n,Object.freeze({name:'old'}),2,3), old=a.acquire();
    let finish; const terminal=new Promise(r=>{finish=r;});
    const observer=Promise.withResolvers();
    const observed=observer.promise.catch(()=>null);
    if(action==='resolve') observer.resolve('observer'); else observer.reject(Error('observer'));
    await observed;
    assert.equal(a.activePins,1); assert.equal(a.publish(1n,Object.freeze({name:'new'})),true);
    const fresh=a.acquire(); a.seal(); assert.equal(a.acquire(),null);
    assert.equal(a.policy(old).name,'old'); assert.equal(a.policy(fresh).name,'new');
    finish('done'); await terminal; assert.equal(a.activePins,2); assert.equal(a.drained,false);
    assert.equal(a.releaseAfterCleanup(oldFirst?old:fresh),true); assert.equal(a.drained,false);
    assert.equal(a.releaseAfterCleanup(oldFirst?fresh:old),true); assert.equal(a.drained,true);
  }
});


test('same-generation reuse rejects every retired receipt and its copy', () => {
  const slot=new Slot(9n,1n,'initial',2,2), stale=[];
  let checks=0;
  for(let i=1n;i<=512n;i++) {
    const receipt=slot.acquire(); assert.equal(receipt.serial,i); assert.equal(receipt.generation,1n);
    for(const previous of stale) {
      assert.equal(slot.releaseAfterCleanup(previous),false);
      assert.equal(slot.policy(previous),undefined);
      assert.equal(slot.releaseAfterCleanup({...previous}),false);
      checks++;
    }
    assert.equal(slot.activePins,1); assert.equal(slot.policy(receipt),'initial');
    assert.equal(slot.releaseAfterCleanup(receipt),true); stale.push(receipt);
  }
  assert.equal(checks,130816);
  const old=slot.acquire(), other=new Slot(9n,1n,'foreign',2,2), foreign=other.acquire();
  assert.equal(slot.releaseAfterCleanup(foreign),false); assert.equal(other.releaseAfterCleanup(old),false);
  assert.equal(slot.publish(1n,'next'),true); slot.seal();
  assert.equal(slot.policy(old),'initial'); assert.equal(slot.drained,false);
  assert.equal(slot.releaseAfterCleanup(old),true); assert.equal(slot.drained,true);
  assert.equal(slot.retains(1n),false); assert.equal(other.releaseAfterCleanup(foreign),true);
  console.log(`checked ${checks} same-generation stale receipt replays`);
});
