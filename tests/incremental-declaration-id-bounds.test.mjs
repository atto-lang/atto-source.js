import test from 'node:test';
import assert from 'node:assert/strict';
import {canonicalDeclarationId as encode} from '../src/incremental-declaration-id.mjs';
const base={packageInstance:'workspace:shop',scopeKind:'namespace',scope:'net.http',enclosing:[],kind:'function',name:'send',overload:[]};
const exact=(patch,n)=>assert.equal(encode({...base,...patch}).length,n);
const denied=patch=>assert.throws(()=>encode({...base,...patch}),TypeError);

test('UTF-8 byte bounds are independent of UTF-16 length',()=>{
 for(const field of ['packageInstance','name']){
   assert.doesNotThrow(()=>encode({...base,[field]:'é'.repeat(256)}));
   denied({[field]:'é'.repeat(256)+'a'});
   assert.doesNotThrow(()=>encode({...base,[field]:'😀'.repeat(128)}));
   denied({[field]:'😀'.repeat(128)+'a'});
 }
 for(const field of ['enclosing','overload']){
   assert.doesNotThrow(()=>encode({...base,[field]:['é'.repeat(2048)]}));
   denied({[field]:['é'.repeat(2048)+'a']});
   assert.doesNotThrow(()=>encode({...base,[field]:['😀'.repeat(1024)]}));
   denied({[field]:['😀'.repeat(1024)+'a']});
 }
});
test('aggregate framing counts every byte at the exact inclusive limit',()=>{
 const empty=encode(base).length;
 for(const distribution of ['enclosing','overload','split']){
   for(const delta of [-1,0,1]){
     const total=65536+delta;
     const rest=total-empty-16*4-15*4096;
     assert.ok(rest>0&&rest<=4096);
     const seq=[...Array(15).fill('x'.repeat(4096)),'x'.repeat(rest)];
     const patch=distribution==='split'?{enclosing:seq.slice(0,8),overload:seq.slice(8)}:{[distribution]:seq};
     if(delta<=0)exact(patch,total);else denied(patch);
   }
 }
});
test('sequence counts 127,128 and 129 apply independently',()=>{
 for(const field of ['enclosing','overload']){
   for(const count of [127,128])exact({[field]:Array(count).fill('x')},encode(base).length+count*5);
   denied({[field]:Array(129).fill('x')});
 }
});
