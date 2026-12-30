import assert from 'node:assert/strict';
import {readFileSync,readdirSync} from 'node:fs';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {compileProgramV2} from '../src/program-v2.mjs';
import {compileAttachedStruct} from '../src/attached-struct-v1.mjs';
// node scripts/virtual-construction.mjs <fixture-directory> <path-to-frontend-attoc>
const [, ,root,attoc]=process.argv;
assert.ok(root&&attoc,'expected shared fixture directory and attoc executable');
const raw=readFileSync(join(root,'manifest.tsv'),'utf8');
const manifest=raw.trim().split('\n').map(l=>l.split('\t'));
assert.equal(manifest.length,20);
assert.deepEqual(manifest.map(r=>r[0]).sort(),readdirSync(root).filter(n=>n.endsWith('.atto')).sort());
// atto-platform-conformance 7d639757bef2351dd8353f49e60d3078226669bb
const digest=createHash('sha256').update(raw);
for(const [name] of manifest)digest.update(readFileSync(join(root,name)));
assert.equal(digest.digest('hex'),'ff263e9e7930f4140fea26d2a78810e983414023a82fd254671e1bd30d9908c9');
for(const [name,e,...rest] of manifest){
  assert.match(name,/^(class|struct)-[a-z]+\.atto$/);
  assert.equal(rest.length,0);
  assert.match(e,/^(42|reject)$/);
  const path=join(root,name);
  const source=readFileSync(path,'utf8');
  const compile=name.startsWith('class-')?compileProgramV2:compileAttachedStruct;
  const r=spawnSync(attoc,[path],{timeout:10000});
  if(e==='reject'){
    assert.equal(r.status,1,name);
    assert.equal(r.stdout.length,0,name);
    assert.match(String(r.stderr),/E_[A-Z]+/,name);
    assert.throws(()=>compile(source),name.startsWith('class-')?/error: program v2:/:/E_ATTACHED_STRUCT:/,name);
    console.log(name,'reject');
  }else{
    assert.equal(r.status,0,String(r.stderr));
    const guest=new WebAssembly.Instance(new WebAssembly.Module(r.stdout),{});
    assert.equal(guest.exports.main(),BigInt(e),name);
    assert.equal(guest.exports.panic_code.value,0,name);
    const module=await import('data:text/javascript;base64,'+Buffer.from(compile(source)).toString('base64'));
    assert.equal(module.main(),BigInt(e),name);
    console.log(name,e);
  }
}
