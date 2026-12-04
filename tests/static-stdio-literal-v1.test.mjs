import test from 'node:test';
import assert from 'node:assert/strict';
import {compileProgramV2} from '../src/program-v2.mjs';
const wrap=body=>'pub fnc main(): int { '+body+' return 0; }';
async function run(body) {
  const code=compileProgramV2(wrap(body),{stdout:true});
  const module=await import('data:text/javascript;base64,'+Buffer.from(code).toString('base64'));
  const records=[];
  assert.equal(module.main(s=>{records.push(s);}),0n);
  assert.throws(()=>module.main(),/explicit stdout capability required/);
  return records;
}
test('static stdio literal display emits exact records',async()=>{
  assert.deepEqual(await run('stdio.print("a",42,true);stdio.println("a",42,true);stdio.log("a",42,true);stdio.print();stdio.println();stdio.log();'),['a42true','a42true\n','a 42 true\n','\n','\n']);
  assert.deepEqual(await run('stdio.log("a","","b");stdio.print("\\u0000","é","😀");stdio.log(-9223372036854775808,9223372036854775807);'),['a  b\n','\0é😀','-9223372036854775808 9223372036854775807\n']);
  assert.deepEqual(await run('stdio.log('+Array(32).fill('""').join(',')+');'),[' '.repeat(31)+'\n']);
});
test('literal stdout fails closed for unsupported profiles and sizes',()=>{
  for(const body of ['stdio.log(1+2);','stdio.log(x);','stdio.log(9223372036854775808);','stdio.log('+Array(33).fill('1').join(',')+');','stdio.log("'+ 'a'.repeat(256)+'");','stdio.log("\\uD800");'])
    assert.throws(()=>compileProgramV2(wrap(body),{stdout:true}),body);
  assert.throws(()=>compileProgramV2(wrap('stdio.log("a");')));
  assert.throws(()=>compileProgramV2('pub fnc main(int stdio): int { stdio.log("a"); return 0; }',{stdout:true}));
});
