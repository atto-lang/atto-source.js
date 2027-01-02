import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { join } from 'node:path';
import { compile, CompileError, compileUntrusted, compileToIR } from '../src/compiler.mjs';
import { signal, effect, computed, batch, reactive_scope, create_reactive_runtime } from '../src/reactive-state-v1.mjs';

const source = await readFile(new URL('fixtures/reactive-main.atto', import.meta.url), 'utf8');
async function run(input, invoke = main => [main(), main()]) {
  const dir = await mkdtemp(fileURLToPath(new URL('./generated-', import.meta.url)));
  try {
    const path = join(dir, 'guest.mjs');
    await writeFile(path, compile(input));
    const guest = await import(pathToFileURL(path).href);
    return invoke(guest.main);
  } finally { await rm(dir, { recursive: true, force: true }); }
}

test('compiled signal, views, computed and effect propagate on each invocation', async () => {
  assert.deepEqual(await run(source), [42n,42n]);
  assert.deepEqual(await run(source.replace('20','6').replace('n + 1','n * 3 - 1')), [34n,34n]);
  assert.deepEqual(await run(source.replace('count.update(|n| -> n + 1);','')), [40n,40n]);
});

const helpers = `pure fnc twice(int n): int { return n * 2; }
pure fnc compose(int n) -> int { return twice(n + 1) - 2; }
`;
const withHelpers = helpers + source.replace('reader.get() * 2', 'compose(reader.get())');

test('closed integer helpers preserve demand, cutoff and checked intermediate operations', async () => {
  assert.deepEqual(await run(withHelpers), [42n, 42n]);
  assert.deepEqual(await run(withHelpers.replace('compose(reader.get())', 'twice(compose(reader.get()))')), [84n, 84n]);
  const equal = withHelpers.replace('count.update(|n| -> n + 1);', 'result.set(9); writer.set(20);');
  assert.deepEqual(await run(equal), [9n, 9n]);
  // The final mathematical result fits, but twice(n + 1) overflows before subtraction.
  await assert.rejects(run(withHelpers.replace('writer.set(20);', 'writer.set(4611686018427387903);')),
    {name:'RangeError', message:'E_REACTIVE_OVERFLOW'});
  assert.doesNotMatch(compile(withHelpers), /twice|compose/);
  for (const entry of [compileUntrusted, compileToIR]) assert.throws(() => entry(withHelpers), CompileError);
});

test('both conditional arms are checked but only the active helper executes', async () => {
  const guest = helpers + `pub fnc main(): int {
    const active = Signal<bool>(true);
    const input = Signal<int>(21);
    const selected = Computed<int>(|| -> {
      if active.get() then return compose(input.get()); fi
      return twice(9223372036854775807);
    });
    return selected.get();
  }`;
  assert.deepEqual(await run(guest), [42n, 42n]);
  await assert.rejects(run(guest.replace('(true)', '(false)')), /E_REACTIVE_OVERFLOW/);
  assert.throws(() => compile(guest.replace('twice(922', 'unknown(922')), /earlier pure integer helper/);
});

test('a pure annotation grants no access to effects, captures or recursive calls', () => {
  for (const body of [
    'count.get()', 'writer.set(n)', 'send(n)', 'spawn(n)', 'clock()', 'random()',
    'foreign(n)', 'twice(n)', 'compose(n)', 'n; writer.set(n)', 'await n', 'true',
  ]) {
    assert.throws(() => compile(withHelpers.replace('n * 2', body)), CompileError, body);
  }
  for (const [from, to] of [
    ['pure fnc twice', 'fnc twice'], ['fnc compose', 'fnc twice'], ['fnc twice', 'fnc eq'],
    ['int n', 'bool n'], ['-> int', '-> bool'], ['twice(n + 1)', 'twice(n, n)'],
    ['compose(reader.get())', 'compose(writer.get())'], ['compose(reader.get())', 'compose(true)'],
    ['const reader', 'const twice'], ['writer.set(20)', 'writer.set(twice(20))'],
    ['|n| -> n + 1', '|n| -> twice(n)'], ['return result.get()', 'return twice(result.get())'],
  ]) {
    const bad = withHelpers.replace(from, to);
    assert.notEqual(bad, withHelpers);
    assert.throws(() => compile(bad), CompileError, to);
  }
});

test('bound transitive work, including repeated calls to the same helper', async () => {
  function chain(depth, fanout) {
    let declarations = 'pure fnc h0(int x): int { return x; }\n';
    for (let i = 1; i <= depth; i++) {
      const call = 'h' + (i - 1) + '(x)';
      declarations += 'pure fnc h' + i + '(int x): int { return ' + call +
        (fanout ? ' + ' + call : '') + '; }\n';
    }
    return declarations + source.replace('reader.get() * 2', 'h' + depth + '(reader.get())');
  }
  assert.deepEqual(await run(chain(15, false)), [21n, 21n]);
  assert.throws(() => compile(chain(16, false)), /pure helper count limit/);
  assert.deepEqual(await run(chain(8, true)), [5376n, 5376n]);
  assert.throws(() => compile(chain(9, true)), /computed work limit/);
  const twice = chain(8, true).replace('h8(reader.get())', 'h8(reader.get()) + h8(reader.get())');
  assert.throws(() => compile(twice), /computed work limit/);
  // This call costs 1,533 units. Each additional "+ 0" costs two.
  const padded = n => chain(8, true).replace('h8(reader.get())', 'h8(reader.get())' + ' + 0'.repeat(n));
  assert.deepEqual(await run(padded(257)), [5376n, 5376n]);
  assert.throws(() => compile(padded(258)), /computed work limit/);
});

test('signal code cannot enter the untrusted or scalar IR path', () => {
  for (const entry of [compileUntrusted, compileToIR]) assert.throws(() => entry(source));
  const plain = 'pub fnc main():int { return 4; }';
  assert.equal(compile('/* const x = Signal<int>(1); */' + plain), compile(plain));
});

test('reject authority escalation, impure expressions, invalid types and trailing tokens', () => {
  for (const [before,after] of [
    ['writer.set','reader.set'], ['reader.get','writer.get'], ['writer.set','doubled.set'],
    ['count.write_only','reader.write_only'], ['count.read_only','count.unknown'],
    ['count.update','writer.update'], ['n + 1','n + other'], ['reader.get()', 'count.set(3)'],
    ['Signal<int>', 'Signal<bool>'], ['10','9223372036854775808'], ['count =','return ='],
    ['doubled =','count ='], ['result.get()', 'sync.get()'], ['result.get()', 'result'],
    ['n + 1', '('.repeat(40)+'n'+')'.repeat(40)], ['return result.get();','return result.get(); writer.set(0);']
  ]) {
    const bad = source.replace(before,after);
    assert.notEqual(bad,source);
    assert.throws(() => compile(bad), CompileError, after);
  }
  assert.throws(() => compile(source + ' pub fnc extra():int { return 0; }'), CompileError);
});

test('checked overflow and feedback failure leave later programs usable', async () => {
  await assert.rejects(run(source.replace('20','9223372036854775807')), /E_REACTIVE_OVERFLOW/);
  await assert.rejects(run(source.replace('result.set(doubled.get())','count.set(count.get()+1)')), /E_REACTIVE_EFFECT_LOOP/);
  assert.deepEqual(await run(source), [42n,42n]);
});

test('failed initial effect still publishes independent completed writes', () => {
  const x = signal(0), seen = [];
  const stop = effect(() => { seen.push(x.get()); });
  try {
    assert.throws(() => effect(() => { x.set(1); throw Error('initial'); }), /initial/);
    assert.deepEqual(seen, [0,1]);
  } finally { stop(); }
});

test('wait predicate cannot mutate a dependency during registration', async () => {
  const x = signal(0);
  await assert.rejects(x.wait_until(() => { x.set(1); return true; }), /WRITE_IN_COMPUTED/);
  assert.equal(x.get(), 0);
});

test('compiled main owns its scheduler inside host batches and effects', async () => {
  await run(source, main => {
    const x = signal(0), seen = [];
    const stop = effect(() => { seen.push([x.get(), main()]); });
    try {
      batch(() => {
        x.set(1);
        assert.equal(main(), 42n);
        assert.deepEqual(seen, [[0,42n]]);
      });
      assert.deepEqual(seen, [[0,42n],[1,42n]]);
    } finally { stop(); }
  });
});

test('reject oversized and reserved reactive local names', () => {
  for (const key of ['class','throw','break','main','a'.repeat(129)]) {
    assert.throws(() => compile(source.replaceAll('count', key)), CompileError);
  }
});

test('invalid async predicate rejects once without leaving an unhandled rejection', async () => {
  const x = signal(0);
  await assert.rejects(x.wait_until(async () => { throw Error('predicate'); }), TypeError);
  await new Promise(resolve => setImmediate(resolve));
});

test('failed pure disposal leaves all registrations owned and active', () => {
  const x = signal(0), scope = reactive_scope(), seen = [];
  const off = scope.subscribe(x, v => seen.push(v));
  const raw = x.subscribe(v => seen.push(v));
  for (const dispose of [off, raw, scope.dispose]) {
    assert.throws(() => computed(() => dispose()).get(), { code: 'E_REACTIVE_DISPOSE_IN_COMPUTED' });
  }
  x.set(1);
  scope.dispose();
  raw();
  x.set(2);
  assert.deepEqual(seen, [0,0,1,1]);
});

test('scope reports both cleanup failure and failure flushing committed writes', () => {
  const x = signal(0), scope = reactive_scope();
  const stop = effect(() => { if (x.get()) throw Error('flush'); });
  scope.effect(() => () => { x.set(1); throw Error('cleanup'); });
  try {
    assert.throws(scope.dispose, error => {
      assert.ok(error instanceof AggregateError);
      assert.deepEqual(error.errors.map(e => e.message), ['cleanup','flush']);
      return true;
    });
  } finally { stop(); }
});

test('native profile parity for cutoff, integer spelling and source boundaries', async () => {
  const cutoff = source.replace('count.update(|n| -> n + 1);', 'result.set(7); writer.set(20);');
  assert.deepEqual(await run(cutoff), [7n,7n]);
  assert.deepEqual(await run(source.replace('* 2','* 0').replace('writer.set(20);','result.set(7); writer.set(20);')), [7n,7n]);
  for (const sep of ['\u0085','\u2028','\u2029']) {
    const guest = 'pub fnc main():int { const x = Signal<int>(1); // comment' + sep + 'x.set(7);\nreturn x.get(); }';
    assert.deepEqual(await run(guest), [7n,7n]);
  }
  for (const bad of ['1__0','10_', '0'.repeat(64)+'1']) {
    assert.throws(() => compile(source.replace('10',bad)), CompileError);
  }
  assert.throws(() => compile('// hidden\0\n'+source), CompileError);
  assert.throws(() => compile(source.replaceAll('count','suspends')), CompileError);
});

test('require pipe-delimited zero-argument computed and effect lambdas', () => {
  for (const head of ['Computed<int>(', 'Effect(']) {
    for (const invalid of ['()', '|x|', '|', '|||']) {
      const altered = source.replace(head + '||', head + invalid);
      assert.notEqual(altered, source);
      assert.throws(() => compile(altered), CompileError);
    }
  }
});

test('typed switch observes the active arm and preserves a manually written sink', async () => {
  const guest = await readFile(new URL('fixtures/reactive-switch.atto', import.meta.url), 'utf8');
  assert.deepEqual(await run(guest), [42n,42n]);
  const inactive = guest.replace('primary.set(80);','result.set(9); primary.set(80);').replace('fallback.update(|n| -> n + 7);','');
  assert.deepEqual(await run(inactive), [9n,9n]);
  assert.deepEqual(await run(guest.replace('writer.set(false);','')), [80n,80n]);
  for (const [a,b] of [['true','1'], ['false','0'], ['flag.get','primary.get'], ['primary.get','flag.get'], ['flag.get','writer.get'], ['writer.set','flag.set'], ['result.set','enabled.set'], ['result.get','flag.get']]) {
    assert.throws(() => compile(guest.replace(a,b)), CompileError);
  }
});

test('chained computeds publish to both sinks and preserve equal-value overrides', async () => {
  const guest = await readFile(new URL('fixtures/reactive-multi.atto', import.meta.url), 'utf8');
  const first = guest.replace('return second.get();', 'return first.get();');
  assert.deepEqual(await run(guest), [42n,42n]);
  assert.deepEqual(await run(first), [14n,14n]);
  const override = 'count.set(7); first.set(9); second.set(11); count.set(7);';
  assert.deepEqual(await run(guest.replace('count.set(7);', override)), [11n,11n]);
  assert.deepEqual(await run(first.replace('count.set(7);', override)), [9n,9n]);
  // Only the second derived value stays equal on a distinct source write.
  const cutoff = guest.replace('* 3', '* 0').replace('count.set(7);', 'second.set(11); count.set(7);');
  assert.deepEqual(await run(cutoff), [11n,11n]);
  assert.deepEqual(await run(cutoff.replace('return second.get();', 'return first.get();')), [14n,14n]);
});

test('nested batches settle a diamond once and disposal removes pending work', async () => {
  const guest = await readFile(new URL('fixtures/reactive-diamond.atto', import.meta.url), 'utf8');
  for (const [from, to, expected] of [
    ['sync.dispose();', 'sync.dispose();', 42n],
    ['sync.dispose();', '', 56n],
    ['sync.dispose();', 'sync.dispose(); sync.dispose();', 42n],
    ['result.set(9);', 'result.set(9); sync.dispose();', 9n],
    ['count.update(|n| -> n + 3);', 'count.set(1);', 9n],
    ['count.set(3);', 'count.set(9223372036854775807); count.set(3);', 42n],
    ['count.set(8);', 'count.set(9223372036854775807);', 42n],
    ['return result.get();', 'return total.get();', 56n],
  ]) {
    assert.ok(guest.includes(from));
    assert.deepEqual(await run(guest.replace(from, to)), [expected, expected]);
  }
  for (const [from, to] of [
    ['sync.dispose();', 'count.dispose();'], ['batch(||', 'batch(()'],
    ['five.get()', 'sync.get()'], ['sync.dispose();', 'sync.dispose(1);'],
  ]) assert.throws(() => compile(guest.replace(from, to)), CompileError);
});

test('computed predicate switches arms without evaluating dormant overflow', async () => {
  const guest = await readFile(new URL('fixtures/reactive-branch.atto', import.meta.url), 'utf8');
  for (const [extra, expected] of [
    ['', 42n],
    ['result.set(9); primary.set(9223372036854775806);', 9n],
    ['fallback.set(15);', 45n],
    ['primary.set(11); mode.set(0);', 22n],
    ['result.set(9); primary.set(21); mode.set(0);', 9n],
    ['primary.set(21); mode.set(0); primary.set(22);', 44n],
    ['sync.dispose(); mode.set(0);', 42n],
  ]) {
    assert.deepEqual(await run(guest.replace('return result', extra + ' return result')), [expected, expected]);
  }
  await assert.rejects(run(guest.replace('return result', 'mode.set(0); return result')), /E_REACTIVE_OVERFLOW/);
  for (const [from,to] of [
    ['mode.set(1)', 'enabled.set(true)'], ['primary.get()', 'enabled.get()'],
    ['if enabled.get()', 'if left.get()'], ['mode.read_only()', 'mode.write_only()'],
    ['eq 0', 'eq true'],
  ]) assert.throws(() => compile(guest.replace(from, to)), CompileError);
});

test('scoped observers and waits require a readable source from their own scheduler', async () => {
  const a = create_reactive_runtime(), b = create_reactive_runtime();
  const scope = a.reactive_scope(), local = a.signal(1), foreign = b.signal(1);
  const log = [];
  const forged = new Proxy({}, { get() { throw Error('unexpected property access'); } });
  for (const source of [foreign, foreign.read_only(), local.write_only(), forged]) {
    assert.throws(() => scope.subscribe(source, () => log.push('wrong')), {code: 'E_REACTIVE_OWNER'});
    assert.throws(() => scope.wait_until(source, () => true), {code: 'E_REACTIVE_OWNER'});
  }
  scope.subscribe(local.read_only(), value => log.push(value));
  const pending = scope.wait_until(local.read_only(), x => x === 2);
  a.batch(() => { local.set(2); scope.dispose(); });
  await assert.rejects(pending, {name: 'AbortError'});
  foreign.set(2);
  assert.deepEqual(log, [1]);
});

test('typed text views retain exact capability and literal equality', async () => {
  const guest = await readFile(new URL('fixtures/reactive-text.atto', import.meta.url), 'utf8');
  const write = 'writer.set("listo ✓");';
  assert.deepEqual(await run(guest), [42n,42n]);
  assert.deepEqual(await run(guest.replace(write, '')), [7n,7n]);
  assert.deepEqual(await run(guest.replace(write, write + ' result.set(9); ' + write)), [9n,9n]);
  assert.deepEqual(await run(guest.replaceAll('listo ✓', 'go\\nnow')), [42n,42n]);
  for (const [from, to] of [
    ['ReadSignal<string>', 'Signal<string>'], ['WriteSignal<string>', 'ReadSignal<string>'],
    ['ReadSignal<string>', 'ReadSignal<int>'], ['sync: Effect','sync: Signal<int>'],
    ['ready: Computed<bool>', 'ready: Signal<bool>'], ['reader.get','writer.get'],
    ['writer.set','reader.set'], [write,'writer.set(1);'], ['eq "listo ✓"', 'eq 0'],
    ['return result.get', 'return reader.get'], ['"waiting"', '"' + 'é'.repeat(2049) + '"'],
    ['reader.get() eq "listo ✓"', 'status.set("listo ✓")'],
  ]) {
    assert.ok(guest.includes(from));
    assert.throws(() => compile(guest.replace(from,to)), CompileError);
  }
});

test('custom equality preserves the prior representative and cannot write or track', () => {
  const noise = signal(0), log = [];
  const initial = {id: 1};
  const x = signal(initial, {equals: (a,b) => a.id === b.id});
  const value = computed(() => x.get().id, {equals: (a,b) => {
    noise.get();
    return a % 2 === b % 2;
  }});
  const off = effect(() => log.push(value.get()));
  x.set({id: 1});
  assert.equal(x.get(), initial);
  assert.equal(x.version(), 0);
  x.set({id: 3});
  noise.set(1);
  x.set({id: 4});
  off();
  assert.deepEqual(log, [1,4]);
  const blocked = signal(1, {equals: () => noise.set(2)});
  assert.throws(() => blocked.set(2), {code:'E_REACTIVE_WRITE_IN_COMPUTED'});
  assert.equal(blocked.get(), 1);
  assert.equal(noise.get(), 1);
  const invalid = signal(1, {equals: async () => true});
  assert.throws(() => invalid.set(2), TypeError);
  assert.equal(invalid.version(), 0);
});

test('failed comparator and a conditional cycle can recover without a stale read', () => {
  const x = signal(1);
  let fail = true;
  const c = computed(() => x.get(), {equals: (a,b) => {
    if (fail) throw Error('comparison failed');
    return a === b;
  }});
  assert.equal(c.get(), 1);
  x.set(2);
  assert.throws(c.get, /comparison failed/);
  assert.throws(c.get, /comparison failed/);
  fail = false;
  assert.equal(c.get(), 2);
  const flag = signal(false);
  const left = computed(() => flag.get() ? right.get() : x.get());
  const right = computed(() => left.get() + 1);
  assert.equal(right.get(), 3);
  flag.set(true);
  assert.throws(right.get, {code:'E_REACTIVE_CYCLE'});
  flag.set(false);
  x.set(3);
  assert.equal(right.get(), 4);
});

test('version and depth limits fail before publication and unwind the scheduler', () => {
  const rt = create_reactive_runtime({maxVersion: 2, maxDepth: 3});
  const s = rt.signal(0), doubled = rt.computed(() => s.get()*2);
  assert.equal(doubled.get(),0);
  s.set(1);
  assert.equal(doubled.get(),2);
  s.set(2);
  assert.throws(doubled.get, {code:'E_REACTIVE_VERSION'});
  assert.throws(doubled.get, {code:'E_REACTIVE_VERSION'});
  s.set(2);
  assert.throws(() => s.set(3), {code:'E_REACTIVE_VERSION'});
  assert.equal(s.get(),2);
  let chain = rt.computed(() => 1);
  for (let i=0; i<3; i++) {
    const prev = chain;
    chain = rt.computed(() => prev.get());
  }
  assert.throws(chain.get, {code:'E_REACTIVE_DEPTH'});
  assert.equal(rt.computed(() => 7).get(),7);
});

test('bounded refresh histories agree with an independent value and version model', () => {
  // All five-step histories of unchanged, changed, failed and retried reads.
  for (let bits = 0; bits < 1024; bits++) {
    const rt = create_reactive_runtime({maxVersion: 3});
    const input = rt.signal(0);
    let compareFails = false;
    const c = rt.computed(() => input.get(), {equals: (a,b) => {
      if (compareFails) throw Error('compare failed');
      return a === b;
    }});
    assert.equal(c.get(), 0);
    let source = 0, sourceVersion = 0, cached = 0, version = 1, pending = false;
    for (let step=0; step<5; step++) {
      const choice = (bits >> (step*2)) & 3;
      compareFails = choice === 2;
      const next = choice === 3 ? source : choice === 2 ? 1-source : choice;
      if (source !== next && sourceVersion === 3) {
        assert.throws(() => input.set(next), {code:'E_REACTIVE_VERSION'});
      } else {
        input.set(next);
        if (source !== next) { source = next; sourceVersion++; pending = true; }
      }
      assert.equal(input.version(),sourceVersion);
      assert.equal(input.get(),source);
      if (pending && compareFails) assert.throws(c.get, /compare failed/);
      else if (pending && source !== cached && version === 3)
        assert.throws(c.get, {code:'E_REACTIVE_VERSION'});
      else {
        if (source !== cached) version++;
        pending = false;
        cached = source;
        assert.equal(c.get(),cached);
      }
    }
  }
});

test('disposing an owned subtree cancels queued work and keeps siblings live', async () => {
  const guest = await readFile(new URL('fixtures/reactive-scope.atto', import.meta.url), 'utf8');
  const other = guest.replace('return result.get();', 'return other.get();');
  assert.deepEqual(await run(guest), [42n,42n]);
  assert.deepEqual(await run(other), [12n,12n]);
  assert.deepEqual(await run(other.replace('child.dispose();','parent.dispose();')), [4n,4n]);
  assert.deepEqual(await run(guest.replace('child.dispose();','sibling.dispose();')), [12n,12n]);
  assert.deepEqual(await run(guest.replace('child.dispose();','child.dispose(); leaf.dispose(); sync.dispose();')), [42n,42n]);
  for (const [from,to] of [
    ['return result', 'const late = leaf.child(); return result'],
    ['parent: ReactiveScope', 'parent: Effect'],
    ['sync: Effect', 'sync: ReactiveScope'],
    ['return result', 'return child'],
    ['child.dispose();', 'child.dispose(1);'],
  ]) assert.throws(() => compile(guest.replace(from,to)), CompileError);
});

test('scoped equality tracks writes and only returns a Boolean', async () => {
  const loan = await readFile(new URL('fixtures/reactive-loan.atto', import.meta.url), 'utf8');
  assert.deepEqual(await run(loan), [42n, 42n]);
  assert.deepEqual(await run(loan.replace('writer.set("listo ✓");', '')), [7n, 7n]);
  for (const body of ['s', 'writer.set(s)', 's eq reader.get()', 's eq 42', 'await s']) {
    assert.throws(() => compile(loan.replace('s eq "listo ✓"', body)), CompileError);
  }
  assert.throws(() => compile(loan.replace('reader.with_read', 'writer.with_read')), CompileError);
});

test('integer projections track sources and check demanded arithmetic', async () => {
  const input = await readFile(new URL('fixtures/reactive-projection.atto', import.meta.url), 'utf8');
  assert.deepEqual(await run(input), [42n, 42n]);
  assert.deepEqual(await run(input.replace('n + 21', 'n * 3')), [63n, 63n]);
  for (const op of ['+', '*']) {
    await assert.rejects(run(input.replace('n + 21', 'n ' + op + ' 9223372036854775807')),
      {name: 'RangeError', message: 'E_REACTIVE_OVERFLOW'});
  }
  for (const body of ['n', 'n + count.get()', 'n * n', 'n + 1 * 2', 'writer.set(n)']) {
    assert.throws(() => compile(input.replace('n + 21', body)), CompileError);
  }
});
