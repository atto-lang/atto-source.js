import test from 'node:test';
import assert from 'node:assert/strict';
import {canonicalDeclarationId as encode} from '../src/incremental-declaration-id.mjs';
const base={packageInstance:'workspace:shop',scopeKind:'namespace',scope:'net.http',enclosing:[],kind:'function',name:'send',overload:[]};
test('identity fields reject every ASCII control at every component',()=>{
 let rejected=0;
 for(const code of [...Array(32).keys(),127]){
  const s='a'+String.fromCharCode(code)+'b';
  for(const patch of [{packageInstance:s},{scope:s},{name:s},{enclosing:[s]},{overload:[s]},{kind:s}]){
   assert.throws(()=>encode({...base,...patch}),TypeError);rejected++;
  }
 }
 assert.equal(rejected,198);
});
test('UTF-8 byte bounds and sequence limits are exact',()=>{
 for(const key of ['packageInstance','name']){
  assert.ok(encode({...base,[key]:'é'.repeat(256)}));
  assert.throws(()=>encode({...base,[key]:'é'.repeat(257)}),TypeError);
 }
 for(const key of ['enclosing','overload']){
  assert.ok(encode({...base,[key]:Array(128).fill('x')}));
  assert.throws(()=>encode({...base,[key]:Array(129).fill('x')}),TypeError);
  assert.ok(encode({...base,[key]:['é'.repeat(2048)]}));
  assert.throws(()=>encode({...base,[key]:['é'.repeat(2049)]}),TypeError);
 }
});
test('aggregate framing admits exactly 65536 bytes and rejects one more',()=>{
 const prefix=Array(15).fill('x'.repeat(4096));
 const provisional=encode({...base,overload:[...prefix,'x']});
 const n=65536-provisional.length+1;
 assert.ok(n>=1&&n<4096);
 assert.equal(encode({...base,overload:[...prefix,'x'.repeat(n)]}).length,65536);
 assert.throws(()=>encode({...base,overload:[...prefix,'x'.repeat(n+1)]}),TypeError);
});
