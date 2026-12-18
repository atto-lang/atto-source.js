import test from 'node:test';
import assert from 'node:assert/strict';
function gate(){let open;const promise=new Promise(r=>{open=r;});return {promise,open};}
const modules=[['src',await import('../src/dual-stdio-shutdown.mjs')]];
for(const [name,{DualStdioShutdown:Host}] of modules){
 test(name+' both sealed before independent flush; exact nonzero result',{timeout:3000},async()=>{
  const entered=gate(),release=gate(),seen=[];let h;
  h=new Host({write:async s=>seen.push(['out',s]),flush:async()=>{entered.open();await release.promise;seen.push(['out-flush']);}},
    {write:async s=>seen.push(['err',s]),flush:async()=>{assert.equal((await h.stdout.admit('late').admitted).code,'CLOSED');seen.push(['err-flush']);}},[1,16,1,16]);
  assert.equal(h.stdout.tryAdmitImmediate('Hello\n').ok,true);
  assert.equal(h.stderr.tryAdmitImmediate('Diagnostic\n').ok,true);
  const p=h.shutdown(1,2000);assert.strictEqual(h.shutdown(1,2000),p);
  assert.throws(()=>h.shutdown(0,2000),/already fixed/);
  assert.equal((await h.stderr.admit('late').admitted).code,'CLOSED');
  try {await entered.promise;await new Promise(r=>setTimeout(r,25));assert.ok(seen.some(x=>x[0]==='err-flush'));}
  finally{release.open();}
  assert.deepEqual(await p,{exitCode:1,stdout:{ok:true},stderr:{ok:true}});
  assert.equal((await h.quiescence).ok,true);
  assert.deepEqual(seen.filter(x=>x[0]==='out'||x[0]==='err').sort(),[['err','Diagnostic\n'],['out','Hello\n']]);
 });
 test(name+' sink failure and flush failure preserve healthy peer and exit policy',{timeout:3000},async()=>{
  for(const intended of [0,1])for(const phase of ['write','flush']){
   let peer=0,failedFlush=0;
   const h=new Host({write:async()=>{if(phase==='write')throw Error('write');},flush:async()=>{failedFlush++;throw Error('flush');}},
     {write:async()=>{},flush:async()=>{peer++;}});
   assert.equal(h.stdout.tryAdmitImmediate('x').ok,true);
   assert.equal(h.stderr.tryAdmitImmediate('y').ok,true);
   assert.deepEqual(await h.shutdown(intended),{exitCode:intended||74,stdout:{ok:false,code:phase==='write'?'SINK_FAILURE':'FLUSH_FAILURE'},stderr:{ok:true}});
   await h.quiescence;assert.equal(peer,1);assert.equal(failedFlush,phase==='write'?0:1);
  }
 });
 test(name+' deadline is sticky through late physical write or flush',{timeout:3000},async()=>{
  for(const phase of ['write','flush']){
   const entered=gate(),release=gate();let peer=0,flushes=0;
   const h=new Host({write:async()=>{if(phase==='write'){entered.open();await release.promise;}},flush:async()=>{flushes++;if(phase==='flush'){entered.open();await release.promise;}}},
     {write:async()=>{},flush:async()=>{peer++;}},[1,16,1,16]);
   const a=h.stdout.admit('x');await a.admitted;
   if(phase==='write')await entered.promise;
   h.stderr.tryAdmitImmediate('y');
   const p=h.shutdown(0,100);
   try {
    await entered.promise;
    const result=await p;
    assert.deepEqual(result,{exitCode:74,stdout:{ok:false,code:'SHUTDOWN_TIMEOUT'},stderr:{ok:true}});
    let retired=false;h.quiescence.then(()=>{retired=true;});await Promise.resolve();
    assert.equal(retired,false);assert.equal(peer,1);
    assert.equal(h.stdout.accounting.acceptedBytes,phase==='write'?1:0);
    release.open();await h.quiescence;
    assert.strictEqual(await p,result);assert.equal(flushes,phase==='write'?0:1);
    assert.equal(h.stdout.accounting.acceptedBytes,0);
   } finally{release.open();}
  }
 });

 test(name+' delayed timer cannot turn an expired flush into success',{timeout:3000},async()=>{
  for(const intended of [0,1]){
   let stdoutCalls=0,stderrCalls=0;
   const h=new Host({write:async()=>{},flush:async()=>{stdoutCalls++;const end=performance.now()+80;while(performance.now()<end){/* simulate an overdue host callback */}}},
     {write:async()=>{},flush:async()=>{stderrCalls++;}});
   const p=h.shutdown(intended,30);
   const result=await p;
   assert.deepEqual(result,{exitCode:intended||74,stdout:{ok:false,code:'SHUTDOWN_TIMEOUT'},stderr:{ok:false,code:'SHUTDOWN_TIMEOUT'}});
   assert.equal(stdoutCalls,1);
   assert.equal(stderrCalls,0,'must not start a new physical flush after deadline');
   assert.equal((await h.quiescence).ok,true);
   assert.strictEqual(await p,result);
  }
 });
}

for(const [name,{TripleStdioShutdown:Host}] of modules){
 test(name+' stdmeta aliases share one queue and independently drain all outputs',{timeout:3000},async()=>{
  const seen=[[],[],[]],flushes=[0,0,0];
  const endpoints=seen.map((xs,i)=>({write:async s=>xs.push(s),flush:async()=>{flushes[i]++;}}));
  const h=new Host(...endpoints,[2,16,2,16]);
  assert.strictEqual(h.stdio.meta,h.process.stdmeta);assert.strictEqual(h.stdio.meta,h.stdmeta);
  assert.strictEqual(h.stdio.out,h.process.stdout);assert.strictEqual(h.stdio.err,h.process.stderr);
  assert.notEqual(h.stdmeta,h.stdout);assert.notEqual(h.stdmeta,h.stderr);
  const a=h.stdio.meta.admit('😀'),b=h.process.stdmeta.admit('é\n');
  assert.equal(h.stdout.tryAdmitImmediate('out').ok,true);
  assert.equal(h.stderr.tryAdmitImmediate('err').ok,true);
  const p=h.shutdown(7,1000);
  assert.equal((await h.stdmeta.admit('late').admitted).code,'CLOSED');
  assert.deepEqual(await a.delivered,{ok:true});assert.deepEqual(await b.delivered,{ok:true});
  assert.deepEqual(await p,{exitCode:7,stdout:{ok:true},stderr:{ok:true},stdmeta:{ok:true}});
  await h.quiescence;assert.deepEqual(seen,[['out'],['err'],['😀','é\n']]);assert.deepEqual(flushes,[1,1,1]);
 });
 test(name+' default metadata shares stderr budget, ordering and one flush',{timeout:3000},async()=>{
  let entered,release;const seen=[[],[]],flushes=[0,0];
  const endpoints=[{write:async s=>seen[0].push(s),flush:async()=>{flushes[0]++;}},
    {write:async s=>{if(s==='é'){entered.open();await release.promise;}seen[1].push(s);},flush:async()=>{flushes[1]++;}}];
  for(const explicit of [false,true]){
   entered=gate();release=gate();
   const h=new Host(...endpoints,explicit?endpoints[1]:null,[1,4,2,8]);
   assert.strictEqual(h.stdio.meta,h.process.stdmeta);assert.notEqual(h.stdmeta,h.stderr);
   assert.notEqual(new Host(...endpoints).stdmeta,h.stdmeta);
   assert.ok(Object.isFrozen(h.stdio));assert.ok(Object.isFrozen(h.process));
   const a=h.stdmeta.admit('é');assert.equal((await a.admitted).ok,true);await entered.promise;
   assert.equal(h.stderr.accounting.acceptedBytes,2);assert.equal(h.stderr.tryAdmitImmediate('x'),null);
   const cancelled=h.stderr.admit('x');assert.equal(cancelled.cancel(),true);
   const b=h.stderr.admit('err');assert.equal(h.stdmeta.accounting.pendingRecords,1);
   assert.equal(h.stdout.tryAdmitImmediate('o').ok,true);
   release.open();assert.equal((await b.admitted).ok,true);
   const r=await h.shutdown(7);await h.quiescence;
   assert.deepEqual(r,{exitCode:7,stdout:{ok:true},stderr:{ok:true},stdmeta:{ok:true}});
   assert.strictEqual(r.stderr,r.stdmeta);
   assert.equal((await h.stdmeta.admit('late').admitted).code,'CLOSED');
  }
  assert.deepEqual(seen,[['o','o'],['é','err','é','err']]);assert.deepEqual(flushes,[2,2]);
  assert.throws(()=>new Host(endpoints[0],endpoints[1],endpoints[0]),TypeError);
  assert.throws(()=>new Host(endpoints[0],endpoints[1],{}),TypeError);
 });
 test(name+' fallback failure and timeout are shared and never reroute to stdout',{timeout:3000},async()=>{
  for(const phase of ['write','flush','timeout']){
   const entered=gate(),release=gate(),out=[];let flushes=0;
   const h=new Host({write:async s=>out.push(s),flush:async()=>{}},
    {write:async()=>{if(phase==='write')throw Error('write');if(phase==='timeout'){entered.open();await release.promise;}},
     flush:async()=>{flushes++;if(phase==='flush')throw Error('flush');}},null,[1,16,2,16]);
   h.stdout.tryAdmitImmediate('out');h.stdmeta.tryAdmitImmediate('meta');
   const p=h.shutdown(0,phase==='timeout'?150:2000);
   try{
    if(phase==='timeout')await entered.promise;
    const r=await p;assert.equal(r.exitCode,74);assert.strictEqual(r.stderr,r.stdmeta);
    assert.equal(r.stdmeta.code,phase==='timeout'?'SHUTDOWN_TIMEOUT':phase==='write'?'SINK_FAILURE':'FLUSH_FAILURE');
    assert.deepEqual(out,['out']);assert.equal(flushes,phase==='flush'?1:0);
    if(phase==='timeout'){assert.equal(h.stderr.accounting.acceptedBytes,4);let retired=false;h.quiescence.then(()=>retired=true);await Promise.resolve();assert.equal(retired,false);}
   }finally{release.open();}
   await h.quiescence;assert.equal(h.stdmeta.accounting.acceptedBytes,0);
  }
 });
 test(name+' metadata write and flush failures preserve healthy peers and nonzero exit',{timeout:3000},async()=>{
  for(const intended of [0,9])for(const phase of ['write','flush']){
   const seen=[];const h=new Host({write:async s=>seen.push(s),flush:async()=>{}},
    {write:async s=>seen.push(s),flush:async()=>{}},
    {write:async()=>{if(phase==='write')throw Error('write');},flush:async()=>{if(phase==='flush')throw Error('flush');}});
   h.stdout.tryAdmitImmediate('out');h.stderr.tryAdmitImmediate('err');h.stdmeta.tryAdmitImmediate('meta');
   assert.deepEqual(await h.shutdown(intended),{exitCode:intended||74,stdout:{ok:true},stderr:{ok:true},
    stdmeta:{ok:false,code:phase==='write'?'SINK_FAILURE':'FLUSH_FAILURE'}});
   await h.quiescence;assert.deepEqual(seen.sort(),['err','out']);
  }
 });
 test(name+' metadata deadline stays failed until late physical retirement',{timeout:3000},async()=>{
  for(const phase of ['write','flush']){
   const entered=gate(),release=gate();let peers=0;
   const h=new Host({write:async()=>{},flush:async()=>{peers++;}},
    {write:async()=>{},flush:async()=>{peers++;}},
    {write:async()=>{if(phase==='write'){entered.open();await release.promise;}},
     flush:async()=>{if(phase==='flush'){entered.open();await release.promise;}}},[1,16,1,16]);
   h.stdmeta.tryAdmitImmediate('x');
   const p=h.shutdown(0,150);
   try{
    await entered.promise;
    const r=await p;assert.deepEqual(r,{exitCode:74,stdout:{ok:true},stderr:{ok:true},stdmeta:{ok:false,code:'SHUTDOWN_TIMEOUT'}});
    assert.equal(peers,2);let retired=false;h.quiescence.then(()=>{retired=true;});await Promise.resolve();assert.equal(retired,false);
    assert.equal(h.stdmeta.accounting.acceptedBytes,phase==='write'?1:0);
    release.open();await h.quiescence;assert.strictEqual(await p,r);assert.equal(h.stdmeta.accounting.acceptedBytes,0);
   }finally{release.open();}
  }
 });
}
