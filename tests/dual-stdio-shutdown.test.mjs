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
