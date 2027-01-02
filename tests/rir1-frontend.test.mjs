import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,mkdtempSync,writeFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {extract_rir1,transpile_to_worker} from '../src/transpile-worker.mjs';
import {lowerRir1} from '../src/rir1.mjs';

const source=readFileSync(new URL('rir1.atto',import.meta.url),'utf8');
test('typed local XOR region agrees with normal worker and restores all locals',async t=>{
  const dir=mkdtempSync(join(tmpdir(),'rir1-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const {rir,initial,resultSlot}=extract_rir1(source);
  assert.equal(rir,'RIR1\nx01\nx20\nx32\n');
  assert.equal(resultSlot,3);
  const build=async (name,code)=>{
    const path=join(dir,name+'.mjs');
    writeFileSync(path,code);
    return import(pathToFileURL(path));
  };
  const worker=await build('worker',transpile_to_worker(source).module_source);
  const tenant=await worker.create_tenant({tenant:'rir',generation:1});
  const actual=await tenant.on_message();
  const {forward,inverse}=await build('step',lowerRir1(Buffer.from(rir)).module);
  const r=new BigUint64Array(initial);
  forward(r);
  assert.equal(actual.value,'-9223372036854775807');
  assert.equal(String(BigInt.asIntN(64,r[resultSlot])),actual.value);
  inverse(r);
  assert.deepEqual([...r],initial);
});
test('deny lossy updates, unchecked assumptions and nonlocal effects',()=>{
  for(const row of ['a ^^= a;', 'set a <- 0;', 'set a <- a + b;', 'set a <- c ^^ b;',
                    'a ^^= (b ^^ c);','set a <- a & b;','a ^^= 1;']) {
    const bad=source.replace('a ^^= b;',row);
    assert.doesNotThrow(()=>transpile_to_worker(bad));
    assert.throws(()=>extract_rir1(bad),{code:'E_RIR1_UNSUPPORTED'});
  }
  for(const bad of [source.replace('let int a','val int a'),
                    source.replace('return d','return a + d'),
                    source.replace('7;', 'sync task { return 7; };'),
                    source.replace('a ^^= b;', 'a ^^= b;'.repeat(255)),
                    source+' trailing'])
    assert.throws(()=>extract_rir1(bad));
});

test('signed literals preserve their bits without suppressing initialization traps',()=>{
  const high=1n<<63n;
  for(const signed of [-high,-high+1n,-1n,0n,1n,high-1n]) {
    const program=source.replace('a = 7;', 'a = '+signed+';');
    const {initial}=extract_rir1(program);
    assert.equal(BigInt.asIntN(64,initial[0]),signed);
  }
  for(const expr of ['-(-9223372036854775808)','-(1 + 2)','-(-1)']) {
    const program=source.replace('a = 7;', 'a = '+expr+';');
    assert.doesNotThrow(()=>transpile_to_worker(program));
    assert.throws(()=>extract_rir1(program),{code:'E_RIR1_UNSUPPORTED'});
  }
});

test('ordered operand slots and result slots survive extraction',()=>{
  const slots='abcd';
  const prefix=source.slice(0,source.indexOf('a ^^= b;'));
  for(const [i,a] of [...slots].entries()) for(const [j,b] of [...slots].entries()) {
    for(const update of [a+' ^^= '+b,'set '+a+' <- '+a+' ^^ '+b]) {
      const program=prefix+update+'; return '+a+'; }';
      if(i===j) {
        assert.throws(()=>extract_rir1(program),{code:'E_RIR1_UNSUPPORTED'});
        continue;
      }
      const {rir,resultSlot}=extract_rir1(program);
      assert.equal(rir,'RIR1\nx'+i+j+'\n');
      assert.equal(resultSlot,i);
    }
  }
});
