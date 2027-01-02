// Node-only check mode. The existing compiler entry point remains browser-safe.
import {createHash} from 'node:crypto';
import {compile as compile, CompileError as CompilerFailure} from '../src/compiler.mjs';

const [unit, revision] = process.argv.slice(2);

function position(source, offset) {
  if (!Number.isSafeInteger(offset) || offset < 0 || offset > source.length) return null;
  // Offsets in the JS string count UTF-16 code units. AttoIndex columns count scalars.
  const prefix = source.slice(0, offset);
  if (!prefix.isWellFormed() || /\r(?!\n)|[\u0085\u2028\u2029]/u.test(prefix)) return null;
  const lines = prefix.split('\n');
  return {line: lines.length, col: [...lines.at(-1)].length + 1};
}

async function check() {
  if (process.argv.length !== 4 || !/^[a-f0-9]{40}$/.test(revision) || /^0+$/.test(revision)
      || !unit.endsWith('.atto') || Buffer.byteLength(unit) > 512
      || !/^[A-Za-z0-9_./-]+$/.test(unit)
      || unit.split('/').some(p => !p || p === '.' || p === '..')) {
    throw new Error('Invalid unit or compiler revision');
  }
  const chunks = [];
  let bytes = 0;
  for await (const chunk of process.stdin) {
    bytes += chunk.length;
    if (bytes > 65536) throw new Error('Source limit exceeded');
    chunks.push(chunk);
  }
  const input = Buffer.concat(chunks);
  const source = new TextDecoder('utf-8', {fatal:true, ignoreBOM:true}).decode(input);
  const diagnostics = [];
  try {
    compile(source);
  } catch (e) {
    // Never classify prose, host errors, or unsupported compiler codes as language errors.
    if (!(e instanceof CompilerFailure) || !Object.hasOwn(e,'code')
        || typeof e.code !== 'string' || e.code.length > 128
        || !/^E_[A-Z0-9]+(?:_[A-Z0-9]+)*$/.test(e.code)
        || Buffer.byteLength(e.message) > 8192) throw e;
    const pos = position(source, e.offset);
    diagnostics.push({code:e.code, severity:'error', message:e.message, position:pos,
      precision:pos ? 'compiler_reported_start' : 'unknown',
      expected:null, actual:null, fixes:[], rule:null});
  }
  const report = {schema:'atto-compiler-diagnostics-v3', unit,
    source_sha256:createHash('sha256').update(input).digest('hex'),
    compiler:'atto-source.js', compiler_version:'diagnostics-v3',
    compiler_git_sha:revision, backend:'js', target:'esm',
    outcome:diagnostics.length ? 'rejected' : 'accepted',
    diagnostics, profile_compliance:'NOT_VERIFIED'};
  process.stdout.write(JSON.stringify(report)+'\n');
  process.exitCode = diagnostics.length ? 1 : 0;
}

check().catch(() => {
  process.stderr.write('No diagnostic report available for this input or compiler failure.\n');
  process.exitCode = 2;
});
