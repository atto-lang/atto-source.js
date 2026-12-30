import test from 'node:test';
import assert from 'node:assert/strict';
import {compileProgramV2,compileToProgramIRV2,compileProgramIRV2} from '../src/program-v2.mjs';
const load=src=>import('data:text/javascript;charset=utf-8,'+encodeURIComponent(compileProgramV2(src)));
const body='(self,int a,int b) { return a*10+b; }';
const program=header=>'pub define class Box as pub '+header+body+' end pub define class Other as pub pick(self,int a,int b):int{return b;} end pub fnc run():int{return new Box().pick(b:2,a:4);}';
test('prefix spellings preserve complete typed IR, slot and receiver checks',async()=>{
 const baseline=program('mtd pick').replace(body,'(self,int a,int b):int { return a*10+b; }');
 const expected=compileToProgramIRV2(baseline);
 let n=0;
 for(const intro of ['', 'mtd ', 'fnc '])for(const prefix of ['int <-','int •','<int>','<int> <-','<int> •']){
   const src=program(intro+prefix+' pick');
   const ir=compileToProgramIRV2(src);
   assert.deepEqual(ir,expected,src);
   assert.equal(compileProgramIRV2(JSON.parse(JSON.stringify(ir))),compileProgramV2(src));
   const g=await load(src);assert.equal(g.run(),42n);
   assert.throws(()=>g.Box.prototype.pick.call(new g.Other(),4n,2n),/invalid Oreslang receiver/);
   assert.throws(()=>new g.Box().pick(4n),/method arity mismatch/);
   n++;
 }
 console.log('RECEIVER_TYPED_IR_GUESTS='+n);
});
test('invalid prefix and forged receiver slots fail closed',()=>{
 let n=0;
 for(const prefix of ['<int> <- •','<int> • <-','<int> <- <-','<int> • •','<int> < -','<int> *','int < -']){
   assert.throws(()=>compileProgramV2(program(prefix+' pick')));n++;
 }
 for(const suffix of [': int','-> int']){
   assert.throws(()=>compileProgramV2('define class Box as pub <int> pick() '+suffix+' {return 42;} end'));n++;
 }
 assert.throws(()=>compileProgramV2('define class Box as pub <int> pick(){return 1;} pub int <- pick(){return 2;} end'));n++;
 const ir=compileToProgramIRV2(program('<int> pick'));
 for(const change of [
   x=>x.functions[0].body.classIndex=1,
   x=>x.functions[0].body.receiver={kind:'newClass',classIndex:1},
   x=>x.functions[0].body.methodIndex=99,
   x=>x.classes[0].methods[0].pub=false,
   x=>x.functions[0].body.paramOrder=[0,0]
 ]){
   const copy=JSON.parse(JSON.stringify(ir));change(copy);assert.throws(()=>compileProgramIRV2(copy));n++;
 }
 console.log('RECEIVER_NEGATIVE_CONTROLS='+n);
});
