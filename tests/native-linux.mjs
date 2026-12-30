import {compileNativeNodeMain} from '../src/native-host.node.mjs';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {mkdtempSync,writeFileSync,readFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import assert from 'node:assert/strict';

const [root,manager] = process.argv.slice(2);
const helper = join(root,'build/pinned');
const store = mkdtempSync(join(tmpdir(),'atto-js-'));
try {
  for (const [pkg,symbol,a,b,answer] of [
    ['math','maximum','-9223372036854775808','9223372036854775807',9223372036854775807n],
    ['checked','divide','84','2',42n], ['bits','xor_pair','44','6',42n]
  ]) {
    const artifact = join(root,'build',pkg+'.so');
    const digest = createHash('sha256').update(readFileSync(artifact)).digest('hex');
    const source = 'import m from "native:'+pkg+'"; pub fnc main(): int { return m.'+symbol+'('+a+', '+b+'); }';
    const config = {mode:'standalone',helper,store,digest,profile:'regular',package:pkg,symbol,signature:'i64,i64->i64'};
    const manifest = join(store,'.atto.pkg.toml');
    const base = 'schema_version="1"\n[project]\nroot="."\nname="test"\nversion="1"\n[entrypoints]\nmain="main.atto"\n';
    const project = base+'[native]\n'+pkg+'="'+digest+'"\n';
    if (manager) {
      Object.assign(config,{mode:'project',manager,manifest});
      writeFileSync(join(store,'main.atto'),source);
      writeFileSync(manifest,project);
      execFileSync(manager,[manifest,'--profile','regular','--allow-native',pkg,digest,
        '--host',helper,store,'install',artifact]);
    } else {
      execFileSync(helper,['regular',pkg,pkg,digest,store,'install',artifact]);
    }
    const module = compileNativeNodeMain(source,config);
    assert.equal(await module.main(),answer);
    config.profile = 'tenant';
    await assert.rejects(module.main(),/E_NATIVE_DENIED/);
    config.profile = 'regular';
    if (manager) {
      writeFileSync(manifest,base);
      await assert.rejects(module.main(),/E_NATIVE_EXIT 2/);
      writeFileSync(manifest,project);
    }
    writeFileSync(join(store,digest),'invalid');
    await assert.rejects(module.main(),/E_NATIVE_EXIT 64/);
    console.log(pkg,symbol,answer);
  }
} finally { rmSync(store,{recursive:true,force:true}); }
