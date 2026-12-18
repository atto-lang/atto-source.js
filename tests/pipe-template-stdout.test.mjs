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
  assert.throws(()=>compileProgramV2('pub fnc main():int { val int x=@|x|; return 42; }',options),/E_PIPE_TEMPLATE_BACKEND_UNSUPPORTED/);
  assert.throws(()=>compileProgramV2(wrap('@|x|').replace('main()','main(bool stdio)'),options),/E_STDOUT_PROFILE/);
  assert.throws(()=>compileProgramV2(wrap('@|x|')+'\n// oreslang:checked-i64-v1\n',options),/checked-i64-v1/);
});

test('custom pipe stdout uses canonical alias and preserves conditional effects',async()=>{
  const source='fnc rhs():bool { stdio.out.write(@@EOF|R | EOF|); val Option<bool> x=None; return x.unwrap(); } pub fnc main(bool run):int { val Result<bool, Error> r=trap! (run && rhs()); return r.is_err()?42:17; }';
  const alias=source.replace('stdio.out.write','process.stdout.write');
  const esm=compileProgramV2(source,options);
  assert.equal(compileProgramV2(alias,options),esm);
  const ir=compileToProgramIRV2(alias,options);
  assert.equal(compileProgramIRV2(JSON.parse(JSON.stringify(ir)),options),esm);
  const guest=await import('data:text/javascript;base64,'+Buffer.from(esm).toString('base64'));
  const records=[];
  assert.equal(guest.main(s=>{records.push(s);},false),17n);
  assert.deepEqual(records,[]);
  assert.equal(guest.main(s=>{records.push(s);},true),42n);
  assert.deepEqual(records,['R | ']);
  assert.throws(()=>guest.main(()=>{throw new Error('host failure');},true),/stdout capability failed/);
  assert.throws(()=>guest.main(()=>1,true),/stdout capability failed/);
  assert.throws(()=>compileProgramV2('pub fnc main(bool process):int { process.stdout.write(@|R|); return 42; }',options),/E_STDOUT_PROFILE/);
});
test('static custom pipe cleanup retains LIFO order and literal boundaries',async()=>{
  const source='pub fnc main():int { defer stdio.out.write(@|A\\| |); defer process.stdout.write(@@EOF|BEOF|); stdio.out.write(@@333|C | 333|); return 42; }';
  const esm=compileProgramV2(source,options);
  const guest=await import('data:text/javascript;base64,'+Buffer.from(esm).toString('base64'));
  const records=[];
  assert.equal(guest.main(s=>{records.push(s);}),42n);
  assert.deepEqual(records,['C | ','B','A| ']);
  assert.throws(()=>compileProgramV2(source),/error:/);
});
test('close and escaped-close take precedence over dollar-brace opener in compiled static guests',async()=>{
  await execute(wrap('@@${|${\\|${|'),'${|');
  await execute(wrap('@@{|\\${|'),'$');
  await execute(wrap('@@'+ 'x'.repeat(64)+'|payload'+ 'x'.repeat(64)+'|'),'payload');
  assert.throws(()=>compileProgramV2(wrap('@@'+ 'x'.repeat(65)+'|payload'+ 'x'.repeat(65)+'|'),options),/error:/);
});

test('static typed local templates use ordinary String IR without stdout capability',async()=>{
  for(const type of ['string','String']){
    const source='pub fnc main():int { val '+type+' x=@@EOF|α😀 \\| \\${not_code}EOF|; return x == "α😀 | ${not_code}" ? 42 : 17; }';
    const ir=compileToProgramIRV2(source);
    const esm=compileProgramV2(source);
    assert.equal(compileProgramIRV2(JSON.parse(JSON.stringify(ir))),esm);
    const guest=await import('data:text/javascript;base64,'+Buffer.from(esm).toString('base64'));
    assert.equal(guest.main(),42n);
  }
  for(const literal of ['@|${x}|','@@EOF|'+ 'é'.repeat(129)+'EOF|','sql<>@@SQL|SELECT 1SQL|'])
    assert.throws(()=>compileProgramV2('pub fnc main():int { val string x='+literal+'; return 42; }'),/error:/);
  assert.throws(()=>compileProgramV2('pub fnc main():int { val string x=@|a|; stdio.out.write(@|x|); return 42; }'),/error:/);
  const unequal='pub fnc main():int { val string x=@|a|; return x == "b" ? 17 : 42; }';
  const guest=await import('data:text/javascript;base64,'+Buffer.from(compileProgramV2(unequal)).toString('base64'));
  assert.equal(guest.main(),42n);
});
