#!/usr/bin/env node
// Real program-v2 compiler adapter; this does not enable a borrow-default profile.
import {spawnSync} from 'node:child_process';
import {lstatSync} from 'node:fs';
import {dirname, join, isAbsolute} from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';

const [phase, source, profile] = process.argv.slice(2);
const cli = fileURLToPath(new URL('../bin/oreslang-jsc.mjs', import.meta.url));
if (process.argv.length !== 5 || !['compile','execute'].includes(phase) ||
    !['explicit-legacy','borrow-default-v1'].includes(profile) ||
    !source || !isAbsolute(source) || dirname(source) !== process.cwd() ||
    !source.endsWith(profile === 'explicit-legacy' ? '.ores' : '.atto') ||
    !lstatSync(source).isFile()) process.exit(2);
const output = join(process.cwd(), 'guest.mjs');
if (phase === 'compile') {
  const r = spawnSync(process.execPath, [cli, '--program-v2', source, '--out=' + output],
    {stdio:'inherit', timeout:80000, shell:false});
  if (r.error || r.signal || !Number.isInteger(r.status)) process.exit(2);
  process.exit(r.status);
}
// Execute the compiler's actual emitted module, not a reconstructed expression.
try {
  const stat = lstatSync(output);
  if (!stat.isFile() || stat.nlink !== 1) process.exit(2);
  const guest = await import(pathToFileURL(output).href);
  if (typeof guest.main !== 'function') process.exit(2);
  const value = guest.main();
  if (typeof value !== 'bigint' || value < 0n || value > 255n) process.exit(2);
  process.exitCode = Number(value);
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 2;
}
