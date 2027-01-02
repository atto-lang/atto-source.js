import test from 'node:test';
import assert from 'node:assert/strict';
import {compileAttachedStruct} from '../src/attached-struct-v1.mjs';
const decl=`define struct Cell { int value; } with {
 constructor(int value){self.value=value;}
 mut mtd add(int n):void{self.value=self.value+n;}
 mtd int • read(){return self.value;}
}
define struct Other { int value; } with {constructor(int value){self.value=value;}}`;
const cases=[
 ['readonly let replacement','let p=Cell(1); set p <- Cell(42); return p.read();',42],
 ['writable let replacement','let mut p=Cell(1); set p <- Cell(40); p.add(2); return p.read();',42],
 ['contextual replacement','let p=Cell(1); set p <- make {value:42}; return p.read();',42],
 ['copy replacement isolation','let mut p=Cell(1); val mut q=Cell(40); set p <- copy! q; q.add(1); p.add(2); return p.read()*100+q.read();',4241],
 ['implicit value replacement isolation','let mut p=Cell(1); val mut q=Cell(40); set p <- q; q.add(1); p.add(2); return p.read()*100+q.read();',4241],
 ['self copy replacement','let mut p=Cell(40); set p <- copy! p; p.add(2); return p.read();',42],
 ['old state used by replacement','let p=Cell(40); set p <- Cell(p.read()+2); return p.read();',42],
 ['replacement cannot change nominal owner','let p=Cell(1); set p <- Other(42); return p.read();','replacement nominal identity'],
 ['readonly remains readonly','let p=Cell(1); set p <- Cell(40); p.add(2); return p.read();','immutable receiver'],
 ['val stays fixed','val p=Cell(1); set p <- Cell(42); return p.read();','immutable or unknown binding'],
 ['val mut stays fixed','val mut p=Cell(1); set p <- Cell(42); return p.read();','immutable or unknown binding'],
 ['unknown destination','set missing <- Cell(42); return 42;','immutable or unknown binding'],
 ['wrong contextual replacement field','let p=Cell(1); set p <- make {value:true}; return p.read();','contextual field type mismatch'],
 ['reference replacement forbidden','let p=Cell(1); set p <- new Cell(42); return p.read();','reference construction'],
];
let seq=0;
for(const [name,body,expected] of cases)test(name,async()=>{
 const source=decl+'pub fnc main():int { '+body+' }';
 if(typeof expected==='string'){assert.throws(()=>compileAttachedStruct(source),e=>e.message.includes('E_ATTACHED_STRUCT: '+expected));return;}
 const esm=compileAttachedStruct(source);
 const guest=await import('data:text/javascript;base64,'+Buffer.from(esm).toString('base64')+'#'+(++seq));
 assert.equal(guest.main(),BigInt(expected));assert.equal(guest.main(),BigInt(expected));
});
