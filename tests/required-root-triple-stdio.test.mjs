import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {createRequiredOperationScope as scope} from '../src/required-operation-scope-v1.mjs';
import {finishRequiredRoot as finish} from '../src/required-root-shutdown.node.mjs';
import {TripleStdioShutdown as Outputs} from '../src/dual-stdio-shutdown.mjs';

const endpoint=()=>({write:async()=>{},flush:async()=>{}});
test('real Node child drains required late writes on all three physical sinks',()=>{
  const child=spawnSync(process.execPath,['--input-type=module','-e',`
    import {createRequiredOperationScope as scope} from './src/required-operation-scope-v1.mjs';
    import {finishRequiredRoot as finish} from './src/required-root-shutdown.node.mjs';
    import {TripleStdioShutdown as Outputs} from './src/dual-stdio-shutdown.mjs';
    const s=scope(),lease=s.admit(),events=[];
    const endpoint=name=>({write:text=>new Promise(r=>setTimeout(()=>{events.push(name+':'+text);r();},10).unref()),
      flush:()=>new Promise(r=>setTimeout(()=>{events.push(name+':flush');r();},10).unref())});
    const o=new Outputs(endpoint('out'),endpoint('err'),endpoint('meta'));
    setTimeout(()=>{for(const k of ['out','err','meta']){if(!o.stdio[k].tryAdmitImmediate('late')?.ok)throw Error('sealed too soon');}
      lease.settle('ok');lease.retire();},20).unref();
    const r=await finish(s,o);console.log(JSON.stringify({events,result:r}));
  `],{cwd:new URL('..',import.meta.url),encoding:'utf8',timeout:3000});
  assert.equal(child.error,undefined);assert.equal(child.status,0,child.stderr);
  const {events,result}=JSON.parse(child.stdout);
  assert.equal(events.length,6);
  for(const k of ['out','err','meta'])assert.ok(events.indexOf(k+':late')>=0&&events.indexOf(k+':late')<events.indexOf(k+':flush'));
  assert.equal(result.output.exitCode,0);assert.equal(result.physical.ok,true);
});
test('logical output timeout cannot release root before physical active write exits',async()=>{
  const s=scope();let entered,release,settled=false;
  const started=new Promise(r=>entered=r),blocked=new Promise(r=>release=r);
  const o=new Outputs({write:()=>{entered();return blocked;},flush:async()=>{}},endpoint(),endpoint());
  assert.equal(o.stdout.tryAdmitImmediate('blocked').ok,true);await started;
  const result=finish(s,o,0,20).then(x=>{settled=true;return x;});
  await Promise.resolve();
  const logical=await o.shutdown(0,20);assert.equal(logical.stdout.code,'SHUTDOWN_TIMEOUT');
  assert.equal(settled,false);assert.equal(o.stdout.accounting.acceptedRecords,1);
  release();const r=await result;assert.equal(r.output.exitCode,74);assert.equal(r.physical.ok,true);
  assert.equal(o.stdout.accounting.acceptedRecords,0);
});
test('explicit stdmeta fallback shares stderr physical flush exactly once',async()=>{
  const s=scope(),writes=[];let flushes=0;
  const o=new Outputs(endpoint(),{write:async text=>writes.push(text),flush:async()=>{flushes++;}});
  const lease=s.admit();const result=finish(s,o);
  assert.equal(o.stderr.tryAdmitImmediate('error').ok,true);assert.equal(o.stdmeta.tryAdmitImmediate('metadata').ok,true);
  lease.settle('ok');lease.retire();const r=await result;
  assert.deepEqual(writes,['error','metadata']);assert.equal(flushes,1);
  assert.equal(r.output.stderr,r.output.stdmeta);assert.equal(r.output.exitCode,0);
});
