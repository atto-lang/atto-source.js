import assert from 'node:assert/strict';
import {canonicalDeclarationId as encode} from '../src/incremental-declaration-id.mjs';
const base={packageInstance:'workspace:shop',scopeKind:'namespace',scope:'net.http',enclosing:[],kind:'function',name:'send',overload:['int']};
// Independent field encoder using Buffer rather than TextEncoder/DataView.
const count=n=>{let b=Buffer.alloc(4);b.writeUInt32BE(n);return b;};
const field=x=>{const b=Buffer.from(x,'utf8');return Buffer.concat([count(b.length),b]);};
const seq=x=>Buffer.concat([count(x.length),...x.map(field)]);
const oracle=d=>Buffer.concat([Buffer.from('atto.incremental.decl-id.v1\0'),field(d.packageInstance),Buffer.from(d.scopeKind==='namespace'?'N':'F'),field(d.scope),seq(d.enclosing),field(d.kind),field(d.name),seq(d.overload)]);
let n=0;const seen=new Set();
for(const packageInstance of ['workspace:shop','p_'+'a'.repeat(64),'p_'+'b'.repeat(64),'x','xy'])
for(const [scopeKind,scope] of [['namespace','a'],['namespace','a.b'],['file','a.atto'],['file','a/b.atto'],['namespace','a_atto'],['file','é.atto']])
for(const enclosing of [[],['a'],['a','bc'],['ab','c'],['a','b','c'],['a:b']])
for(const kind of ['function','method','constructor','type','field','actor','constant'])
for(const name of ['f','ab','a:b','é','e\u0301','😀','abé','aβ'])
for(const overload of [[],['int'],['x','yz'],['xy','z'],['x','y','z'],['a:b'],['😀']]){
 const id={packageInstance,scopeKind,scope,enclosing,kind,name,overload};const b=Buffer.from(encode(id));assert.deepEqual(b,oracle(id));const hex=b.toString('hex');assert.ok(!seen.has(hex));seen.add(hex);n++;
}
console.log(`independent encoder comparisons=${n}; distinct=${seen.size}`);
// exact total envelope limits; distribute bytes over multiple <=4096-byte fields.
let bounds=0;for(const target of [65534,65535,65536,65537,65538]){
 let d={...base,overload:[]};let rest=target-oracle(d).length;
 while(rest>4100){d.overload.push('x'.repeat(4096));rest-=4100;}
 assert.ok(rest>4);d.overload.push('y'.repeat(rest-4));assert.equal(oracle(d).length,target);
 if(target<=65536)assert.deepEqual(Buffer.from(encode(d)),oracle(d));else assert.throws(()=>encode(d),/exceeds bound/);bounds++;
}
for(const [name,len] of [['packageInstance',512],['name',512]])for(const char of ['a','é','😀']){
 const width=Buffer.byteLength(char),valid=char.repeat(len/width);assert.doesNotThrow(()=>encode({...base,[name]:valid}));assert.throws(()=>encode({...base,[name]:valid+char}));bounds+=2;
}
for(const count of [0,1,127,128,129]){let d={...base,overload:Array(count).fill('x')};if(count<=128)assert.deepEqual(Buffer.from(encode(d)),oracle(d));else assert.throws(()=>encode(d));bounds++;}
console.log(`envelope/field/sequence boundary checks=${bounds}`);
// Negative mutation controls for ambiguous unframed representations.
const a={...base,enclosing:['a','bc']},b={...base,enclosing:['ab','c']};assert.equal(a.enclosing.join(''),b.enclosing.join(''));assert.notDeepEqual(encode(a),encode(b));
const c={...base,overload:['x','yz']},d={...base,overload:['xy','z']};assert.equal(c.overload.join(''),d.overload.join(''));assert.notDeepEqual(encode(c),encode(d));
console.log('unframed collision controls=2/2');
