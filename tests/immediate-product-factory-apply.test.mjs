import test from 'node:test';
import assert from 'node:assert/strict';
import {compileProgramV2,compileToProgramIRV2} from '../src/program-v2.mjs';
const pre='fnc f(int x,int y):int{return x*10+y;} ';
const src=expr=>pre+'pub fnc main():int{return '+expr+';}';
async function execute(source){
 return (await import('data:text/javascript;charset=utf-8,'+encodeURIComponent(compileProgramV2(source)))).main();
}
test('immediate factory Tuple/Record apply uses checked static invocation',async()=>{
 for(const [expr,want] of [
 ['f.apply(Tuple.of(4,2))',42n],['f.apply(Tuple.of(2,4))',24n],
 ['f.apply(Record.of(y:=2,x:=4))',42n],['f.apply(Record.of(y:=4,x:=2,))',24n],
 ])assert.equal(await execute(src(expr)),want,expr);
 assert.deepEqual(compileToProgramIRV2(src('f.apply(Tuple.of(4,2))')),compileToProgramIRV2(src('f(4,2)')));
 for(const factory of ['Tuple','Record'])assert.equal(await execute('fnc z():int{return 42;} pub fnc main():int{return z.apply('+factory+'.of());}'),42n);
});
test('immediate factory field faults follow source order',async()=>{
 const prelude='fnc a():int{return Integer.div_trunc(1, 0);} fnc b():int{return 9223372036854775807+1;} ';
 await assert.rejects(()=>execute(prelude+src('f.apply(Record.of(y:=a(),x:=b()))')),/ORES_I64_DIVISION_BY_ZERO/);
});
test('factory apply refuses wrong slots, extra operand and lexical factory shadowing',()=>{
 for(const expr of ['f.apply(Tuple.of(4))','f.apply(Tuple.of(4,true))','f.apply(Record.of(z:=2,x:=4))','f.apply(Record.of(x:=4,x:=2))','f.apply(Record.of(x:4,y:2))','f.apply(Tuple.of(4,2),0)','f.apply(Tuple.of(x:=4,y:=2))']){
   assert.throws(()=>compileProgramV2(src(expr)),undefined,expr);
 }
 assert.throws(()=>compileProgramV2(pre+'pub fnc main():int{const Tuple=1;return f.apply(Tuple.of(4,2));}'),/Product factory is shadowed/);
 assert.throws(()=>compileProgramV2(pre+'pub fnc main(int Record):int{return f.apply(Record.of(x:=4,y:=2));}'),/Product factory is shadowed/);
});
