import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {transpile_to_worker,TranspileError} from '../src/transpile-worker.mjs';
const source=readFileSync(new URL('./fixtures/mobile-bounded-actor-counter.atto',import.meta.url),'utf8');
const message=n=>{const buffer=new ArrayBuffer(8);new DataView(buffer).setBigInt64(0,n,true);return {actor_id:1,wire_type:'i64',buffer};};
async function build(){
 const a=transpile_to_worker(source);
 assert.equal(a.guest_abi,'atto.js.browser.actor-subset.v1');
 const m=await import('data:text/javascript,'+encodeURIComponent(a.module_source));
 const actor=await m.create_tenant({tenant:'mobile',generation:1});
 assert.deepEqual(await actor.on_message(),{value:'42',stdout:'',actors:1});
 return actor;
}
test('bounded source actor: two independent instances, cap/reset and invalid commands',async()=>{
 const a=await build(),b=await build();const counts=[0n,0n],actors=[a,b];let cases=0;
 async function send(i,cmd){
  counts[i]=cmd===1n?0n:cmd===0n&&counts[i]<100n?counts[i]+1n:counts[i];
  assert.deepEqual(await actors[i].on_route(message(cmd)),{value:'delivered',stdout:String(counts[i])+'\n',actors:1});cases++;
 }
 for(let i=0;i<105;i++){await send(0,0n);await send(1,i%3===0?1n:0n);}
 for(const i of [0,1])for(const cmd of [-1n,2n,-(1n<<63n),(1n<<63n)-1n,1n,0n,0n])await send(i,cmd);
 assert.equal(cases,224);
 console.log('JS_BOUNDED_ACTOR_COUNTER_PASS '+cases);
});
test('bounded exact grammar rejects altered bounds, aliases, commands, effects',()=>{
 for(const bad of [
  source.replace('total = 0;','total = 1;'),
  source.replace('total < 100','total < 101'),
  source.replace('total + 1','total + 2'),
  source.replace('mail.value eq 1','mail.value eq 2'),
  source.replace('self.total = 0;','self.other = 0;'),
  source.replace('mail.value eq 0','other.value eq 0'),
  source.replace('return;','await foo(); return;'),
  source.replace('spawn Counter()','spawn Other()')
 ])assert.throws(()=>transpile_to_worker(bad),e=>e instanceof TranspileError);
 console.log('JS_BOUNDED_ACTOR_GRAMMAR_NEGATIVES_PASS 8');
});
