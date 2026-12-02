import test from 'node:test';
import assert from 'node:assert/strict';
import {compileToIR,compileIR} from '../src/compiler.mjs';
const wrap=body=>"pub fnc main(int n): int { "+body+" }";
const run=body=>compileIR(compileToIR(wrap(body)));
function* positive(){
 for(let width=1;width<=8;width++){
  const rows=Array.from({length:width},(_,i)=>`{a:{x:n,y:${i}},b:[${i},n]}`);
  for(let j=0;j<width;j++)for(const [suffix,direct] of [["a.x","n"],["a.y",String(j)],["b[0]",String(j)],["b[1]","n"]])
   yield [`const Record r={items:[${rows.join(",")}]};return r.items[${j}].${suffix};`,`return ${direct};`,direct==="n"?null:BigInt(direct)];
 }
}
test('nested static Record projection is byte-identical to direct scalar code at signed i64 edges',async()=>{
 let comparisons=0, executions=0;
 for(const [a,b,v] of positive()){
  const code=run(a);assert.equal(code,run(b),a);comparisons++;
  const {main}=await import('data:text/javascript;base64,'+Buffer.from(code).toString('base64'));
  for(const n of [-9223372036854775808n,-1n,0n,40n,9223372036854775807n]){
   assert.equal(main(n),v===null?n:v,a);executions++;
  }
 }
 assert.equal(comparisons,144);assert.equal(executions,720);
});
test('nested path failures reject before emission',()=>{
 const negative=[["const Record r={items:[{a:{x:1}},{a:{y:2}}]};return r.items[1].a.x;","E_NO_FIELD"],["const Record r={items:[{a:{x:1}}]};return r.items[1].a.x;","E_ARRAY_BOUNDS"],["const Record r={items:[{a:{x:1}}]};return r.items[n].a.x;","static index"],["const Record r={items:[{a:{x:1}}]};return r.items[0].a;","expected ., found ;"],["const Record r={items:[{a:[1,2]}]};return r.items[0].a[2];","E_ARRAY_BOUNDS"]];
 for(const [a,diag] of negative)assert.throws(()=>run(a),e=>String(e).includes(diag),a);
});
