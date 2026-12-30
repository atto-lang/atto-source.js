import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {compileProgramV2, compileAttoScalarV1} from '../src/program-v2.mjs';

const ROOT = new URL('../contracts/sequence-write-recovery-v1/', import.meta.url);
const PIN = '63f6a42cdf17f9d760dc0dd5698be4f819b8e36e5f7266a7b0d77478da1434ab';
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const decode = bytes => new TextDecoder('utf-8', {fatal:true}).decode(bytes);
const IDS = ['negative','upper-bound','above-i32','wrap-positive','wrap-negative','accepted'];
async function corpus() {
  const bytes = await readFile(new URL('cases.tsv',ROOT));
  assert.equal(hash(bytes),PIN,'shared manifest identity');
  const text = decode(bytes);
  assert.ok(text.endsWith('\n') && !text.includes('\r'));
  const lines = text.trimEnd().split('\n');
  assert.equal(lines.length,6);
  const result=[];
  for (const [i,line] of lines.entries()) {
    const cells=line.split('|');
    assert.equal(cells.length,4);
    const [id,index,sourceHash,stdoutHash]=cells;
    assert.equal(id,IDS[i]);
    const source=await readFile(new URL(id+'.atto',ROOT));
    const stdout=await readFile(new URL(id+'.stdout',ROOT));
    assert.equal(hash(source),sourceHash,id+' source');
    assert.equal(hash(stdout),stdoutHash,id+' expected stdout');
    result.push({id,index,source:decode(source),stdout:decode(stdout)});
  }
  return result;
}

test('shared Java recovery corpus has six byte-pinned inputs and outputs',async()=>{
  const cases=await corpus();
  assert.equal(cases.filter(c=>c.stdout.startsWith('caught\n')).length,5);
  assert.equal(cases.filter(c=>c.stdout.startsWith('accepted\n')).length,1);
});

for (const [profile,compile] of [['program-v2',compileProgramV2],['atto-scalar-v1',compileAttoScalarV1]]) {
  test(profile+' explicitly records unsupported unchanged recovery sources',async()=>{
    const cases=await corpus();
    for(const c of cases) {
      assert.throws(()=>compile(c.source), error=>
        error.message === 'error: program v2: void function effects require checked statement lowering at 3:5', c.id);
    }
    // A passing characterization test is NOT a runtime parity pass.
    console.log(JSON.stringify({profile,status:'UNSUPPORTED',inputs:6,rejected:6,emitted:0,executed:0,parityPassed:0}));
  });
}

test('compiler positive control emits and executes an admitted scalar program',async()=>{
  const emitted=compileProgramV2('pub fnc main(): int { return 42; }');
  const module=await import('data:text/javascript;charset=utf-8,'+encodeURIComponent(emitted));
  assert.equal(module.main(),42n);
});
