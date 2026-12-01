import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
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
 console.log(JSON.stringify({kind:'scalar_call_counts_v1',source_sha256:sha(src),off_sha256:sha(off),on_sha256:sha(on.code),sites:on.sites,observations:before}));
});
