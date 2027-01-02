import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,mkdtempSync,writeFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {extract_rir1,extract_rir2,transpile_to_worker} from '../src/transpile-worker.mjs';

const source=readFileSync(new URL('rir2.atto',import.meta.url),'utf8');
test('typed five-slot worker, canonical XOR region and exact inverse',async t=>{
  const dir=mkdtempSync(join(tmpdir(),'rir2-front-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const load=(name,code)=>{
    const file=join(dir,name+'.mjs');
    writeFileSync(file,code);
    return import(pathToFileURL(file));
  };
  assert.throws(()=>extract_rir1(source),{code:'E_RIR1_UNSUPPORTED'});
  const region=extract_rir2(source);
  assert.equal(region.rir,'RIR2 64 05\nx0001\nx0200\nx0402\nx0304\n');
  assert.equal(region.certificate,'INV2 64 05\nx0304\nx0402\nx0200\nx0001\n');
  assert.equal(region.resultSlot,3);
  const worker=await load('worker',transpile_to_worker(source).module_source);
  const tenant=await worker.create_tenant({tenant:'rir2',generation:1});
  const actual=await tenant.on_message();
  const {forward,inverse}=await load('region',region.module);
  const r=region.initial.slice(), high=1n<<63n;
  assert.deepEqual([...r],[7n,high,5n,3n,-1n+2n*high]);
  forward(r);
  assert.deepEqual([...r],[high+7n,high,high+2n,high-2n,high-3n]);
  assert.equal(String(BigInt.asIntN(64,r[region.resultSlot])),actual.value);
  inverse(r);
  assert.deepEqual(r,region.initial);
});

function program(count,steps=1) {
  const bindings=Array.from({length:count},(_,i)=>'let int n'+i+' = '+i+';');
  const update='n'+(count-1)+' ^^= n0;';
  return 'fnc main(): int {'+bindings.join(' ')+update.repeat(steps)+'return n0;}';
}
test('two through sixteen lexical slots, including double-digit IDs and 256 updates',()=>{
  for(let n=2;n<=16;n++) {
    const region=extract_rir2(program(n,256));
    const two=x=>String(x).padStart(2,'0');
    assert.equal(region.rir,'RIR2 64 '+two(n)+'\n'+('x'+two(n-1)+'00\n').repeat(256));
    assert.equal(region.resultSlot,0);
  }
});
test('fail closed on ownership, effects, cardinality and non-XOR operations',()=>{
  for(const bad of [program(1),program(17),program(2,0),program(2,257),
    source.replace('7;', '-(-9223372036854775808);'),
    source.replace('7;', 'sync task { return 7; };'),
    source.replace('return d;', 'return d + 1;'),
    source.replace('a ^^= b;', 'a ^^= a;'),
    source.replace('a ^^= b;', 'set a <- a + b;'),
    source.replace('a ^^= b;', 'set a <- b ^^ c;'),
    source.replace('a ^^= b;', 'set a <- 0;'),
    source.replace('a ^^= b;', 'a ^^= (c ^^ d);')])
    assert.throws(()=>extract_rir2(bad),{code:'E_RIR2_UNSUPPORTED'});
  assert.throws(()=>extract_rir2(source.replace('a ^^= b;', 'b ^^= a;')),
                {code:'E_IMMUTABLE_ASSIGNMENT'});
});
