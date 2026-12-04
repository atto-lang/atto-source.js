import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {encodeFrame} from './call-count-frame.mjs';
import {compileAttoScalarV1,compileScalarEntryCountsV1,compileScalarCallCountsV1} from '../src/program-v2.mjs';
const source=`fnc inc(int n): int { return n + 1; }
pub fnc twice(int n): int { return inc(inc(n)); }
pub fnc divide(int n, int d): int { return n / d; }`;
const exportName='@atto/profile-entry-counts-v1';
const load=(code,tag)=>import('data:text/javascript,'+encodeURIComponent(code)+'#'+tag);
const sha=x=>createHash('sha256').update(x).digest('hex');

test('compiler-emitted function entries include internal calls, not rejected arguments',async()=>{
 const off=compileAttoScalarV1(source),on=compileScalarEntryCountsV1(source);
 assert.equal(compileAttoScalarV1(source),off);
 assert.doesNotMatch(off,/_profileCounts|_profileLost|profile-entry-counts/);
 assert.doesNotMatch(on.code,/^\s*import\s/m);
 assert.deepEqual(compileScalarEntryCountsV1(source),on);
 const plain=await load(off,'off'),guest=await load(on.code,'on');
 assert.equal(plain[exportName],undefined);
 assert.ok(Object.isFrozen(on.sites));
 assert.equal(on.sites.length,3);
 const sites=Object.fromEntries(on.sites.map(x=>[x.name,x.site]));
 const snap=()=>Object.fromEntries(guest[exportName]().map(x=>[x.site,x]));
 assert.ok(Object.values(snap()).every(x=>x.count===0&&!x.saturated));
 for(let n=-100n;n<=100n;n++)assert.equal(guest.twice(n),plain.twice(n));
 assert.equal(snap()[sites.inc].count,402);
 assert.equal(snap()[sites.twice].count,201);
 assert.equal(guest.divide(42n,2n),plain.divide(42n,2n));
 const before=snap()[sites.divide].count;
 assert.throws(()=>guest.divide(42,2n),TypeError);
 assert.throws(()=>guest.divide(42n),TypeError);
 assert.equal(snap()[sites.divide].count,before);
 let a,b;
 try{plain.divide(42n,0n);}catch(e){a=e;}
 try{guest.divide(42n,0n);}catch(e){b=e;}
 assert.ok(a&&b);assert.equal(b.code,a.code);assert.equal(b.abiCode,a.abiCode);
 assert.equal(snap()[sites.divide].count,before+1);
 const frozen=guest[exportName]();
 assert.ok(Object.isFrozen(frozen)&&frozen.every(Object.isFrozen));
 assert.throws(()=>{frozen[0].count=99;},TypeError);
 assert.deepEqual(guest[exportName](),frozen);
 const separate=await load(on.code,'separate');
 assert.ok(separate[exportName]().every(x=>x.count===0));
 console.log(JSON.stringify({kind:'scalar_entry_counts_v1',source_sha256:sha(source),off_sha256:sha(off),on_sha256:sha(on.code),sites:on.sites,observations:frozen}));
});
test('instrumented lane refuses unsupported domains without fallback',()=>{
 assert.throws(()=>compileScalarEntryCountsV1('pub fnc main(): bool { return true; }'),/error:/);
 assert.throws(()=>compileScalarEntryCountsV1('pub fnc main(): int { return process.monotonic_ns(); }'),/error:/);
});

test('compiler-emitted call counts preserve checked result and exception semantics',async()=>{
 const src=`fnc divide(int n,int d): int { return n / d; }
 pub fnc outer(int n,int d): int { return divide(n,d) + 1; }`;
 const off=compileAttoScalarV1(src),entry=compileScalarEntryCountsV1(src),on=compileScalarCallCountsV1(src);
 const name='@atto/profile-call-counts-v1';
 const [plain,only,guest]=await Promise.all([load(off,'call-off'),load(entry.code,'entry-only'),load(on.code,'call-on')]);
 assert.equal(plain[name],undefined);assert.equal(only[name],undefined);
 const sites=Object.fromEntries(on.sites.map(x=>[x.name,x.site]));
 const snapshot=()=>Object.fromEntries(guest[name]().map(x=>[x.site,x]));
 for(const [n,d] of [[40n,1n],[42n,2n],[-7n,2n],[7n,0n],[-(1n<<63n),-1n],[(1n<<63n)-1n,1n]]){
  function outcome(g){try{return {value:g.outer(n,d)};}catch(e){return {code:e.code,abiCode:e.abiCode,message:e.message};}}
  assert.deepEqual(outcome(guest),outcome(plain));
  for(const row of Object.values(snapshot()))assert.equal(row.entered,row.normal+row.exceptional);
 }
 assert.deepEqual(snapshot()[sites.divide],{site:sites.divide,entered:6,normal:4,exceptional:2,saturated:false});
 assert.deepEqual(snapshot()[sites.outer],{site:sites.outer,entered:6,normal:3,exceptional:3,saturated:false});
 const before=guest[name]();assert.throws(()=>guest.outer(1,1n),TypeError);assert.deepEqual(guest[name](),before);
 assert.ok(Object.isFrozen(before)&&before.every(Object.isFrozen));
 // The actual emitted guest's immutable snapshot, not a hand-built row.
 const frame=encodeFrame(before,1n);
 const hex=Buffer.from(frame).toString('hex');
 assert.equal(hex,'4154544f434330310200000000000000010000000000000001000000060000000400000002000000000000000200000006000000030000000300000000000000');
 console.log(JSON.stringify({kind:'atto_call_counts_frame_pilot',source_sha256:sha(src),artifact_sha256:sha(on.code),frame_sha256:sha(frame),hex}));
 console.log(JSON.stringify({kind:'scalar_call_counts_v1',source_sha256:sha(src),off_sha256:sha(off),on_sha256:sha(on.code),sites:on.sites,observations:before}));
});

test('test-seeded emitted call counters cross saturation without wrapping or clearing',async()=>{
 const max=4294967295;
 const src='pub fnc divide(int n,int d): int { return n / d; }';
 const on=compileScalarCallCountsV1(src);
 assert.equal(on.sites.length,1);
 const seed=(entered,normal,exceptional)=>{
  assert.equal(entered,normal+exceptional,'seed must be quiescent and exact');
  let code=on.code;
  for(const [name,value] of [['_profileCounts',entered],['_profileNormal',normal],['_profileExceptional',exceptional]]){
   const anchor='const '+name+'=[0];';
   assert.equal(code.split(anchor).length,2,'exact emitted counter initializer required');
   code=code.replace(anchor,'const '+name+'=['+value+'];');
  }
  return code;
 };
 // Only initial counter state is modified for this test; never a production
 // reset/seed API. Executes the actual compiler-emitted increment paths.
 const plain=await load(compileAttoScalarV1(src),'sat-off');
 const snapshotName='@atto/profile-call-counts-v1';
 const check=(guest,entered,normal,exceptional,saturated)=>{
  assert.deepEqual(guest[snapshotName](),[{site:1,entered,normal,exceptional,saturated}]);
 };
 const success=await load(seed(max-1,max-1,0),'sat-normal');
 check(success,max-1,max-1,0,false);
 assert.equal(success.divide(42n,2n),plain.divide(42n,2n));
 check(success,max,max,0,false);
 assert.throws(()=>success.divide(42,2n),TypeError);
 check(success,max,max,0,false);
 assert.equal(success.divide(42n,2n),21n);
 check(success,max,max,0,true);
 assert.equal(success.divide(42n,2n),21n);
 check(success,max,max,0,true);
 const split=await load(seed(max-1,max-2,1),'sat-split');
 function observed(g){try{return {result:g.divide(42n,0n)};}
  catch(e){return {code:e.code,abiCode:e.abiCode,message:e.message};}}
 assert.deepEqual(observed(split),observed(plain));
 check(split,max,max-2,2,false);
 assert.deepEqual(observed(split),observed(plain));
 check(split,max,max-2,3,true);
 assert.equal(split.divide(42n,2n),21n);
 check(split,max,max-1,3,true);
 assert.ok(Object.isFrozen(split[snapshotName]()));
 const failure=await load(seed(max,0,max),'sat-exception');
 check(failure,max,0,max,false);
 assert.deepEqual(observed(failure),observed(plain));
 check(failure,max,0,max,true);
 assert.deepEqual(observed(failure),observed(plain));
 check(failure,max,0,max,true);
});

test('host snapshot frame rejects ambiguous or out-of-bounds rows',()=>{
 const good={site:1,entered:1,normal:1,exceptional:0,saturated:false};
 for(const bad of [{...good,site:2},{...good,normal:-1},{...good,entered:2},
   {...good,saturated:1},{...good,saturated:true},
   {site:1,entered:0xffffffff,normal:1,exceptional:0xfffffffe,saturated:true}])
  assert.throws(()=>encodeFrame([bad],1n),RangeError);
 for(const bad of [-1n,1n<<64n,1])assert.throws(()=>encodeFrame([good],bad),RangeError);
 assert.throws(()=>encodeFrame([],1n),RangeError);
 assert.throws(()=>encodeFrame(Array(513).fill(good),1n),RangeError);
});
