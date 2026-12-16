import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {canonicalDeclarationId as encode} from '../src/incremental-declaration-id.mjs';
const base={packageInstance:'workspace:shop',scopeKind:'namespace',scope:'net.http',enclosing:[],kind:'function',name:'send',overload:['int']};
const bytes=x=>Buffer.from(encode(x)).toString('hex');
const digest=x=>createHash('sha256').update(encode(x)).digest('hex');
test('shared Python and Java byte golden',()=>{
 assert.equal(bytes(base),'6174746f2e696e6372656d656e74616c2e6465636c2d69642e763100'+
   '0000000e776f726b73706163653a73686f704e000000086e65742e68747470'+
   '000000000000000866756e6374696f6e0000000473656e640000000100000003696e74');
});
test('pinned instances, overloads, enclosing boundaries and file fallback remain distinct',()=>{
 const variants=[base,{...base,packageInstance:'p_'+'a'.repeat(64)},
   {...base,packageInstance:'p_'+'b'.repeat(64)},{...base,scopeKind:'file',scope:'net/http.atto'},
   {...base,overload:['string']},{...base,kind:'method',enclosing:['a','bc']},
   {...base,kind:'method',enclosing:['ab','c']}];
 assert.equal(new Set(variants.map(digest)).size,variants.length);
 assert.notEqual(bytes({...base,name:'é'}),bytes({...base,name:'e\u0301'}));
});
test('strict bounds and invalid scope fail closed',()=>{
 for(const patch of [{scopeKind:'file',scope:'../x.atto'},{scope:'a..b'},{name:'\ud800'},
   {name:'x\0y'},{overload:Array(129).fill('int')},{overload:Array(128).fill('x'.repeat(4096))},
   {scopeKind:'file',scope:'x\\a.atto'}])assert.throws(()=>encode({...base,...patch}));
});

test('namespace grammar consumes the whole string and rejects Unicode line separators',()=>{
 for(const suffix of ['\u2028','\u2029','\n','\r'])assert.throws(()=>encode({...base,scope:'net.http'+suffix}));
});
test('sequence count frames own indexed elements, not iterator or accessor behavior',()=>{
 const custom=['int'];custom[Symbol.iterator]=function*(){yield 'string';yield 'int';};
 assert.equal(bytes({...base,overload:custom}),bytes(base));
 const empty=[];empty[Symbol.iterator]=function*(){yield 'int';};
 assert.equal(bytes({...base,overload:empty}),bytes({...base,overload:[]}));
 const sparse=Array(1);assert.throws(()=>encode({...base,overload:sparse}));
 const accessor=['int'];Object.defineProperty(accessor,'0',{get(){throw Error('must not call getter');}});
 assert.throws(()=>encode({...base,overload:accessor}),/invalid identity sequence element/);
});
test('independent decoder covers the Rust 6720 identity matrix',()=>{
 const seen=new Set();
 for(const packageInstance of ['workspace:shop','p_'+'a'.repeat(64),'p_'+'b'.repeat(64)])
 for(const [scopeKind,scope] of [['namespace','a'],['namespace','a.b'],['file','a.atto'],['file','a/b.atto']])
 for(const enclosing of [[],['a'],['a','bc'],['ab','c']])
 for(const kind of ['function','method','constructor','type','field','actor','constant'])
 for(const name of ['f','ab','a:b','é','e\u0301'])
 for(const overload of [[],['int'],['x','yz'],['xy','z']]){
   const id={packageInstance,scopeKind,scope,enclosing,kind,name,overload};
   const data=Buffer.from(encode(id));let offset=0;
   const take=n=>{assert.ok(offset+n<=data.length);const result=data.subarray(offset,offset+n);offset+=n;return result;};
   const count=()=>take(4).readUInt32BE();
   const field=()=>new TextDecoder('utf-8',{fatal:true}).decode(take(count()));
   const sequence=()=>Array.from({length:count()},field);
   assert.equal(take(Buffer.byteLength('atto.incremental.decl-id.v1\0')).toString('utf8'),'atto.incremental.decl-id.v1\0');
   assert.deepEqual({packageInstance:field(),scopeKind:take(1)[0]===78?'namespace':'file',scope:field(),enclosing:sequence(),kind:field(),name:field(),overload:sequence()},id);
   assert.equal(offset,data.length);
   const hex=data.toString('hex');assert.ok(!seen.has(hex));seen.add(hex);
 }
 assert.equal(seen.size,6720);
});
