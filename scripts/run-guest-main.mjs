// Compile one .atto file with --program-v2, run its `main` and exit with the
// value it returns.
//   node scripts/run-guest-main.mjs <file>
// Exit 1: the compiler rejected the file. Exit 125: the program did not run.
import {spawnSync} from 'node:child_process';
import {mkdtempSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';

const compiler = fileURLToPath(new URL('../bin/oreslang-jsc.mjs', import.meta.url));
const dir = mkdtempSync(join(tmpdir(), 'atto-guest-'));
try {
  const output = join(dir, 'guest.mjs');
  const built = spawnSync(process.execPath,
    [compiler, '--program-v2', process.argv[2], `--out=${output}`], {encoding: 'utf8'});
  if (built.status === 0) {
    process.exitCode = Number((await import(pathToFileURL(output))).main());
  } else {
    process.stderr.write(built.error ? `${built.error}\n` : built.stdout + built.stderr);
    process.exitCode = built.error || built.signal ? 125 : 1;
  }
} catch (error) {
  console.error(error);
  process.exitCode = 125;
} finally {
  rmSync(dir, {recursive: true, force: true});
}
