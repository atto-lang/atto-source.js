// Run the exact shared nominal-method corpus with the actual JS compiler.
// Exit 0 = complete coverage, 1 = failed verification, 2 = unsupported cases.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

const CORPUS = '9fa4f22c0b1ea9468aad2657cfff7b5b02869cde';
const COMPILER_BLOBS = Object.freeze({
  'text-pattern-v1': '4499fbca2dd4714848e48caad7189f8c85935472',
  'regex-dispatch-v1': '965e27bdf8e343de79153900afc1a61cee0e713f',
  'automatic-prelude': '7dd1f2367eeef34b47e501545a904619bf7238c1',
  'bang-keyword-separator': '211d4130fabe98b05856852de2e16ed7f20257e6',
  'closed-named-stage': 'c81a000c0f38c051a56a1943c7a85f8819e3cbc8',
  'compiler-owned-testing-scalar': '851c70ab1a136a4669363380c27561a5032541d4',
  'contextual-scalar-v1': '337c6fd3ed578f9102df584c54c51af3b24859be',
  'core-boolean-intrinsics': 'b5e07b0ef31049f0e5eb7bef4f9b24096a66f8d6',
  'execution-domain-admission': 'f3f3aafa86d152571cae870e98353b0d6cd474bf',
  'fnc-names': '9210b107616632a2abcc0c2925f3d0cf7845048f',
  'http-actor-admission': '68e5c40ed87b963b4f3eac3634ae9e2879d13076',
  'ir-data-snapshot': '50529a0b404ea1f531be405f1e59955d989ac16c',
  'lifetime-regions-v1': '8bfe2211125d13cf114b9a1cc73b47fa14fe361c',
  'local-call-specialization': '13fba619117a466b0673a37ef331dec7822a468f',
  'measure-prelude': '76e66e9cd9df793524ae9c61de606b99f66f1be4',
  'pipe-template-v1': '374322c940398656bd57f5c076cd3388e0a2c802',
  'portable-unicode-identifier-v1': '7292c531d0e15569398f65a02d1045c037290adc',
  'program-ir-v2': 'efbf5467f7a0d4b68d9f8fbec7266ba1f1c141ac',
  'program-v2': '5bce5dbe21e684b7a85f7bd44efc4787d5863f13',
  'scalar-receiver': 'fe8a7b2cbcee925855d7be6cfaa590e15e978822',
  'shared-return-lifetime-v1': '7b3ef282796f0a48d3d58f2285c6a2196c4ef8f9',
  'trap-status-projection-v2': '19095fd14c6d8a3f7146177ebd1f06e11547d5b9',
  'verified-quantity-source': '5c64d95f89b1c6dbd9a4c8a220eabc4fe2640046',
  'wasm-i64-kernel-v1': '6fdc1891fb2c20170fdd6e056dc033a3a932620c',
});
const DIAGNOSTICS = Object.freeze({
  OBSOLETE_METHOD_INTRODUCER: /obsolete method introducer/,
  DUPLICATE_INSTANCE_METHOD: /duplicate method name\/arity/,
  MISSING_INSTANCE_OBLIGATION: /MISSING_INSTANCE_OBLIGATION/,
});
export function gitBlob(bytes) {
  return createHash('sha1').update(`blob ${bytes.length}\0`).update(bytes).digest('hex');
}
export function classifyRejection(caseSpec, error, CompilerError) {
  if (!(error instanceof CompilerError)) return 'FAIL';
  const expected = DIAGNOSTICS[caseSpec.diagnostic_family];
  if (caseSpec.expect !== 'compile_and_run' && expected?.test(error.message)) return 'PASS_DIAGNOSTIC';
  if (/^(actor|struct)\./.test(caseSpec.id) &&
      /expected module, found (actor|struct)|DECL_KIND_UNSUPPORTED/.test(error.message)) return 'UNSUPPORTED_PROFILE';
  return 'FAIL';
}
function verifyCompilerFiles() {
  for (const [name, want] of Object.entries(COMPILER_BLOBS)) {
    const bytes = readFileSync(new URL(`../src/${name}.mjs`, import.meta.url));
    if (gitBlob(bytes) !== want) throw Error(`compiler blob mismatch: ${name}`);
  }
}
const guestProgram = `import {readFileSync} from 'node:fs';
const code=readFileSync(0);
const mod=await import('data:text/javascript;base64,'+code.toString('base64'));
if(typeof mod.main!=='function'||mod.main()!==42n)process.exit(3);
process.stdout.write('42\\n');`;
export function executeGuest(esm) {
  const child = spawnSync(process.execPath, ['--input-type=module', '-e', guestProgram], {
    input: esm, encoding: 'utf8', timeout: 10000, maxBuffer: 1048576,
  });
  return !child.error && !child.signal && child.status === 0 &&
    child.stdout === '42\n' && child.stderr === '';
}
async function main() {
  if (process.argv.length !== 3) throw Error('usage: node scripts/verify-nominal-method-corpus.mjs CORPUS.json');
  const bytes = readFileSync(process.argv[2]);
  if (gitBlob(bytes) !== CORPUS) throw Error('wrong corpus Git blob');
  verifyCompilerFiles();
  const { compileProgramV2, ProgramCompileError } = await import('../src/program-v2.mjs');
  const corpus = JSON.parse(bytes);
  const rows = [];
  for (const c of corpus.cases) {
    let esm;
    try { esm = compileProgramV2(c.source); }
    catch (error) {
      rows.push({id:c.id, status:classifyRejection(c,error,ProgramCompileError), diagnostic:String(error.message)});
      continue;
    }
    const status = c.expect === 'compile_and_run' && executeGuest(esm) ? 'PASS_GUEST' : 'FAIL';
    rows.push({id:c.id, status, esm_sha256:createHash('sha256').update(esm).digest('hex')});
  }
  verifyCompilerFiles();
  const counts = {};
  for (const row of rows) counts[row.status] = (counts[row.status] ?? 0) + 1;
  console.log(JSON.stringify({profile:'bounded-js-nominal-esm',corpus_git_blob:CORPUS,compiler_blobs:COMPILER_BLOBS,node:process.version,counts,cases:rows},null,2));
  return rows.length !== 120 || counts.FAIL ? 1 : counts.UNSUPPORTED_PROFILE ? 2 : 0;
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().then(status=>{process.exitCode=status;}).catch(error=>{console.error(error.message);process.exitCode=1;});
}
