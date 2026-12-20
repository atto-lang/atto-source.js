// Closed single-module i64 fragment. Only main escapes the checked module.
// A nominal type is its declaration object. A Result uses that declaration's
// unique result object. Representation erasure happens after admission.
const MIN = -(1n << 63n), MAX = (1n << 63n) - 1n;
const base = Object.freeze({name: 'i64'});
const reserved = new Set('define newtype i64 where value gte lte and end fnc val return match over on Ok Err Result RangeError _'.split(' '));

export function compileOpaqueNewtypes(source) {
  const tokens = [];
  let index = 0;
  function fail(code, detail) {
    throw Object.assign(new SyntaxError(code + ' at token ' + index + ': ' + detail), {code});
  }
  if (typeof source !== 'string' || source.length > 262144)
    fail('E_NEWTYPE_SOURCE', 'expected bounded source text');
  for (const [token] of source.matchAll(/\s+|\/\/[^\r\n]*|[A-Za-z_]\w*|[0-9]+|->|>=|<=|./gs)) {
    if (!/^\s|^\/\//.test(token)) tokens.push(token);
  }
  const peek = () => tokens[index];
  function eat(word) {
    if (peek() !== word) return false;
    index++;
    return true;
  }
  function need(word, code = 'E_NEWTYPE_SYNTAX') {
    if (!eat(word)) fail(code, 'expected ' + word);
  }
  function name() {
    const word = peek();
    if (!word || !/^[A-Za-z_]\w*$/.test(word) || reserved.has(word))
      fail('E_NEWTYPE_SYNTAX', 'expected identifier');
    index++;
    return word;
  }
  function integer() {
    const sign = eat('-') ? -1n : 1n;
    const digits = peek();
    if (!digits || !/^[0-9]+$/.test(digits)) fail('E_RANGE_UNPROVEN', 'need integer literal');
    index++;
    if (digits.length > 19 || (digits.length > 1 && digits.startsWith('0')))
      fail('E_RANGE_INVALID', 'expected canonical i64 decimal');
    const n = sign * BigInt(digits);
    if (n < MIN || n > MAX) fail('E_RANGE_INVALID', 'outside i64');
    return n;
  }
  const types = new Map([['i64', base]]), functions = new Map();
  const output = [];
  while (eat('define')) {
    need('newtype');
    const id = name();
    if (types.has(id)) fail('E_NEWTYPE_DUPLICATE', id);
    need('('); need('i64'); need(')');
    let low = MIN, high = MAX;
    if (eat('where')) {
      const predicate = word => need(word, 'E_RANGE_UNPROVEN');
      predicate('value');
      if (!eat('>=')) predicate('gte');
      low = integer();
      predicate('and'); predicate('value');
      if (!eat('<=')) predicate('lte');
      high = integer();
      predicate(';'); need('end');
      if (low > high) fail('E_RANGE_INVALID', 'empty interval');
    } else need(';');
    const nominal = {name: id, low, high};
    nominal.result = {name: 'Result<' + id + ', RangeError>', payload: nominal};
    types.set(id, nominal);
  }
  function scalar() {
    if (eat('i64')) return base;
    const id = name();
    return types.get(id) ?? fail('E_NEWTYPE_UNKNOWN', id);
  }
  function returnType() {
    if (!eat('Result')) return scalar();
    need('<');
    const t = scalar();
    if (t === base) fail('E_NEWTYPE_SYNTAX', 'expected nominal Result payload');
    need(','); need('RangeError'); need('>');
    return t.result;
  }
  function check(expr, expected) {
    if (expr.type !== expected)
      fail(expr.type === base && expected.result ? 'E_NEWTYPE_CONSTRUCTION' : 'E_NEWTYPE_MISMATCH',
           'expected ' + expected.name + ', got ' + expr.type.name);
    return expr.js;
  }
  while (eat('fnc')) {
    const id = name(), fn = 'f' + functions.size;
    if (functions.has(id) || types.has(id)) fail('E_NEWTYPE_DUPLICATE', id);
    const locals = new Map();
    function bind(key, type) {
      if (locals.has(key) || types.has(key) || functions.has(key) || key === id)
        fail('E_NEWTYPE_DUPLICATE', key);
      const js = 'v' + locals.size;
      locals.set(key, {type, js});
      return js;
    }
    need('(');
    const param = peek() === ')' ? null : scalar();
    const arg = param ? bind(name(), param) : '';
    need(')'); need('->');
    const result = returnType();
    if (id === 'main' && (param || result !== base)) fail('E_NEWTYPE_MAIN', 'expected main() -> i64');
    need('{');
    const body = [];
    function expression(depth = 0) {
      if (depth > 64) fail('E_NEWTYPE_DEPTH', 'expression too deep');
      if (peek() === '-' || /^[0-9]/.test(peek()))
        return {type: base, js: integer() + 'n'};
      const key = name();
      if (locals.has(key)) {
        const local = locals.get(key);
        if (!eat('.')) return local;
        need('to_base'); need('('); need(')');
        if (!local.type.result) fail('E_NEWTYPE_MISMATCH', 'expected newtype');
        return {type: base, js: local.js};
      }
      if (types.has(key)) {
        const type = types.get(key);
        need('.');
        if (eat('from_const')) {
          need('(');
          const value = integer();
          need(')');
          if (value < type.low || value > type.high) fail('E_RANGE_INVALID', key);
          return {type, js: value + 'n'};
        }
        need('try_from'); need('(');
        const raw = check(expression(depth + 1), base);
        need(')');
        // Evaluate once. An Err has no value field and stays module-private.
        return {type: type.result, js: '((x)=>x >= ' + type.low + 'n && x <= ' +
          type.high + 'n ? {ok:true,value:x} : {ok:false,error:"RangeError"})(' + raw + ')'};
      }
      const callee = functions.get(key);
      if (!callee) fail('E_NEWTYPE_UNKNOWN', key);
      need('(');
      const argument = callee.param ? check(expression(depth + 1), callee.param) : '';
      need(')');
      return {type: callee.result, js: callee.fn + '(' + argument + ')'};
    }
    while (eat('val')) {
      const type = scalar(), key = name();
      need('=');
      const rhs = check(expression(), type);
      need(';');
      body.push('const ' + bind(key, type) + '=' + rhs + ';');
    }
    need('return');
    if (eat('match')) {
      const subject = expression();
      if (!subject.type.payload) fail('E_NEWTYPE_MISMATCH', 'expected Result');
      body.push('const r=' + subject.js + ';');
      need('over');
      const arms = new Map();
      while (eat('on')) {
        const tag = peek();
        if (!['Ok','Err'].includes(tag) || arms.has(tag)) fail('E_NEWTYPE_MATCH', 'invalid or duplicate arm');
        index++;
        need('(');
        let key;
        if (!eat('_')) {
          if (tag !== 'Ok') fail('E_NEWTYPE_MATCH', 'opaque error requires wildcard');
          key = name();
          bind(key, subject.type.payload);
          locals.get(key).js = 'r.value';
        }
        need(')'); need('->');
        arms.set(tag, check(expression(), result));
        if (key) locals.delete(key);
        if (!eat(',')) break;
      }
      if (arms.size !== 2) fail('E_NEWTYPE_MATCH', 'missing Result arm');
      need('end');
      body.push('return r.ok ? ' + arms.get('Ok') + ' : ' + arms.get('Err') + ';');
    } else body.push('return ' + check(expression(), result) + ';');
    need(';'); need('}');
    functions.set(id, {param, result, fn});
    output.push('function ' + fn + '(' + arg + '){' + body.join('') + '}');
  }
  if (index !== tokens.length) fail('E_NEWTYPE_SYNTAX', 'unexpected trailing input');
  if (!functions.has('main')) fail('E_NEWTYPE_MAIN', 'missing main');
  output.push('export {' + functions.get('main').fn + ' as main};');
  return output.join('\n') + '\n';
}
