import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {compileProgramV2,compileToProgramIRV2,compileProgramIRV2} from '../src/program-v2.mjs';
const dir=new URL('./fixtures/time-index-fenwick-update-v1/',import.meta.url);
const parts=['kernels.atto','main-suffix.atto'].map(p=>readFileSync(new URL(p,dir)));
const pins=["7e1450c5451f07f3c47e83399afdf77178a89153","670c811a5e946647308bb81ec4d312e2700c7982"];
test('compiled canonical 60-case Fenwick checked replacement',async()=>{
 for(let i=0;i<2;i++)assert.equal(createHash('sha1').update('blob '+parts[i].length+'\0').update(parts[i]).digest('hex'),pins[i]);
 const src=Buffer.concat(parts).toString('utf8'),code=compileProgramIRV2(compileToProgramIRV2(src));
 assert.equal(code,compileProgramV2(src));
 const m=await import('data:text/javascript;base64,'+Buffer.from(code).toString('base64'));assert.equal(m.main(),100n);


 const min=-(1n<<63n),max=(1n<<63n)-1n;
 const expect=(got,value)=>{assert.equal(got.kind,value===null?'None':'Some');assert.equal(got.value,value)};
 let count=0;
 for(const values of [Array.from({length:32},(_,i)=>BigInt(i-16)),[min,min+1n,min+2n,-2n,-1n,0n,1n,2n,max-2n,max-1n,max]]){
   for(const c of values)for(const o of values)for(const n of values){
     const exact=c-o+n;
     expect(m.time_fenwick_replace_cell(c,o,n),exact<min||exact>max?null:exact);count++;
   }
 }
 assert.equal(count,34099);
 console.log('ATTO_FENWICK_UPDATE_GUEST_PASS cases=60 backend=js differential='+count);
});
