// Exact shared core source bytes. Actual program-v2 compiler + generated ESM.
// NOT a claim of general relational module resolution, Table<T>, or native AOT.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {compileProgramV2,compileToProgramIRV2,compileProgramIRV2} from '../src/program-v2.mjs';

const pins={
  "query_bounds": "63d1c659e49967777fc6ff0240699d4c6fabf578",
  "query_truth": "f9259c61f9197140144c6b56bd97613ff06ae1af",
  "query_range": "fc7ba6d56993570295563d22d3ba428ed8447146",
  "query_key": "9598b3416812fba835632dc1bc9f01e4437d48c1",
  "query_index": "b56cb7b9ec0e2119945c73fcecbcff352635cc52"
};
const sourceHead='de8daed8d714fd54081a16e9bd8748d59bd47264';
const sources=Object.fromEntries(Object.entries(pins).map(([name,sha])=>{
 const bytes=readFileSync(new URL('./fixtures/shared-relational-v1/'+name+'.atto',import.meta.url));
 const actual=createHash('sha1').update('blob '+bytes.length+'\0').update(bytes).digest('hex');
 assert.equal(actual,sha,'shared fixture drift '+sourceHead+' '+name);
 return [name,new TextDecoder('utf-8',{fatal:true}).decode(bytes)];
}));
async function compileExact(name){
 const source=sources[name], code=compileProgramV2(source);
 assert.equal(code,compileProgramV2(source));
 const ir=compileToProgramIRV2(source);
 assert.equal(code,compileProgramIRV2(JSON.parse(JSON.stringify(ir))));
 assert.doesNotMatch(code,/\b(?:eval|require|fetch|globalThis|process|Worker)\s*[.(]/);
 return import('data:text/javascript;base64,'+Buffer.from(code).toString('base64'));
}
const min=-(1n<<63n),max=(1n<<63n)-1n;
const values=[min,min+1n,-2n,-1n,0n,1n,2n,max-1n,max];
test('exact shared query bounds compile and execute signed i64 and bool',async()=>{
 const q=await compileExact('query_bounds');
 for(const n of values)for(const i of values){
  assert.equal(q.query_row_valid(n,i),n>=0n&&i>=0n&&i<n);
  for(const s of values)assert.equal(q.query_count_can_advance(s,i,n),s>=0n&&s<=i&&i<n);
 }
 for(const a of values)assert.equal(q.query_flag_valid(a),a===0n||a===1n);
 assert.equal(q.query_flag(true),1n);assert.equal(q.query_flag(false),0n);
 assert.throws(()=>q.query_row_valid(true,0n));
 assert.throws(()=>q.query_row_valid(max+1n,0n));
 assert.throws(()=>q.query_flag(1n));
});
test('exact shared truth algebra compiles and rejects noncanonical values',async()=>{
 const q=await compileExact('query_truth');
 const flags=[min,-1n,0n,1n,2n,3n,max],valid=x=>x>=0n&&x<=2n;
 const and=[[0n,0n,0n],[0n,1n,2n],[0n,2n,2n]],or=[[0n,1n,2n],[1n,1n,1n],[2n,1n,2n]];
 for(const a of flags){
  assert.equal(q.query_truth_valid(a),valid(a));
  assert.equal(q.query_truth_not(a),valid(a)?[1n,0n,2n][Number(a)]:-1n);
  assert.equal(q.query_truth_keep(a),valid(a)?a===1n?1n:0n:-1n);
  for(const b of flags){const ok=valid(a)&&valid(b);
   assert.equal(q.query_truth_and(a,b),ok?and[Number(a)][Number(b)]:-1n);
   assert.equal(q.query_truth_or(a,b),ok?or[Number(a)][Number(b)]:-1n);
  }
 }
});
test('exact shared range algebra compiles and preserves all signed boundary combinations',async()=>{
 const q=await compileExact('query_range');
 for(const a of values)for(const b of values){
  assert.equal(q.query_range_lower(a,b),a>b?a:b);
  assert.equal(q.query_range_upper(a,b),a<b?a:b);
  for(const x of values)assert.equal(q.query_range_contains(a,b,x),a<=x&&x<=b);
  for(const c of values)for(const d of values){
   assert.equal(q.query_range_intersects(a,b,c,d),a<=b&&c<=d&&a<=d&&c<=b);
   for(const x of values)assert.equal(q.query_range_matches_both(a,b,c,d,x),a<=x&&x<=b&&c<=x&&x<=d);
  }
 }
});
test('compiler rejects bad typed calls and arrowless function declaration',()=>{
 for(const bad of [
  sources.query_bounds+'\npub fnc bad() -> bool {return query_row_valid(true,0);}',
  sources.query_truth+'\npub fnc bad() -> int {return query_truth_and(0);}',
  'pub fnc bad() int {return 0;}'
 ])assert.throws(()=>compileProgramV2(bad));
});

test('exact composite key comparator executes signed lexicographic order',async()=>{
 const q=await compileExact('query_key'),domain=[min,-1n,0n,1n,max],keys=[];
 for(const a of domain)for(const b of domain)for(const c of domain)keys.push([a,b,c]);
 let pairs=0;
 for(let i=0;i<keys.length;i++)for(let j=0;j<keys.length;j++){
  assert.equal(q.query_key_less(...keys[i],...keys[j]),i<j);
  assert.equal(q.query_key_equal(...keys[i],...keys[j]),i===j);
  pairs++;
 }
 assert.equal(pairs,15625);
 assert.throws(()=>q.query_key_less(min,0n,0n,max+1n,0n,0n));
});
test('exact index admission guards compile and preserve exclusive cursor end',async()=>{
 const q=await compileExact('query_index');let comparisons=0;
 for(const a of values)for(const b of values)for(const c of values){
  assert.equal(q.query_index_insert_valid(a,b,c),0n<=c&&c<=b&&b<a);
  assert.equal(q.query_index_erase_valid(a,b,c),0n<=c&&c<b&&b<=a);
  assert.equal(q.query_index_cursor_valid(a,b,c),0n<=b&&b<=c&&c<=a);
  assert.equal(q.query_index_cursor_next_valid(a,b,c),0n<=b&&b<c&&c<=a);
  comparisons+=4;
 }
 assert.equal(comparisons,2916);
 for(const bad of [
  sources.query_index+'\npub fnc bad() -> bool {return query_index_insert_valid(true,0,0);}',
  sources.query_key+'\npub fnc bad() -> bool {return query_key_less(0,0,0,0,0);}'
 ])assert.throws(()=>compileProgramV2(bad));
 assert.throws(()=>q.query_index_insert_valid(max+1n,0n,0n));
});
