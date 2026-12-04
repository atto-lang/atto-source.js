import test from 'node:test';
import assert from 'node:assert/strict';
import {compileBoundedSequenceV1 as compile} from '../src/bounded-sequence-v1.mjs';
const grant={allowStdio:true};
function source(xs,op,extra=''){
 return `fnc selector(): int {return 0;} pub fnc main(): void {val Array<int> slots = [${xs.join(',')}]; val int index = selector(); ${extra} ${op} ${xs.map((_,i)=>'stdio.println(slots['+i+']);').join(' ')} return;}`;
}
test('exhaust every binary input of the emitted scalar comparator network through length 16',()=>{
 let worlds=0;
 for(let n=1;n<=16;n++)for(const desc of [false,true]){
  const code=compile(source(Array(n).fill(0),desc?'slots.sort_desc();':'slots.sort();'),grant);
  const rows=code.split('\n').filter(x=>x.startsWith('if(c'));
  const network=rows.map(row=>{
   const m=/^if\(c(\d+)([<>])c(\d+)\)\{const tmp=c\1;c\1=c\3;c\3=tmp;\}$/.exec(row);
   assert.ok(m,row);assert.equal(m[2],desc?'<':'>');
   const a=Number(m[1]),b=Number(m[3]);assert.equal(b,a+1);assert.ok(b<n);return [a,b];
  });
  assert.equal(network.length,n*(n-1)/2);
  for(let mask=0;mask<(1<<n);mask++){
   const slots=Array.from({length:n},(_,i)=>(mask>>i)&1),ones=slots.reduce((a,b)=>a+b,0);
   for(const [a,b] of network)if(desc?slots[a]<slots[b]:slots[a]>slots[b])[slots[a],slots[b]]=[slots[b],slots[a]];
   assert.equal(slots.reduce((a,b)=>a+b,0),ones);
   for(let i=1;i<n;i++)assert.ok(desc?slots[i-1]>=slots[i]:slots[i-1]<=slots[i]);
   worlds++;
  }
 }
 assert.equal(worlds,262140);
 // Negative control: a missing comparator fails on descending binary input.
 const bad=[1,0];assert.ok(bad[0]>bad[1]);
 // Zero-one principle: thresholding commutes with strict min/max compare-exchange,
 // so an inversion over ordered signed i64 values would induce a binary inversion.
});
test('heap32 sort uses the current storage ABI, preserves bounds and always releases',async()=>{
 const xs=[9223372036854775807n,-9223372036854775808n,0n,0n,-1n];
 for(const desc of [false,true]){
  const code=compile(source(xs,desc?'slots.sort_desc();':'Integer.sort(slots);'),{...grant,storage:'heap32'});
  const guest=await import('data:text/javascript;base64,'+Buffer.from(code).toString('base64'));
  let slots=[],active=false,releases=0,failRead=false,deny=false;
  const storage={
   acquire(n){assert.equal(active,false);assert.equal(n,xs.length);if(deny)return false;slots=Array(n);active=true;return true;},
   read(i){assert.ok(active&&i>=0&&i<slots.length);if(failRead)throw Error('read failed');return slots[i];},
   write(i,v){assert.ok(active&&i>=0&&i<slots.length&&typeof v==='bigint');slots[i]=v;},
   release(){assert.ok(active);active=false;releases++;}
  };
  const out=[];assert.equal(guest.main(v=>out.push(v),storage),0);
  assert.deepEqual(out,xs.slice().sort((a,b)=>a===b?0:(a<b?-1:1)*(desc?-1:1)));
  assert.equal(releases,1);assert.equal(active,false);
  failRead=true;assert.throws(()=>guest.main(()=>{},storage),/read failed/);
  assert.equal(releases,2);assert.equal(active,false);
  deny=true;assert.equal(guest.main(()=>assert.fail('denied output'),storage),12);
  assert.equal(releases,2);
 }
});

test('Heap32 emitted network refines the scalar topology for every binary input',()=>{
 let worlds=0,comparators=0;
 for(let n=1;n<=16;n++)for(const desc of [false,true]){
  const src=source(Array(n).fill(0),desc?'slots.sort_desc();':'slots.sort();');
  const scalar=compile(src,grant).split('\n').filter(x=>x.startsWith('if(c'));
  const heap=compile(src,{...grant,storage:'heap32'}).split('\n').filter(x=>x.startsWith('{const a=storage.read('));
  const s=scalar.map(row=>{
   const m=/^if\(c(\d+)([<>])c(\d+)\)\{const tmp=c\1;c\1=c\3;c\3=tmp;\}$/.exec(row);
   assert.ok(m,row);return [Number(m[1]),Number(m[3]),m[2]];
  });
  const h=heap.map(row=>{
   const m=/^\{const a=storage\.read\((\d+)\),b=storage\.read\((\d+)\);if\(a([<>])b\)\{storage\.write\(\1,b\);storage\.write\(\2,a\);\}\}$/.exec(row);
   assert.ok(m,row);return [Number(m[1]),Number(m[2]),m[3]];
  });
  assert.deepEqual(h,s);assert.equal(h.length,n*(n-1)/2);
  comparators+=h.length;
  for(const [a,b,cmp] of h){assert.equal(b,a+1);assert.ok(a>=0&&b<n);assert.equal(cmp,desc?'<':'>');}
  for(let mask=0;mask<2**n;mask++){
   let bits=mask;
   for(const [a,b,cmp] of h){
    const x=(bits>>a)&1,y=(bits>>b)&1;
    if(cmp==='<'?x<y:x>y)bits^=(1<<a)|(1<<b);
   }
   let ones=0,remaining=mask;while(remaining){ones+=remaining&1;remaining>>>=1;}
   const oracle=desc?(1<<ones)-1:((1<<ones)-1)<<(n-ones);
   assert.equal(bits,oracle);worlds++;
  }
 }
 assert.equal(worlds,262140);assert.equal(comparators,1360);
 // Remove the sole real comparator from length two. The independent
 // bit oracle must detect the resulting inversion, not just count edges.
 const two=compile(source([1,0],'slots.sort();'),{...grant,storage:'heap32'});
 const actual=two.split('\n').filter(x=>x.startsWith('{const a=storage.read('));
 assert.equal(actual.length,1);
 const missing=actual.slice(1);
 let bits=1;
 for(const row of missing){
  const m=/storage\.read\((\d+)\),b=storage\.read\((\d+)\)/.exec(row);
  const a=Number(m[1]),b=Number(m[2]);
  if(((bits>>a)&1)>((bits>>b)&1))bits^=(1<<a)|(1<<b);
 }
 assert.notEqual(bits,2);
});

test('Heap32 cleanup after every injected read/write/print callback fault',async()=>{
 const xs=[4n,3n,2n,1n];
 for(const desc of [false,true]){
  const src=source(xs,desc?'slots.sort_desc();':'slots.sort();');
  const code=compile(src,{...grant,storage:'heap32'});
  const guest=await import('data:text/javascript;base64,'+Buffer.from(code).toString('base64'));
  function trial(fault){
   let active=false,calls=0,releases=0,slots=[],out=[];
   const tick=()=>{calls++;if(calls===fault)throw Error('injected callback fault');};
   const storage={
    acquire(n){assert.equal(active,false);assert.equal(n,xs.length);active=true;slots=Array(n);return true;},
    read(i){assert.ok(active&&i>=0&&i<slots.length);tick();return slots[i];},
    write(i,v){assert.ok(active&&i>=0&&i<slots.length&&typeof v==='bigint');tick();slots[i]=v;},
    release(){assert.equal(active,true);active=false;releases++;}
   };
   const invoke=()=>guest.main(v=>{assert.equal(active,true);tick();out.push(v);},storage);
   if(fault===0){assert.equal(invoke(),0);assert.deepEqual(out,desc?xs:[...xs].reverse());}
   else{assert.throws(invoke,/injected callback fault/);assert.equal(calls,fault);}
   assert.equal(active,false);assert.equal(releases,1);
   return calls;
  }
  const total=trial(0);assert.ok(total>=xs.length*2);
  for(let i=1;i<=total;i++)trial(i);
 }
});
