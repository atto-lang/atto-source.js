import test from 'node:test';
import assert from 'node:assert/strict';
import {compileProgramV2,compileToProgramIRV2,compileProgramIRV2} from '../src/program-v2.mjs';

const main=' pub fnc main():int{let Cell x=new Cell();return x.answer();}';
const cell=`define class Cell as
  let int data = 49;
  read():int{return self.data;}
  pub answer():int{
    for(let int read=0; read<2; set read <- read+1){self.read();}
    return read()+2;
  }
end`;
const load=code=>import('data:text/javascript,'+encodeURIComponent(code));

test('private default storage is nullary even before declaration',async()=>{
  for(const source of [cell+' '+main,main+' '+cell]){
    assert.equal((await load(compileProgramV2(source))).main(),51n);
    assert.throws(()=>compileProgramV2(source.replace('new Cell()','new Cell(77)')),/nullary/);
    assert.throws(()=>compileProgramV2(source.replace('let Cell x','let Other x')),/E_RECEIVER_TYPE/);
  }
});

test('loop binder expires and cannot redirect explicit self',()=>{
  assert.throws(()=>compileProgramV2(cell.replace('self.read();','read();')+main),/shadowed method/);
  assert.throws(()=>compileProgramV2(cell.replace('read<2','read<17')+main),/loop budget/);
  const ir=compileToProgramIRV2(cell+main);
  for(const count of [0,-1,17,1.5,'1']){
    const bad=structuredClone(ir);
    bad.classes[0].methods[1].body.count=count;
    assert.throws(()=>compileProgramIRV2(bad),/loop budget/);
  }
  const cycle=structuredClone(ir);
  cycle.classes[0].methods[1].body.call.methodIndex=1;
  assert.throws(()=>compileProgramIRV2(cycle),/cycle|recurs/i);
});

test('block literals cannot escape into the continuation',async()=>{
  const source=cell.replace(/for.*\}/,'if false do let int read=8; return read; fi')+main;
  assert.equal((await load(compileProgramV2(source))).main(),51n);
  assert.equal((await load(compileProgramV2(source.replace('if false','if true')))).main(),8n);
  assert.throws(()=>compileProgramV2(source.replace('return read;', 'return read();')),/shadowed method/);
});
