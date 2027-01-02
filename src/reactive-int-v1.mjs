// Trusted direct ESM profile only. Source names are map keys, never emitted.
// Bounded straight-line main, earlier declarations only, no escaping handles.
export function emitReactiveInt(tokens, CompileError, reserved) {
  let i = 0;
  const bindings = new Map();
  const helpers = new Map();
  const code = [
    "import { create_reactive_runtime } from '@atto-lang/source-js/reactive-state-v1';",
    'function checked(x) {',
    '  if (BigInt.asIntN(64,x) !== x) throw new RangeError("E_REACTIVE_OVERFLOW");',
    '  return x;',
    '}',
  ];
  const fail = message => { throw new CompileError('E_REACTIVE_INT: ' + message, tokens[i]); };
  const at = value => tokens[i]?.value === value;
  function take(...values) {
    for (const value of values) {
      if (!at(value)) fail('expected ' + value);
      i++;
    }
  }
  function name() {
    const t = tokens[i];
    if (t?.kind !== 'id' || !/^[a-z][a-z0-9_]{0,127}$/.test(t.value) ||
        /^(const|let|val|return|pub|fnc|int|if|else|then|end|for|while|true|false|await|self|define|actor|task|match|switch|select|void|bool|main|mut|class|struct|import|from|as|module|namespace|static|try|catch|finally|throw|raise|panic|trap|defer|recover|break|continue|null|new|fi|do|done|loop|unsafe|spawn|rt|susp|suspends)$/.test(t.value))
      fail('expected local identifier');
    i++;
    return t.value;
  }
  function lookup(key, access) {
    const b = bindings.get(key);
    if (!b || !b[access]) fail('missing ' + access + ' capability for ' + key);
    return b;
  }
  function stringValue() {
    if (tokens[i]?.kind === 'string') {
      const raw = tokens[i++].value.raw.slice(1, -1);
      if (/\\[^nrt"'\\]|[\r\n\u0085\u2028\u2029]/u.test(raw.replace(/\\\\/g, '')))
        fail('unsupported reactive string escape');
      const value = raw.replace(/\\([nrt"'\\])/gu, (_, c) =>
        c === 'n' ? '\n' : c === 'r' ? '\r' : c === 't' ? '\t' : c);
      if (new TextEncoder().encode(value).length > 4096) fail('string byte limit');
      return JSON.stringify(value);
    }
    const b = lookup(name(), 'read');
    if (!b.text) fail('expected string');
    take('.', 'get', '(', ')');
    return b.id + '.get()';
  }
  function booleanValue() {
    if (at('true') || at('false')) return tokens[i++].value;
    const b = lookup(name(), 'read');
    if (!b.boolean) fail('expected bool');
    take('.', 'get', '(', ')');
    return b.id + '.get()';
  }
  function conditional(budget) {
    take('{', 'if');
    const condition = booleanValue();
    take('then', 'return');
    const yes = expression(null, 0, 0, budget);
    take(';', 'fi', 'return');
    const no = expression(null, 0, 0, budget);
    take(';', '}');
    return '(' + condition + ' ? ' + yes + ' : ' + no + ')';
  }
  // Count each operand, operator and call at every invocation, not just
  // once per declaration. Charge both arms even though execution is lazy.
  function charge(budget, units = 1) {
    if (budget && (budget.work += units) > 2048) fail('computed work limit');
  }
  function expression(parameter = null, min = 0, depth = 0, budget = null) {
    if (depth > 32) fail('expression depth limit');
    let value;
    if (at('(')) {
      i++;
      value = expression(parameter, 0, depth + 1, budget);
      take(')');
    } else if (tokens[i]?.kind === 'int') {
      charge(budget);
      const n = BigInt(tokens[i].value.replaceAll('_',''));
      if (n > 9223372036854775807n) fail('integer out of range');
      value = n + 'n';
      i++;
    } else {
      const key = name();
      charge(budget);
      if (key === parameter) value = 'v';
      else if (budget && at('(')) {
        const callee = helpers.get(key);
        if (!callee) fail('expected earlier pure integer helper: ' + key);
        charge(budget, callee.work);
        take('(');
        const argument = expression(parameter, 0, depth + 1, budget);
        take(')');
        value = callee.id + '(' + argument + ')';
      } else {
        if (budget?.helper) fail('pure integer helper cannot capture ' + key);
        const b = lookup(key, 'read');
        if (b.boolean || b.text) fail('expected int');
        take('.');
        const method = name();
        if (method !== 'get' && !(method === 'peek' && b.cell)) fail('invalid read');
        take('(', ')');
        value = b.id + '.' + method + '()';
      }
    }
    while (at('+') || at('-') || at('*')) {
      const precedence = at('*') ? 2 : 1;
      if (precedence < min) break;
      const op = tokens[i++].value;
      charge(budget);
      const rhs = expression(parameter, precedence + 1, depth + 1, budget);
      value = 'checked(' + value + op + rhs + ')';
    }
    return value;
  }
  function mutation(allowUpdate) {
    const b = lookup(name(), 'write');
    take('.');
    if (at('set')) {
      take('set','(');
      const arg = b.text ? stringValue() : b.boolean ? booleanValue() : expression();
      take(')', ';');
      return b.id + '.set(' + arg + ');';
    }
    if (!allowUpdate || !b.read || b.boolean || b.text) fail('expected set');
    take('update','(','|');
    const param = name();
    take('|','->');
    const arg = expression(param);
    take(')', ';');
    return b.id + '.update(v => ' + arg + ');';
  }
  function statement(depth = 0) {
    if (at('batch') && tokens[i + 1]?.value === '(') {
      if (depth >= 32) fail('batch nesting limit');
      take('batch','(','|','|','->','{');
      code.push('    batch(() => {');
      while (!at('}')) statement(depth + 1);
      take('}',')',';');
      code.push('    });');
      return;
    }
    if (tokens[i + 2]?.value === 'dispose') {
      const handle = bindings.get(name());
      if (!handle || !(handle.effect || handle.isScope)) fail('expected scope or effect');
      take('.', 'dispose', '(', ')', ';');
      if (handle.isScope) handle.closed = true;
      code.push('    ' + handle.id + (handle.isScope ? '.dispose();' : '();'));
      return;
    }
    code.push('    ' + mutation(true));
  }
  if (tokens.length > 2048) fail('token limit');
  // Admit only closed unary int -> int helpers before main. Register after
  // checking the entire body so no recursive or unresolved edges can enter.
  while (at('pure')) {
    if (helpers.size >= 16) fail('pure helper count limit');
    take('pure', 'fnc');
    const key = name();
    if (helpers.has(key) || reserved.has(key) || key === 'batch' || key === 'string')
      fail('duplicate or reserved pure helper');
    take('(', 'int');
    const parameter = name();
    if (parameter === key || helpers.has(parameter) || reserved.has(parameter) || parameter === 'string')
      fail('ambiguous or reserved pure parameter');
    take(')');
    take(at('->') ? '->' : ':', 'int', '{', 'return');
    const budget = {work: 0, helper: true};
    const body = expression(parameter, 0, 0, budget);
    take(';', '}');
    const id = 'h' + helpers.size;
    helpers.set(key, {id, work: budget.work});
    code.push('function ' + id + '(v) { return ' + body + '; }');
  }
  take('pub','fnc','main','(',')',':','int','{');
  code.push(
    'export function main() {',
    '  const { signal, computed, reactive_scope, batch } = create_reactive_runtime();',
    '  const scope = reactive_scope();',
    '  try {',
  );
  while (!at('return')) {
    if (!at('const')) {
      statement();
      continue;
    }
    take('const');
    const key = name();
    if (bindings.has(key) || helpers.has(key)) fail('duplicate binding');
    if (bindings.size >= 64) fail('binding limit');
    let annotation;
    if (at(':')) {
      take(':');
      if (tokens[i]?.kind !== 'id') fail('expected reactive type');
      annotation = tokens[i++].value;
      if (annotation !== 'Effect' && annotation !== 'ReactiveScope') {
        take('<');
        if (tokens[i]?.kind !== 'id') fail('expected payload type');
        annotation += '<' + tokens[i++].value + '>';
        take('>');
      }
    }
    take('=');
    const id = 'b' + bindings.size;
    let owner;
    if (bindings.get(tokens[i]?.value)?.isScope) {
      owner = bindings.get(name());
      for (let p = owner; p; p = p.owner) {
        if (p.closed) fail('scope already disposed');
      }
      take('.');
      if (!at('child') && !at('effect')) fail('unsupported scope operation');
    }
    const isScope = owner ? at('child') : at('ReactiveScope');
    const effect = owner ? at('effect') : at('Effect');
    const target = owner ? owner.id : 'scope';
    let init, text = false, boolean = false, read = false, write = false, cell = false;
    if (isScope) {
      take(owner ? 'child' : 'ReactiveScope', '(');
      init = target + '.child()';
    } else if (at('Signal') || at('Computed')) {
      cell = at('Signal');
      i++;
      take('<');
      boolean = at('bool');
      text = cell && at('string');
      take(text ? 'string' : boolean ? 'bool' : 'int','>','(');
      if (!cell) take('|','|','->');
      let value;
      if (!cell && !boolean && tokens[i + 2]?.value === 'with_read') {
        const input = lookup(name(), 'read');
        if (!input.cell || input.boolean || input.text) fail('expected integer signal');
        take('.', 'with_read', '(', '|');
        const parameter = name();
        take('|', '->', parameter);
        if (!at('+') && !at('*')) fail('expected scoped sum or product');
        const op = tokens[i++].value;
        if (tokens[i]?.kind !== 'int') fail('expected integer literal');
        const literal = expression(null, 3);
        take(')');
        value = 'checked(' + input.id + '.get()' + op + literal + ')';
      } else if (boolean && !cell) {
        const input = bindings.get(tokens[i]?.value);
        const operand = input?.text ? stringValue : input?.boolean ? booleanValue : expression;
        if (tokens[i + 2]?.value === 'with_read') {
          const source = lookup(name(), 'read');
          if (!source.cell) fail('expected raw signal');
          take('.', 'with_read', '(', '|');
          const parameter = name();
          take('|', '->', parameter, 'eq');
          if (source.text ? tokens[i]?.kind !== 'string' :
              source.boolean ? !at('true') && !at('false') : tokens[i]?.kind !== 'int')
            fail('expected typed literal');
          const start = i;
          const literal = operand();
          if (i !== start + 1) fail('expected single literal');
          take(')');
          value = '(' + source.id + '.get() === ' + literal + ')';
        } else {
          const left = operand();
          take('eq');
          value = '(' + left + ' === ' + operand() + ')';
        }
      } else if (!cell) {
        const budget = {work: 0};
        value = at('{') ? conditional(budget) : expression(null, 0, 0, budget);
      } else {
        value = text ? stringValue() : boolean ? booleanValue() : expression();
      }
      init = (cell ? 'signal(' : 'computed(() => ') + value + ')';
      read = true;
      write = cell;
    } else if (effect) {
      take(owner ? 'effect' : 'Effect','(','|','|','->','{');
      init = target + '.effect(() => { ' + mutation(false) + ' })';
      take('}');
    } else {
      const source = name();
      take('.');
      read = at('read_only');
      write = at('write_only');
      if (!read && !write) fail('expected capability view');
      const b = lookup(source, 'cell');
      if (!b.read || !b.write) fail('cannot upgrade a view');
      boolean = b.boolean;
      text = b.text;
      cell = true;
      init = b.id + '.' + tokens[i++].value + '()';
      take('(');
    }
    take(')', ';');
    if (annotation !== undefined) {
      const kind = !cell ? 'Computed' : !read ? 'WriteSignal' : !write ? 'ReadSignal' : 'Signal';
      const payload = text ? 'string' : boolean ? 'bool' : 'int';
      const actual = isScope ? 'ReactiveScope' : effect ? 'Effect' : kind + '<' + payload + '>';
      if (actual !== annotation) fail('reactive capability or payload mismatch');
    }
    bindings.set(key, {id, read, write, cell, boolean, text, effect, isScope, owner});
    code.push('    const ' + id + ' = ' + init + ';');
  }
  take('return');
  code.push('    return ' + expression() + ';');
  take(';','}','<eof>');
  return code.concat('  } finally { scope.dispose(); }','}', '').join('\n');
}
