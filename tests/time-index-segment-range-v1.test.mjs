import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {compileProgramV2,compileToProgramIRV2,compileProgramIRV2} from '../src/program-v2.mjs';
const dir=new URL('./fixtures/time-index-segment-range-v1/',import.meta.url);
const parts=['kernels.atto','main-suffix.atto'].map(p=>readFileSync(new URL(p,dir)));
const pins=["bc335807a9f8101c10a7f1f283eac12c0dbfc52a","935dda4ea7ecc601a834d95d1e1ba45222416a28"];
test('compiled canonical 60-case segment range and independent differential',async()=>{
 for(let i=0;i<2;i++)assert.equal(createHash('sha1').update('blob '+parts[i].length+'\0').update(parts[i]).digest('hex'),pins[i]);
 const src=Buffer.concat(parts).toString('utf8'),code=compileProgramIRV2(compileToProgramIRV2(src));
 assert.equal(code,compileProgramV2(src));
 const m=await import('data:text/javascript;base64,'+Buffer.from(code).toString('base64'));assert.equal(m.main(),100n);

 const expect=(got,value)=>{assert.equal(got.kind,value===null?'None':'Some');assert.equal(got.value,value)};
 let ranges=0;
 for(let b=1n;b<=128n;b*=2n)for(let l=0n;l<=b;l++)for(let r=l;r<=b;r++){
   let left=[],right=[],w=b,lo=l,hi=r;
   while(w>0n&&lo<hi){
     const a=m.time_segment_range_left(w,lo,hi),z=m.time_segment_range_right(w,lo,hi);
     const nl=m.time_segment_range_next_lo(w,lo,hi),nh=m.time_segment_range_next_hi(w,lo,hi);
     for(const got of [a,z,nl,nh])assert.equal(got.kind,'Some');
     if(a.value)left.push([a.value,w]);if(z.value)right.unshift([z.value,w]);
     lo=nl.value;hi=nh.value;w/=2n;
   }
   let cursor=l;for(const [node,width] of [...left,...right]){const span=b/width;assert.equal((node-width)*span,cursor);cursor+=span;}
   assert.equal(cursor,r);ranges++;
 }
 assert.equal(ranges,11313);
 console.log('ATTO_SEGMENT_RANGE_GUEST_PASS cases=60 backend=js ranges='+ranges);
});
