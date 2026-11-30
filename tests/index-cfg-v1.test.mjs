import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {indexCfgV1,indexFactsV1,indexCallGraphV1} from '../src/index-facts-v1.node.mjs';
import {compileAttoScalarV1} from '../src/program-v2.mjs';

const chain='fnc increment(int input): int { return input + 1; }\nfnc twice(int input): int { return input + input; }\nfnc main(): int { return twice(increment(10)); }\n';
test('canonical CFG comes from checked program-v2 IR, not legacy wrap model',()=>{
  const before=compileAttoScalarV1(chain);
  const out=indexCfgV1(chain,'src/μ.atto');
  const doc=JSON.parse(out);
  assert.equal(doc.schema,'atto-index-scalar-cfg-v1');
  assert.equal(doc.source_sha256,createHash('sha256').update(chain).digest('hex'));
  assert.equal(doc.functions[0].blocks[0].ops[2].op,'CheckedAdd');
  const main=doc.functions.find(f=>f.name==='main').blocks[0];
  assert.deepEqual(main.ops.map(o=>o.op),['ConstantI64','Call','Call']);
  assert.deepEqual(main.ops[2].args,[1]);
  assert.equal(main.term.value,2);
  assert.equal(indexCfgV1(chain,'src/μ.atto'),out);
  assert.equal(compileAttoScalarV1(chain),before);
});
test('checked arithmetic opcode identity and unsupported forms',()=>{
  for(const [operator,op] of [['+','CheckedAdd'],['-','CheckedSubtract'],['*','CheckedMultiply'],['/','CheckedDivide']]){
    const src='fnc main(): int { return 40 '+operator+' 2; }';
    assert.equal(JSON.parse(indexCfgV1(src,'main.atto')).functions[0].blocks[0].ops[2].op,op);
  }
  for(const source of ['fnc main(): int { return 5 % 2; }','fnc main(): int { return unknown(1); }',
    'fnc main(): int { const x = 4; return x; }'])
    assert.throws(()=>indexCfgV1(source,'main.atto'));
  for(const unit of ['../main.atto','main.ores','src//main.atto'])assert.throws(()=>indexCfgV1(chain,unit));
});

test('canonical public main CFG matches actual checked ESM guest operations',async()=>{
  for(const [expr,op] of [['40 + 2','CheckedAdd'],['44 - 2','CheckedSubtract'],['6 * 7','CheckedMultiply'],['84 / 2','CheckedDivide']]){
    const source='pub fnc main(): int { return '+expr+'; }\n';
    const cfg=JSON.parse(indexCfgV1(source,'scalar.atto'));
    assert.equal(cfg.source_sha256,createHash('sha256').update(source).digest('hex'));
    const fn=cfg.functions.find(f=>f.name==='main');
    assert.deepEqual(fn.blocks[0].ops.map(x=>x.op),['ConstantI64','ConstantI64',op]);
    assert.deepEqual([fn.blocks[0].ops[2].left,fn.blocks[0].ops[2].right],[0,1]);
    assert.equal(fn.blocks[0].term.value,2);
    const esm=compileAttoScalarV1(source);
    const ns=await import('data:text/javascript;charset=utf-8,'+encodeURIComponent(esm));
    assert.equal(ns.main(),42n);
    // Existing declaration and direct-call profiles are intentionally unchanged.
    assert.throws(()=>indexFactsV1(source,'scalar.atto'));
    assert.throws(()=>indexCallGraphV1(source,'scalar.atto'));
  }
});

test('public checked guest preserves intermediate overflow and divide-by-zero',async()=>{
  for(const [expr,op,diagnostic] of [
    ['(9223372036854775807 + 1) - 1','CheckedAdd',/ORES_I64_OVERFLOW/],
    ['42 / 0','CheckedDivide',/ORES_I64_DIVISION_BY_ZERO/]
  ]){
    const source='pub fnc main(): int { return '+expr+'; }\n';
    const cfg=JSON.parse(indexCfgV1(source,'failure.atto'));
    assert.ok(cfg.functions[0].blocks[0].ops.some(x=>x.op===op));
    const ns=await import('data:text/javascript;charset=utf-8,'+encodeURIComponent(compileAttoScalarV1(source)));
    assert.throws(()=>ns.main(),diagnostic);
  }
});

test('public CFG admission remains closed root and scalar only',()=>{
  for(const source of ['pub fnc main(): int { return 5 % 2; }',
    'pub fnc main(): int { return missing(1); }',
    'pub fnc main(): int { const x = 4; return x; }'])
    assert.throws(()=>indexCfgV1(source,'main.atto'));
});
