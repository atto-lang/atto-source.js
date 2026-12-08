import test from 'node:test';
import assert from 'node:assert/strict';
import {compileBoundedSequenceV1 as compile} from '../src/bounded-sequence-v1.mjs';
const grant={allowStdio:true};
const source=(xs,desc)=>`fnc selector(): int {return 0;} pub fnc main(): void {val Array<int> slots = [${xs.join(',')}]; val int index = selector(); ${desc?'slots.sort_desc();':'slots.sort();'} ${xs.map((_,i)=>`stdio.println(slots[${i}]);`).join(' ')} return;}`;
const load=code=>import('data:text/javascript;base64,'+Buffer.from(code).toString('base64'));
const oracle=(xs,desc)=>xs.slice().sort((a,b)=>a===b?0:(a<b?-1:1)*(desc?-1:1));
function adapter(n,failAt=0){
 let active=false,releases=0,ops=0;const slots=Array(n),out=[];
 const marker=new Error('injected adapter failure');
 function step(){if(++ops===failAt)throw marker;}
 const storage={
  acquire(size){assert.equal(active,false);assert.equal(size,n);active=true;return true;},
  read(i){assert.ok(active&&Number.isInteger(i)&&i>=0&&i<n);step();return slots[i];},
  write(i,v){assert.ok(active&&Number.isInteger(i)&&i>=0&&i<n);assert.equal(typeof v,'bigint');step();slots[i]=v;},
  release(){assert.equal(active,true);active=false;releases++;}
 };
 return {storage,print(v){assert.equal(active,true);step();out.push(v);},out,marker,stats:()=>({active,releases,ops})};
}
test('heap32 and scalar actual generated ESM agree for all ternary inputs length 1..6',async()=>{
 let cases=0;
 for(let n=1;n<=6;n++)for(let k=0;k<3**n;k++){
  const xs=[];let code=k;for(let i=0;i<n;i++){xs.push(BigInt(code%3-1));code=Math.floor(code/3);}
  for(const desc of [false,true]){
   const src=source(xs,desc),scalar=await load(compile(src,grant)),heap=await load(compile(src,{...grant,storage:'heap32'}));
   const observed=[],a=adapter(n);
   assert.equal(scalar.main(v=>observed.push(v)),0);
   assert.equal(heap.main(a.print,a.storage),0);
   assert.deepEqual(observed,oracle(xs,desc));assert.deepEqual(a.out,observed);
   assert.equal(a.stats().releases,1);assert.equal(a.stats().active,false);cases++;
  }
 }
 assert.equal(cases,2184);
 console.log('HEAP32_SCALAR_DIFFERENTIAL_PASS cases='+cases);
});
test('each individual callback fault after acquisition releases exactly once',async()=>{
 let failures=0;
 for(const desc of [false,true]){
  const xs=desc?[1n,2n,3n,4n,5n]:[5n,4n,3n,2n,1n];
  const guest=await load(compile(source(xs,desc),{...grant,storage:'heap32'}));
  const clean=adapter(xs.length);
  assert.equal(guest.main(clean.print,clean.storage),0);assert.deepEqual(clean.out,oracle(xs,desc));
  assert.equal(clean.stats().ops,55);
  for(let i=1;i<=clean.stats().ops;i++){
   const a=adapter(xs.length,i);assert.throws(()=>guest.main(a.print,a.storage),e=>e===a.marker);
   assert.deepEqual(a.stats(),{active:false,releases:1,ops:i});failures++;
  }
 }
 assert.equal(failures,110);
 console.log('HEAP32_SORT_CALLBACK_FAULT_PASS failures='+failures);
});
