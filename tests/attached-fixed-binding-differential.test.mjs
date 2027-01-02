import test from 'node:test';
import assert from 'node:assert/strict';
import {compileAttachedStruct} from '../src/attached-struct-v1.mjs';
const decl="define struct Cell { int value; } with {\n  constructor(int value) { self.value=value; }\n  mut mtd add(int n):void { self.value=self.value+n; }\n  mtd int • read() { return self.value; }\n}\n";
function matrix(decl){
  const rows=[];
  for(const binding of ["val","val mut","let","let mut"])
  for(const initializer of ["Cell(40)","make Cell {value:40}","copy! seed","seed"])
  for(const op of ["read","mutate","rebind","mutate_seed"]){
    const action={read:"",mutate:"p.add(2);",rebind:"set p <- Cell(42);",mutate_seed:"seed.add(1);"}[op];
    const source=decl+"pub fnc main():int { val mut seed=Cell(40); "+binding+" p="+initializer+"; "+action+" return p.read()*100+seed.read(); }";
    const writable=binding.endsWith(" mut");
    const error=op==="rebind"&&!binding.startsWith("let")?"immutable or unknown binding":op==="mutate"&&!writable?"immutable receiver":null;
    const result=op==="mutate"||op==="rebind"?4240:op==="mutate_seed"?4041:4040;
    rows.push({source,error,result,label:[binding,initializer,op].join(" / ")});
  }
  return rows;
}
let sequence=0;
test('bounded four-mode compiler-to-guest differential matrix',async()=>{
  let pass=0,reject=0;
  for(const c of matrix(decl)){
    if(c.error){assert.throws(()=>compileAttachedStruct(c.source),e=>e.message.includes('E_ATTACHED_STRUCT: '+c.error),c.label);reject++;continue;}
    const esm=compileAttachedStruct(c.source);
    const guest=await import('data:text/javascript;base64,'+Buffer.from(esm).toString('base64')+'#'+(++sequence));
    assert.equal(guest.main(),BigInt(c.result),c.label);
    assert.equal(guest.main(),BigInt(c.result),c.label);
    pass++;
  }
  assert.deepEqual({pass,reject},{"pass":48,"reject":16});
});
