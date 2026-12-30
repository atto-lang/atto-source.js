import {test} from 'node:test';
import assert from 'node:assert/strict';
import {compile, compileToIR, check} from '../src/compiler.mjs';

// These actually import and invoke generated ESM. They do not claim a
// browser-Wasm, general closure or non-scalar source-language implementation.
const local = (head, call = 'return v(41);') =>
  `pub fnc main(): int { const fnc v = ${head} ${call} }`;
const moduleScope = (head, call = 'return v(41);') =>
  `const fnc v = ${head} pub fnc main(): int { ${call} }`;
async function guest(source) {
  const code = compile(source);
  assert.equal(code, compile(source), 'deterministic compiled output');
  assert.equal(check(source), true);
  assert.doesNotMatch(code, /(?:eval\s*\(|new Function|globalThis\.|process\.exit)/);
  const mod = await import('data:text/javascript;charset=utf-8,'+encodeURIComponent(code));
  return mod.main();
}

test('six scalar const fnc sources compile to real executing ESM guest', async () => {
  assert.equal(await guest(local('|_| : int -> 5;')), 5n);
  assert.equal(await guest(local('|_| : int -> 5;', 'return v(true);')), 5n);
  assert.equal(await guest(local('|| : int -> 5;', 'return v();')), 5n);
  assert.equal(await guest(local('|int x| : int -> x + 1;')), 42n);
  assert.equal(await guest(local('|x: int| : int -> x + 1;')), 42n);
  assert.equal(await guest(moduleScope('|int _| : int -> 5;')), 5n);
  assert.equal(await guest(local('|_, _| : int -> 5;', 'return v(41, false);')), 5n);
  assert.equal(await guest(moduleScope('|int _, bool _| : int -> 5;', 'return v(41, false);')), 5n);
  // No reinterpretation through the untyped legacy scalar IR parser.
  assert.throws(() => compileToIR(local('|_| : int -> 5;')), /error:/);
});

test('invalid lambda heads, arity, scopes, capture and types fail closed', () => {
  const cases = [
    [local('_ : int -> 5;'), 'E_SYNTAX'],
    [local('x : int -> x + 1;'), 'E_SYNTAX'],
    [local('|| : int -> 5;'), 'E_ARITY'],
    [local('|_| : int -> 5;', 'return v();'), 'E_ARITY'],
    [moduleScope('|_| : int -> 5;'), 'E_INFER'],
    ['pub fnc main(): int { val runtime = 41; const fnc v = |_| : int -> runtime; return v(41); }', 'E_CONST'],
    [local('|int x, int x| : int -> x;', 'return v(3, 4);'), 'E_DUPLICATE'],
    [local('|bool x| : int -> x;', 'return v(true);'), 'E_TYPE'],
    [local('|_| : int -> _;'), 'E_CONST'],
    [local('|_, _| : int -> 5;', 'return v(41);'), 'E_ARITY'],
    [local('|_, _| : int -> _;', 'return v(41, true);'), 'E_CONST'],
    [local('|int x| : int -> x + 1;', 'return v(true);'), 'E_TYPE'],
    [local('|int x| : int -> x + 1;', 'return v(9223372036854775808);'), 'E_TYPE'],
    [local('|int x| : int -> x + 1;', 'return other(41);'), 'E_CONST'],
    [local('|x| : int -> x + 1;', 'return v(true);'), 'E_TYPE'],
    [moduleScope('|int x| : int -> x + 1;', 'return v();'), 'E_ARITY'],
    ['const fnc v = _ : int -> 5; pub fnc main(): int { return v(41); }', 'E_SYNTAX'],
    ['pub fnc main(): int { val v = fnc(int x) -> x + 1; return 0; }', 'E_SYNTAX'],
    ['pub fnc main(): int { val v = (int x) -> x + 1; return 0; }', 'E_SYNTAX'],
  ];
  for (const [source, code] of cases)
    assert.throws(() => compile(source), {code}, source);
});


test('comments containing legacy lambda heads do not activate unpiped syntax rejection', () => {
  const legal = [
    '// val v = fnc(int x) -> x + 1;\\n',
    '// val v = (int x) -> x + 1;\\n'
  ];
  for (const prefix of legal) {
    const source = prefix.replaceAll('\\n', '\n') + 'pub fnc main(): int { return 40 + 2; }';
    assert.doesNotThrow(() => compile(source), 'lexer must ignore commented-out heads');
  }
});

test('compiled scalar guest traps signed i64 overflow rather than wrapping', async () => {
  const source = local('|int x| : int -> x + 1;', 'return v(9223372036854775807);');
  const mod = await import('data:text/javascript;charset=utf-8,'+encodeURIComponent(compile(source)));
  assert.throws(() => mod.main(), /E_OVERFLOW/);
});

test('leading result heads execute with the same checked ESM as the grouped spelling', async () => {
  const source = (head, call) => `pub fnc main(): int { const f = ${head}; return f(${call}); }`;
  for (const [params, body, args, result] of [
    ['|int x|', 'x * 2', '21', 42n],
    ['|x: int|', '{ return x * -3; }', '13', -39n],
    ['||', '31', '', 31n],
    ['|int x|', 'x + 2', '-9', -7n],
  ]) {
    const grouped = compile(source(`${params} (: int) -> ${body}`, args));
    for (const prefix of ['<int>', 'int •']) {
      const guestSource = source(`${prefix} ${params} -> ${body}`, args);
      assert.equal(compile(guestSource), grouped);
      assert.equal(await guest(guestSource), result);
    }
  }
  const overflow = compile(source('<int> |int x| -> x * 2', '4611686018427387904'));
  const mod = await import('data:text/javascript;charset=utf-8,' + encodeURIComponent(overflow));
  assert.throws(() => mod.main(), /E_OVERFLOW/);
});

test('leading result bindings require pipes and a single result clause', async () => {
  const source = head => `pub fnc main(): int { const f = ${head}; return f(21); }`;
  for (const prefix of ['<int>', 'int •']) {
    for (const suffix of ['(: int) -> x', '(=> int) -> x', ': int -> x', '=> int -> x',
      '-> <int> x', '-> (int) x', '-> int { return x; }', '-> x as <int>']) {
      assert.throws(() => compile(source(`${prefix} |int x| ${suffix}`)), /duplicate lambda result annotation/);
    }
    assert.throws(() => compile(source(`${prefix} x -> x`)));
    assert.throws(() => compile(source(`${prefix} (|int x| -> x)`)));
    assert.throws(() => compile(source(`${prefix} |int x| -> offset`)), {code:'E_CONST'});
  }
  assert.throws(() => compile(source('<bool> |int x| -> x')), {code:'E_TYPE'});
  assert.throws(() => compile(source('bool • |int x| -> x')), {code:'E_TYPE'});
  assert.equal(await guest('/* const f = int • |int x| -> x; */ pub fnc main(): int { return 40 + 2; }'), 42n);
});

test('legacy checked path and previously executable typed void lambdas remain distinct', async () => {
  const source = 'pub fnc main(): int { return 40 + 2; }';
  assert.doesNotThrow(() => compile(source));
  const v = 'pub fnc main(): int { const v = |int x| -> { return; }; v(5); return 42; }';
  const mod = await import('data:text/javascript;charset=utf-8,'+encodeURIComponent(compile(v)));
  assert.equal(mod.main(), 42n);
});

test('bounded scalar direct-call differential oracles and signed i64 boundaries', async () => {
  const run = async source => {
    const js = compile(source);
    const mod = await import('data:text/javascript;charset=utf-8,' + encodeURIComponent(js));
    return mod.main();
  };
  for (let n = -16; n <= 16; n++) {
    const offset = (n * 7) % 19;
    const scalar = local('|int x| : int -> x + ' + offset + ';', 'return v(' + n + ');');
    assert.equal(await run(scalar), BigInt(n + offset), scalar);
    const ignored = local('|_, _| : int -> 5;', 'return v(' + n + ', ' + (n % 2 === 0) + ');');
    assert.equal(await run(ignored), 5n, ignored);
    const missingArg = local('|_, _| : int -> 5;', 'return v(' + n + ');');
    assert.throws(() => compile(missingArg), {code:'E_ARITY'}, missingArg);
  }
  const min = -(1n << 63n), max = (1n << 63n) - 1n;
  for (const edge of [min, max]) {
    assert.equal(await run(local('|int x| : int -> x + 0;', 'return v(' + edge + ');')), edge);
    const increment = edge === max ? 1n : -1n;
    const js = compile(local('|int x| : int -> x + ' + increment + ';', 'return v(' + edge + ');'));
    const mod = await import('data:text/javascript;charset=utf-8,' + encodeURIComponent(js));
    assert.throws(() => mod.main(), /E_OVERFLOW/);
  }
});

test('call and literal tuple apply emit exactly the direct callable ESM', async () => {
  const cases = [
    ['|| : int -> 42;', '', 42n],
    ['|int x| : int -> x + 1;', '41', 42n],
    ['|int x, bool _| : int -> x + 1;', '41, true', 42n],
    ['|_, _| : int -> 5;', '41, false', 5n],
    ['|int x| : int -> x + 0;', '-9223372036854775808', -(1n << 63n)],
  ];
  for (const [head,args,result] of cases) {
    const direct = local(head, 'return v(' + args + ');');
    for (const call of ['return v.call(' + args + ');', 'return v.apply(tuple(' + args + '));']) {
      const source = local(head, call);
      assert.equal(compile(source), compile(direct), source);
      assert.equal(await guest(source), result, source);
    }
  }
  const head = '|int x, bool _| : int -> x + 1;';
  assert.equal(compile(moduleScope(head, 'return v.call(41, true);')),
    compile(moduleScope(head, 'return v.apply(tuple(41, true));')));
});

test('intrinsic invocation rejects bad arity, wrong types and unsupported forms', () => {
  const head = '|int x, bool _| : int -> x + 1;';
  for (const [call,code] of [
    ['v.call(41)', 'E_ARITY'],
    ['v.call(0, 41, true)', 'E_TYPE'],
    ['v.apply(tuple(41))', 'E_ARITY'],
    ['v.apply(tuple(41, 42))', 'E_TYPE'],
    ['v.apply(tuple(41, true, 0))', 'E_ARITY'],
    ['v.apply(41, true)', 'E_SYNTAX'],
    ['v.apply(tuple(41, true), 0)', 'E_SYNTAX'],
    ['v.apply(args)', 'E_SYNTAX'],
    ['v.bind(41)', 'E_UNSUPPORTED'],
    ['other.call(41, true)', 'E_CONST'],
  ]) assert.throws(() => compile(local(head, 'return ' + call + ';')), {code}, call);
  assert.throws(() => compile('pub fnc main(): int { const fnc tuple = |int x| : int -> x; return tuple.apply(tuple(42)); }'), {code:'E_UNSUPPORTED'});
});

test('call and apply preserve checked arithmetic overflow', async () => {
  for (const call of ['v.call(9223372036854775807)', 'v.apply(tuple(9223372036854775807))']) {
    const code = compile(local('|int x| : int -> x + 1;', 'return ' + call + ';'));
    const mod = await import('data:text/javascript;charset=utf-8,' + encodeURIComponent(code));
    assert.throws(() => mod.main(), /E_OVERFLOW/);
  }
});

test('immutable literal tuples and immediate apply pipelines scalarize to the same ESM', async () => {
  const head = '|int x, bool _| : int -> x + 1;';
  for (let n = -20; n <= 20; n++) {
    const args = n + ', ' + (n % 2 === 0);
    const direct = local(head, 'return v(' + args + ');');
    const prefix = 'val args = tuple(' + args + '); ';
    for (const call of [
      'return tuple(' + args + ') |> v.apply;',
      prefix + 'return v.apply(args);',
      prefix + 'return args |> v.apply;',
    ]) {
      const source = local(head, call);
      assert.equal(compile(source), compile(direct), source);
      assert.equal(await guest(source), BigInt(n + 1), source);
    }
  }
});

test('scalar tuple pipeline admission rejects shadowing, escape and wrong shape', () => {
  const head = '|int x, bool _| : int -> x + 1;';
  for (const [call,code] of [
    ['return tuple(41) |> v.apply;', 'E_ARITY'],
    ['return tuple(41,42) |> v.apply;', 'E_TYPE'],
    ['return tuple(41,true) |> v.bind;', 'E_SYNTAX'],
    ['return tuple(41,true) |> other.apply;', 'E_CONST'],
    ['return tuple(41,true) |> v.apply();', 'E_SYNTAX'],
    ['return args |> v.apply;', 'E_CONST'],
    ['val v = tuple(41,true); return v.apply(args);', 'E_DUPLICATE'],
    ['val tuple = tuple(41,true); return v.apply(args);', 'E_DUPLICATE'],
    ['val args = tuple(41,true); return v.call(41,true);', 'E_UNSUPPORTED'],
    ['val args = tuple(41,true); return v.apply(tuple(41,true));', 'E_UNSUPPORTED'],
    ['val args = tuple(41,true); args = tuple(0,false); return v.apply(args);', 'E_SYNTAX'],
  ]) assert.throws(() => compile(local(head, call)), {code}, call);
});

test('explicit parenthesized tuples use the same call lowering, including zero and singleton arity', async () => {
  for (const [head, args, tuple] of [
    ['|| : int -> 42;', '', '()'],
    ['|int x| : int -> x + 1;', '41', '(41,)'],
    ['|int x,bool _| : int -> x + 1;', '41,true', '(41,true)'],
    ['|int x,bool _| : int -> x + 1;', '41,true', '(41,true,)'],
  ]) {
    const direct = compile(local(head, 'return v(' + args + ');'));
    for (const body of [
      'return v.apply(' + tuple + ');',
      'return ' + tuple + ' |> v.apply;',
      'val args = ' + tuple + '; return v.apply(args);',
      'val args = ' + tuple + '; return args |> v.apply;',
    ]) {
      const source = local(head, body);
      assert.equal(compile(source), direct, source);
      assert.equal(await guest(source), 42n, source);
    }
  }
});

test('parenthesized apply rejects scalar grouping and bad tuple shapes', () => {
  assert.throws(() => compile(local('|int x| : int -> x + 1;', 'return v.apply((41));')), {code:'E_SYNTAX'});
  const head = '|int x,bool _| : int -> x + 1;';
  for (const [expression, code] of [
    ['v.apply((41,))', 'E_ARITY'],
    ['v.apply((41,true,0))', 'E_ARITY'],
    ['v.apply((41,42))', 'E_TYPE'],
    ['v.apply((41,true),0)', 'E_SYNTAX'],
    ['(41,true) |> v.bind', 'E_SYNTAX'],
    ['(41,true) |> v.apply()', 'E_SYNTAX'],
  ]) assert.throws(() => compile(local(head, 'return ' + expression + ';')), {code}, expression);
});

test('portable explicit local callable signature preserves direct/call/apply bytes', async () => {
  for (const [sig,lambda,args,tuple] of [
    ['fnc(int,int)->int','|a,b| : int -> a+2','40,22','(40,22)'],
    ['fnc(int,bool)->int','|a,b| : int -> a+2','40,true','(40,true)'],
    ['fnc(int)->int','|a| : int -> a+2','40','(40,)'],
    ['fnc()->int','|| : int -> 42','','()'],
  ]) {
    for (const binding of ['val','const']) {
      const prefix = 'pub fnc main():int { '+binding+' f: '+sig+' = '+lambda+'; return ';
      const direct = compile(prefix+'f('+args+'); }');
      for (const expr of ['f('+args+')','f.call('+args+')','f.apply('+tuple+')']) {
        const source = prefix+expr+'; }';
        assert.equal(compile(source),direct,source);
        assert.equal(await guest(source),42n,source);
      }
    }
  }
});

test('explicit callable signature cannot hide arity, mutable binding or type mismatch', () => {
  for (const [binding,code] of [
    ['val f: fnc(int,int)->int = |a| : int -> a;', 'E_ARITY'],
    ['val f: fnc(int)->int = |bool a| : int -> 42;', 'E_TYPE'],
    ['const f: fnc(bool)->int = |a| : int -> a;', 'E_TYPE'],
    ['val f: fnc(int)->bool = |a| : int -> a;', 'E_SYNTAX'],
    ['val f: fnc(int)->int = |a| : int -> outside;', 'E_CONST'],
  ]) assert.throws(() => compile('pub fnc main():int { '+binding+' return f(42); }'),{code},binding);
  assert.throws(() => compile('pub fnc main():int { let f: fnc(int)->int = |a| : int -> a; return f(42); }'));
});


test('five typed int result spellings generate identical executable scalar ESM', async () => {
  const heads = [
    '|int x| : int -> x + 1;',
    '|int x| => int -> x + 1;',
    '|int x| -> <int> x + 1;',
    '|int x| -> (int) x + 1;',
    '|int x| -> int { return x + 1; };'
  ];
  const baseline = compile(local(heads[0]));
  for (const head of heads) {
    assert.equal(compile(local(head)), baseline, head);
    assert.equal(await guest(local(head)), 42n, head);
  }
});
test('explicit scalar result annotation cannot be erased or treated as a cast', () => {
  for (const head of [
    '|int x| -> <bool> x + 1;',
    '|int x| -> (bool) x + 1;',
    '|int x| -> (x) + 1;',
    '|int x| -> int x + 1;',
    '|int x| -> <int x + 1;',
    '|int x| = > int -> x + 1;',
    '|int x| -> int { return; };'
  ]) assert.throws(() => compile(local(head)), /error:/, head);
});


test('plain const and const fnc typed integer lambdas use identical checked ESM', async () => {
  for (const head of [
    '|int x| : int -> x + 1;',
    '|int x| => int -> x + 1;',
    '|int x| -> <int> x + 1;',
    '|int x| -> (int) x + 1;',
    '|int x| -> int { return x + 1; };'
  ]) {
    for (const n of [-41, -1, 0, 41, 99]) {
      const explicit = local(head, 'return v(' + n + ');');
      const plain = explicit.replace('const fnc v', 'const v');
      assert.equal(compile(plain), compile(explicit), plain);
      assert.equal(await guest(plain), BigInt(n + 1), plain);
    }
  }
  for (const source of [
    'pub fnc main(): int { const v = |int x| -> <bool> x + 1; return v(41); }',
    'pub fnc main(): int { const v = |bool x| -> <int> x; return v(true); }',
    'pub fnc main(): int { const v = |int x| -> (int) x + outside; return v(41); }'
  ]) assert.throws(() => compile(source), /error:/, source);
});


test('grouped result clauses preserve checked ESM and exact arity for int and void', async () => {
  for (const n of [-41, -1, 0, 41, 99]) {
    const direct = local('|int x| : int -> x + 1;', 'return v(' + n + ');');
    for (const head of ['|int x| (: int) -> x + 1;', '|x: int| (=> int) -> { return x + 1; };']) {
      const source = local(head, 'return v(' + n + ');');
      for (const variant of [source, source.replace('const fnc v', 'const v')]) {
        assert.equal(compile(variant), compile(direct), variant);
        assert.equal(await guest(variant), BigInt(n + 1), variant);
      }
    }
  }
  for (const head of ['|| (: int) -> 17;', '|| (=> int) -> { return 29; };']) {
    assert.equal(await guest(local(head, 'return v();')), head.includes('17') ? 17n : 29n);
  }
  for (const clause of [': void', '=> void', '(: void)', '(=> void)']) {
    const source = 'pub fnc main(): int { const v = |int x| ' + clause + ' -> { return; }; v(5); return 42; }';
    assert.equal(await guest(source), 42n, source);
  }
});

test('grouped result clauses reject malformed, conflicting, or nonvoid-fallthrough sources', () => {
  for (const head of [
    '|| (: ) -> 42;',
    '|| (=> int -> 42;',
    '|| (= > int) -> 42;',
    '|| (: bool) -> 42;',
    '|| (: int) => int -> 42;',
    '|| (=> int) -> <int> 42;',
    '|| (: int) -> { return; };',
    '|| (=> int) -> true;'
  ]) assert.throws(() => compile(local(head, 'return v();')), /error:/, head);
  for (const clause of ['(: void)', '(=> void)']) {
    const source = 'pub fnc main(): int { const v = |int x| ' + clause + ' -> { return 5; }; v(5); return 42; }';
    assert.throws(() => compile(source), {code:'E_TYPE'}, source);
  }
});

test('postfix int lambda result contracts preserve direct-call ESM', async () => {
  for (const n of [-41, -1, 0, 41, 99]) {
    const baseline = local('|int x| : int -> x + 1;', 'return v(' + n + ');');
    for (const head of [
      '|int x| -> x + 1 as <int>;',
      '|x: int| -> { return x + 1; } as <int>;'
    ]) {
      const source = local(head, 'return v(' + n + ');');
      for (const variant of [source, source.replace('const fnc v', 'const v')]) {
        assert.equal(compile(variant), compile(baseline), variant);
        assert.equal(await guest(variant), BigInt(n + 1), variant);
      }
    }
  }
  assert.equal(await guest(local('|| -> 42 as <int>;', 'return v();')), 42n);
  assert.equal(await guest(local('|| -> { return 42; } as <int>;', 'return v();')), 42n);
});

test('postfix result annotations do not authorize arbitrary expressions or casts', () => {
  for (const head of [
    '|int x| (: int) -> x as <int>;',
    '|int x| -> <int> x as <int>;',
    '|int x| -> x as <int> as <int>;',
    '|int x| -> x as <bool>;',
    '|int x| -> x as <int;',
    '|int x| -> outside as <int>;',
    '|int x| -> true as <int>;',
    '|int x| -> { return; } as <int>;',
    '|int x| -> { return x; } as <int> as <int>;'
  ]) {
    const source = local(head);
    for (const variant of [source, source.replace('const fnc v', 'const v')])
      assert.throws(() => compile(variant), /error:/, variant);
  }
});

test('plain local immutable scalar captures lower both leading forms and grouped result', async () => {
  const source = (prefix, body, arg, locals = 'const offset = 2;') =>
    'pub fnc main(): int { ' + locals + ' const f = ' + prefix + body + '; return f(' + arg + '); }';
  for (const [locals,body,arg,want] of [
    ['const offset = 2;', 'x + offset', '40', 42n],
    ['const offset = -2;', 'x * offset', '-21', 42n],
    ['const offset = 42;', 'offset', '0', 42n],
    ['const offset = 40; const delta = 2;', 'offset + delta', '0', 42n],
    ['const x = 99;', 'x + 2', '40', 42n],
  ]) {
    const baseline = compile(source('|int x| (: int) -> ',body,arg,locals));
    for (const prefix of ['<int> |int x| -> ', 'int • |int x| -> ']) {
      const input = source(prefix,body,arg,locals);
      assert.equal(compile(input),baseline);
      assert.equal(await guest(input),want);
    }
  }
  const overflow = source('<int> |int x| -> ','x + offset','9223372036854775807','const offset = 1;');
  const mod = await import('data:text/javascript;charset=utf-8,'+encodeURIComponent(compile(overflow)));
  assert.throws(()=>mod.main(),/E_OVERFLOW/);
});

test('literal capture admission rejects mutable, unknown, duplicate and shadowed operands', () => {
  const source = (locals,head,call='f(40)') =>
    'pub fnc main(): int { '+locals+' const f = '+head+'; return '+call+'; }';
  for(const prefix of ['<int>', 'int •']) {
    const head=prefix+' |int x| -> x + offset';
    for(const locals of ['let offset = 2;', 'val offset = 2;', '', 'const offset = 2 + 0;',
      'const offset = 2; const offset = 3;', 'const offset = 9223372036854775808;',
      'const f = 2; const offset = 2;']) assert.throws(()=>compile(source(locals,head)), /error:/);
    assert.throws(()=>compile(source('const offset = 2;',prefix+' |int offset| -> offset + offset')), {code:'E_CONST'});
    assert.throws(()=>compile(source('const offset = 2;',prefix+' |int x| -> x + offset','other(40)')), /error:/);
    assert.throws(()=>compile('pub fnc main():int { const offset = 2; const fnc f = '+head+'; return f(40); }'), {code:'E_CONST'});
  }
});

test('leading scalar const calls compose with checked terminal arithmetic', async () => {
  for (const [head, terminal, expected] of [
    ['|int x| -> x*2;', 'f(10)+f(11)', 42n],
    ['|x: int| -> x+2;', 'f(20)-f(3)', 17n],
    ['|int x| -> x;', 'f(3)+f(2)*f(13)', 29n],
    ['|int x| -> x;', 'f(100)-(f(70)-f(1))', 31n],
    ['|| -> 21;', 'f()+f()', 42n],
    ['|int x| -> { return x*2; };', 'f(9)+f(12)', 42n],
  ]) {
    const source = prefix => 'pub fnc main(): int { const f = '+prefix+' '+head+' return '+terminal+'; }';
    const angle=source('<int>'), bullet=source('int •');
    assert.equal(compile(angle),compile(bullet),terminal);
    assert.equal(await guest(angle),expected,angle);
    assert.equal(await guest(bullet),expected,bullet);
  }
});

test('terminal callable arithmetic checks every intermediate and rejects unsupported forms', async () => {
  const source = (head, terminal) => 'pub fnc main():int { const f = '+head+'; return '+terminal+'; }';
  for (const prefix of ['<int>', 'int •']) {
    const head=prefix+' |int x| -> x';
    for(const terminal of [
      'f(9223372036854775807)+f(1)-f(1)',
      'f(-9223372036854775808)-f(1)',
      'f(9223372036854775807)*f(2)'
    ]) {
      const code=compile(source(head,terminal));
      const mod=await import('data:text/javascript;charset=utf-8,'+encodeURIComponent(code));
      assert.throws(()=>mod.main(),/E_OVERFLOW/,terminal);
    }
    for(const terminal of ['f(1)+other(2)','f(1)+f(true)','f(1)+f()',
      'f(1)+f(other(2))','f(1)+f','f(1)+f(2)/f(3)','f(1)+f(2)+outside'])
      assert.throws(()=>compile(source(head,terminal)), /error:/,terminal);
  }
  assert.throws(()=>compile(source('<int> |x| -> 42','f(1)+f(true)')), {code:'E_TYPE'});
  assert.throws(()=>compile(source('|int x| (: int) -> x','f(1)+f(2)')), /error:/);
});

test('leading prefix computed arguments preserve checked value, order and exact i64 limits', async () => {
  const source = (prefix,head,call) => 'pub fnc main(): int { const f = '+prefix+' '+head+'; return '+call+'; }';
  for (const [head,call,expected] of [
    ['|int x,int y| -> x-y','f(3*7,1+3)',17n],
    ['|int x,int y| -> x-y','f(1+3,3*7)',-17n],
    ['|int x| -> x','f(-9223372036854775808)',-(1n<<63n)],
    ['|int x| -> x+1','f(9223372036854775806)',(1n<<63n)-1n],
    ['|int x| -> x','f((3+2)*13)',65n],
    ['|int x| -> x','f(10+11)+f(3*7)',42n]
  ]) {
    const angle=source('<int>',head,call), bullet=source('int •',head,call);
    assert.equal(compile(angle),compile(bullet),call);
    assert.equal(await guest(angle),expected,angle);
    assert.equal(await guest(bullet),expected,bullet);
  }
  for (const prefix of ['<int>','int •']) {
    for (const call of ['f(42,9223372036854775807+1)','f(42,(9223372036854775807+1)-1)','f(42,-9223372036854775808-1)']) {
      const code=compile(source(prefix,'|int x,int y| -> x',call));
      const mod=await import('data:text/javascript;charset=utf-8,'+encodeURIComponent(code));
      assert.throws(()=>mod.main(),/E_OVERFLOW/,call);
    }
    for (const call of ['f(42,true)','f(42,1/0)','f(42,other(1))','f(42,1+true)','f(42)'])
      assert.throws(()=>compile(source(prefix,'|int x,int y| -> x',call)),/error:/,call);
  }
});


test('leading scalar body distinguishes binary operators from signed operands', async () => {
  for (const prefix of ['<int>', 'int •']) {
    for (const [body, arg, want] of [['x * -3', '13', -39n], ['x * -3', '-13', 39n], ['x + -3', '13', 10n], ['x - -3', '13', 16n], ['x - 3', '13', 10n], ['x * -9223372036854775808', '1', -(1n<<63n)]]) {
      const source = 'pub fnc main(): int { const f = '+prefix+' |int x| -> '+body+'; return f('+arg+'); }';
      assert.equal(await guest(source), want, source);
    }
    const source = 'pub fnc main(): int { const f = '+prefix+' |int x| -> x * -1; return f(-9223372036854775808); }';
    const mod = await import('data:text/javascript;charset=utf-8,'+encodeURIComponent(compile(source)));
    assert.throws(()=>mod.main(), /E_OVERFLOW/);
  }
});

test('explicitly typed leading scalar closures admit bounded nested direct calls', async () => {
  const source = (prefix, head, call) => 'pub fnc main():int { const offset = 2; const f = '+prefix+' '+head+'; return '+call+'; }';
  for (const prefix of ['<int>', 'int •']) {
    for (const [head,call,want] of [
      ['|int x| -> x+offset','f(f(38))',42n],
      ['|int x| -> x+offset','f(f(18))+f(18)',42n],
      ['|int x| -> x+offset','f(f(10)+f(26))',42n],
      ['|int x,int y| -> x-y','f(f(50,3),5)',42n],
      ['|int x| -> x+offset','f(f(f(36)))',42n],
      ['|int x| -> x+offset',Array(8).fill('f(f(0))').join('+'),32n]
    ]) {
      const input=source(prefix,head,call);
      assert.equal(await guest(input),want,input);
      assert.equal(await guest(input),want,input);
    }
    for (const call of ['f(f(9223372036854775807))','f(f(9223372036854775805))']) {
      const code=compile(source(prefix,'|int x| -> x+offset',call));
      const mod=await import('data:text/javascript;charset=utf-8,'+encodeURIComponent(code));
      assert.throws(()=>mod.main(),/E_OVERFLOW/);
    }
    for (const [head,call] of [
      ['|x| -> x+offset','f(f(38))'],
      ['|int x| -> x+offset','f(f(true))'],
      ['|int x| -> x+offset','f(f())'],
      ['|int x| -> x+offset','f(other(40))']
    ]) assert.throws(()=>compile(source(prefix,head,call)),/error:/);
    for (const call of ['f('.repeat(17)+'0'+')'.repeat(17),Array(9).fill('f(f(0))').join('+')])
      assert.throws(()=>compile(source(prefix,'|int x| -> x+offset',call)),{code:'E_UNSUPPORTED'});
  }
});

test('scalar closure helper is module-scoped, not constructed per guest entry', async () => {
  for (const prefix of ['<int>', 'int •']) {
    const source='pub fnc main():int { const offset = 2; const f = '+prefix+' |int x| -> x+offset; return f(f(19))+f(17+1); }';
    const code=compile(source);
    const entry=code.indexOf('export function main(){');
    assert.equal(entry>0,true);
    assert.equal(code.indexOf('function _lambda(')<entry,true);
    assert.equal(code.indexOf('function _checked(')<entry,true);
    assert.equal(code.slice(entry).includes('function _lambda('),false);
    assert.equal(code.slice(entry).includes('function _checked('),false);
    assert.equal(await guest(source),43n);
    assert.equal(await guest(source),43n);
  }
});

test('leading typed direct calls compose checked arithmetic without dropping arguments', async () => {
  const forms = ['<int>', 'int •'];
  const source=(prefix,head,terminal)=>`pub fnc main(): int { const f = ${prefix} ${head}; return ${terminal}; }`;
  for(const prefix of forms){
    for(const [head,terminal,want] of [
      ['|int x| -> x*2','f(10)+f(11)',42n],
      ['|int x| -> x','(f(f(19))+2)*2',42n],
      ['|int x| -> x','f(40)- -2',42n],
      ['|int x| -> x','f(40)+1*2',42n],
      ['|int x,int y| -> x-y','f(3*7,1+3)',17n],
      ['|int x| -> x','f(3)+f(2)*f(13)',29n],
      ['|int x| -> x','f(100)-(f(70)-f(1))',31n],
      ['|int x| -> x','f(-9223372036854775808)',-(1n<<63n)],
      ['|int x| -> x+1','f(9223372036854775806)',(1n<<63n)-1n]
    ])assert.equal(await guest(source(prefix,head,terminal)),want);
    for(const [head,terminal] of [
      ['|int x| -> x+1','f(9223372036854775807)'],
      ['|int x| -> x','f(9223372036854775807)+f(1)-f(1)'],
      ['|int x,int y| -> x','f(42,9223372036854775807+1)'],
      ['|int x| -> x','f(0)*f(9223372036854775807+1)']
    ])await assert.rejects(()=>guest(source(prefix,head,terminal)),/E_OVERFLOW/);
    for(const [head,terminal] of [
      ['|int x| -> x','f()'],['|int x| -> x','f(true)'],
      ['|int x,int x| -> x','f(1,2)'],['|int x| -> x','f(1)+outside(2)'],
      ['|int x| -> x','f(f(true))'],['|int x| -> x','f(1)+f']
    ])assert.throws(()=>compile(source(prefix,head,terminal)),/error:/);
  }
});
