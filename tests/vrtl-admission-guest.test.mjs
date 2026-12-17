import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm,writeFile,readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {buildPackage} from '../src/build-package.mjs';
import {loadTrustedNodePackage} from '../src/load-trusted-package.node.mjs';
const hash=b=>createHash('sha256').update(b).digest('hex');
test('exact virtual device scalar guest',async()=>{
 const source=await readFile(new URL('./fixtures/vrtl-admission/vrtl_admission.atto',import.meta.url));
 const blob=createHash('sha1').update('blob '+source.length+'\0').update(source).digest('hex');
 assert.equal(blob,'87cbbdcabc55fb25ffda29c54519769fd7f0a339');
 const compiler=execFileSync('git',['rev-parse','HEAD'],{cwd:fileURLToPath(new URL('../',import.meta.url)),encoding:'utf8'}).trim();
 assert.match(compiler,/^[0-9a-f]{40}$/);
 if(process.env.VRTL_COMPILER_HEAD!==undefined) assert.equal(compiler,process.env.VRTL_COMPILER_HEAD);
 const dir=await mkdtemp(join(tmpdir(),'atto-vrtl-'));
 try{
  const sourceFile=join(dir,'main.atto'),outputDir=join(dir,'compiled');
  await writeFile(sourceFile,Buffer.concat([source,Buffer.from('\npub fnc main(): int { return vrtl_fixture(); }\n')]));
  const m=await buildPackage({sourceFile,outputDir,declaredCompilerSha:compiler,schemaVersion:2});
  const p=await loadTrustedNodePackage({directory:outputDir,target:'edge-js',expectedManifestSha256:hash(await readFile(join(outputDir,'manifest.json'))),expectedModuleSha256:m.moduleSha256,expectedSourceSha256:m.sourceSha256,expectedCompilerSha:compiler,expectedInterfaceSha256:m.interfaceSha256});
  assert.deepEqual(p.invoke('main',[]),{type:'int64',value:'42'});
  console.log('VRTL_GUEST_EXECUTED backend=js result=42');
 }finally{await rm(dir,{recursive:true,force:true});}
});
