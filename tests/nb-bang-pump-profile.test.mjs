import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {writeFile,unlink} from 'node:fs/promises';
import {compileNbBangTokens as compile} from '../src/nb-bang-profile-core.mjs';
// Token fixture for the closed ASCII grammar, not the production lexer.
function tokens(source){const t=[];for(const m of source.matchAll(/[A-Za-z_][A-Za-z_0-9]*|\d+|\S/g)){const value=m[0],before=source.slice(0,m.index);t.push({kind:/^\d/.test(value)?'int':/^[A-Za-z_]/.test(value)?'id':'sym',value,line:before.split('\n').length,col:m.index-before.lastIndexOf('\n')});}t.push({kind:'eof',value:'<eof>',line:1,col:source.length+1});return t;}
const ch='const Channel<int> a = Channel.new<int>(2); const Channel<int> b = Channel.new<int>(1); ';
const source=body=>'pub suspends fnc main(): int { '+ch+body+' }';
let serial=0;
async function withModule(body,f){const file=new URL('../src/.nb-pump-'+process.pid+'-'+serial+++'.mjs',import.meta.url);await writeFile(file,compile(tokens(source(body))),{flag:'wx'});try{return await f(file);}finally{await unlink(file);}}
async function run(body){return withModule(body,async file=>(await import(file.href)).main());}
for(const syntax of ['nb! (b << a);','nb! (a >> b);','nb! b << a;','nb! a >> b;'])test('ordered pump with backpressure: '+syntax,async()=>{
  const body=syntax+' await (nb! writech a, 11); await (nb! writech a, 42); a.close(); await (nb! readch b); const int result = await (nb! readch b); await (nb! writech b, result); return await (nb! readch b);';
  assert.equal(await run(body),42n);
});
test('destination closure faults without successful return',async()=>{
  await assert.rejects(run('b.close(); nb! a >> b; return 42;'),/E_PUMP_DESTINATION_CLOSED/);
});
test('pump rejects alias and non-void value capture',()=>{
  for(const body of ['nb! a >> a; return 0;','nb! (a << a); return 0;','const Future<int> f = nb! (a >> b); return 0;','const int v = await (nb! (a >> b)); return 0;','nb! (a >> 3); return 0;','nb! (a < < b); return 0;','a.close(1); nb! a >> b; return 0;'])assert.throws(()=>compile(tokens(source(body))),/E_NB_PROFILE/);
});
test('required open pump keeps child alive until explicit cancellation',async()=>{
  await withModule('nb! a >> b; return 42;',async file=>{
    const child=spawnSync(process.execPath,['--input-type=module','-e',`const {main}=await import(${JSON.stringify(file.href)});const c=new AbortController();setTimeout(()=>c.abort(),40).unref();try{await main(c.signal);throw Error('unexpected success');}catch(e){if(e.message!=='E_REQUIRED_CANCELLED')throw e;console.log('cancelled');}`],{encoding:'utf8',timeout:3000});
    assert.equal(child.error,undefined);assert.equal(child.status,0,child.stderr);assert.equal(child.stdout.trim(),'cancelled');
  });
});
