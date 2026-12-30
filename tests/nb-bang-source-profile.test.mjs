import test from 'node:test';
import assert from 'node:assert/strict';
import {writeFile,unlink} from 'node:fs/promises';
import {compileNbBangV1 as compile} from '@atto-lang/source-js/nb-bang-v1';
const ch='const Channel<int> ch = Channel.new<int>(1); ';
const source=body=>'pub suspends fnc main(): int { '+body+' }';
let serial=0;
async function run(s){const file=new URL('./.nb-bang-source-'+process.pid+'-'+serial+++'.mjs',import.meta.url);await writeFile(file,compile(s),{flag:'wx'});try{return await (await import(file.href)).main();}finally{await unlink(file);}}
test('production lexer to executable ESM: all dispositions and directional operators',async()=>{
  const bodies=[ch+'const Future<int> f = nb! readch ch; nb! writech ch, 42; return await f;',ch+'nb! (ch << 7); await (nb! (<< ch)); nb! (42 >> ch); const int v = await (nb! (<< ch)); return v;',ch+'await (nb! writech ch, 1); const Future<void> f = nb! writech ch, 42; await (nb! readch ch); await f; return await (nb! readch ch);',ch+'nb! readch ch; nb! writech ch, 3; return 42;'];
  for(const body of bodies)assert.equal(await run(source(body)),42n);
  assert.equal(await run('/* nested /* nb! select */ */\npub susp fnc main(): int {\n'+bodies[0]+'\n}'),42n);
});
test('production lexer preserves contiguous bang, operator boundaries and typed failure',()=>{
  for(const body of [ch+'nb /*comment*/ ! readch ch; return 0;',ch+'nb ! readch ch; return 0;',ch+'nb!= readch ch; return 0;',ch+'nb!eq readch ch; return 0;',ch+'nb! select; return 0;',ch+'nb! (ch < /*x*/ < 1); return 0;',ch+'nb! writech ch, true; return 0;',ch+'const int v = nb! readch ch; return v;',ch+'nb! writech ch, "nb!"; return 0;'])assert.throws(()=>compile(source(body)),/E_NB_PROFILE/);
});
