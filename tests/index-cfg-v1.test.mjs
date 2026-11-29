import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {indexCfgV1} from '../src/index-facts-v1.node.mjs';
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
