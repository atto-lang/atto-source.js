import test from 'node:test';
import assert from 'node:assert/strict';
import {compileProgramV2,compileToProgramIRV2,compileProgramIRV2} from '../src/program-v2.mjs';
const wrap=literal=>'pub fnc main(): int { stdio.out.write('+literal+'); return 42; }';
const options={stdout:true};
async function execute(source,expected){
  const ir=compileToProgramIRV2(source,options);
  const esm=compileProgramV2(source,options);
  assert.equal(compileProgramIRV2(JSON.parse(JSON.stringify(ir)),options),esm);
  assert.throws(()=>compileProgramIRV2(ir),/E_STDOUT_PROFILE/);
  const guest=await import('data:text/javascript;base64,'+Buffer.from(esm).toString('base64'));
  assert.throws(()=>guest.main(),/explicit stdout capability required/);
  const records=[];assert.equal(guest.main(s=>{records.push(s);}),42n);
  assert.deepEqual(records,[expected]);
}
test('compile and execute exact static pipe stdout records',async()=>{
  for(const [literal,expected] of [
    ['@|a\\|b|','a|b'],
    ['@@333|A | B |> C333|','A | B |> C'],
    ['@@<<EOF|\r\nα😀 "\'`\r\n<<EOF|','\r\nα😀 "\'`\r\n'],
    ['@@EOF|EOF\\|EOF|','EOF|'],
    ['@@EOF|// oreslang:checked-i64-v1\nEOF|','// oreslang:checked-i64-v1\n'],
    ['@@EOF|\\${not_code}EOF|','${not_code}'],
    ['@@EOF|'+ 'é'.repeat(128)+'EOF|','é'.repeat(128)],
  ]) await execute(wrap(literal),expected);
});
test('typed stdout slice cannot admit dynamic holes, checked providers or oversized values',()=>{
  for(const literal of ['@|${x}|','sql<>@@SQL|SELECT 1SQL|','regex<>@@R|aR|','@@EOF|'+ 'é'.repeat(129)+'EOF|','@@EOF|\u0000EOF|','@@EOF|\u202eEOF|'])
    assert.throws(()=>compileProgramV2(wrap(literal),options),/error:/);
  assert.throws(()=>compileProgramV2(wrap('@|x|')),/E_PIPE_TEMPLATE_BACKEND_UNSUPPORTED/);
  assert.throws(()=>compileProgramV2('pub fnc main():int { val string x=@|x|; return 42; }',options),/E_PIPE_TEMPLATE_BACKEND_UNSUPPORTED/);
  assert.throws(()=>compileProgramV2(wrap('@|x|').replace('main()','main(bool stdio)'),options),/E_STDOUT_PROFILE/);
  assert.throws(()=>compileProgramV2(wrap('@|x|')+'\n// oreslang:checked-i64-v1\n',options),/checked-i64-v1/);
});
