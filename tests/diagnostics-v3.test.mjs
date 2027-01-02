import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';
const tool = fileURLToPath(new URL('../bin/diagnostics-v3.mjs', import.meta.url));
const run = (input, unit='src/main.atto', sha='a'.repeat(40)) =>
  spawnSync(process.execPath,[tool,unit,sha],{input,encoding:'utf8',timeout:15000});

test('source-bound accepted and rejected reports',()=>{
  for (const [statement,code] of [['/* throw!x; */',null],['throw!x;', 'E_BANG_KEYWORD_WHITESPACE'],
      ['rt fail;', 'E_REMOVED_RT_FAIL']]) {
    const source='fnc main() : int {\r\n/* 🌊 */ '+statement+' return 1; }';
    const result=run(source);
    assert.equal(result.status,code ? 1 : 0,result.stderr);
    const report=JSON.parse(result.stdout);
    assert.equal(report.source_sha256,createHash('sha256').update(source).digest('hex'));
    assert.equal(report.outcome,code ? 'rejected' : 'accepted');
    assert.equal(report.backend,'js');
    assert.deepEqual(report.diagnostics.map(d=>d.code),code ? [code] : []);
    if (statement==='throw!x;') assert.deepEqual(report.diagnostics[0].position,{line:2,col:9});
  }
});
test('transport failures have no report',()=>{
  for(const args of [['','../bad.atto'],['','x.atto','0'.repeat(40)],[Buffer.from([255])],
      ['a'.repeat(65537)],['fnc main(']]) {
    const result=run(...args);
    assert.equal(result.status,2);
    assert.equal(result.stdout,'');
  }
});
