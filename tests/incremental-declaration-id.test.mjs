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
