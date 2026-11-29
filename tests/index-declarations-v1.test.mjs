import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdtemp,writeFile,rm} from 'node:fs/promises';
import {spawnSync} from 'node:child_process';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {compile} from '../src/compiler.mjs';
import {indexDeclarationsV1} from '../src/index-declarations-v1.node.mjs';

const chain='fnc increment(int input): int { return input + 1; }\nfnc twice(int input): int { return input + input; }\nfnc main(): int { return twice(increment(10)); }\n';
const parse=text=>text.trim().split('\n').map(JSON.parse);

test('portable scalar-chain declaration projection from checked IR',()=>{
  const before=compile(chain),text=indexDeclarationsV1(chain,'src/scalar_chain.atto');
  const [header,...records]=parse(text);
  assert.equal(header.schema,'atto-index-facts-v1');
  assert.equal(header.unit,'src/scalar_chain.atto');
  assert.equal(header.source_sha256,createHash('sha256').update(chain).digest('hex'));
  assert.equal(header.compiler,'atto-source.js');
  assert.equal(header.outcome,'accepted');
  assert.equal(header.precision,'none');
  assert.deepEqual(records.filter(r=>r.kind==='function').map(r=>[r.id,r.qname,r.arity,r.owner,r.ret,r.suspends]),[
    ['increment/1','increment',1,'top','int',false],
    ['twice/1','twice',1,'top','int',false],
    ['main/0','main',0,'top','int',false]]);
  assert.deepEqual(records.filter(r=>r.kind==='binding').map(r=>[r.id,r.fn,r.name,r.type,r.param_index,r.mutable,r.role]),[
    ['increment/1#input@0','increment/1','input','int',0,false,'param'],
    ['twice/1#input@0','twice/1','input','int',0,false,'param']]);
  assert.equal(records.length,5);
  assert.ok(records.filter(r=>r.kind==='function').every(r=>r.coverage==='partial'&&r.gaps.length===2&&r.rejected===null));
  assert.equal(indexDeclarationsV1(chain,'src/scalar_chain.atto'),text);
  assert.equal(compile(chain),before,'facts must not alter emitted ESM');
});

test('multiple integer parameters retain their ordered identities',()=>{
  const source='fnc f(int a,int b,int c):int{return a-b+c;}';
  const records=parse(indexDeclarationsV1(source,'main.atto'));
  assert.deepEqual(records.filter(r=>r.kind==='binding').map(r=>[r.name,r.param_index]),[['a',0],['b',1],['c',2]]);
});

test('unsupported or invalid inputs fail closed',()=>{
  for(const source of [
    'fnc f(bool x):int{return 0;}',
    'fnc main():int{return missing(1);}',
    'fnc f(int x):int{return x;} fnc f(int y):int{return y;}',
    'define module sample as fnc main():int{return 1;} end',
    '\uFEFF'+chain, chain+'\0',chain+'\uD800'
  ])assert.throws(()=>indexDeclarationsV1(source,'main.atto'));
  for(const unit of ['../main.atto','/main.atto','src//main.atto','src/a:b.atto','a\\b.atto','a\n.atto','main.ores'])
    assert.throws(()=>indexDeclarationsV1(chain,unit));
});

test('real CLI emits only JSONL and rejects an invalid disk unit',async()=>{
  const dir=await mkdtemp(join(tmpdir(),'atto-index-v1-'));
  try {
    const input=join(dir,'main.atto');await writeFile(input,chain);
    const cwd=fileURLToPath(new URL('..',import.meta.url));
    const run=unit=>spawnSync(process.execPath,['bin/oreslang-jsc.mjs','--index-facts-v1',input,unit],{cwd,encoding:'utf8',timeout:10000});
    const good=run('src/scalar_chain.atto');
    assert.equal(good.status,0,good.stderr);
    assert.equal(good.stdout,indexDeclarationsV1(chain,'src/scalar_chain.atto'));
    const bad=run('../bad.atto');assert.notEqual(bad.status,0);assert.equal(bad.stdout,'');
    await writeFile(input,Buffer.concat([Buffer.from([0xef,0xbb,0xbf]),Buffer.from(chain)]));
    const bom=run('main.atto');assert.notEqual(bom.status,0);assert.equal(bom.stdout,'');
  } finally {await rm(dir,{recursive:true,force:true});}
});

test('canonical Unicode logical identity and byte boundaries match other producers',()=>{
  for(const unit of ['src/é.atto','src/模块.atto','src/a b.atto','src/a"b.atto','é'.repeat(509)+'.atto']){
    const [head]=parse(indexDeclarationsV1(chain,unit));
    assert.equal(head.unit,unit);
  }
  for(const unit of ['a\u0085.atto','a\uD800.atto','é'.repeat(510)+'.atto','src/./a.atto','src/a.atto/'])
    assert.throws(()=>indexDeclarationsV1(chain,unit));
});

test('header counts LF-delimited source lines like Rust and LLVM',()=>{
  const source='fnc main():int{\rreturn 42;\r}\r';
  assert.equal(parse(indexDeclarationsV1(source,'main.atto'))[0].lines,1);
  assert.equal(parse(indexDeclarationsV1(source.replaceAll('\r','\r\n'),'main.atto'))[0].lines,3);
});
