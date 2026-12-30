import {canonicalDeclarationId as encode} from '../src/incremental-declaration-id.mjs';
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';
const seen=new Set();
const paths=[[],['a'],['a','bc'],['ab','c']];
const overloads=[[],['int'],['x','yz'],['xy','z']];
const hash=createHash('sha256');
for(const packageInstance of ['workspace:shop','p_'+'a'.repeat(64),'p_'+'b'.repeat(64)])
for(const [scopeKind,scope] of [['namespace','a'],['namespace','a.b'],['file','a.atto'],['file','a/b.atto']])
for(const enclosing of paths)
for(const kind of ['function','method','constructor','type','field','actor','constant'])
for(const name of ['f','ab','a:b','é','e\u0301'])
for(const overload of overloads){
 const b=Buffer.from(encode({packageInstance,scopeKind,scope,enclosing,kind,name,overload}));
 const hex=b.toString('hex');assert.ok(!seen.has(hex));seen.add(hex);
 const len=Buffer.alloc(4);len.writeUInt32BE(b.length);hash.update(len).update(b);
}
assert.equal(seen.size,6720);
const digest=hash.digest('hex');
assert.equal(digest,'1ef719c495e56107c7d0179c7b9cb530d566a7feca1d4ac1850cb227addf19ff');
console.log('vectors='+seen.size+' sha256='+digest);
