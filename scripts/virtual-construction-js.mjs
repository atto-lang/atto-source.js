// node scripts/virtual-construction-js.mjs <fixtures/virtual-construction-v1>
// JS-only check. The independent paired Wasm gate remains virtual-construction.mjs.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync,readdirSync,lstatSync} from 'node:fs';
import {join} from 'node:path';
import {compileProgramV2} from '../src/program-v2.mjs';
import {compileAttachedStruct} from '../src/attached-struct-v1.mjs';

const root=process.argv[2];
assert.ok(root&&process.argv.length===3,'expected one fixture directory');
const suites=[
  ['',20,'ff263e9e7930f4140fea26d2a78810e983414023a82fd254671e1bd30d9908c9'],
  ['positional',6,'253f11378b5b2531de6a7b7a52ef2b3f82f04e3aa15c0d9e4d9f548dc447076a'],
  ['overloads',13,'5bb0dff63e164d6faffd94474046f5e0b21f8c293fd0b560cc1aa74f8124e336']
];
// Generic syntax rejection must not satisfy an owner, arity or initialization case.
const reasons=new Map([
  ['class-kind.atto',/::make requires a value struct/],
  ['class-arity.atto',/constructor arity mismatch for Box/],
  ['class-unknown.atto',/unknown class Missing/],
  ['class-split.atto',/expected ;, found : at/],
  ['class-bare.atto',/expected \(, found \. at/],
  ['class-doubled.atto',/expected \(, found :: at/],
  ['struct-kind.atto',/::new requires an identity class/],
  ['struct-arity.atto',/constructor identity$/],
  ['struct-type.atto',/constructor identity$/],
  ['struct-unknown.atto',/unknown owner$/],
  ['struct-split.atto',/expected \($/],
  ['struct-bare.atto',/expected \($/],
  ['struct-doubled.atto',/cannot combine prefix and qualified construction/],
  ['struct-incomplete.atto',/missing initialization$/],
  ['missing.atto',/expected ,$/],
  ['extra.atto',/expected }$/],
  ['types.atto',/shape field type mismatch$/],
  ['no-fallback.atto',/constructor identity$/],
  ['tie.atto',/ambiguous overload constructor/],
  ['method-tie.atto',/ambiguous overload add/],
  ['delegate-tie.atto',/ambiguous overload constructor/],
  ['duplicate.atto',/duplicate constructor/],
  ['delegate-cycle.atto',/constructor delegation cycle/]
]);
let executed=0,rejected=0;
for(const [suite,count,pin] of suites){
  const dir=join(root,suite);
  assert.ok(lstatSync(dir).isDirectory());
  const read=name=>{
    const path=join(dir,name);
    assert.ok(lstatSync(path).isFile(),path);
    return readFileSync(path);
  };
  const raw=read('manifest.tsv');
  const digest=createHash('sha256').update(raw);
  const rows=raw.toString().trimEnd().split('\n').map(line=>line.split('\t'));
  assert.equal(rows.length,count);
  assert.deepEqual(rows.map(([name])=>name).sort(),readdirSync(dir).filter(n=>n.endsWith('.atto')).sort());
  const cases=rows.map(([name,expected,...extra])=>{
    assert.match(name,/^[a-z-]+\.atto$/);
    assert.equal(extra.length,0);
    assert.match(expected,/^(reject|[0-9]+)$/);
    const bytes=read(name);
    digest.update(bytes);
    return [name,expected,bytes.toString()];
  });
  assert.equal(digest.digest('hex'),pin,'fixture identity: '+suite);
  for(const [name,expected,source] of cases){
    const isClass=name.startsWith('class-');
    const compile=()=>isClass?compileProgramV2(source):compileAttachedStruct(source,
      suite==='overloads'?{omissionDefaults:true,constructorDelegation:true}:{});
    if(expected==='reject'){
      const reason=reasons.get(name);
      assert.ok(reason,name);
      assert.throws(compile,error=>{
        assert.match(error.message,isClass?/^error: program v2:/:/^E_ATTACHED_STRUCT:/,name);
        return reason.test(error.message);
      },name);
      rejected++;
    }else{
      const code=compile();
      assert.equal(code,compile(),name);
      const guest=await import('data:text/javascript;base64,'+Buffer.from(code).toString('base64')+'#'+name);
      assert.equal(guest.main(),BigInt(expected),name);
      executed++;
    }
  }
}
assert.deepEqual([executed,rejected],[16,23]);
console.log('JS virtual construction passed', {executed,rejected});
