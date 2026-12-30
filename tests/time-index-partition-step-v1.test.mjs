import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {compileProgramV2,compileToProgramIRV2,compileProgramIRV2} from '../src/program-v2.mjs';
const raw=readFileSync(new URL('./fixtures/time-index-partition-v1.atto',import.meta.url));
const MIN=-(1n<<63n),MAX=(1n<<63n)-1n;
const ticks=[MIN,-1n,0n,1n,MAX],coords=[MIN,-1n,0n,1n,2n,3n,MAX-1n,MAX];
const opt=(got,want)=>{assert.equal(got.kind,want===null?'None':'Some');assert.equal(got.value,want);};
test('actual emitted search step kernels, host drives full traversal',async()=>{
 assert.equal(createHash('sha1').update('blob '+raw.length+'\0').update(raw).digest('hex'),'415451eaf15409a43d06e7150385ae6737ce6477');
 const src=raw.toString('utf8'),code=compileProgramIRV2(compileToProgramIRV2(src));assert.equal(code,compileProgramV2(src));
 const m=await import('data:text/javascript;base64,'+Buffer.from(code).toString('base64'));
 let transitions=0,searches=0,invalid=0;
 for(const n of coords)for(const lo of coords)for(const hi of coords)for(const right of [false,true]){
  const valid=n>=0n&&lo>=0n&&lo<hi&&hi<=n,mid=valid?lo+(hi-lo)/2n:0n;
  opt(m.time_partition_next_lo(n,lo,hi,right),valid?(right?mid+1n:lo):null);
  opt(m.time_partition_next_hi(n,lo,hi,right),valid?(right?hi:mid):null);
  if(!valid)invalid++;
  transitions++;
 }
 function search(a,q,upper){
  let lo=0n,hi=BigInt(a.length),steps=0;
  while(lo<hi){
   const mid=lo+(hi-lo)/2n,sample=a[Number(mid)];
   const right=m.time_partition_advance_right(sample,q,upper);
   assert.equal(right,upper?sample<=q:sample<q);
   const nl=m.time_partition_next_lo(BigInt(a.length),lo,hi,right),nh=m.time_partition_next_hi(BigInt(a.length),lo,hi,right);
   assert.equal(nl.kind,'Some');assert.equal(nh.kind,'Some');
   assert.ok(nl.value>=lo&&nh.value<=hi&&nl.value<=nh.value);
   assert.ok(nh.value-nl.value<hi-lo);
   lo=nl.value;hi=nh.value;steps++;assert.ok(steps<=4);transitions++;
  }
  const expected=a.filter(x=>upper?x<=q:x<q).length;
  assert.equal(lo,BigInt(expected));searches++;
 }
 function visit(a,start){
  for(const q of ticks)for(const upper of [false,true])search(a,q,upper);
  if(a.length===7)return;
  for(let i=start;i<ticks.length;i++)visit([...a,ticks[i]],i);
 }
 visit([],0);
 assert.equal(searches,7920);
 assert.ok(invalid>0);
 console.log('TEMPORAL_PARTITION_GUEST '+JSON.stringify({searches,transitions,invalid}));
});
