import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import test from 'node:test';
import assert from 'node:assert/strict';
import {transpile_to_worker,TranspileError} from '../src/transpile-worker.mjs';
const program=readFileSync(new URL('./fixtures/nominal-enum-local-v1.atto',import.meta.url),'utf8');
assert.equal(createHash('sha1').update('blob '+Buffer.byteLength(program)+'\0').update(program).digest('hex'),'f491f51d4d10f2092437f70ffababcbdc0b399aa');
const frame=(tag,n)=>{
 const buf=new ArrayBuffer(n===undefined?1:9),view=new DataView(buf);
 view.setUint8(0,tag);if(n!==undefined)view.setBigInt64(1,n,true);return buf;
};
async function guest(source=program){
 const artifact=transpile_to_worker(source);
 assert.equal(artifact.guest_abi,'atto.js.browser.nominal-enum-local.v1');
 const m=await import('data:text/javascript;charset=utf-8,'+encodeURIComponent(artifact.module_source));
 const actor=await m.create_tenant({tenant:'local',generation:1});
 const route=(buffer,wire_type=artifact.wire_type,actor_id=1)=>actor.on_route({actor_id,wire_type,buffer});
 return {actor,route,artifact};
}
test('actual generated nominal receiver executes both variants and i64 extremes',async()=>{
 const {actor,route}=await guest();
 await assert.rejects(route(frame(1)),/E_GUEST_NOT_READY/);
 assert.deepEqual(await actor.on_message(),{value:'0',stdout:'',actors:1});
 assert.equal((await route(frame(1))).stdout,'-7\n');
 for(const n of [-(1n<<63n),-1n,0n,41n,(1n<<63n)-1n])assert.equal((await route(frame(2,n))).stdout,String(n)+'\n');
 await assert.rejects(actor.on_message(),/E_MAIN_ALREADY_CALLED/);
 const renamed=await guest(program.replaceAll('Work','Job').replace('Ready = 1','Ready = 9').replace('Run: int = 2','Run: int = 17').replace('println(-7)','println(63)'));
 await renamed.actor.on_message();assert.equal((await renamed.route(frame(9))).stdout,'63\n');
 assert.equal((await renamed.route(frame(17,42n))).stdout,'42\n');
});
test('all tag/length domains reject wrong routes without affecting later valid messages',async()=>{
 const {actor,route,artifact}=await guest();await actor.on_message();
 for(let tag=0;tag<256;tag++)for(let len=0;len<=10;len++){
   const b=new ArrayBuffer(len);if(len)new DataView(b).setUint8(0,tag);
   if((tag===1&&len===1)||(tag===2&&len===9))await route(b);
   else await assert.rejects(route(b),/E_ROUTE_WIRE/);
 }
 for(const type of ['control','i64',artifact.wire_type.replace('Work','Other')])await assert.rejects(route(frame(1),type),/E_ROUTE_WIRE/);
 await assert.rejects(route(frame(1),artifact.wire_type,2),/E_ACTOR_REF/);
 assert.equal((await route(frame(2,42n))).stdout,'42\n');
});
test('unproved declarations, foreign patterns, missing and duplicate arms never emit artifacts',()=>{
 const variants=[
   program.replace('Run: int = 2','Run: int = 1'),
   program.replace('Run: int = 2','Run: string = 2'),
   program.replace('receives Work','receives Other'),
   program.replace('ActorMail<Work>','ActorMail<Other>'),
   program.replace('on Work.Run(number)','on Other.Run(number)'),
   program.replace('on Work.Run(number) -> { stdio.println(number); }',''),
   program.replace('on Work.Run(number) -> { stdio.println(number); }','on Work.Ready -> { stdio.println(1); }'),
   program.replace('println(number)','println(mail)'),
   program.replace('sends never','sends int'),
   program+' pub fnc extra(): int { return 1; }'
 ];
 for(const src of variants)assert.throws(()=>transpile_to_worker(src),e=>e instanceof TranspileError,src);
});

test('core nominal names cannot be rebound in the bounded profile',()=>{
 for(const name of ['ActorRef','String','Object','Error','Future','Task','Channel','Array'])
   assert.throws(()=>transpile_to_worker(program.replaceAll('Work',name)),e=>e instanceof TranspileError);
});
