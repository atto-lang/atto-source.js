import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {createRequiredOperationScope as scope} from '../src/required-operation-scope-v1.mjs';
import {finishRequiredRoot as finish} from '../src/required-root-shutdown.node.mjs';

const runChild=source=>spawnSync(process.execPath,['--input-type=module','-e',source],{
  cwd:new URL('..',import.meta.url),encoding:'utf8',timeout:3000
});
test('real Node child stays alive through pending read and physical output retirement',()=>{
  const r=runChild(`
    import {createRequiredOperationScope as scope} from './src/required-operation-scope-v1.mjs';
    import {finishRequiredRoot as finish} from './src/required-root-shutdown.node.mjs';
    import {SelectableI64Channel as C} from './src/selectable-i64-channel.mjs';
    import {startRequiredI64Read as read} from './src/required-i64-operation-v1.mjs';
    const s=scope(),c=new C(1),p=read(s,c,'discard');
    setTimeout(()=>{console.log('producer');c.tryWrite(42n);},30).unref();
    const out={shutdown(code){if(!p.retired||s.pending)throw Error('early output shutdown');console.log('shutdown',code);return {exitCode:code};},
      get quiescence(){return new Promise(r=>setTimeout(()=>{console.log('physical');r({ok:true});},30).unref());}};
    const result=await finish(s,out);console.log('done',result.required.failures);
  `);
  assert.equal(r.error,undefined);assert.equal(r.status,0,r.stderr);
  assert.equal(r.stdout.trim(),'producer\nshutdown 0\nphysical\ndone 0');
});
test('failure receipt selects nonzero exit and preserves explicit intended code',async()=>{
  for(const intended of [0,7]){
    const s=scope(),l=s.admit(),err=new Error('operation failed');
    l.settle('fault',err);l.retire();let seen;
    const result=await finish(s,{shutdown(code){seen=code;return {exitCode:code};},quiescence:Promise.resolve({ok:true})},intended);
    assert.equal(seen,intended||1);assert.equal(result.required.firstFailure,err);
    assert.equal(result.required.failures,1);assert.equal(result.physical.ok,true);
  }
});
test('logical failure waits for physical retirement',async()=>{
  const s=scope();let release,settled=false;
  const physical=new Promise(r=>release=r);
  const result=finish(s,{shutdown(){return {exitCode:74};},quiescence:physical}).then(x=>{settled=true;return x;});
  await new Promise(r=>setImmediate(r));assert.equal(settled,false);
  release({ok:true});assert.equal((await result).output.exitCode,74);
});
test('invalid policy rejects before sealing scope',async()=>{
  const s=scope();await assert.rejects(finish(s,{},256),RangeError);assert.equal(s.sealed,false);
});
