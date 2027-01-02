// The shared select-arms corpus: same lowering as every other compiler, and the
// emitted module computes the recorded result.
import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {mkdtempSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {loadCorpus} from './select_arms_v1/check-corpus.mjs';
import {lowerSelectArmsV1, SelectArmsError} from '../src/select-arms-v1.mjs';
import {compileProgramV2} from '../src/program-v2.mjs';

const load = text => import('data:text/javascript;base64,' + Buffer.from(text).toString('base64'));

for (const c of loadCorpus()) {
  test(`select arms: ${c.name}`, async () => {
    if (c.kind === 'reject') {
      assert.throws(() => lowerSelectArmsV1(c.source),
        e => e instanceof SelectArmsError && e.message === c.output.trim());
      return;
    }
    const lowered = lowerSelectArmsV1(c.source);
    assert.equal(lowered, c.output);
    const {main} = await load(compileProgramV2(lowered));
    if (c.kind === 'result') assert.equal(String(main()), c.detail);
    else assert.throws(() => main(), /overflow/i);
  });
}

test('the command line compiles, checks and rejects select arms', () => {
  const cases = loadCorpus(), jsc = fileURLToPath(new URL('../bin/oreslang-jsc.mjs', import.meta.url));
  const dir = mkdtempSync(join(tmpdir(), 'select-arms-')), file = join(dir, 'main.atto');
  const run = (...args) => spawnSync(process.execPath, [jsc, '--select-arms-v1', ...args, file], {encoding: 'utf8'});
  try {
    writeFileSync(file, cases.find(c => c.kind === 'result').source);
    assert.equal(run('--check').stdout, 'OK\n');
    assert.match(run().stdout, /export/);
    const bad = cases.find(c => c.kind === 'reject');
    writeFileSync(file, bad.source);
    const r = run();
    assert.equal(r.status, 1);
    assert.equal(r.stdout, '');
    assert.equal(r.stderr, bad.output);
  } finally { rmSync(dir, {recursive: true}); }
});
