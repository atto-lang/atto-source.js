import test from 'node:test';
import assert from 'node:assert/strict';
import {cases,points,errorOrder,lo,hi} from './checked-add-order-oracle.mjs';
// Host-only reference; not compiled Atto source. Independently uses explicit bounds.
function checked(x){if(x<lo||x>hi)throw new RangeError('integer_overflow');return x;}
function quotient(x){if(x===0n)throw new RangeError('division_by_zero');return 1n/x;}
function add(a,b,c,right){
  let middle;
  try{middle=right?checked(b+c):checked(a+b);}catch{return ['intermediate',0n];}
  try{return ['value',right?checked(a+middle):checked(middle+c)];}catch{return ['final',0n];}
}
function ordered(a,b,c,right){
  try{return ['value',right?checked(quotient(c)+checked(a+b)):checked(checked(a+b)+quotient(c))];}
  catch(e){return [e.message];}
}
test('host-only reference and mutation witnesses',()=>{
  const count={value:0,intermediate:0,final:0};let comparisons=0,mutant=0,orderMutant=0;
  for(const {a,b,c,right,expected} of cases()){
    assert.deepEqual(add(a,b,c,right),expected);count[expected[0]]++;comparisons++;
    if(add(a,b,c,false)[0]!==expected[0])mutant++;
  }
  assert.deepEqual(count,{value:858,intermediate:360,final:240});
  for(const a of points)for(const b of points)for(const c of points)for(const right of [false,true]){
    const expected=errorOrder(a,b,c,right);
    assert.deepEqual(ordered(a,b,c,right),expected);comparisons++;
    if(ordered(a,b,c,false)[0]!==expected[0])orderMutant++;
  }
  assert.equal(comparisons,2916);assert(mutant>0&&orderMutant>0);
  console.log(JSON.stringify({comparisons,mutant,orderMutant,...count}));
});
