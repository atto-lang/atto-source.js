import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {writeFile,unlink} from 'node:fs/promises';
import {createRequiredOperationScope as scope} from '../src/required-operation-scope-v1.mjs';
import {compileNbBangTokens as compile} from '../src/nb-bang-profile-core.mjs';
function tokens(source){const t=[];for(const m of source.matchAll(/[A-Za-z_][A-Za-z_0-9]*|\d+|\S/g)){const value=m[0],before=source.slice(0,m.index);t.push({kind:/^\d/.test(value)?'int':/^[A-Za-z_]/.test(value)?'id':'sym',value,line:before.split('\n').length,col:m.index-before.lastIndexOf('\n')});}t.push({kind:'eof',value:'<eof>',line:1,col:source.length+1});return t;}
test('discarded pump failure interrupts a blocked consumed await in real Node child',async()=>{
  const file=new URL('../src/.nb-failfast-'+process.pid+'.mjs',import.meta.url);
  const source='pub suspends fnc main(): int { const Channel<int> a = Channel.new<int>(1); const Channel<int> b = Channel.new<int>(1); const Channel<int> c = Channel.new<int>(1); b.close(); nb! a >> b; return await (nb! readch c); }';
  await writeFile(file,compile(tokens(source)),{flag:'wx'});
  try{const child=spawnSync(process.execPath,['--input-type=module','-e',`const {main}=await import(${JSON.stringify(file.href)});try{await main();throw Error('unexpected success');}catch(e){if(e.message!=='E_PUMP_DESTINATION_CLOSED')throw e;console.log('original fault');}`],{encoding:'utf8',timeout:1500});assert.equal(child.error,undefined);assert.equal(child.status,0,child.stderr);assert.equal(child.stdout.trim(),'original fault');}finally{await unlink(file);}
});
test('fail-fast scope records first failure before requesting sibling cancellation and draining',async()=>{
  const s=scope(3,true),a=s.admit(),b=s.admit(),err=Error('original');let called=0;
  b.onCancel(()=>{called++;assert.equal(s.cancelled,true);assert.equal(s.drained,false);assert.equal(a.settle('ok'),false);b.settle('cancelled');b.retire();});
  assert.equal(a.settle('fault',err),true);assert.equal(called,1);assert.equal(s.pending,1);assert.equal(s.drained,false);a.retire();assert.deepEqual(await s.seal(),{failures:1,firstFailure:err});
});
test('default supervisor policy retains sibling work and validates opt-in',async()=>{
  const s=scope(),a=s.admit(),b=s.admit();let called=0;b.onCancel(()=>called++);a.settle('fault',Error('first'));a.retire();assert.equal(called,0);assert.equal(s.cancelled,false);b.settle('ok');b.retire();assert.equal((await s.seal()).failures,1);assert.throws(()=>scope(3,'true'),TypeError);
});
