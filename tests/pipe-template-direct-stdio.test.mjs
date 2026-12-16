import test from 'node:test';
import assert from 'node:assert/strict';
import {compileProgramV2,compileToProgramIRV2,compileProgramIRV2} from '../src/program-v2.mjs';

const opts={stdout:true};
const wrap=body=>'pub fnc main():int { '+body+' return 42; }';
async function run(body,expected){
  const source=wrap(body);
  const ir=compileToProgramIRV2(source,opts);
  const esm=compileProgramV2(source,opts);
  assert.equal(compileProgramIRV2(JSON.parse(JSON.stringify(ir)),opts),esm);
  assert.throws(()=>compileProgramIRV2(ir),/E_STDOUT_PROFILE/);
  const guest=await import('data:text/javascript;base64,'+Buffer.from(esm).toString('base64'));
  const records=[];
  assert.equal(guest.main(s=>{records.push(s);}),42n);
  assert.deepEqual(records,expected);
  assert.throws(()=>guest.main(),/explicit stdout capability required/);
}
test('static pipe arguments share direct stdio record formatting and explicit capability',async()=>{
  await run('stdio.print(@|A\\|B|); stdio.println(@@EOF|α😀 | EOF|); stdio.log(@|x|, -42, true, @@Q|yQ|);',
    ['A|B','α😀 | \n','x -42 true y\n']);
  await run('stdio.println("a", @|b|, 7, @@Q|cQ|, false, @||);',['ab7cfalse\n']);
  await run('stdio.print(@@EOF|EOF\\|EOF|, @|\\${not_code}|);',['EOF|${not_code}']);
});
test('direct stdio pipe boundaries cannot widen the closed literal profile',()=>{
  for(const body of [
    'stdio.print(@|x| + 1);',
    'stdio.print(1+2, @|x|);',
    'stdio.print(sql<>@@Q|select 1Q|);',
    'stdio.print(@|${x}|);',
    'foo.stdio.print(@|x|);',
    'stdio.print('+Array.from({length:32},()=>'1').join(',')+',@|x|);',
    'stdio.println(@|'+ 'a'.repeat(256)+'|);'
  ])assert.throws(()=>compileProgramV2(wrap(body),opts),/error:/,body);
  assert.throws(()=>compileProgramV2(wrap('stdio.print(@|x|);')),/error:/);
});
