// node scripts/virtual-struct-parity.mjs <virtual-construction-v1 directory> <attoc>
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {readFileSync,writeFileSync,lstatSync,mkdtempSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {runInNewContext} from 'node:vm';
import {compileAttachedStruct} from '../src/attached-struct-v1.mjs';

const [, ,root,attoc]=process.argv;
assert.ok(process.argv.length===4 && lstatSync(root).isDirectory(),'expected fixture root and attoc');
const suites=[
  ['fieldwise-and-nontrailing-v1.json','0134a6b0d8130893093da67a42254d13925c4c5c5959354442dabb47cbae5fa4',8,10],
  ['named-overloads-v1.json','6c4fb9f00e52b7322347efbadab8e489c51938b5957e0065bffa341a137def38',26,20],
  ['nested-positional-v1.json','4819740d5f13ff0ddc1f64c72351b152a194edbf2c29d6f4f746423c41c71727',7,9]
];
const reasons=new Map([
  ['no-ctor',[/constructor identity/,'E_ARITY']],
  ['required',[/missing required parameter|missing argument/,'E_ARITY']],
  ['argument type',[/argument type/,'E_TYPE']],
  ['missing argument',[/missing argument/,'E_ARITY']],
  ['duplicate argument',[/duplicate argument/,'E_DUPLICATE']],
  ['unknown label',[/unknown label/,'E_ARGUMENT_LABEL']],
  ['positional after named',[/positional after named/,'E_SYNTAX']],
  ['ambiguous overload',[/ambiguous overload/,'E_AMBIGUOUS']],
  ['inconsistent labels',[/inconsistent labels/,'E_ARGUMENT_LABEL']],
  ['nominal',[/shape field type mismatch|unknown shape owner/,'E_TYPE']],
  ['type',[/shape field type mismatch/,'E_TYPE']],
  ['arity',[/expected [,}]|missing positional fields/,'E_ARITY']],
  ['projection',[/unknown field/,'E_TYPE']],
  ['readonly',[/immutable receiver/,'E_BORROW_MUT_REQUIRED']]
]);
const temp=mkdtempSync(join(tmpdir(),'virtual-struct-'));
try {
  for(const [file,pin,positive,negative] of suites){
    const path=join(root,file);
    assert.ok(lstatSync(path).isFile());
    const bytes=readFileSync(path);
    assert.equal(createHash('sha256').update(bytes).digest('hex'),pin,file);
    const {cases}=JSON.parse(bytes);
    assert.equal(new Set(cases.map(c=>c.id)).size,cases.length);
    let yes=0,no=0;
    for(const {source,id,expect,result,reason} of cases){
      assert.match(id,/^[a-z0-9-]+$/);
      const input=join(temp,id+'.atto'),out=join(temp,id+'.wasm');
      writeFileSync(input,source,{flag:'wx'});
      const proc=spawnSync(attoc,[input,'-o',out],{encoding:'utf8',timeout:15000,killSignal:'SIGKILL'});
      assert.ifError(proc.error);
      assert.equal(proc.signal,null,id);
      assert.equal(proc.stdout,'',id);
      const build=()=>compileAttachedStruct(source,{omissionDefaults:true});
      if(expect==='reject'){
        assert.ok(reasons.has(reason),id);
        const [js,code]=reasons.get(reason);
        assert.throws(build,e=>e.message.startsWith('E_ATTACHED_STRUCT: ')&&js.test(e.message),id);
        assert.equal(proc.status,1,id);
        assert.throws(()=>lstatSync(out),{code:'ENOENT'},id);
        assert.equal(proc.stderr.trim().slice(input.length).match(/^:\d+:\d+: (E_[A-Z_]+): .+$/)?.[1],code,id);
        no++;
      }else{
        assert.equal(expect,'return');
        assert.equal(proc.status,0,id+' '+proc.stderr);
        const module=new WebAssembly.Module(readFileSync(out));
        assert.deepEqual(WebAssembly.Module.imports(module),[]);
        const {main,panic_code}=new WebAssembly.Instance(module).exports;
        assert.equal(runInNewContext('main()',{main},{timeout:5000}),BigInt(result),id);
        assert.equal(panic_code.value,0,id);
        const guest=await import('data:text/javascript;base64,'+Buffer.from(build()).toString('base64')+'#'+id);
        assert.equal(guest.main(),BigInt(result),id);
        yes++;
      }
    }
    assert.deepEqual([yes,no],[positive,negative]);
    console.log('PASS JS + Wasm',file,{yes,no});
  }
} finally {
  rmSync(temp,{force:true,recursive:true});
}
