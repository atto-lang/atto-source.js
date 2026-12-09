import test from 'node:test';
import assert from 'node:assert/strict';
import {compileAttachedStruct} from '../src/attached-struct-v1.mjs';
const decl = 'define struct Cell { int value; bool flag; } with { constructor(int n, bool b) { self.value=n; self.flag=b; } constructor(bool b, int n) { self.value=n; self.flag=b; } mtd read():int { return self.value; } }\n';
const source=body=>decl+'pub fnc main():int { '+body+' }';
let seq=0;
for(const [name,a,b] of [
  ['int-bool','val p = Cell(42,true); return p.read();','val p = make Cell(42,true); return p.read();'],
  ['bool-int','val p = Cell(true,42); return p.read();','val p = make Cell(true,42); return p.read();'],
  ['typed','val p: Cell = Cell(42,true); return p.read();','val p: Cell = make Cell(42,true); return p.read();'],
  ['replacement','let p = Cell(0,false); p = Cell(42,true); return p.read();','let p = Cell(0,false); p = make Cell(42,true); return p.read();'],
  ['contextual identifier','val make = Cell(0,false); val p = Cell(42,true); return p.read();','val make = Cell(0,false); val p = make Cell(42,true); return p.read();']
]) test('explicit make: '+name,async()=>{
  const expected=compileAttachedStruct(source(a)),actual=compileAttachedStruct(source(b));
  assert.equal(actual,expected);
  const guest=await import('data:text/javascript;base64,'+Buffer.from(actual).toString('base64')+'#'+(++seq));
  assert.equal(guest.main(),42n);
});
for(const [name,body,diagnostic] of [
  ['wrong type','val p = make Cell(true,false); return p.read();','constructor identity'],
  ['wrong arity','val p = make Cell(42); return p.read();','constructor identity'],
  ['unknown owner','val p = make Missing(42,true); return p.read();','unknown owner'],
  ['new is not make','val p = new Cell(42,true); return p.read();','reference construction'],
  ['copy is not construction','val p = copy! make Cell(42,true); return p.read();','copy operand'],
  ['fixed replacement','val p = Cell(0,false); p = make Cell(42,true); return p.read();','immutable or unknown binding']
]) test('explicit make rejects: '+name,()=>assert.throws(()=>compileAttachedStruct(source(body)),e=>e.message.includes('E_ATTACHED_STRUCT: '+diagnostic)));
test('make remains a legal nominal identifier',async()=>{
  const d=decl.replace('struct Cell','struct make');
  const esm=compileAttachedStruct(d+'pub fnc main():int { val p = make(42,true); return p.read(); }');
  const guest=await import('data:text/javascript;base64,'+Buffer.from(esm).toString('base64')+'#'+(++seq));
  assert.equal(guest.main(),42n);
});
