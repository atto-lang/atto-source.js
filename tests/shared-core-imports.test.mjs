import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile, writeFile, mkdtemp, rm} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {tmpdir} from 'node:os';
import {join, resolve} from 'node:path';
import {compileCoreLinkedProgram} from '../src/core-static-link.mjs';
import {compileProgramV2, compileToProgramIRV2, compileProgramIRV2} from '../src/program-v2.mjs';
import {bundledCoreUnit} from '../src/shared-core-units.mjs';

const lock = JSON.parse(await readFile('vendor/atto-stdlib/lock.json', 'utf8'));
const pin = 'bfb40d8f4447bff8c635a0e767f08365ca557e4e';
const TOP = (1n << 63n) - 1n;
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const load = code => import('data:text/javascript;base64,' + Buffer.from(code).toString('base64'));

const signatures = {
  capacity_plan: {next_capacity: [3, 'int'], reservation_fits: [3, 'bool']},
  arena_plan: {
    arena_reservation_end: [3, 'int'], arena_rewind_target: [4, 'int'],
    arena_tail_release_valid: [5, 'bool'], arena_can_close: [3, 'bool'],
    arena_plan_next_generation: [2, 'int']
  },
  html_text_width_v1: {octet_width: [1, 'int'], checked_step: [3, 'int']},
  u32_endian: {
    u32_low8: [1, 'int'], u32_lane1: [1, 'int'], u32_lane2: [1, 'int'],
    u32_lane3: [1, 'int'], u32_pack_le: [4, 'int'], u32_pack_be: [4, 'int']
  },
  size_math: {size_add_fits: [3, 'bool'], size_mul_fits: [3, 'bool'], clamp_int: [3, 'int']},
  aligned: {
    valid_alignment: [1, 'bool'], padding_for: [2, 'int'], align_up: [2, 'int'],
    backing_bytes: [2, 'int'], payload_offset: [4, 'int'], pages_for: [2, 'int']
  },
  integer: {
    floor_div: [2, 'Option<int>'], ceil_div: [2, 'Option<int>'], floor_mod: [2, 'int'],
    gcd: [2, 'int'], lcm: [2, 'Option<int>'], isqrt: [1, 'int'], midpoint: [2, 'int']
  }
};

function application(name, selector = `atto.core/${name}`) {
  // Ordinary guest entrypoints exercise qualified calls through the actual
  // source linker. Host checks below call the emitted guest entrypoints.
  const declarations = Object.entries(signatures[name]).map(([fn, [arity, type]]) => {
    const args = Array.from({length: arity}, (_, index) => 'a' + index);
    return `pub fnc guest_${fn}(${args.map(arg => 'int ' + arg).join(', ')}): ${type} {` +
      ` return ${name}.${fn}(${args.join(', ')}); }`;
  });
  return `import module ${name} from "${selector}";\n${declarations.join('\n')}\n`;
}

async function linkedGuest(name) {
  const path = `stdlib/core/${name}.atto`;
  const source = await readFile(path);
  const vendored = await readFile(`vendor/atto-stdlib/upstream/${path}`);
  const unit = lock.units.find(entry => entry.source === path);
  assert.equal(lock.upstream.commit, pin);
  assert.equal(lock.upstream.tree, 'db6e5c03489d60a934d08ea52f8d0df56562a6f2');
  assert.equal(unit.output, path);
  assert.equal(sha256(source), unit.source_sha256);
  assert.equal(sha256(source), unit.output_sha256);
  assert.equal(sha256(source), bundledCoreUnit(name).sha256);
  assert.deepEqual(source, vendored);
  const app = application(name);
  const code = compileCoreLinkedProgram(app, source.toString('utf8'));
  for (const selector of [`core.${name}`, `core/${name}`, `core/${name}.atto`, `atto.core/${name}.atto`]) {
    assert.equal(compileCoreLinkedProgram(application(name, selector), source.toString('utf8')), code);
  }
  assert.doesNotMatch(code, /\b(?:import|require|process|fetch)\b/);
  const directory = await mkdtemp(join(tmpdir(), 'atto-js-shared-core-'));
  try {
    const input = join(directory, 'guest.atto');
    await writeFile(input, app);
    const run = (...args) => spawnSync(process.execPath,
      [resolve('bin/oreslang-jsc.mjs'), '--core-linked', ...args], {encoding: 'utf8'});
    const compiled = run(input);
    assert.equal(compiled.status, 0, compiled.stderr);
    assert.equal(compiled.stdout, code);
    const checked = run('--check', input);
    assert.equal(checked.status, 0, checked.stderr);
    assert.equal(checked.stdout, 'OK\n');
    const override = run(input, '--core-source=' + resolve(path));
    assert.equal(override.status, 1, override.stderr);
    assert.match(override.stderr, /uses compiler-owned source/);
    assert.equal(override.stdout, '');
    return await load(compiled.stdout);
  } finally {
    await rm(directory, {recursive: true, force: true});
  }
}

function sequence(from, to) {
  return Array.from({length: to - from + 1}, (_, index) => BigInt(from + index));
}

// Independent arbitrary-precision oracle for the canonical inclusive limit.
function expectedCapacity(existing, required, limit) {
  if (existing < 0n || required < 0n || limit < existing || limit < required) return -1n;
  if (required <= existing) return existing;
  const target = existing === 0n ? 8n : 2n * existing;
  if (target > limit) return existing === 0n ? limit : required;
  return target > required ? target : required;
}

test('pinned capacity policy executes via qualified CLI imports', async () => {
  const guest = await linkedGuest('capacity_plan');
  const next = guest.guest_next_capacity;
  const fits = guest.guest_reservation_fits;
  let checks = 0;
  for (const current of sequence(-1, 12)) {
    for (const needed of sequence(-1, 20)) {
      for (const limit of sequence(-1, 24)) {
        assert.equal(next(current, needed, limit), expectedCapacity(current, needed, limit));
        assert.equal(fits(current, needed, limit), current >= 0n && needed >= 0n && current + needed <= limit);
        checks += 2;
      }
    }
  }
  const edges = [-1n, 0n, 1n, 7n, 8n, TOP / 2n, TOP / 2n + 1n, TOP - 1n, TOP];
  for (const current of edges) for (const needed of edges) for (const limit of edges) {
    assert.equal(next(current, needed, limit), expectedCapacity(current, needed, limit));
    assert.equal(fits(current, needed, limit), current >= 0n && needed >= 0n && current + needed <= limit);
    checks += 2;
  }
  assert.equal(checks, 17474);
  console.log(`SHARED_CORE_GUEST_PASS capacity_plan checks=${checks}`);
});

test('pinned arena policy executes via qualified CLI imports', async () => {
  const guest = await linkedGuest('arena_plan');
  const reserve = guest.guest_arena_reservation_end;
  const rewind = guest.guest_arena_rewind_target;
  const release = guest.guest_arena_tail_release_valid;
  const close = guest.guest_arena_can_close;
  const generation = guest.guest_arena_plan_next_generation;
  const edges = [...sequence(-1, 5), TOP - 1n, TOP];
  let checks = 0;
  for (const a of edges) for (const b of edges) for (const capacity of edges) {
    assert.equal(reserve(a, b, capacity), a >= 0n && b >= 0n && a + b <= capacity ? a + b : -1n);
    for (const loans of [-1n, 0n, 1n]) {
      assert.equal(rewind(a, b, capacity, loans), a >= 0n && a <= b && b <= capacity && loans === 0n ? a : -1n);
      checks++;
    }
    for (const cursor of edges) for (const loans of [-1n, 0n, 1n]) {
      assert.equal(release(a, b, cursor, capacity, loans),
        a >= 0n && b > 0n && a + b === cursor && cursor <= capacity && loans === 0n);
      checks++;
    }
    assert.equal(close(a, b, capacity), a === 0n && b === 0n && capacity === 0n);
    checks += 2;
  }
  for (const current of edges) for (const maximum of edges) {
    assert.equal(generation(current, maximum), current >= 1n && current < maximum ? current + 1n : -1n);
    checks++;
  }
  assert.equal(checks, 23409);
  console.log(`SHARED_CORE_GUEST_PASS arena_plan checks=${checks}`);
});

test('pinned HTML text sizing executes via qualified CLI imports', async () => {
  const guest = await linkedGuest('html_text_width_v1');
  const width = guest.guest_octet_width;
  const step = guest.guest_checked_step;
  const entities = new Map([[0n, 3n], [38n, 5n], [60n, 4n], [62n, 4n], [34n, 6n], [39n, 5n]]);
  const edges = [...sequence(-1, 7), TOP - 1n, TOP];
  let checks = 0;
  for (const octet of sequence(-2, 257)) {
    const expected = octet < 0n || octet > 255n ? -1n : entities.get(octet) ?? 1n;
    assert.equal(width(octet), expected);
    checks++;
    for (const used of edges) for (const capacity of edges) {
      assert.equal(step(used, capacity, octet),
        used >= 0n && expected > 0n && used + expected <= capacity ? used + expected : -1n);
      checks++;
    }
  }
  assert.equal(checks, 31720);
  console.log(`SHARED_CORE_GUEST_PASS html_text_width_v1 checks=${checks}`);
});

test('pinned u32 byte lanes execute via qualified CLI imports', async () => {
  const guest = await linkedGuest('u32_endian');
  const lanes = ['low8', 'lane1', 'lane2', 'lane3'].map(name => guest['guest_u32_' + name]);
  const little = guest.guest_u32_pack_le;
  const big = guest.guest_u32_pack_be;
  let value = 1n;
  const vectors = [-TOP - 1n, -1n, 0n, 1n, 0x12345678n, 0x80000000n, 0xffffffffn, 0x100000000n, TOP];
  for (let i = 0; i < 500; i++) {
    value = (value * 1103515245n + 12345n) & 0xffffffffn;
    vectors.push(value);
  }
  let checks = 0;
  for (const number of vectors) {
    const expected = Array.from({length: 4}, (_, index) => (number >> BigInt(index * 8)) & 255n);
    const bytes = lanes.map(fn => fn(number));
    assert.deepEqual(bytes, expected);
    assert.equal(little(...bytes), number & 0xffffffffn);
    assert.equal(big(...bytes.toReversed()), number & 0xffffffffn);
    checks += 6;
  }
  for (const a of [-1n, 0n, 1n, 255n, 256n, TOP]) {
    const bytes = [a, 128n, 257n, -1n];
    const pack = values => values.reduce((result, byte) => result * 256n + (byte & 255n), 0n);
    assert.equal(little(...bytes), pack(bytes.toReversed()));
    assert.equal(big(...bytes), pack(bytes));
    checks += 2;
  }
  assert.equal(checks, 3066);
  console.log(`SHARED_CORE_GUEST_PASS u32_endian checks=${checks}`);
});

test('pinned size arithmetic executes via qualified CLI imports', async () => {
  const guest = await linkedGuest('size_math');
  const add = guest.guest_size_add_fits;
  const multiply = guest.guest_size_mul_fits;
  const clamp = guest.guest_clamp_int;
  const edges = [-TOP - 1n, -1n, 0n, 1n, 2n, 7n, 8n, 9n, 3037000499n, 3037000500n,
    1317624576693539401n, TOP / 2n, TOP / 2n + 1n, TOP - 1n, TOP];
  let checks = 0;
  const check = (a, b, limit) => {
    const valid = a >= 0n && b >= 0n && limit >= 0n;
    assert.equal(add(a, b, limit), valid && a + b <= limit);
    assert.equal(multiply(a, b, limit), valid && a * b <= limit);
    checks += 2;
  };
  for (const a of sequence(-1, 9)) for (const b of sequence(-1, 9)) {
    for (const limit of sequence(-1, 82)) check(a, b, limit);
  }
  for (const a of edges) for (const b of edges) for (const limit of edges) check(a, b, limit);
  for (const value of edges) for (const low of edges) for (const high of edges) {
    if (low > high) continue;
    assert.equal(clamp(value, low, high), value < low ? low : value > high ? high : value);
    checks++;
  }
  assert.equal(checks, 28878);
  console.log(`SHARED_CORE_GUEST_PASS size_math checks=${checks}`);
});

test('pinned aligned allocation policy executes via qualified CLI imports', async () => {
  const guest = await linkedGuest('aligned');
  const max = 2147483647n;
  const alignments = [...Array.from({length: 17}, (_, bit) => 1n << BigInt(bit)),
    -TOP - 1n, -1n, 0n, 3n, 6n, 65535n, 65537n, 131072n, TOP];
  const addresses = [...sequence(-1, 32), -TOP - 1n, max - 1n, max, max + 1n, TOP];
  const sizes = [-1n, 0n, 1n, 7n, 65535n, 65536n, max, TOP];
  let checks = 0;
  for (const alignment of alignments) {
    const valid = alignment > 0n && alignment <= 65536n && (alignment & (alignment - 1n)) === 0n;
    assert.equal(guest.guest_valid_alignment(alignment), valid);
    checks++;
    for (const address of addresses) {
      const inRange = address >= 0n && address <= max && valid;
      const pad = inRange ? (alignment - address % alignment) % alignment : -1n;
      assert.equal(guest.guest_padding_for(address, alignment), pad);
      assert.equal(guest.guest_align_up(address, alignment),
        pad >= 0n && address + pad <= max ? address + pad : -1n);
      assert.equal(guest.guest_backing_bytes(address, alignment),
        address >= 0n && valid && address + alignment - 1n <= max ? address + alignment - 1n : -1n);
      assert.equal(guest.guest_pages_for(address, alignment),
        inRange ? (address + alignment - 1n) / alignment : -1n);
      checks += 4;
      for (const backing of sizes) for (const payload of sizes) {
        assert.equal(guest.guest_payload_offset(address, backing, payload, alignment),
          pad >= 0n && backing >= 0n && payload >= 0n && pad + payload <= backing ? pad : -1n);
        checks++;
      }
    }
  }
  assert.equal(checks, 68978);
  console.log(`SHARED_CORE_GUEST_PASS aligned checks=${checks}`);
});

test('pinned integer policy executes via qualified CLI imports', async () => {
  const guest = await linkedGuest('integer');
  const edges = [-TOP - 1n, -TOP, -4294967296n, -3037000500n, -129n, -7n, -2n, -1n,
    0n, 1n, 2n, 3n, 7n, 8n, 64n, 129n, 3037000499n, 3037000500n, 4294967295n,
    4294967296n, TOP / 2n, TOP - 1n, TOP];
  const floor = (a, b) => a / b - (a % b < 0n ? 1n : 0n);
  const ceil = (a, b) => a / b + (a % b > 0n ? 1n : 0n);
  function gcd(a, b) {
    if (a < 0n || b < 0n) return -1n;
    while (b !== 0n) [a, b] = [b, a % b];
    return a;
  }
  function lcm(a, b) {
    if (a < 0n || b < 0n) return null;
    if (a === 0n || b === 0n) return 0n;
    const value = a * b / gcd(a, b);
    return value <= TOP ? value : null;
  }
  function sqrt(value) {
    if (value < 0n) return -1n;
    // Independent search using arbitrary-precision products.
    let low = 0n, high = 3037000500n;
    while (low + 1n < high) {
      const middle = (low + high) / 2n;
      if (middle * middle <= value) low = middle;
      else high = middle;
    }
    return low;
  }
  function option(actual, expected) {
    assert.equal(Object.getPrototypeOf(actual), null);
    assert.equal(Object.isFrozen(actual), true);
    assert.equal(actual.kind, expected === null ? 'None' : 'Some');
    assert.equal(actual.value, expected);
  }
  let checks = 0;
  function pair(a, b) {
    option(guest.guest_floor_div(a, b), b > 0n ? floor(a, b) : null);
    option(guest.guest_ceil_div(a, b), b > 0n ? ceil(a, b) : null);
    assert.equal(guest.guest_floor_mod(a, b), b > 0n ? (a % b + b) % b : -1n);
    assert.equal(guest.guest_gcd(a, b), gcd(a, b));
    option(guest.guest_lcm(a, b), lcm(a, b));
    assert.equal(guest.guest_midpoint(a, b), floor(a + b, 2n));
    checks += 6;
  }
  for (const a of edges) for (const b of edges) pair(a, b);
  for (const value of edges) {
    assert.equal(guest.guest_isqrt(value), sqrt(value));
    checks++;
  }
  let seed = 1n;
  const next = () => {
    seed = BigInt.asUintN(64, seed * 6364136223846793005n + 1442695040888963407n);
    return BigInt.asIntN(64, seed);
  };
  for (let index = 0; index < 256; index++) {
    const a = next(), b = next();
    pair(a, b);
    pair(a & TOP, b & TOP);
    assert.equal(guest.guest_isqrt(a), sqrt(a));
    assert.equal(guest.guest_isqrt(b & TOP), sqrt(b & TOP));
    checks += 2;
  }
  assert.equal(checks, 6781);
  console.log(`SHARED_CORE_GUEST_PASS integer checks=${checks}`);
});

test('shared imports keep closed namespace and source admission', async () => {
  const name = 'capacity_plan';
  const source = await readFile(`stdlib/core/${name}.atto`, 'utf8');
  for (const selector of ['atto.core/../capacity_plan', './atto.core/capacity_plan', 'atto.core/unknown', 'atto.alloc/capacity_plan', 'atto.core/capacity_plan.ores']) {
    assert.throws(() => compileCoreLinkedProgram(application(name, selector), source), /error:/);
  }
  const app = application(name);
  assert.throws(() => compileCoreLinkedProgram(app.replace('module capacity_plan', 'module alternate'), source), /error:/);
  assert.throws(() => compileCoreLinkedProgram(app + '\nimport module cmp from "atto.core/cmp";', source), /error:/);
  assert.throws(() => compileCoreLinkedProgram(app, source.replace('pub fnc next_capacity', 'fnc next_capacity')), /private module member/);
  assert.throws(() => compileCoreLinkedProgram(app, 'define module bad as\n' + source + '\nend'), /error:/);
});

// The common-source fixture contract is append the exact guest bytes to the
// exact library unit and call main. Exercise the compiler CLI and original
// fixture without rewriting its loop or policy assertions.
const fixtureHashes = {
  arena_plan: 'a535473bb280e31c7532f77b765fb57071b8d14af974d10f6c365908aa304743',
  capacity_plan: 'a9e4094c4f733a433f3a9bf7aa9b2ed550c7a2535ffdfbc608539fa42f8f89e2',
  html_text_width_v1: 'afced9870057ffe0595df0f0e1d99a341b2416eb34bb03eda919f407017d1112',
  u32_endian: '66ad5ea753f5d70bae8705b3f2c00097a43ef47c52b0f43d837e74b9d2dfcb7b',
  size_math: '06762b52697ccdd2ab80a834d2714fe2afac8d156c15a8f653dbdd8189b78dad',
  aligned: '8e61196488e527c4afb125da3d1fc2b01326ae56c942394bc89e8bede3471441',
  integer: '65f9ec878a588d3f4c3c9ce88f1833c91ef9435bb4559eebfb43235911233c92'
};
for (const [name, fixtureHash] of Object.entries(fixtureHashes)) {
  test(`unmodified common-source ${name} fixture executes`, async () => {
    const source = await readFile(`stdlib/core/${name}.atto`);
    const fixture = await readFile(`tests/fixtures/shared-core-guests/${name}.atto`);
    assert.equal(sha256(source), bundledCoreUnit(name).sha256);
    assert.equal(sha256(fixture), fixtureHash);
    const combined = Buffer.concat([source, Buffer.from('\n'), fixture]);
    const text = combined.toString('utf8');
    const options = {freestandingCore: true};
    const ir = compileToProgramIRV2(text, options);
    const expected = compileProgramV2(text, options);
    assert.equal(compileProgramIRV2(JSON.parse(JSON.stringify(ir))), expected);
    const directory = await mkdtemp(join(tmpdir(), 'atto-js-shared-fixture-'));
    try {
      const input = join(directory, 'fixture.atto');
      await writeFile(input, combined);
      const result = spawnSync(process.execPath,
        [resolve('bin/oreslang-jsc.mjs'), '--program-v2', input], {encoding: 'utf8'});
      assert.equal(result.status, 0, result.stderr);
      assert.equal(result.stdout, expected);
      const module = await load(result.stdout);
      assert.equal(module.main(), 42n);
      console.log(`SHARED_CORE_FIXTURE_PASS ${name} sha256=${fixtureHash} result=42`);
    } finally {
      await rm(directory, {recursive: true, force: true});
    }
  });
}
