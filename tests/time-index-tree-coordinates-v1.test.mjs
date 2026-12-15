import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {compileProgramV2,compileToProgramIRV2,compileProgramIRV2} from '../src/program-v2.mjs';
const dir=new URL('./fixtures/time-index-tree-coordinates-v1/',import.meta.url);
const parts=['kernels.atto','main-suffix.atto'].map(p=>readFileSync(new URL(p,dir)));
const pins=["9e6221b8b4aa15b53881f65fa440d46d5bfe7ac5","eef7a99e12880b5b882ec51e1fbdbd41928cf859"];
test('compiled canonical 50-case tree coordinates and independent differential',async()=>{
 for(let i=0;i<2;i++)assert.equal(createHash('sha1').update('blob '+parts[i].length+'\0').update(parts[i]).digest('hex'),pins[i]);
 const src=Buffer.concat(parts).toString('utf8'),code=compileProgramIRV2(compileToProgramIRV2(src));
 assert.equal(code,compileProgramV2(src));
 const m=await import('data:text/javascript;base64,'+Buffer.from(code).toString('base64'));assert.equal(m.main(),100n);
 const expect=(got,value)=>{assert.equal(got.kind,value===null?'None':'Some');assert.equal(got.value,value)};
 let count=0;
 for(let len=1n;len<=96n;len++)for(let i=1n;i<=len;i++){
   let p=1n;while(i%(2n*p)===0n)p*=2n;
   expect(m.time_fenwick_prefix_next(len,i),i-p);
   expect(m.time_fenwick_update_next(len,i),i+p<=len?i+p:0n);count+=2;
 }
 for(let len=0n;len<=128n;len++){
   let p=1n;while(p<len)p*=2n;
   expect(m.time_segment_leaf_base(len),p);count++;
   for(let i=0n;i<len;i++){expect(m.time_segment_leaf_position(p,len,i),p+i);count++;}
 }
 for(let p=1n;p<=128n;p*=2n)for(let i=1n;i<2n*p;i++){
   expect(m.time_segment_parent(p,i),i/2n);
   expect(m.time_segment_child(p,i,false),i<p?2n*i:null);
   expect(m.time_segment_child(p,i,true),i<p?2n*i+1n:null);count+=3;
 }
 console.log('ATTO_TREE_COORDINATE_GUEST_PASS cases=50 backend=js differential='+count);
});
