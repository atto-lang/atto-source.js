import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {mkdtemp,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {compileFunctionalPipelineSource as compile} from '../src/functional-pipelines.mjs';

const bytes=readFileSync(new URL('./fixtures/net-native-tuple-corpus-v1.json',import.meta.url));
const blob=createHash('sha1').update('blob '+bytes.length+'\0').update(bytes).digest('hex');
assert.equal(blob,'d9c3aa4bdb6df10b0a97d384fc5a0d9e7ab09aec');
const corpus=JSON.parse(bytes);
assert.equal(corpus.schema,'atto.net.scalar-tuple-guest.v1');
assert.deepEqual([corpus.positive.length,corpus.negative.length,corpus.overflow.length],[13,8,2]);
async function execute(source) {
  const js=compile(source);
  const dir=await mkdtemp(join(tmpdir(),'atto-net-tuple-shared-'));
  try {
    const file=join(dir,'guest.mjs');
    await writeFile(file,js);
    return (await import(pathToFileURL(file).href)).main();
  } finally { await rm(dir,{recursive:true,force:true}); }
}
for(const c of corpus.positive) test('shared native tuple positive '+c.id,async()=>{
  assert.equal(await execute(c.source),BigInt(c.expected));
});
for(const c of corpus.negative) test('shared native tuple rejection '+c.id,()=>{
  assert.throws(()=>compile(c.source),e=>typeof e.code==='string'&&e.code.startsWith('E_'));
});
for(const c of corpus.overflow) test('shared native tuple overflow '+c.id,async()=>{
  // Require successful code generation; the overflow must occur when executing the guest.
  const js=compile(c.source);
  assert.equal(typeof js,'string');
  await assert.rejects(execute(c.source),/E_OVERFLOW/);
});
