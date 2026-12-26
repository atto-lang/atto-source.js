// Closed single-module i64 fragment. Only main escapes the checked module.
// A nominal type is its declaration object. A Result uses that declaration's
// unique result object. Representation erasure happens after admission.
const MIN = -(1n << 63n), MAX = (1n << 63n) - 1n;
const base = Object.freeze({name: 'i64'});
const reserved = new Set('define newtype i64 where value gte lte and end fnc val return match over on Ok Err Result RangeError _ int Future TaskFuture ActorFuture RawPointer'.split(' '));

// This closed profile has no module qualifiers to disambiguate built-ins.
// Restrict declaration names only. Ordinary variables keep their existing rules.
const builtins = new Set([
  'bool boolean float f32 f64 string String byte char bigint decimal complex complex64 complex128',
  'i8 i16 i32 u8 u16 u32 u64 uint usize isize Symbol Option Array List Vector Slice Tuple',
  'FixedArray FixedList Map Set Pointer ActorRef Atomic AtomicRef AtomicBool AtomicInt AtomicLong',
  'AtomicI8 AtomicI16 AtomicI32 AtomicI64 AtomicU8 AtomicU16 AtomicU32 AtomicU64',
  'Arc Weak Box Rc Mutex RwLock MutexGuard RwLockReadGuard RwLockWriteGuard UnsafeCell'
].join(' ').split(' '));

export function emitOpaqueNewtypes(input, keywords) {
  const tokens = [];
  let index = 0;
  function fail(code, detail) {
    throw Object.assign(new SyntaxError(code + ' at token ' + index + ': ' + detail), {code,index});
  }
  for (const t of input) {
    if (t.kind === 'eof') break;
    if (!['id','sym','int'].includes(t.kind))
      fail('E_NEWTYPE_SYNTAX', 'expected scalar token');
    tokens.push(t.value);
  }
  function comparison(op, word) {
    if (eat(word)) return;
    const t = input[index];
    need(op, 'E_RANGE_UNPROVEN');
    if (input[index]?.offset !== t.offset + 1) fail('E_RANGE_UNPROVEN', word);
    need('=', 'E_RANGE_UNPROVEN');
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
    if (!word || !/^[A-Za-z_]\w*$/.test(word) || reserved.has(word) || keywords.has(word))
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
    if (builtins.has(peek())) fail('E_SYNTAX', 'newtype shadows a built-in type');
    const id = name();
    if (types.has(id)) fail('E_NEWTYPE_DUPLICATE', id);
    need('('); need('i64'); need(')');
    let low = MIN, high = MAX;
    if (eat('where')) {
      const predicate = word => need(word, 'E_RANGE_UNPROVEN');
      predicate('value');
      comparison('>', 'gte');
      low = integer();
      predicate('and'); predicate('value');
      comparison('<', 'lte');
      high = integer();
      predicate(';'); need('end');
      if (low > high) fail('E_RANGE_INVALID', 'empty interval');
    } else need(';');
    const nominal = {name: id, low, high};
    nominal.result = {name: 'Result<' + id + ', RangeError>', payload: nominal};
    types.set(id, nominal);
  }
  function scalar() {
    if (eat('i64') || eat('int')) return base;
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
  if (types.size === 1) fail('E_NEWTYPE_SYNTAX', 'expected newtype declaration');
  while (index < tokens.length) {
    if (functions.size >= 512) fail('E_NEWTYPE_LIMIT', 'function limit');
    let nocopy=false;
    while (eat('@')) {
      if (!nocopy && eat('nocopy')) { nocopy=true; continue; }
      if (eat('noalloc')) fail('E_NOALLOC', 'JS allocation effects unverified');
      fail('E_ANNOTATION', 'unsupported guarantee');
    }
    const exported = eat('pub');
    if (!eat('nosusp')) eat('nos');
    need('fnc');
    const id = name(), fn = 'f' + functions.size;
    if (exported && id !== 'main') fail('E_NEWTYPE_ABI', 'private helpers only');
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
    need(')'); if (!eat(':')) need('->');
    const result = returnType();
    if (id === 'main' && (param || result !== base)) fail('E_NEWTYPE_MAIN', 'expected main() -> i64');
    need('{');
    const body = [];
    // Only earlier helpers are callable. Their summaries therefore already
    // include all transitive calls. Keep Result materialization conservative.
    let copyUnknown=false;
    const returns=[];
    function returned(expr) {
      returns.push(expr.range);
      return check(expr,result);
    }
    function expression(depth = 0) {
      if (depth > 64) fail('E_NEWTYPE_DEPTH', 'expression too deep');
      if (peek() === '-' || /^[0-9]/.test(peek())) {
        const n=integer();
        return {type:base,js:n+'n',range:{low:n,high:n}};
      }
      const key = name();
      if (locals.has(key)) {
        const local = locals.get(key);
        if (!eat('.')) return local;
        need('to_base'); need('('); need(')');
        if (!local.type.result) fail('E_NEWTYPE_MISMATCH', 'expected newtype');
        return {type: base, js: local.js, range: local.type};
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
        copyUnknown=true;
        need('try_from'); need('(');
        const operand = expression(depth + 1);
        const raw = check(operand, base);
        need(')');
        // Facts belong to this immutable binding on the true edge only.
        if (operand.range && operand.range.low >= type.low && operand.range.high <= type.high)
          return {type:type.result, js:'({ok:true,value:' + raw + '})'};
        // Evaluate once. An Err has no value field and stays module-private.
        return {type: type.result, js: '((x)=>x >= ' + type.low + 'n && x <= ' +
          type.high + 'n ? {ok:true,value:x} : {ok:false,error:"RangeError"})(' + raw + ')'};
      }
      const callee = functions.get(key);
      if (!callee) fail('E_NEWTYPE_UNKNOWN', key);
      need('(');
      const argument = callee.param ? check(expression(depth + 1), callee.param) : '';
      need(')');
      if (callee.copyUnknown) copyUnknown=true;
      return {type: callee.result, range: callee.range, js: callee.fn + '(' + argument + ')'};
    }
    while (eat('val')) {
      const type = scalar(), key = name();
      need('=');
      const init=expression();
      const rhs = check(init, type);
      need(';');
      body.push('const ' + bind(key, type) + '=' + rhs + ';');
      if (type===base && init.range) locals.get(key).range=init.range;
    }
    function terminal() {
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
          arms.set(tag, returned(expression()));
          if (key) locals.delete(key);
          if (!eat(',')) break;
        }
        if (arms.size !== 2) fail('E_NEWTYPE_MATCH', 'missing Result arm');
        need('end');
        body.push('return r.ok ? ' + arms.get('Ok') + ' : ' + arms.get('Err') + ';');
      } else body.push('return ' + returned(expression()) + ';');
      need(';');
    }
    if (eat('if')) {
      const key = name(), local = locals.get(key);
      if (local?.type !== base) fail('E_NEWTYPE_MISMATCH', 'guard requires i64');
      comparison('>', 'gte');
      const low = integer();
      need('and');
      if (name() !== key) fail('E_RANGE_UNPROVEN', 'guard requires same binding');
      comparison('<', 'lte');
      const high = integer();
      if (low > high) fail('E_RANGE_INVALID', 'empty guard');
      need('then');
      body.push('if (' + local.js + ' >= ' + low + 'n && ' + local.js + ' <= ' + high + 'n){');
      locals.set(key, {...local, range:{low,high}});
      terminal();
      locals.set(key, local);
      need('else');
      body.push('}else{');
      terminal();
      need('fi');
      body.push('}');
    } else terminal();
    need('}');
    if (nocopy && copyUnknown)
      fail('E_NOCOPY','unproven Result payload effects reachable from '+id);
    // A summary must hold for every return, including both match arms.
    // Any unknown return invalidates the whole summary.
    let range;
    if (result===base && returns.length && returns.every(Boolean)) {
      range=returns.reduce((x,y)=>({
        low:x.low<y.low?x.low:y.low, high:x.high>y.high?x.high:y.high
      }));
    }
    functions.set(id, {param, result, fn, copyUnknown, range});
    output.push('function ' + fn + '(' + arg + '){' + body.join('') + '}');
  }
  if (index !== tokens.length) fail('E_NEWTYPE_SYNTAX', 'unexpected trailing input');
  if (!functions.has('main')) fail('E_NEWTYPE_MAIN', 'missing main');
  output.push('export {' + functions.get('main').fn + ' as main};');
  return output.join('\n') + '\n';
}
