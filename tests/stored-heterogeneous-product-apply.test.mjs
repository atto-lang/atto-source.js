import test from 'node:test';
import assert from 'node:assert/strict';
import {compileProgramV2,compileToProgramIRV2} from '../src/program-v2.mjs';
const pre='fnc choose(int a,bool gate,int b):int{return gate ? a*10+b : b*10+a;} ';
const src=body=>pre+'pub fnc main():int{'+body+'}';
async function execute(source){
 const esm=compileProgramV2(source);
 return (await import('data:text/javascript;charset=utf-8,'+encodeURIComponent(esm))).main();
}
test('heterogeneous immutable Tuple and Record preserve typed slots in actual ESM',async()=>{
 for(const [body,want] of [
 ['const t=Tuple.of(4,true,2);return choose.apply(t);',42n],
 ['const r=Record.of(b:=2,gate:=false,a:=4);return choose.apply(r);',24n],
 ['const r=Record.of(gate:=true,a:=4,b:=2);return choose.apply(r)+choose.apply(r);',84n],
 ['const bool b=false;const t=Tuple.of(4,b,2);return choose.apply(t);',24n],
 ])assert.equal(await execute(src(body)),want,body);
 const ir=compileToProgramIRV2(src('const t=Tuple.of(4,true,2);return choose.apply(t);'));
 assert.ok(JSON.stringify(ir).includes('"kind":"boolLocal"'));
 assert.ok(JSON.stringify(ir).includes('"kind":"boolCapture"'));
});
test('bool actuals are not interchangeable with integer slots',()=>{
 for(const body of [
 'const t=Tuple.of(4,1,2);return choose.apply(t);',
 'const t=Tuple.of(true,4,2);return choose.apply(t);',
 'const r=Record.of(gate:=2,a:=true,b:=4);return choose.apply(r);',
 'const r=Record.of(gate:=true,a:=4,b:=2,extra:=1);return choose.apply(r);',
 'const t=Tuple.of(4,true,2);return choose.call(t);',
 ]) assert.throws(()=>compileProgramV2(src(body)),undefined,body);
});
test('effectful bool initializer is eager and not duplicated by repeated application',async()=>{
 const body='fnc gate():bool{return true;} '+src('const t=Tuple.of(4,gate(),2);return choose.apply(t)+choose.apply(t);');
 assert.equal(await execute(body),84n);
 const ir=compileToProgramIRV2(body),target=ir.functions.findIndex(f=>f.name==='gate');
 const count=x=>!x||typeof x!=='object'?0:Number(x.kind==='call'&&x.target===target)+Object.values(x).reduce((n,v)=>n+count(v),0);
 assert.equal(count(ir.functions.find(f=>f.name==='main')),1);
 const fault='fnc gate():bool{return Integer.div_trunc(1, 0)==1;} '+src('const t=Tuple.of(4,gate(),2);return 0;');
 await assert.rejects(()=>execute(fault),/ORES_I64_DIVISION_BY_ZERO/);
});
