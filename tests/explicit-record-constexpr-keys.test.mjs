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

test('bounded exhaustive key quote equivalence and exact identity',async()=>{
  // Independent source encoder, not the compiler's decoder. The finite
  // alphabet includes quote, escape, interpolation and Unicode boundaries.
  const alphabet=['a','A',' ',"'",'"','\x60','\\','$','{','}','é','e\u0301','😀'];
  const keys=['',...alphabet,...alphabet.flatMap(a=>alphabet.map(b=>a+b))];
  const unique=[...new Set(keys)];
  function quote(key,q){
    return q+[...key].map(ch=>ch==='\\'||ch===q||(q==='\x60'&&ch==='$')?'\\'+ch:ch).join('')+q;
  }
  for(const key of unique){
    const access='r['+quote(key,'"')+']';
    for(const q of ['"',"'","\x60"]){
      const body='const r=.{'+quote(key,q)+'=42};return '+access+';';
      assert.equal(await run(body),42n,JSON.stringify([key,q]));
    }
    const duplicate='const r=.{'+quote(key,'"')+'=1,'+quote(key,'\x60')+'=2};return 0;';
    assert.throws(()=>compileToIR(src(duplicate)),/E_DUPLICATE_FIELD/,JSON.stringify(key));
  }
  for(const left of ['',...alphabet])for(const right of ['',...alphabet]){
    if(left===right)continue;
    const a=quote(left,'\x60'),b=quote(right,'"');
    const body='const r=.{'+a+'=40,'+b+'=2};return r['+a+']+r['+b+'];';
    assert.equal(await run(body),42n,JSON.stringify([left,right]));
  }
  assert.equal(unique.length,183);
});

test('bounded constexpr string concatenation and normalized computed label refinement',async()=>{
  const prefix='const foo="xyz";const tail="_key";const Record r=';
  const forms=['(:, xyz_key=42)','(:,[foo+tail]=42)','(:,`${foo}_key`=42)','.{[foo+"_key"]=42}','.{`${foo}_key`=42}'];
  const baseline=compileToIR(src(prefix+forms[0]+';return r.xyz_key;'));
  for(const form of forms){
    const body=prefix+form+';return r.xyz_key;';
    assert.deepEqual(compileToIR(src(body)),baseline,form);
    assert.equal(await run(body),42n,form);
  }
  assert.equal(await run('const foo="first";const r=.{[foo+" name"]=42};return r[foo+" name"];'),42n);
  assert.equal(await run('const foo="x";const r=(:,[foo+"y"]:42);return r.xy;'),42n);
  for(const [body,diagnostic] of [
    ['const foo="first name";const r=(:,[foo]=1);return 0;',/E_RECORD_LABEL/],
    ['const foo="first name";const r=(:,`${foo}`=1);return 0;',/E_RECORD_LABEL/],
    ['const foo="return";const r=(:,[foo]=1);return 0;',/E_RECORD_LABEL/],
    ['const foo="x";const r=(:,[foo+"y"]=1,xy=2);return 0;',/E_DUPLICATE_FIELD/],
    ['const foo="x";const r=(:,`${foo}y`=1,[foo+"y"]=2);return 0;',/E_DUPLICATE_FIELD/],
    ['const foo="x";const r=.{[foo+42]=1};return 0;',/E_RECORD_KEY_TYPE/],
    ['const foo="x";const r=.{[foo+missing]=1};return 0;',/E_RECORD_KEY_CONST/],
    ['const r=.{['+Array(65).fill('"a"').join('+')+']=1};return 0;',/E_RECORD_KEY_DOMAIN/],
    ['const r=.{["'+'a'.repeat(1024)+'"+"x"]=1};return 0;',/E_RECORD_KEY_DOMAIN/],
  ])assert.throws(()=>compileToIR(src(body)),e=>e instanceof CompileError&&diagnostic.test(e.message),body);
});
