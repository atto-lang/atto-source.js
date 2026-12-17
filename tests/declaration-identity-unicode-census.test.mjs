import test from 'node:test';
import assert from 'node:assert/strict';
import {canonicalDeclarationId as encode} from '../src/incremental-declaration-id.mjs';
const base={packageInstance:'workspace:shop',scopeKind:'namespace',scope:'net.http',enclosing:[],kind:'function',name:'send',overload:[]};
function scalarBytes(cp){
 if(cp<=0x7f)return [cp];
 if(cp<=0x7ff)return [0xc0|(cp>>6),0x80|(cp&63)];
 if(cp<=0xffff)return [0xe0|(cp>>12),0x80|((cp>>6)&63),0x80|(cp&63)];
 return [0xf0|(cp>>18),0x80|((cp>>12)&63),0x80|((cp>>6)&63),0x80|(cp&63)];
}
test('every Unicode scalar agrees with independent UTF-8 name framing',()=>{
 const baseline=encode(base), prefix=baseline.length-12;
 let accepted=0, rejected=0;
 const widths=[0,0,0,0];
 for(let cp=0;cp<=0x10ffff;cp++){
   const name=String.fromCodePoint(cp);
   if(cp<=31||cp===127||(cp>=0xd800&&cp<=0xdfff)){
     assert.throws(()=>encode({...base,name}),TypeError); rejected++; continue;
   }
   const actual=encode({...base,name});
   const expected=scalarBytes(cp);
   assert.equal(actual.length,prefix+8+expected.length);
   const view=new DataView(actual.buffer,actual.byteOffset,actual.byteLength);
   assert.equal(view.getUint32(prefix),expected.length);
   for(let i=0;i<expected.length;i++)assert.equal(actual[prefix+4+i],expected[i]);
   assert.equal(view.getUint32(prefix+4+expected.length),0);
   for(let i=0;i<prefix;i++)assert.equal(actual[i],baseline[i]);
   widths[expected.length-1]++;accepted++;
 }
 assert.equal(accepted,1112031);assert.equal(rejected,2081);
 assert.deepEqual(widths,[95,1920,61440,1048576]);
 console.log(JSON.stringify({accepted,rejected,widths}));
});
