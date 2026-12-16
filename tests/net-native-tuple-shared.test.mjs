import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {mkdtemp,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {compileFunctionalPipelineSource as compile} from '../src/functional-pipelines.mjs';

const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const bytes=readFileSync(new URL('./fixtures/net-native-tuple-corpus-v1.json',import.meta.url));
const blob=createHash('sha1').update('blob '+bytes.length+'\0').update(bytes).digest('hex');
assert.equal(blob,'d9c3aa4bdb6df10b0a97d384fc5a0d9e7ab09aec');
const corpus=JSON.parse(bytes);
assert.equal(corpus.schema,'atto.net.scalar-tuple-guest.v1');
assert.deepEqual([corpus.positive.length,corpus.negative.length,corpus.overflow.length],[13,8,2]);
assert.equal(new Set([...corpus.positive,...corpus.negative,...corpus.overflow].map(c=>c.id)).size,23);
const compilerBytes=readFileSync(new URL('../src/functional-pipelines.mjs',import.meta.url));
console.log('SHARED_TUPLE_COMPILER_SOURCE_SHA256',sha(compilerBytes));
async function execute(js, check) {
  assert.equal(typeof js,'string');
  const artifact=Buffer.from(js,'utf8');
  const dir=await mkdtemp(join(tmpdir(),'atto-net-tuple-shared-'));
  try {
    const file=join(dir,'guest.mjs');
    await writeFile(file,artifact,{flag:'wx'});
    assert.deepEqual(readFileSync(file),artifact);
    const main=(await import(pathToFileURL(file).href)).main;
    assert.equal(typeof main,'function');
    await check(main);
    assert.deepEqual(readFileSync(file),artifact);
    return sha(artifact);
  } finally { await rm(dir,{recursive:true,force:true}); }
}
for(const c of corpus.positive) test('shared native tuple positive '+c.id,async t=>{
  const artifact=await execute(compile(c.source),main=>assert.equal(main(),BigInt(c.expected)));
  t.diagnostic('SHARED_TUPLE_PASS positive '+c.id+' '+sha(c.source)+' '+artifact);
});
const diagnosticCodes=['E_DUP_PARAM','E_ARITY','E_PATTERN','E_SYMBOL','E_TYPE','E_SYMBOL','E_PATTERN','E_UNSUPPORTED_TUPLE_VALUE'];
for(const [i,c] of corpus.negative.entries()) test('shared native tuple rejection '+c.id,t=>{
  let diagnostic;
  assert.throws(()=>compile(c.source),e=>{
    assert.equal(e.code,diagnosticCodes[i]);
    diagnostic=JSON.stringify({code:e.code,message:e.message});
    return true;
  });
  assert.equal(typeof diagnostic,'string');
  t.diagnostic('SHARED_TUPLE_PASS negative '+c.id+' '+sha(c.source)+' '+sha(diagnostic));
});
for(const c of corpus.overflow) test('shared native tuple overflow '+c.id,async t=>{
  // Compile once and hash the exact module whose main traps at execution.
  const artifact=await execute(compile(c.source),main=>{
    assert.throws(()=>main(),e=>e instanceof RangeError&&e.message==='E_OVERFLOW');
  });
  t.diagnostic('SHARED_TUPLE_PASS overflow '+c.id+' '+sha(c.source)+' '+artifact);
});
