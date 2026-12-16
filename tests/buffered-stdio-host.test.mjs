import test from 'node:test';
import assert from 'node:assert/strict';
import {BufferedStdioHost,boundedUtf8Bytes,GenerationStdioHost} from '../src/buffered-stdio-host.mjs';
function gate(){let open;const promise=new Promise(r=>{open=r;});return {promise,open};}
test('bounded bytes include in-flight; waiters FIFO; cancellation is precommit only',async()=>{
 const entered=gate(), release=gate(), out=[];
 const q=new BufferedStdioHost(async s=>{entered.open();await release.promise;out.push(s);},4,4,4,8);
 const a=q.admit('éé');assert.equal((await a.admitted).ok,true);await entered.promise;
 const b=q.admit('B'),drop=q.admit('X'),c=q.admit('C');
 assert.deepEqual(q.accounting,{acceptedRecords:1,acceptedBytes:4,pendingRecords:3,pendingBytes:3});
 assert.equal(drop.cancel(),true);assert.equal((await drop.admitted).code,'CANCELLED');
 assert.equal(a.cancel(),false);
 let progressed=false;await new Promise(r=>setTimeout(()=>{progressed=true;r();},0));assert.equal(progressed,true);
 release.open();await b.admitted;await c.admitted;assert.equal(c.cancel(),false);
 assert.equal((await q.seal()).ok,true);assert.deepEqual(out,['éé','B','C']);
 assert.deepEqual(q.accounting,{acceptedRecords:0,acceptedBytes:0,pendingRecords:0,pendingBytes:0});
});
test('cancel large head admits smaller waiter without waiting for another sink completion',async()=>{
 const release=gate(),entered=gate();const q=new BufferedStdioHost(async()=>{entered.open();await release.promise;},4,4,4,8);
 await q.admit('123').admitted;await entered.promise;
 const a=q.admit('XX'),b=q.admit('Y');assert.equal(q.accounting.pendingRecords,2);
 assert.equal(a.cancel(),true);assert.equal((await b.admitted).ok,true);
 release.open();assert.equal((await q.seal()).ok,true);
});
test('abort settles accepted, pending and close receipts; ignores late physical completion',async()=>{
 const entered=gate(),release=gate();const q=new BufferedStdioHost(async()=>{entered.open();await release.promise;},1,8,2,8);
 const a=q.admit('A');await a.admitted;await entered.promise;
 const b=q.admit('B');assert.equal(q.abort(),true);
 assert.equal((await a.delivered).code,'ABORTED');assert.equal((await b.admitted).code,'ABORTED');
 assert.equal((await q.seal()).code,'ABORTED');
 assert.equal(q.accounting.acceptedBytes,1);assert.equal(q.accounting.acceptedRecords,1);
 let quiescent=false;void q.quiescence.then(()=>{quiescent=true;});await Promise.resolve();
 assert.equal(quiescent,false);
 release.open();await q.quiescence;
 assert.equal((await a.delivered).code,'ABORTED');assert.equal(q.accounting.acceptedBytes,0);
 assert.equal(q.accounting.acceptedRecords,0);
});
test('quota, malformed unicode, sink rejection and seal are explicit',async()=>{
 const entered=gate(),release=gate();const q=new BufferedStdioHost(async()=>{entered.open();await release.promise;throw Error('sink');},1,8,1,1);
 const a=q.admit('A');await a.admitted;await entered.promise;
 const b=q.admit('B');assert.equal((await q.admit('C').admitted).code,'WAITER_QUOTA');
 assert.equal((await q.admit('😀😀😀').admitted).code,'OVERSIZE');
 assert.equal((await q.admit(String.fromCharCode(0xd800)).admitted).code,'INVALID_RECORD');
 release.open();assert.equal((await a.delivered).code,'SINK_FAILURE');
 assert.equal((await b.admitted).code,'SINK_FAILURE');assert.equal((await q.seal()).code,'SINK_FAILURE');
});
test('seal rejects pending but drains previously accepted',async()=>{
 const release=gate();const q=new BufferedStdioHost(()=>release.promise,1,8,2,8);
 const a=q.admit('a'),b=q.admit('b');await a.admitted;const closed=q.seal();
 assert.equal((await b.admitted).code,'CLOSED');release.open();
 assert.equal((await a.delivered).ok,true);assert.equal((await closed).ok,true);
 assert.equal((await q.admit('c').admitted).code,'CLOSED');
});

test('UTF-8 quota counter matches encoder for every Unicode scalar',()=>{
 const enc=new TextEncoder();
 for(let cp=0;cp<=0x10ffff;cp++){
   if(cp>=0xd800&&cp<=0xdfff)continue;
   const s=String.fromCodePoint(cp);
   assert.equal(boundedUtf8Bytes(s),enc.encode(s).length);
 }
 for(const s of ['','x'.repeat(65536),'é'.repeat(32768),'€'.repeat(21845)+'x','😀'.repeat(16384),'😀'.repeat(16385)])
   assert.equal(boundedUtf8Bytes(s),enc.encode(s).length);
 for(const s of ['\ud800','\udc00','\ud800x','x\ud800','\udc00\ud800','x'.repeat(65537)])assert.equal(boundedUtf8Bytes(s),-1);
});
test('immediate admission never overtakes waiters and counts active zero-byte records',async()=>{
 const entered=gate(),release=gate(),out=[];
 const q=new BufferedStdioHost(async s=>{entered.open();await release.promise;out.push(s);},2,8,3,8);
 const immediate=q.tryAdmitImmediate('');assert.deepEqual(immediate,{ok:true});
 await entered.promise;
 assert.deepEqual(q.tryAdmitImmediate(''),{ok:true});
 const pending=q.admit('B');
 assert.equal(q.accounting.acceptedRecords,2);
 assert.equal(q.tryAdmitImmediate('C'),null);
 assert.equal(q.accounting.pendingRecords,1);
 release.open();
 assert.equal((await pending.admitted).ok,true);
 assert.equal((await q.seal()).ok,true);
 assert.deepEqual(out,['','','B']);
 assert.equal(q.tryAdmitImmediate('x').code,'CLOSED');
});
test('fast admission retains terminal sink failure and rejects malformed or oversized text',async()=>{
 const q=new BufferedStdioHost(()=>{throw Error('sink');},1,8);
 assert.equal(q.tryAdmitImmediate('\ud800').code,'INVALID_RECORD');
 assert.equal(q.tryAdmitImmediate('😀😀😀').code,'OVERSIZE');
 assert.deepEqual(q.tryAdmitImmediate('x'),{ok:true});
 assert.equal((await q.seal()).code,'SINK_FAILURE');
 assert.equal(q.tryAdmitImmediate('x').code,'SINK_FAILURE');
});

test('retirement revokes pending producer and does not authorize new generation',async()=>{
 const entered=gate(),release=gate(),out=[];
 const q=new BufferedStdioHost(async s=>{entered.open();await release.promise;out.push(s);},1,8,2,8);
 const owners=new GenerationStdioHost(q,2);
 const a=owners.openOwner(),b=owners.openOwner();
 assert.throws(()=>owners.openOwner(),RangeError);
 await owners.admit(a,'A').admitted;await entered.promise;
 const drop=owners.admit(a,'DROP');
 assert.equal((await owners.admit(a,'busy').admitted).code,'OWNER_BUSY');
 assert.equal(owners.retire(a),true);assert.equal((await drop.admitted).code,'STALE_OWNER');
 assert.equal((await owners.admit(a,'bad').admitted).code,'STALE_OWNER');
 const c=owners.openOwner();assert.notEqual(a,c);
 const keep=owners.admit(c,'C');assert.equal(owners.retire(b),true);
 release.open();assert.equal((await keep.admitted).ok,true);await q.seal();
 assert.deepEqual(out,['A','C']);
});
test('retirement between commitment and readiness cannot publish a fresh success',async()=>{
 const q=new BufferedStdioHost(async()=>{},1,8,2,8),owners=new GenerationStdioHost(q);
 const a=owners.openOwner(),h=owners.admit(a,'A');
 owners.retire(a);assert.equal((await h.admitted).code,'STALE_OWNER');assert.equal(h.cancel(),false);
 await q.seal();
});

test('retired generation cannot consume a recycled quota slot or commit a new write',async()=>{
 const out=[],q=new BufferedStdioHost(async s=>out.push(s),1,8,2,8);
 const owners=new GenerationStdioHost(q,1);
 for(let i=0;i<32;i++){
   const owner=owners.openOwner();
   assert.equal(owners.retire(owner),true);
   assert.equal(owners.retire(owner),false);
   assert.equal((await owners.admit(owner,'BAD').admitted).code,'STALE_OWNER');
   assert.equal((await owners.admit(Object.create(null),'BAD').admitted).code,'STALE_OWNER');
 }
 const live=owners.openOwner();
 assert.equal((await owners.admit(live,'OK').admitted).ok,true);
 assert.equal(owners.retire(live),true);
 assert.equal((await q.seal()).ok,true);
 assert.equal((await q.quiescence).ok,true);
 assert.deepEqual(out,['OK']);
});

test('sealed stdout drain does not gate stderr and abort never becomes successful', {timeout:5000}, async()=>{
 const modules=[await import('../src/buffered-stdio-host.mjs')];
 for(const {BufferedStdioHost:Host} of modules) for(const abort of [false,true]){
  const entered=gate(), release=gate(), stdout=[], stderr=[];
  const out=new Host(async value=>{entered.open();await release.promise;stdout.push(value);},1,4,1,4);
  const err=new Host(async value=>{stderr.push(value);},1,4,1,4);
  try {
   const record=out.admit('😀');
   assert.equal((await record.admitted).ok,true);await entered.promise;
   const pending=out.admit('x');
   const closed=out.seal();
   assert.equal((await pending.admitted).code,'CLOSED');
   let settled=false;closed.then(()=>{settled=true;});
   const peer=err.admit('ok\n');
   assert.equal((await peer.delivered).ok,true);
   assert.equal((await err.seal()).ok,true);
   assert.deepEqual(stderr,['ok\n']);assert.equal(settled,false);
   assert.equal(out.accounting.acceptedBytes,4);
   if(abort){assert.equal(out.abort(),true);assert.equal((await closed).code,'ABORTED');assert.equal((await record.delivered).code,'ABORTED');}
   release.open();await (out.quiescence??out.physicallyDrained);
   assert.equal((await closed).ok,!abort);assert.equal((await record.delivered).ok,!abort);
   assert.deepEqual(stdout,['😀']);assert.equal(out.accounting.acceptedBytes,0);
   assert.equal(out.abort(),false);
  } finally {release.open();out.abort();err.abort();}
 }
});

test('three independent output hosts: stalled metadata cannot gate peers or falsify drain', {timeout:5000}, async()=>{
 for(const modulePath of ["../src/buffered-stdio-host.mjs"]){
  const {BufferedStdioHost:Host}=await import(modulePath);
  for(const abort of [false,true]){
   const entered=gate(),release=gate(),stdout=[],stderr=[],metadata=[];
   const out=new Host(async s=>stdout.push(s),2,16,2,16);
   const err=new Host(async s=>stderr.push(s),2,16,2,16);
   const meta=new Host(async s=>{entered.open();await release.promise;metadata.push(s);},1,4,2,8);
   try {
    const a=meta.admit('😀');assert.deepEqual(await a.admitted,{ok:true});await entered.promise;
    const dropped=meta.admit('X'),b=meta.admit('é');
    assert.equal(dropped.cancel(),true);assert.equal((await dropped.admitted).code,'CANCELLED');
    assert.equal(a.cancel(),false);
    assert.deepEqual(meta.accounting,{acceptedRecords:1,acceptedBytes:4,pendingRecords:1,pendingBytes:2});
    const peer=[out.admit('o1'),err.admit('e1'),out.admit('o2'),err.admit('e2')];
    for(const p of peer)assert.deepEqual(await p.delivered,{ok:true});
    assert.deepEqual(await out.seal(),{ok:true});assert.deepEqual(await err.seal(),{ok:true});
    assert.deepEqual(stdout,['o1','o2']);assert.deepEqual(stderr,['e1','e2']);assert.deepEqual(metadata,[]);
    if(abort){
     const closed=meta.seal();assert.equal((await b.admitted).code,'CLOSED');
     assert.equal(meta.abort(),true);assert.equal((await closed).code,'ABORTED');
     assert.equal((await a.delivered).code,'ABORTED');assert.equal(meta.accounting.acceptedBytes,4);
     release.open();await meta.quiescence;
     assert.equal((await meta.seal()).code,'ABORTED');assert.deepEqual(metadata,['😀']);
    }else{
     release.open();assert.deepEqual(await a.delivered,{ok:true});assert.deepEqual(await b.delivered,{ok:true});
     assert.deepEqual(await meta.seal(),{ok:true});await meta.quiescence;assert.deepEqual(metadata,['😀','é']);
    }
    assert.deepEqual(meta.accounting,{acceptedRecords:0,acceptedBytes:0,pendingRecords:0,pendingBytes:0});
    assert.deepEqual(stdout,['o1','o2']);assert.deepEqual(stderr,['e1','e2']);
   } finally {release.open();out.abort();err.abort();meta.abort();}
  }
 }
});
