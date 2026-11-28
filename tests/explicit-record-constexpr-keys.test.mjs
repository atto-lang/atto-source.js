import test from 'node:test';
import assert from 'node:assert/strict';
import {CompileError,compileToIR,compileIR} from '../src/compiler.mjs';
const src=body=>'pub fnc main(): int { '+body+' }';
async function run(body){
  const js=compileIR(compileToIR(src(body)));
  const mod=await import('data:text/javascript;base64,'+Buffer.from(js).toString('base64'));
  return mod.main();
}
test('explicit Record key quote profiles and exact punctuation',async()=>{
  for(const q of ['"foo"',"'foo'",'`foo`']){
    assert.equal(await run('const Record r=(:, '+q+'=42);return r.foo;'),42n);
    assert.equal(await run('const Record r=.{'+q+'=42};return r.foo;'),42n);
  }
  assert.equal(await run('const r=.{`Content-Type`=40, `first name`=2};return r["Content-Type"]+r["first name"];'),42n);
  assert.equal(await run('const r=.{`Foo`=40, `foo`=1, `foo `=1};return r.Foo+r.foo+r["foo "];'),42n);
  assert.equal(await run('const r=.{`Alice\'s "favorite"`=42};return r[`Alice\'s "favorite"`];'),42n);
});
test('constexpr bracket and template keys share exact identity and generated IR',async()=>{
  const prefix='const foo="xyz";const Record r=';
  const forms=['.{`xyz`=42}','.{[foo]=42}','.{`${foo}`=42}','.{["xyz"]=42}'];
  const baseline=compileToIR(src(prefix+forms[0]+';return r.xyz;'));
  for(const form of forms){
    const body=prefix+form+';return r.xyz;';
    assert.deepEqual(compileToIR(src(body)),baseline,form);
    assert.equal(await run(body),42n,form);
  }
  assert.equal(await run('const foo="xyz";const r=.{`pre-${foo}`=42};return r["pre-xyz"];'),42n);
  assert.equal(await run('const foo="xyz";const r=.{[foo]=42};return r[foo];'),42n);
});
test('escaped labels preserve exact bytes and distinguish composed Unicode',async()=>{
  assert.equal(await run(String.raw`const r=.{"\u0078"=42};return r.x;`),42n);
  assert.equal(await run('const r=.{`é`=40, `é`=2};return r["é"]+r["é"];'),42n);
  assert.equal(await run('const r=.{`\\${x}`=42};return r["${x}"];'),42n);
  assert.equal(await run('const r=.{`a\\`b`=42};return r["a`b"];'),42n);
  assert.equal(await run(String.raw`const r=.{"\ud83d\ude00"=42};return r["😀"];`),42n);
});
test('duplicate, unsupported dynamic and wrong-domain keys fail closed',()=>{
  for(const [body,diagnostic] of [
    ['const foo="xyz";const r=.{[foo]=1,`xyz`=2};return 0;',/E_DUPLICATE_FIELD/],
    ['const foo="xyz";const r=.{`${foo}`=1,[foo]=2};return 0;',/E_DUPLICATE_FIELD/],
    [String.raw`const r=.{"\u0078"=1,x=2};return 0;`,/E_DUPLICATE_FIELD/],
    ['const a=.{x=1};const r=.{...a,x=2};return 0;',/E_DUPLICATE_FIELD/],
    ['const a=.{x=1};const r=.{...a,...a};return 0;',/E_DUPLICATE_FIELD/],
    ['const a=.{x=1};const r=.{x=2,...a};return 0;',/E_RECORD_SPREAD/],
    ['const r=.{[42]=1};return 0;',/E_RECORD_KEY_TYPE/],
    ['const foo=42;const r=.{[foo]=1};return 0;',/E_RECORD_KEY_CONST/],
    ['const r=.{`${missing}`=1};return 0;',/E_RECORD_KEY_CONST/],
    ['const r=.{`${1+2}`=1};return 0;',/E_RECORD_KEY_CONST/],
    ['const r=(:,`Content-Type`=1);return 0;',/E_RECORD_LABEL/],
    ['const r=(:,"first name"=1);return 0;',/E_RECORD_LABEL/],
    [String.raw`const r=.{"\u0000"=1};return 0;`,/E_RECORD_KEY_DOMAIN/],
    ['const r=.{`x`=1};return r["missing"];',/E_NO_FIELD/],
  ])assert.throws(()=>compileToIR(src(body)),e=>e instanceof CompileError&&diagnostic.test(e.message),body);
});
