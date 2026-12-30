import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,mkdtempSync,writeFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {compileHostedDualStdioV1 as compile} from '../src/hosted-dual-stdio-v1.mjs';
import {DualStdioShutdown} from '../src/dual-stdio-shutdown.mjs';
const fixture=readFileSync(new URL('./fixtures/stdio-dual-endpoint-v1/main.atto',import.meta.url),'utf8');
const load=async s=>import('data:text/javascript;base64,'+Buffer.from(compile(s)).toString('base64'));
test('actual generated ESM guest with independent process descriptors',()=>{
 const b=Buffer.from(fixture);assert.equal(createHash('sha1').update('blob '+b.length+'\0').update(b).digest('hex'),'3f7e1c231231c4d85d1d22aace2e06743261e80b');
 const dir=mkdtempSync(join(tmpdir(),'atto-dual-'));
 try{
  const guest=join(dir,'guest.mjs');writeFileSync(guest,compile(fixture));
  const host=new URL('../src/dual-stdio-shutdown.mjs',import.meta.url).href;
  const run=spawnSync(process.execPath,['--input-type=module','-e',
   'import {main} from '+JSON.stringify(new URL('file://'+guest).href)+';import {DualStdioShutdown} from '+JSON.stringify(host)+';'+
   'const sink=s=>({write:t=>new Promise((resolve,reject)=>s.write(t,e=>e?reject(e):resolve())),flush:()=>Promise.resolve()});'+
   'const h=new DualStdioShutdown(sink(process.stdout),sink(process.stderr));const r=await main(h);await h.quiescence;process.exitCode=r.exitCode;'
  ],{timeout:10000,maxBuffer:65536});
  assert.ifError(run.error);assert.equal(run.signal,null);assert.equal(run.status,1);
  assert.deepEqual(run.stdout,Buffer.from('Hello\n'));assert.deepEqual(run.stderr,Buffer.from('Diagnostic\n'));
 }finally{rmSync(dir,{recursive:true,force:true});}
});
test('bounded admission pressure parks generated continuation and evaluates records once',{timeout:3000},async()=>{
 let open,entered;const release=new Promise(r=>open=r),started=new Promise(r=>entered=r);
 const out=[],err=[];
 const h=new DualStdioShutdown({write:async s=>{entered();await release;out.push(s);},flush:async()=>{}},
  {write:async s=>err.push(s),flush:async()=>{}},[1,32,1,32]);
 const g=await load('pub fnc main(): int { stdio.out.write_line("A"); process.stdout.write_line("B"); stdio.err.write_line("C"); return 1; }');
 const p=g.main(h);try{
  await started;await new Promise(r=>setTimeout(r,10));assert.equal(h.stdout.accounting.pendingRecords,1);
  assert.deepEqual(err,[]);assert.equal(h.stderr.accounting.acceptedRecords,0);
 }finally{open();}
 assert.equal((await p).exitCode,1);await h.quiescence;assert.deepEqual(out,['A\n','B\n']);assert.deepEqual(err,['C\n']);
});
test('rejected admission drains accepted prefix and retains failure cause',async()=>{
 const out=[],err=[];const h=new DualStdioShutdown({write:async s=>out.push(s),flush:async()=>{}},
 {write:async s=>err.push(s),flush:async()=>{}},[1,8,1,8]);
 const g=await load(fixture);const r=await g.main(h);
 assert.equal(r.exitCode,74);assert.equal(r.admissionFailure,'OVERSIZE');await h.quiescence;
 assert.deepEqual(out,['Hello\n']);assert.deepEqual(err,[]);
});
test('reject unsupported source and preserve explicit host capability',async()=>{
 for(const body of ['stdio.in.write_line("x");','stdio.err.write_line(42);','stdio.err.write_line();','stdio.out.write_line("a","b");','await stdio.err.write_line("x");','stdio.err.write("x");','process.out.write_line("x");','let int stdio=0;stdio.err.write_line("x");','stdio.out.write_line("x"); return 1; return 1;'])
  assert.throws(()=>compile('pub fnc main(): int { '+body+' return 1; }'));
 assert.throws(()=>compile(fixture+' pub fnc other(): int {return 0;}'));
 assert.equal(compile(fixture),compile(fixture.replace('stdio.out','process.stdout').replace('stdio.err','process.stderr')));
 const g=await load(fixture);await assert.rejects(()=>g.main({}),/trusted dual stdio host/);
});
