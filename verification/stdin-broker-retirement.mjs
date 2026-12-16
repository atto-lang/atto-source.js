import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {pathToFileURL} from 'node:url';
const enc=new TextEncoder();
const deferred=()=>{let resolve;const promise=new Promise(r=>resolve=r);return {promise,resolve};};
const turn=()=>new Promise(r=>setImmediate(r));
async function verify(Broker){
  // Cancellation preserves partial input and the successor consumes the same
  // record without reopening the source or racing an extra iterator.next().
  const started=deferred(),release=deferred();let calls=0,returns=0;
  const source={ [Symbol.asyncIterator](){return this;},async next(){
    calls++;if(calls===1){started.resolve();await release.promise;return {done:false,value:enc.encode('a\nb\n')};}
    return {done:true};},async return(){returns++;return {done:true};} };
  const b=new Broker(source,8,8);const a=b.claim('read').token;const first=b.read(a);
  await started.promise;assert(b.cancel(a));assert.deepEqual(await first,{ok:false,code:'CANCELLED'});
  const s=b.claim('stream').token;const pending=b.read(s);release.resolve();
  assert.deepEqual(await pending,{ok:true,value:'a'});assert.deepEqual(await b.read(s),{ok:true,value:'b'});
  assert.equal(calls,1);assert.deepEqual(await b.read(s),{ok:true,value:null});
  assert.deepEqual(await b.revoke(),{ok:true});assert.equal(returns,1);
  // Revocation must not call iterator.return until the in-flight next settles,
  // and quiescence must wait until return itself has completed.
  const entered=deferred(),complete=deferred(),closing=deferred(),closed=deferred();
  let active=false,reads=0,retireCalls=0,retired=false;
  const blocked={ [Symbol.asyncIterator](){return this;},async next(){
    active=true;reads++;entered.resolve();await complete.promise;active=false;
    return {done:false,value:enc.encode('private\n')};},async return(){
    assert(!active);retireCalls++;closing.resolve();await closed.promise;return {done:true};} };
  const c=new Broker(blocked,16,16);const t=c.claim('read').token;const waiting=c.read(t);
  await entered.promise;const retirement=c.revoke();assert.equal(c.revoke(),retirement);
  retirement.then(()=>{retired=true;});assert.deepEqual(await waiting,{ok:false,code:'REVOKED'});
  await turn();assert.equal(retireCalls,0);assert.equal(retired,false);
  complete.resolve();await closing.promise;await turn();assert.equal(retired,false);assert.equal(reads,1);
  closed.resolve();assert.deepEqual(await retirement,{ok:true});assert.equal(retireCalls,1);
  assert.equal(c.accounting.physical,0);assert.deepEqual(c.claim('read'),{ok:false,code:'REVOKED'});
  // Before provider invocation: never start next, but retire the source once.
  let never=0,ended=0;const idle={ [Symbol.asyncIterator](){return this;},async next(){never++;return {done:true};},async return(){ended++;return {done:true};} };
  const d=new Broker(idle);const q=d.read(d.claim('read').token);const done=d.revoke();
  assert.deepEqual(await q,{ok:false,code:'REVOKED'});assert.deepEqual(await done,{ok:true});assert.equal(never,0);assert.equal(ended,1);
  // A failed source-close is reported, not fabricated as successful retirement.
  const failure=new Broker({ [Symbol.asyncIterator](){return this;},async next(){return {done:true};},async return(){throw Error('close');} });
  assert.deepEqual(await failure.revoke(),{ok:false,code:'SOURCE_CLOSE_FAILURE'});
  const incomplete=new Broker({ [Symbol.asyncIterator](){return this;},async next(){return {done:true};},async return(){return {done:false,value:0};} });
  assert.deepEqual(await incomplete.revoke(),{ok:false,code:'SOURCE_CLOSE_FAILURE'});
  // Missing return is permitted; present noncallable return and primitive
  // completion receipts must never be mistaken for physical retirement.
  for(const malformed of [false,42,{},'not callable']){
    const broken=new Broker({[Symbol.asyncIterator](){return this;},async next(){return {done:true};},return:malformed});
    assert.deepEqual(await broken.revoke(),{ok:false,code:'SOURCE_CLOSE_FAILURE'});
  }
  for(const absent of [undefined,null]){
    const valid=new Broker({[Symbol.asyncIterator](){return this;},async next(){return {done:true};},return:absent});
    assert.deepEqual(await valid.revoke(),{ok:true});
  }
  const getterError=new Broker({[Symbol.asyncIterator](){return this;},async next(){return {done:true};},get return(){throw Error('getter');}});
  assert.deepEqual(await getterError.revoke(),{ok:false,code:'SOURCE_CLOSE_FAILURE'});
  // Actual OS pipe through the composed host broker.
  const child=spawn(process.execPath,['-e','process.stdout.write(Buffer.from([240,159,152,128,13,10,10,120,13]))'],{stdio:['ignore','pipe','inherit']});
  const exit=once(child,'close');const pipe=new Broker(child.stdout,8,64);const p=pipe.claim('stream').token;
  for(const value of ['😀','','x\r',null])assert.deepEqual(await pipe.read(p),{ok:true,value});
  assert.deepEqual(await exit,[0,null]);assert.deepEqual(await pipe.revoke(),{ok:true});
  console.log('PASS cancellation, bounded tail replay, in-flight retirement, close failure, and actual broker OS pipe');
}
for(const path of process.argv.slice(2))await verify((await import(pathToFileURL(path))).StdinDescriptorBroker);
