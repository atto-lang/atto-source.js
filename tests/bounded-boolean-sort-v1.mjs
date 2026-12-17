import assert from 'node:assert/strict';
import {compileBoundedSequenceV1 as compile} from '../src/bounded-sequence-v1.mjs';
function source(a,op,index=0,kind='bool'){
 return 'fnc selector(): int {return '+index+';} pub fnc main(): void {val Array<'+kind+'> slots = ['+a.join(',')+']; val int index = selector(); '+op+' '+a.map((_,i)=>'stdio.println(slots['+i+']);').join(' ')+' return;}';
}
let guests=0,denials=0;
async function guest(a,op,expected,index=0,status=0){
 const src=source(a,op,index),js=compile(src,{allowStdio:true});
 assert.doesNotMatch(js,/\.sort\(|new Array|BigInt\(/);
 const m=await import('data:text/javascript;base64,'+Buffer.from(js).toString('base64'));
 const out=[];assert.equal(m.main(x=>out.push(x)),status);assert.deepEqual(out,expected);
 assert.ok(out.every(x=>typeof x==='boolean'));guests++;
}
function reject(src,options={allowStdio:true},code='E_SEQUENCE_PROFILE'){
 assert.throws(()=>compile(src,options),{code});denials++;
}
for(let n=1;n<=8;n++)for(let k=0;k<2**n;k++){
 const a=Array.from({length:n},(_,i)=>Boolean(k&(1<<i)));
 const ones=a.filter(Boolean).length,asc=[...Array(n-ones).fill(false),...Array(ones).fill(true)];
 await guest(a,'Boolean.sort(slots);',asc);
 await guest(a,'slots.sort_desc();',asc.slice().reverse());
}
const edge=Array.from({length:16},(_,i)=>i%2===0);
await guest(edge,'slots.sort();',[...Array(8).fill(false),...Array(8).fill(true)]);
await guest([true,false,true],'slots[index] = false; slots.sort(); slots.sort_desc();',[true,false,false],2);
await guest([true,false],'slots[index] = true; slots.sort();',[],2,10);
await guest([true,false],'slots[index] = true; slots.sort();',[],-1,10);
for(const op of ['Integer.sort(slots);','Boolean.sort(pair);','Boolean.sort(slots,slots);','slots.sort(index);','slots[index] = 0;','slots[index] = -1;','slots.sort_by(index);'])reject(source([true,false],op));
reject(source([0,true],'slots.sort();'));reject(source([true,0],'slots.sort();','0','int'));
reject(source([true,false],'slots.sort();'),{allowStdio:true,storage:'heap32'});
reject(source([true,false],'slots.sort();'),{},'E_PERMISSION');
reject(source([true,false],'slots.sort();').replace('val Array<bool> slots = [true,false]','const slots = tuple(true,false)'));
assert.deepEqual([guests,denials],[1024,12]);
console.log('JS_BOOLEAN_SORT_PASS guests='+guests+' rejects='+denials);
