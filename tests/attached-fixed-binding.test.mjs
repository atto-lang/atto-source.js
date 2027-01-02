import test from 'node:test';
import assert from 'node:assert/strict';
import {compileAttachedStruct} from '../src/attached-struct-v1.mjs';
const decl = "define struct Cell { int value; } with {\n  constructor(int value) { self.value=value; }\n  mut mtd add(int n):void { self.value=self.value+n; }\n  mtd int • read() { return self.value; }\n}\n";
const cases = [["val mut","val mut p = Cell(40); p.add(2); return p.read();",{"exit":"42"}],["readonly val","val p = Cell(42); return p.read();",{"exit":"42"}],["typed val mut","val mut p: Cell = make {value:40}; p.add(2); return p.read();",{"exit":"42"}],["type first val mut","val mut Cell p = make {value:40}; p.add(2); return p.read();",{"exit":"42"}],["legacy let mut","let mut p = Cell(40); p.add(2); return p.read();",{"exit":"42"}],["legacy let","let p = Cell(42); return p.read();",{"exit":"42"}],["copy isolation","val mut a = Cell(40); val b = copy! a; a.add(2); return b.read()+2;",{"exit":"42"}],["independent mutable copies","val mut a = Cell(40); val mut b = copy! a; a.add(2); b.add(1); return a.read()+b.read()-41;",{"exit":"42"}],["readonly method receiver","val p = Cell(40); p.add(2); return p.read();",{"error":"immutable receiver"}],["fixed binding replacement","val mut p = Cell(40); set p <- Cell(42); return p.read();",{"error":"immutable or unknown binding"}],["duplicate fixed binding","val p = Cell(40); val p = Cell(42); return p.read();",{"error":"binding identity"}],["wrong constructor type","val mut p = Cell(true); return p.read();",{"error":"constructor identity"}],["duplicate mut","val mut mut p = Cell(40); return p.read();",{"error":"identifier"}],["reference constructor","val mut p = new Cell(40); return p.read();",{"error":"reference construction"}],["contextual missing field","val mut p: Cell = make {}; return p.read();",{"error":"incomplete fieldwise"}]];
let seq=0;
for(const [name,body,expected] of cases) test('attached fixed binding: '+name,async()=>{
  const source=decl+'pub fnc main():int { '+body+' }';
  if(expected.error){
    assert.throws(()=>compileAttachedStruct(source),e=>e.message.includes('E_ATTACHED_STRUCT: '+expected.error));
    return;
  }
  const esm=compileAttachedStruct(source);
  assert.equal(esm,compileAttachedStruct(source));
  const guest=await import('data:text/javascript;base64,'+Buffer.from(esm).toString('base64')+'#'+(++seq));
  assert.equal(guest.main(),BigInt(expected.exit));
  assert.equal(guest.main(),BigInt(expected.exit));
});
