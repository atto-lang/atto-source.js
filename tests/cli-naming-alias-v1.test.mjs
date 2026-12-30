import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync, readFileSync, writeFileSync, symlinkSync, rmSync, existsSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawnSync} from 'node:child_process';

const root = fileURLToPath(new URL('../', import.meta.url));
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
const names = ['attoc-js', 'oreslang-jsc'];

test('canonical backend alias and legacy alias share one exact entry', () => {
  assert.equal(pkg.bin[names[0]], pkg.bin[names[1]]);
  assert.equal(pkg.bin[names[1]], './bin/oreslang-jsc.mjs');
});

test('CLI aliases preserve argument boundaries, outputs and status', () => {
  const dir = mkdtempSync(join(tmpdir(), 'atto-js-alias-'));
  try {
    const aliases = names.map(name => {
      const path = join(dir, name);
      symlinkSync(resolve(root, pkg.bin[name]), path, 'file');
      return path;
    });
    const valid = join(dir, 'valid source é.atto');
    const invalid = join(dir, 'invalid.atto');
    const missing = join(dir, 'missing.atto');
    const out = join(dir, 'output é.mjs');
    writeFileSync(valid, 'pub fnc main(): int { return 20 + 22; }\n');
    writeFileSync(invalid, 'pub fnc main(): int { return ; }\n');
    function run(alias, argv) {
      const r = spawnSync(process.execPath, [alias, ...argv], {
        cwd: dir, shell: false, encoding: null, timeout: 30000, maxBuffer: 1024 * 1024,
      });
      assert.ifError(r.error);
      assert.equal(r.signal, null);
      assert.notEqual(r.status, null);
      return {status: r.status, stdout: r.stdout, stderr: r.stderr};
    }
    const cases = [
      [[], 1], [['--help'], 1], [['--version'], 1],
      [['--check', valid], 0], [[valid], 0],
      [['--check', invalid], 1], [['--check', missing], 1],
      [['--check'], 1], [[''], 1], [['--unknown'], 1],
      [['--check', valid, '--out=' + out], 1],
      [['--venv-compiler-facts-v1'], 0],
      [['--venv-compiler-facts-v1', 'extra'], 1],
    ];
    for (const [argv, expected] of cases) {
      const canonical = run(aliases[0], argv);
      const legacy = run(aliases[1], argv);
      assert.deepEqual(canonical, legacy, JSON.stringify(argv));
      assert.equal(canonical.status, expected, JSON.stringify(argv));
      assert.equal(existsSync(out), false);
    }
    const a = run(aliases[0], [valid, '--out=' + out]);
    assert.equal(a.status, 0);
    const bytes = readFileSync(out);
    assert.ok(bytes.length > 0);
    const refusedA = run(aliases[0], [valid, '--out=' + out]);
    const refusedL = run(aliases[1], [valid, '--out=' + out]);
    assert.equal(refusedA.status, 1);
    assert.deepEqual(refusedA, refusedL);
    assert.deepEqual(readFileSync(out), bytes);
    rmSync(out);
    const b = run(aliases[1], [valid, '--out=' + out]);
    assert.deepEqual(b, a);
    assert.deepEqual(readFileSync(out), bytes);
  } finally {
    rmSync(dir, {recursive: true, force: true});
  }
});
