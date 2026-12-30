import test from 'node:test';
import assert from 'node:assert/strict';
import {checkPortableUnresolvedName as check,compileToIR} from '../src/compiler.mjs';
import {mkdtempSync,writeFileSync,readFileSync,rmSync,readdirSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
const valid='pub fnc main(): int { return 42; }';
const invalid='pub fnc main(): int { return missing; }';
test('compiler-owned fact and closed portable outcome',()=>{
  assert.throws(()=>compileToIR(invalid),e=>e.name==='CompileError'&&e.unresolvedName.subject==='missing'&&e.unresolvedName.kind==='value'&&/^error: unresolved identifier missing/.test(e.message));
  assert.throws(()=>compileToIR('pub fnc main(): int { return missing(); }'),e=>e.unresolvedName.kind==='call');
  assert.deepEqual(check(valid,'main.atto'),{exitCode:0,record:null});
  for(const prefix of ['', '// missing é 😀\r\n','/* missing α 😀 */ ']) {
    const source=prefix+invalid;
    const r=check(source,'main.atto');
    const startByte=Buffer.byteLength(source.slice(0,source.lastIndexOf('missing')));
    assert.equal(r.exitCode,1);
    assert.equal(r.record.code,'ATTO-E-NAME-UNRESOLVED');
    assert.equal(r.record.subject,'missing');
    assert.deepEqual(r.record.primary,{file:'main.atto',startByte,endByte:startByte+7});
  }
  for(const source of ['pub fnc main(): int { return missing(); }','pub fnc main(): int { return missing+1; }','pub fnc main(): int { return ; }'])
    assert.equal(check(source,'main.atto').exitCode,2);
  assert.equal(check(invalid,'../main.atto').exitCode,2);
});
test('actual CLI check has strict channel and outcome separation',t=>{
  const dir=mkdtempSync(join(tmpdir(),'atto-js-portable-diag-'));t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const path=join(dir,'main.atto');
  const cli=fileURLToPath(new URL('../bin/oreslang-jsc.mjs',import.meta.url));
  for(const [source,status] of [[valid,0],[invalid,1],['pub fnc main(): int { return ; }',2]]) {
    writeFileSync(path,source);
    const r=spawnSync(process.execPath,[cli,'--diagnostic-format=jsonl','--check',path],{encoding:'utf8'});
    assert.equal(r.status,status,r.stderr);assert.equal(r.stdout,'');
    if(status===0)assert.equal(r.stderr,'');
    else {assert.equal(r.stderr.split('\n').length,2);assert.equal(JSON.parse(r.stderr).schemaVersion,1);}
    assert.deepEqual(readdirSync(dir),['main.atto']);
  }
});

test('bounded compiler coordinate and admission census',()=>{
  let cases=0;
  for(const ending of ["\n","\r","\r\n","\u0085","\u2028","\u2029"])
  for(const comment of ["","é","😀","αβ","漢字","missing","é missing 😀"])
  for(const name of ["missing","missing2","_other","m".repeat(128)]){
    const prefix="// "+comment+ending+"pub fnc main(): int { /* "+name+" */"+ending+" return ";
    const source=prefix+name+"; }";
    const r=check(source,"main.atto");
    const startByte=Buffer.byteLength(prefix);
    assert.equal(r.exitCode,1);
    assert.equal(r.record.code,"ATTO-E-NAME-UNRESOLVED");
    assert.equal(r.record.subject,name);
    assert.deepEqual(r.record.primary,{file:"main.atto",startByte,endByte:startByte+name.length});
    assert.deepEqual(check(prefix+"42; }","main.atto"),{exitCode:0,record:null});
    assert.equal(check(prefix+name+"(); }","main.atto").exitCode,2);
    cases++;
  }
  assert.equal(cases,168);
});

test('shared fixture pair, exact source bytes and native CLI projection',t=>{
  const dir=mkdtempSync(join(tmpdir(),'atto-js-shared-diag-'));t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const cli=fileURLToPath(new URL('../bin/oreslang-jsc.mjs',import.meta.url));
  const pair=[
    ['valid.atto',"pub fnc main(): int {\n  return 42;\n}\n",'91461e385533781a5fc596f5c6f75e963ff14a5d',0],
    ['unresolved.atto',"pub fnc main(): int {\n  return nonexistent_symbol;\n}\n",'e65dd35a794dad4d27f853f4231ba9f7e76b0ece',1]
  ];
  for(const [file,source,blob,exit] of pair){
    const bytes=Buffer.from(source,'utf8');
    assert.equal(createHash('sha1').update('blob '+bytes.length+'\0').update(bytes).digest('hex'),blob);
    const path=join(dir,file);writeFileSync(path,bytes);
    const result=spawnSync(process.execPath,[cli,'--diagnostic-format=jsonl','--check',file],{cwd:dir,encoding:'utf8'});
    assert.equal(result.status,exit,result.stderr);assert.equal(result.stdout,'');
    if(exit===0)assert.equal(result.stderr,'');
    else assert.deepEqual(JSON.parse(result.stderr),{"schemaVersion":1,"code":"ATTO-E-NAME-UNRESOLVED","severity":"error","phase":"resolve","message":"Cannot resolve name 'nonexistent_symbol'.","subject":"nonexistent_symbol","primary":{"file":"unresolved.atto","startByte":31,"endByte":49},"related":[],"fixes":[]});
    assert.deepEqual(readFileSync(path),bytes);
  }
  assert.deepEqual(readdirSync(dir).sort(),['unresolved.atto','valid.atto']);
});

test('malformed transport stays distinct from semantic rejection in API and actual CLI',t=>{
  const dir=mkdtempSync(join(tmpdir(),'atto-js-transport-'));t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const path=join(dir,'main.atto');
  const cli=fileURLToPath(new URL('../bin/oreslang-jsc.mjs',import.meta.url));
  for(const source of ['\uFEFF'+valid,'// \0 comment\n'+valid,'// \0 comment\n'+invalid]){
    const result=check(source,'main.atto');
    assert.equal(result.exitCode,2);assert.equal(result.record.code,'ATTO-E-IO');
    writeFileSync(path,source);
    const r=spawnSync(process.execPath,[cli,'--diagnostic-format=jsonl','--check',path],{encoding:'utf8'});
    assert.equal(r.status,2);assert.equal(r.stdout,'');assert.equal(JSON.parse(r.stderr).code,'ATTO-E-IO');
    assert.equal(readFileSync(path,'utf8'),source);
    assert.deepEqual(readdirSync(dir),['main.atto']);
  }
});
