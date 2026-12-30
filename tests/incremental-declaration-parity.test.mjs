import test from 'node:test';
import assert from 'node:assert/strict';
import {canonicalDeclarationId as encode} from '../src/incremental-declaration-id.mjs';

// Same Cartesian dimensions as Rust's exhaustive_canonical_roundtrip.
test('shared 6720 declaration identities independently decode without collision',()=>{
 const seen=new Set();
 const paths=[[],['a'],['a','bc'],['ab','c']];
 const overloads=[[],['int'],['x','yz'],['xy','z']];
 const decoder=new TextDecoder('utf-8',{fatal:true});
 for(const packageInstance of ['workspace:shop','p_'+'a'.repeat(64),'p_'+'b'.repeat(64)])
 for(const [scopeKind,scope] of [['namespace','a'],['namespace','a.b'],['file','a.atto'],['file','a/b.atto']])
 for(const enclosing of paths)
 for(const kind of ['function','method','constructor','type','field','actor','constant'])
 for(const name of ['f','ab','a:b','é','e\u0301'])
 for(const overload of overloads){
   const id={packageInstance,scopeKind,scope,enclosing,kind,name,overload};
   const b=Buffer.from(encode(id));let pos=0;
   const take=n=>{assert.ok(n>=0&&pos+n<=b.length);const out=b.subarray(pos,pos+n);pos+=n;return out;};
   const count=()=>take(4).readUInt32BE();
   const field=()=>decoder.decode(take(count()));
   const seq=()=>Array.from({length:count()},field);
   assert.equal(decoder.decode(take(28)),'atto.incremental.decl-id.v1\0');
   assert.equal(field(),packageInstance);
   assert.equal(take(1)[0],scopeKind==='namespace'?78:70);
   assert.equal(field(),scope);assert.deepEqual(seq(),enclosing);
   assert.equal(field(),kind);assert.equal(field(),name);assert.deepEqual(seq(),overload);
   assert.equal(pos,b.length);
   const key=b.toString('hex');assert.ok(!seen.has(key));seen.add(key);
 }
 assert.equal(seen.size,6720);
});
