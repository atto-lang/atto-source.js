// Trusted test tools only. From the atto-source.js checkout set
// ATTO_BANK_ADAPTER=$PWD/tests/fixtures/durable-bank-mixed.mjs,
// ATTO_BANK_SENDER and ATTO_BANK_RECEIVER to distinct js, jvm or llvm.
// JVM needs ATTO_BANK_JVM_ADAPTER pointing at tests/bank-guest.mjs.
// LLVM needs ATTO_BANK_NATIVE_BUILD pointing at tests/bank/build.sh
// plus NODE_INCLUDE. Run node --test tests/durable-bank-crash.test.mjs.
// Node owns the loopback protocol, SQLite and failure injection.
import {execFileSync} from 'node:child_process';
import {createRequire} from 'node:module';
import {isAbsolute,join} from 'node:path';
import {pathToFileURL} from 'node:url';

const sender=process.env.ATTO_BANK_SENDER;
const receiver=process.env.ATTO_BANK_RECEIVER;
const pair=[sender,receiver];
if(sender===receiver || !pair.every(x=>['js','jvm','llvm'].includes(x)))
  throw Error('expected distinct js, jvm or llvm endpoints');

function tool(key) {
  const path=process.env[key];
  if(!path || !isAbsolute(path)) throw Error('missing absolute tool path '+key);
  return path;
}
const jvm=pair.includes('jvm')
  ? await import(pathToFileURL(tool('ATTO_BANK_JVM_ADAPTER'))) : null;
const nativeBuild=pair.includes('llvm') ? tool('ATTO_BANK_NATIVE_BUILD') : null;
const require=createRequire(import.meta.url);

export function build(dir) {
  if(jvm) jvm.build(dir);
  if(nativeBuild) execFileSync('bash',[nativeBuild,dir],{timeout:15000});
}

export function load(dir,field) {
  if(field!=='count' && field!=='balance') throw Error('unknown guest role');
  const backend=field==='count'?sender:receiver;
  if(backend==='jvm') return jvm.load(dir,field);
  if(backend==='llvm') return require(join(dir,field+'.node'));
  if(backend==='js') return require(join(dir,field+'.mjs')).atto_durable_transition_v1;
  throw Error('unknown guest backend');
}
