import test from 'node:test';
import assert from 'node:assert/strict';
import {compileBoundedSequenceV1 as compile} from '../src/bounded-sequence-v1.mjs';
const grant={allowStdio:true};
function source(xs,op,extra='',declaration='val Array<int> slots',selector='0') {
 const seq=declaration.startsWith('val')?'['+xs.join(',')+']':'tuple('+xs.join(',')+')';
 return `fnc selector(): int {return ${selector};} pub fnc main(): void {${declaration} = ${seq}; val int index = selector(); ${extra}${op} ${xs.map((_,i)=>`stdio.println(slots[${i}]);`).join(' ')} return;}`;
}
async function guest(src,index){
 const code=compile(src,grant);
 assert.equal(code,compile(src,grant));
 assert.doesNotMatch(code,/\.sort\(|\[|new Array/);
 const mod=await import('data:text/javascript;base64,'+Buffer.from(code).toString('base64'));
 const actual=[];const status=index===undefined?mod.main(v=>actual.push(v)):mod.sequence_run(index,v=>actual.push(v));
 return {status,actual};
}
function oracle(xs,desc){return xs.slice().sort((a,b)=>a===b?0:(a<b?-1:1)*(desc?-1:1));}
test('actual compiled scalar sort ESM: exhaustive ternary lengths 1..6 in both directions',async()=>{
 let count=0;
 for(let n=1,p=3;n<=6;n++,p*=3)for(let k=0;k<p;k++){
  let x=k;const xs=[];for(let j=0;j<n;j++){xs.push(BigInt(x%3-1));x=Math.floor(x/3);}
  for(const [op,desc] of [['Integer.sort(slots);',false],['slots.sort_desc();',true]]){
   assert.deepEqual(await guest(source(xs,op)),{status:0,actual:oracle(xs,desc)});count++;
  }
 }
 assert.equal(count,2184);
});
test('signed extrema, generic spelling, dynamic updates, repeated sort and length sixteen',async()=>{
 const xs=[9223372036854775807n,-9223372036854775808n,0n,1n,-1n,0n,2n,3n,5n,4n,7n,6n,9n,8n,10n,-9n];
 assert.deepEqual(await guest(source(xs,'slots.sort();')),{status:0,actual:oracle(xs,false)});
 const small=[3n,1n,2n];
 for(let i=0;i<small.length;i++){
  const updated=small.slice();updated[i]=-7n;
  assert.deepEqual(await guest(source(small,'Integer.sort(slots); slots.sort_desc();','slots[index] = -7; '),BigInt(i)),{status:0,actual:oracle(updated,true)});
 }
 assert.deepEqual(await guest(source(small,'slots.sort();','slots[index] = -7; '),3n),{status:10,actual:[]});
 assert.deepEqual(await guest(source(small,'slots.sort();','slots[index] = -7; '),-1n),{status:10,actual:[]});
});
test('reject unsupported receiver, namespace, arity, immutable tuple, element type, permission',()=>{
 const xs=[3n,1n];
 const bad=['Integer.sort(pair);','Integer.sort(slots,slots);','Integer.sort();','Integer.sort_desc(slots);','Boolean.sort(slots);','slots.sort(index);','slots.sort_by(index);','slots.sort_desc(index);','slots.sort;','slots.sort(); slots.unknown();'];
 for(const op of bad)assert.throws(()=>compile(source(xs,op),grant),{code:'E_SEQUENCE_PROFILE'});
 for(const op of ['Integer.sort(slots);','slots.sort();','slots.sort_desc();'])assert.throws(()=>compile(source(xs,op,'','const slots'),grant),{code:'E_SEQUENCE_PROFILE'});
 assert.throws(()=>compile(source(xs,'slots.sort();','','val Array<bool> slots'),grant),{code:'E_SEQUENCE_PROFILE'});
 assert.throws(()=>compile(source(xs,'slots.sort();')),{code:'E_PERMISSION'});
});
test('legacy unsorted array, dynamic writes and tuple projections unchanged',async()=>{
 const xs=[3n,1n,2n];
 assert.deepEqual(await guest(source(xs,'')),{status:0,actual:xs});
 assert.deepEqual(await guest(source(xs,'','slots[index] = 9; '),1n),{status:0,actual:[3n,9n,2n]});
 assert.deepEqual(await guest(source(xs,'','','const slots')),{status:0,actual:xs});
});
