import test from 'node:test';
import assert from 'node:assert/strict';
// Independent finite byte grammar; not an implementation-refinement proof.
const words=['a','b','aa','ab','ba','bb'];
const seqs=[[],...words.map(a=>[a]),...words.flatMap(a=>words.map(b=>[a,b]))];
const count=n=>{const b=Buffer.alloc(4);b.writeUInt32BE(n);return b;};
const field=x=>Buffer.concat([count(Buffer.byteLength(x)),Buffer.from(x)]);
const seq=xs=>Buffer.concat([count(xs.length),...xs.map(field)]);
const encode=([p,t,s,e,k,n,o])=>Buffer.concat([field(p),Buffer.from(t),field(s),seq(e),field(k),field(n),seq(o)]);
function decode(b){
 let at=0;
 const take=n=>{assert.ok(at+n<=b.length);const part=b.subarray(at,at+n);at+=n;return part;};
 const size=()=>take(4).readUInt32BE();
 const f=()=>take(size()).toString('utf8');
 const s=()=>Array.from({length:size()},f);
 const result=[f(),take(1).toString('ascii'),f(),s(),f(),f(),s()];
 assert.equal(at,b.length);return result;
}
test('finite framing injectivity and independent decoding',()=>{
 const seen=new Set();
 for(const p of ['a','ab'])for(const t of ['N','F'])for(const s of ['a','ba'])
 for(const e of seqs)for(const k of ['f','m'])for(const n of words)for(const o of seqs){
  const x=[p,t,s,e,k,n,o],b=encode(x),key=b.toString('hex');
  assert.deepEqual(decode(b),x);assert.ok(!seen.has(key));seen.add(key);
 }
 assert.equal(seen.size,177504);
});
test('negative controls distinguish missing framing and tags',()=>{
 assert.equal('a'+'ba','ab'+'a');
 assert.notDeepEqual(Buffer.concat([field('a'),field('ba')]),Buffer.concat([field('ab'),field('a')]));
 assert.equal(['a','ba'].join(''),['ab','a'].join(''));
 assert.notDeepEqual(seq(['a','ba']),seq(['ab','a']));
 assert.notDeepEqual(Buffer.concat([seq([]),seq(['a'])]),Buffer.concat([seq(['a']),seq([])]));
 assert.notDeepEqual(encode(['a','N','a',[],'f','a',[]]),encode(['a','F','a',[],'f','a',[]]));
});
