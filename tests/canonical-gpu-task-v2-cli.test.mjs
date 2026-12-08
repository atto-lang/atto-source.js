import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,writeFileSync,mkdtempSync,rmSync,existsSync,readdirSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawnSync} from 'node:child_process';

const cli=fileURLToPath(new URL('../bin/oreslang-jsc.mjs',import.meta.url));
const bytes=readFileSync(new URL('../contracts/v2/cpu-gpu-task-unsupported-v2.json',import.meta.url));
const blob=createHash('sha1').update('blob '+bytes.length+'\0').update(bytes).digest('hex');
assert.equal(blob,'067d557ac02b85a9f1ea44811bf106a1529926de');
const cases=JSON.parse(bytes);
assert.equal(Object.keys(cases).length,10);

test('canonical execution domains fail closed in actual scalar CLI',()=>{
  const dir=mkdtempSync(join(tmpdir(),'atto-gpu-v2-'));
  try {
    const src=join(dir,'main.atto'), out=join(dir,'guest.mjs');
    const compile=()=>spawnSync(process.execPath,[cli,src,'--out='+out],{encoding:'utf8',timeout:20000,cwd:dir});
    writeFileSync(src,'pub fnc main():int{return 42;} // gpu cpu nb');
    const control=compile();
    assert.equal(control.error,undefined);
    assert.equal(control.status,0,control.stderr);
    assert.ok(readFileSync(out).length>0);
    rmSync(out);
    for(const [id,source] of Object.entries(cases)){
      writeFileSync(src,source);
      const result=compile();
      assert.equal(result.error,undefined,id);
      assert.equal(result.signal,null,id);
      assert.equal(result.status,1,id+': '+result.stderr);
      assert.equal(result.stdout,'',id);
      assert.equal(existsSync(out),false,id);
      assert.deepEqual(readdirSync(dir),['main.atto'],id);
      if(['cpu-sync-value','gpu-sync-value','gpu-cpu-gpu-nested','empty-gpu-task-reject'].includes(id)){
        assert.match(result.stderr,/execution domain '(cpu|gpu)'/i,id);
        assert.match(result.stderr,/no implicit CPU fallback/i,id);
      }else{
        assert.match(result.stderr,/E_UNSUPPORTED_TYPE|execution (domain|task)|legacy nb execution task/i,id);
      }
      console.log('JS_CANONICAL_GPU_REJECT_NO_ARTIFACT '+id);
    }
    console.log('JS_CANONICAL_GPU_PASS cases=10 scalar_controls=1 GPU_GUEST_NOT_EXECUTED');
  } finally {rmSync(dir,{recursive:true,force:true});}
});
