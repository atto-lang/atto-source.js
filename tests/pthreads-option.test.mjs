import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {takePthreads} from '../src/pthreads-option.mjs';

const cli=fileURLToPath(new URL('../bin/oreslang-jsc.mjs',import.meta.url));
const run=(...args)=>spawnSync(process.execPath,[cli,...args],{encoding:'utf8'});

test('reads and removes --pthreads=N',()=>{
  assert.deepEqual(takePthreads(['a.atto']),{threads:4,rest:['a.atto']});
  for(const threads of [1,2,5,256])
    for(const args of [[`--pthreads=${threads}`,'a.atto'],['a.atto',`--pthreads=${threads}`]])
      assert.deepEqual(takePthreads(args),{threads,rest:['a.atto']});
  assert.deepEqual(takePthreads(['--','--pthreads=x']).rest,['--','--pthreads=x']);
});

test('refuses bad counts',()=>{
  for(const text of ['','0','257','-1','+5','05',' 5','5.0','four','5\n','99999999999999999999'])
    assert.throws(()=>takePthreads([`--pthreads=${text}`]),/^Error: E_PTHREADS: expected/,text);
  assert.throws(()=>takePthreads(['--pthreads','5']),/E_PTHREADS/);
  assert.throws(()=>takePthreads(['--pthreads=2','--pthreads=2']),/more than once/);
});

test('the command line treats every good count alike and exits with 2 for a bad one',()=>{
  const plain=run('--no-such-option');
  for(const threads of [1,4,5]) {
    const same=run(`--pthreads=${threads}`,'--no-such-option');
    assert.deepEqual([same.status,same.stdout,same.stderr],[plain.status,plain.stdout,plain.stderr]);
  }
  const bad=run('--pthreads=0');
  assert.deepEqual([bad.status,bad.stdout],[2,'']);
  assert.match(bad.stderr,/^E_PTHREADS: /);
});
