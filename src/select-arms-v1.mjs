// Port of select_arms_v1.rs (canonical source: atto-common-source,
// shared/select_arms_v1). Same source in, same bytes out, rejections included.
const SOURCE_LIMIT = 65536, DEPTH_LIMIT = 64, OPERATOR_LIMIT = 256, ARM_LIMIT = 64;
const GROUP_LIMIT = 16, ENDPOINT_LIMIT = 256, STATEMENT_LIMIT = 256, HELPER_LIMIT = 1024, CAPTURE_LIMIT = 8;
const CAPACITY_LIMIT = 256n, COUNT_LIMIT = 2147483647n, MAX = 9223372036854775807n;
const WIDE = new Set(['>>', '<<', '->', '=>', '&&', '||', '==', '!=', '<=', '>=']);
const COMPARISONS = ['==', '!=', '<=', '>=', '<', '>'];
const RESERVED = new Set(('pub susp suspends fnc int i64 int64 bool if then else fi true false ' +
  'val let const mut select await writech readch return nb try do Channel Future over end default ' +
  'loop while for break continue set').split(' '));
const UNITS = new Map([['ns', 1n], ['us', 1000n], ['ms', 1000000n], ['s', 1000000000n],
  ['m', 60000000000n], ['h', 3600000000000n]]);

export class SelectArmsError extends Error {}
const error = (code, message, line, col) =>
  new SelectArmsError(`E_SELECT_ARMS_${code}: ${message} at ${line}:${col}`);

function lex(source) {
  // One character per UTF-8 byte, so columns match the native ports.
  const b = Buffer.from(source, 'utf8').toString('latin1');
  if (b.length > SOURCE_LIMIT) throw error('LIMIT', 'source exceeds 65536 bytes', 1, 1);
  const out = [];
  let i = 0, line = 1, start = 0, last = -1;
  while (i < b.length) {
    const c = b[i], col = i - start + 1;
    if (c === '\n') { i++; line++; start = i; continue; }
    if (c === ' ' || c === '\t' || c === '\r') { i++; continue; }
    if (c === '/' && b[i + 1] === '/') { while (i < b.length && b[i] !== '\n') i++; continue; }
    const from = i;
    let kind = 'sym';
    if (/[A-Za-z_]/.test(c)) {
      while (i < b.length && /[A-Za-z0-9_]/.test(b[i])) i++;
      kind = 'word';
    } else if (/[0-9]/.test(c)) {
      while (i < b.length && /[0-9_]/.test(b[i])) i++;
      kind = 'int';
    } else if (WIDE.has(b.slice(i, i + 2))) i += 2;
    else if ('(){}<>,;:.=+-*!^'.includes(c)) i++;
    else throw error('SYNTAX', 'unsupported character', line, col);
    let text = b.slice(from, i);
    if (text === 'and') { kind = 'sym'; text = '&&'; }
    if (text === 'or') { kind = 'sym'; text = '||'; }
    out.push({kind, text, line, col, joined: from === last});
    last = i;
  }
  out.push({kind: 'end', text: '', line, col: b.length - start + 1, joined: false});
  return out;
}

// The int literal for `n`. Negative literals are spelled as a subtraction.
const literal = n => n >= 0n ? String(n) : -n > MAX ? '(0 - 9223372036854775807 - 1)' : `(0 - ${-n})`;
const typeOf = e => {
  switch (e.op) {
    case 'lit': case 'neg': case 'arith': return 'int';
    case 'local': case 'input': return e.type;
    case 'if': return typeOf(e.a);
    default: return 'bool';
  }
};
const union = (...sets) => new Set(sets.flatMap(s => [...s]));
// Ordinals proven present when `e` evaluates to `value`.
function facts(e, value) {
  if (e.op === 'selected' && value) return new Set([e.i]);
  if (e.op === 'not') return facts(e.a, !value);
  if (e.op === 'and' && value) return union(facts(e.a, true), facts(e.b, true));
  if (e.op === 'or' && !value) return union(facts(e.a, false), facts(e.b, false));
  return new Set();
}

class Compiler {
  constructor(tokens) {
    this.tokens = tokens; this.at = 0; this.depth = 0; this.operators = 0;
    this.slots = new Map(); this.channels = []; this.sites = []; this.scope = null;
    this.values = 0; this.helpers = []; this.body = [];
    this.known = []; this.names = []; this.counters = []; this.loops = [];
    this.steps = 0; this.dry = false; this.selects = false; this.angle = false;
  }
  get token() { return this.tokens[this.at]; }
  nextIs(ahead, text) {
    const t = this.tokens[Math.min(this.at + ahead, this.tokens.length - 1)];
    return t.kind !== 'end' && t.kind !== 'int' && t.text === text;
  }
  is(text) { return this.nextIs(0, text); }
  eat(text) { const found = this.is(text); if (found) this.at++; return found; }
  failAt(at, code, message) {
    const t = this.tokens[at];
    throw error(code, message, t.line, t.col);
  }
  fail(code, message) { this.failAt(this.at, code, message); }
  // Two symbols written without a space, such as `+=` or `..`.
  pair(a, b) {
    const found = this.is(a) && this.nextIs(1, b) && this.tokens[this.at + 1].joined;
    if (found) this.at += 2;
    return found;
  }
  need(text) { if (!this.eat(text)) this.fail('SYNTAX', `expected ${text}`); }
  name() {
    const t = this.token;
    if (t.kind !== 'word' || t.text === '_' || RESERVED.has(t.text)) this.fail('SYNTAX', 'expected a name');
    this.at++;
    return t.text;
  }
  enter() { if (++this.depth > DEPTH_LIMIT) this.fail('LIMIT', 'nesting exceeds 64'); }
  operator() {
    if (++this.operators > OPERATOR_LIMIT) this.fail('LIMIT', 'expression exceeds 256 operators');
    this.at++;
  }
  number(max, code) {
    if (this.token.kind !== 'int') this.fail('SYNTAX', 'expected an integer literal');
    let n = 0n;
    for (const c of this.token.text) {
      if (c === '_') continue;
      n = n * 10n + BigInt(c);
      if (n > max) this.fail(code, 'integer out of range');
    }
    this.at++;
    return n;
  }
  tryType() {
    if (this.eat('int') || this.eat('i64') || this.eat('int64')) return 'int';
    return this.eat('bool') ? 'bool' : null;
  }
  scalarType() { return this.tryType() ?? this.fail('TYPE', 'expected int or bool'); }
  typeArgument() { this.need('<'); const t = this.scalarType(); this.need('>'); return t; }
  expectType(at, got, want) { if (got !== want) this.failAt(at, 'TYPE', `expected ${want}, got ${got}`); }

  expr() {
    this.enter();
    let left = this.conjunction();
    while (this.is('||')) left = this.logic(left, false);
    this.depth--;
    return left;
  }
  conjunction() {
    let left = this.comparison();
    while (this.is('&&')) left = this.logic(left, true);
    return left;
  }
  logic(left, and) {
    const at = this.at;
    this.operator();
    this.expectType(at, typeOf(left), 'bool');
    const saved = this.assume(left, and), start = this.at;
    const right = and ? this.comparison() : this.conjunction();
    this.restore(saved);
    this.expectType(start, typeOf(right), 'bool');
    return {op: and ? 'and' : 'or', a: left, b: right};
  }
  assume(e, value) {
    if (!this.scope) return null;
    const saved = this.scope.proven;
    this.scope.proven = union(saved, facts(e, value));
    return saved;
  }
  restore(saved) { if (this.scope) this.scope.proven = saved; }
  // A bare `>` closes the policy list that a guard is written in.
  relation(op) { return this.is(op) && !(this.angle && op === '>'); }
  comparison() {
    const start = this.at, left = this.sum();
    for (const op of COMPARISONS) {
      if (!this.relation(op)) continue;
      this.operator();
      const from = this.at, right = this.sum();
      if (op !== '==' && op !== '!=') this.expectType(start, typeOf(left), 'int');
      this.expectType(from, typeOf(right), typeOf(left));
      if (COMPARISONS.some(o => this.relation(o))) this.fail('SYNTAX', 'comparisons do not chain');
      return {op: 'compare', by: op, a: left, b: right};
    }
    return left;
  }
  sum() {
    const start = this.at;
    let left = this.product();
    while (this.is('+') || this.is('-')) {
      const by = this.token.text;
      this.operator();
      left = this.arith(by, start, left, false);
    }
    return left;
  }
  product() {
    const start = this.at;
    let left = this.unary();
    while (this.is('*')) { this.operator(); left = this.arith('*', start, left, true); }
    return left;
  }
  arith(by, start, left, tight) {
    const from = this.at, right = tight ? this.unary() : this.product();
    this.expectType(start, typeOf(left), 'int');
    this.expectType(from, typeOf(right), 'int');
    return {op: 'arith', by, a: left, b: right};
  }
  unary() {
    this.enter();
    let e;
    if (this.eat('-')) {
      if (this.token.kind === 'int') {
        const n = this.number(MAX + 1n, 'TYPE');
        e = {op: 'lit', n: -n};
      } else {
        const from = this.at, a = this.unary();
        this.expectType(from, typeOf(a), 'int');
        e = {op: 'neg', a};
      }
    } else if (this.eat('!')) {
      const from = this.at, a = this.unary();
      this.expectType(from, typeOf(a), 'bool');
      e = {op: 'not', a};
    } else e = this.primary();
    this.depth--;
    return e;
  }
  input(name) { return this.scope ? this.scope.inputs.findIndex(x => x.name === name) : -1; }
  unproven(i) { return this.scope.partial && !this.scope.proven.has(i); }
  primary() {
    if (this.token.kind === 'int') return {op: 'lit', n: this.number(MAX, 'TYPE')};
    if (this.eat('true')) return {op: 'flag', value: true};
    if (this.eat('false')) return {op: 'flag', value: false};
    if (this.eat('(')) {
      const angle = this.angle;
      this.angle = false;
      const e = this.expr();
      this.angle = angle;
      this.need(')');
      return e;
    }
    if (this.eat('if')) {
      const c = this.condition();
      this.need('then');
      let saved = this.assume(c, true);
      const a = this.expr();
      this.restore(saved);
      this.need('else');
      saved = this.assume(c, false);
      const from = this.at, b = this.expr();
      this.restore(saved);
      this.expectType(from, typeOf(b), typeOf(a));
      this.need('fi');
      return {op: 'if', c, a, b};
    }
    if (this.is('await') || this.is('select') || this.is('readch'))
      this.fail('UNSUPPORTED', 'await, select and readch must be a whole initializer');
    if (this.is('selected') && this.nextIs(1, '(')) {
      this.at += 2;
      const at = this.at, i = this.input(this.name());
      this.need(')');
      if (i >= 0 && this.unproven(i)) return {op: 'selected', i};
      this.failAt(at, 'UNPROVEN', 'selected() needs an unresolved binding of this arm');
    }
    const at = this.at, name = this.name(), i = this.input(name);
    if (i >= 0) {
      if (this.unproven(i)) this.failAt(at, 'UNPROVEN', `${name} may be absent, guard it with selected(${name})`);
      return {op: 'input', i, type: this.scope.inputs[i].type};
    }
    const slot = this.slots.get(name);
    if (!slot) this.failAt(at, 'SCOPE', `unknown name ${name}`);
    if (slot.kind !== 'value') this.failAt(at, 'TYPE', `${name} is not an int or bool value`);
    return {op: 'local', id: slot.id, type: slot.type};
  }
  condition() {
    const from = this.at, e = this.expr();
    this.expectType(from, typeOf(e), 'bool');
    return e;
  }
  // A `do if` on one line, which opens its body with `then`.
  prefixed() {
    return this.is('do') && this.nextIs(1, 'if') && this.token.line === this.tokens[this.at + 1].line;
  }
  // Opens the body of an `if`. True for `do`, false for the older `then`.
  opener(prefixed) {
    if (prefixed) this.need('then');
    else if (this.eat('do')) return true;
    else if (!this.eat('then')) this.fail('SYNTAX', 'expected do or then');
    return false;
  }
  // The optional `do` of `else do`, which belongs to `if ... do` only.
  elseDo(marked) {
    if (!this.is('do') || this.prefixed()) return;
    if (!marked) this.fail('SYNTAX', 'else do needs if ... do');
    if (this.token.line !== this.tokens[this.at - 1].line) this.fail('SYNTAX', 'do after else belongs on the same line');
    this.at++;
  }
  // The last `;` of a body, which is optional before `else`, `fi` or `}`.
  lastSemicolon() { if (!['else', 'fi', '}'].some(w => this.is(w))) this.need(';'); }
  endIf() { this.need('fi'); this.eat(';'); }
  block() {
    this.enter();
    let e;
    if (this.eat('return') || this.eat('^')) { e = this.expr(); this.lastSemicolon(); }
    else if (this.is('if') || this.prefixed()) {
      const prefixed = this.eat('do');
      this.at++;
      const c = this.condition(), marked = this.opener(prefixed);
      let saved = this.assume(c, true);
      const a = this.block();
      this.restore(saved);
      const hasElse = this.eat('else');
      if (hasElse) this.elseDo(marked);
      else this.endIf();
      saved = this.assume(c, false);
      const from = this.at, b = this.block();
      this.restore(saved);
      this.expectType(from, typeOf(b), typeOf(a));
      if (hasElse) this.endIf();
      e = {op: 'if', c, a, b};
    } else this.fail('SYNTAX', 'arm block must end every path with ^ value or return value');
    this.depth--;
    return e;
  }

  duration() {
    const at = this.at, n = this.number(MAX, 'POLICY'), unit = this.token;
    const scale = unit.joined ? UNITS.get(unit.text) : undefined;
    if (!scale) this.failAt(at, 'POLICY', 'duration needs a unit: ns, us, ms, s, m or h');
    this.at++;
    if (n === 0n || n > MAX / scale) this.failAt(at, 'POLICY', 'duration out of range');
    return n * scale;
  }
  // `group` is null without a combination, otherwise {take}; take 0 means every
  // input. `limit` is how often the arm may win in one loop activation. A false
  // guard makes it 0 for this select.
  policies(once) {
    let group = null;
    if (!this.eat('<')) return {group, limit: once ? 1n : COUNT_LIMIT};
    const open = this.at, seen = new Map();
    do {
      const at = this.at, key = this.token.text;
      if (this.token.kind !== 'word') this.fail('POLICY', 'expected an arm policy');
      this.at++;
      const combination = ['all', 'any', 'quorum'].includes(key);
      if (seen.has(key)) this.failAt(at, 'POLICY', `duplicate policy ${key}`);
      if (combination && group) this.failAt(at, 'POLICY', 'use one of all, any or quorum');
      if ((key === 'count' && !once) || (key === 'limit' && once))
        this.failAt(at, 'POLICY', 'once takes count, other arms take limit');
      if (this.loops.length && (key === 'rl' || key === 'cooldown'))
        this.failAt(at, 'UNSUPPORTED', `${key} in a loop depends on time, which this profile does not know`);
      let n = 0n;
      if (['quorum', 'limit', 'count', 'rl', 'burst'].includes(key)) {
        this.need('=');
        n = this.number(COUNT_LIMIT, 'POLICY');
        if (n === 0n) this.failAt(at, 'POLICY', `${key} must be positive`);
      } else if (key === 'per' || key === 'cooldown') { this.need('='); n = this.duration(); }
      else if (key === 'guard') { this.need('='); n = this.guard(); }
      else if (!combination) this.failAt(at, 'POLICY', `unknown policy ${key}`);
      if (combination) group = {take: key === 'all' ? 0 : key === 'any' ? 1 : Number(n)};
      seen.set(key, n);
    } while (this.eat(','));
    this.need('>');
    const rl = seen.get('rl') ?? 0n;
    if (rl === 0n && (seen.has('per') || seen.has('burst'))) this.failAt(open, 'POLICY', 'per and burst require rl');
    if ((seen.get('burst') ?? 0n) > rl) this.failAt(open, 'POLICY', 'burst cannot exceed rl');
    if (seen.get('guard') === 0n) return {group, limit: 0n};
    return {group, limit: seen.get('count') ?? seen.get('limit') ?? (once ? 1n : COUNT_LIMIT)};
  }
  // The value of a guard, read once when the select starts.
  guard() {
    this.operators = 0;
    this.angle = true;
    const at = this.at, e = this.expr();
    this.angle = false;
    if (typeOf(e) !== 'bool') this.failAt(at, 'TYPE', 'a guard is a bool, and a comparison with > needs parentheses');
    return this.decide(at, e, 'guard is not known');
  }
  channel() {
    const at = this.at, name = this.name(), slot = this.slots.get(name);
    if (!slot) this.failAt(at, 'SCOPE', `unknown name ${name}`);
    if (slot.kind !== 'channel') this.failAt(at, 'TYPE', `${name} is not a Channel`);
    return slot.id;
  }
  receive(inputs) {
    const legacy = this.eat('readch');
    if (this.is('await') || this.is('writech')) this.fail('UNSUPPORTED', 'only channel receives are in this profile');
    const from = this.at, id = this.channel(), {type} = this.channels[id];
    if (this.is('<<')) this.fail('UNSUPPORTED', 'only channel receives are in this profile');
    this.need(legacy ? ':' : '>>');
    if (this.eat('_')) { inputs.push({name: '', type}); return {from, id}; }
    if (this.is('const') && !legacy) this.fail('SYNTAX', 'a received value binds with val or let');
    const bound = this.eat('val') || this.eat('let') || (legacy && this.eat('const'));
    if (!bound && !legacy) this.fail('SYNTAX', 'expected val, let or _');
    let typeAt = this.at, declared = this.tryType();
    const nameAt = this.at, name = this.name();
    if (!declared && !legacy && this.eat(':')) { typeAt = this.at; declared = this.scalarType(); }
    if (declared) this.expectType(typeAt, declared, type);
    if (this.slots.has(name) || inputs.some(x => x.name === name))
      this.failAt(nameAt, 'SCOPE', `${name} is already declared`);
    inputs.push({name, type});
    return {from, id};
  }
  armBody(scope) {
    if (this.is('=>')) this.fail('SYNTAX', 'select arms use ->');
    this.need('->');
    this.scope = scope;
    this.operators = 0;
    const braced = this.eat('{'), body = braced ? this.block() : this.expr();
    this.scope = null;
    if (braced) this.need('}');
    return body;
  }
  select() {
    const start = this.at;
    this.need('select');
    if (['(', 'from', 'live', 'random'].some(w => this.is(w)))
      this.fail('UNSUPPORTED', 'counted, random and dynamic selection are not in this profile');
    let result = null;
    if (this.is('<')) {
      if (this.nextIs(1, 'void')) this.fail('UNSUPPORTED', 'select<void> is not in this profile');
      result = this.typeArgument();
    }
    const first = this.eat('first');
    if (!first) this.eat('fair');
    const close = this.eat('over') ? 'end' : '}';
    if (close === '}') this.need('{');
    const arms = [];
    let fallback = false, endpoints = 0;
    while (!this.is(close)) {
      if (fallback) this.fail('SYNTAX', 'default must be the last arm');
      const at = this.at, channels = [], inputs = [];
      if (arms.length >= ARM_LIMIT) this.fail('LIMIT', 'select exceeds 64 arms');
      let take = 0, partial = false, limit = COUNT_LIMIT;
      if (this.eat('default')) { this.eat(':'); fallback = true; }
      else {
        const once = this.is('once');
        if (!['case', 'when', 'upon', 'ready', 'once'].some(w => this.is(w)))
          this.fail('SYNTAX', 'expected case, when, upon, ready, once or default');
        this.at++;
        const policy = this.policies(once), group = policy.group;
        limit = policy.limit;
        if (!group && this.is('(')) this.fail('GROUP', 'a combination needs all, any or quorum=N');
        if (group) this.need('(');
        do {
          const {from, id} = this.receive(inputs);
          if (channels.includes(id)) this.failAt(from, 'GROUP', 'a combination cannot repeat a channel');
          channels.push(id);
          endpoints++;
          if (channels.length > GROUP_LIMIT) this.failAt(from, 'LIMIT', 'combination exceeds 16 inputs');
          if (endpoints > ENDPOINT_LIMIT) this.failAt(from, 'LIMIT', 'select exceeds 256 inputs');
        } while (group && this.eat(','));
        take = channels.length;
        if (group) {
          this.need(')');
          if (channels.length < 2) this.failAt(at, 'GROUP', 'a combination needs at least two inputs');
          if (group.take > channels.length) this.failAt(at, 'GROUP', 'quorum exceeds the number of inputs');
          if (group.take) take = group.take;
          partial = take < channels.length;
        }
      }
      const body = this.armBody({inputs, partial, proven: new Set()});
      if (result) this.expectType(at, typeOf(body), result); else result = typeOf(body);
      arms.push({channels, take, body, limit, wins: this.counter(at)});
      const ended = this.tokens[this.at - 1].text === '}';
      if (!this.eat(';') && !this.eat(',') && !ended && !this.is(close)) this.fail('SYNTAX', 'expected ; or , between arms');
    }
    this.at++;
    if (!arms.length) this.failAt(start, 'SYNTAX', 'select needs at least one arm');
    this.selects = true;
    this.sites.push({arms, type: result, winner: null, first, live: arms.length - (fallback ? 1 : 0), turn: this.counter(start)});
    this.commit(this.sites.at(-1));
    return this.sites.length - 1;
  }
  // The commit counter of an arm, or the turn of a select. The nearest loop
  // activation owns it, so every pass through that loop shares it.
  counter(key) {
    const home = this.loops.at(-1);
    if (home?.counters.has(key)) return home.counters.get(key);
    this.counters.push(0);
    home?.counters.set(key, this.counters.length - 1);
    return this.counters.length - 1;
  }
  commit(site) {
    if (site.winner || this.dry) return;
    const turn = site.first ? 0 : this.counters[site.turn];
    for (let k = 0; k < site.arms.length; k++) {
      const at = k < site.live ? (turn + k) % site.live : k, arm = site.arms[at];
      if (this.counters[arm.wins] >= arm.limit) continue;
      let left = arm.take;
      const chosen = arm.channels.map(c => {
        const yes = left > 0 && this.channels[c].queue.length > 0;
        if (yes) left--;
        return yes;
      });
      if (left > 0) continue;
      site.winner = {body: arm.body, taken: arm.channels.map((c, k) => chosen[k] ? this.channels[c].queue.shift() : null)};
      if (at < site.live) { this.counters[arm.wins]++; this.counters[site.turn] = at + 1; }
      return;
    }
  }

  helper(text, vars) {
    if (this.helpers.length >= HELPER_LIMIT) this.fail('LIMIT', 'lowering exceeds 1024 helpers');
    if (vars.size > CAPTURE_LIMIT) this.fail('LIMIT', 'conditional captures more than 8 values');
    const id = this.helpers.length, names = [...vars].sort((x, y) => x - y).map(v => 's' + v);
    this.helpers.push(`fnc h${id}(${names.map(n => 'int ' + n).join(', ')}): int {\n${text}}\n`);
    return {text: `h${id}(${names.join(', ')})`, vars};
  }
  share(c) {
    return !c.text.includes(' ') || c.text[0] === 'h' ? c : this.helper(`  return ${c.text};\n`, c.vars);
  }
  branch(l, op, r, yes, no) {
    return this.helper(`  if ${l.text} ${op} ${r.text} do return ${yes.text}; fi\n  return ${no.text};\n`,
      union(l.vars, r.vars, yes.vars, no.vars));
  }
  choose(e, taken, yes, no) {
    switch (e.op) {
      case 'flag': return e.value ? yes : no;
      case 'selected': return taken[e.i] !== null ? yes : no;
      case 'not': return this.choose(e.a, taken, no, yes);
      case 'and': { no = this.share(no); const inner = this.choose(e.b, taken, yes, no); return this.choose(e.a, taken, inner, no); }
      case 'or': { yes = this.share(yes); const inner = this.choose(e.b, taken, yes, no); return this.choose(e.a, taken, yes, inner); }
      case 'if': {
        yes = this.share(yes); no = this.share(no);
        const then = this.choose(e.a, taken, yes, no), other = this.choose(e.b, taken, yes, no);
        return this.choose(e.c, taken, then, other);
      }
      case 'compare': {
        const l = this.value(e.a, taken), r = this.value(e.b, taken);
        if (e.by === '!=') return this.branch(l, '==', r, no, yes);
        if (e.by === '<=') return this.branch(l, '>', r, no, yes);
        if (e.by === '>=') return this.branch(l, '<', r, no, yes);
        return this.branch(l, e.by, r, yes, no);
      }
      default: return this.branch(this.value(e, taken), '==', {text: '1', vars: new Set()}, yes, no);
    }
  }
  value(e, taken) {
    const fixed = text => ({text, vars: new Set()}), held = id => ({text: 's' + id, vars: new Set([id])});
    switch (e.op) {
      case 'lit': return fixed(literal(e.n));
      case 'local': return held(e.id);
      case 'input': return taken[e.i] === null ? fixed('0') : held(taken[e.i]);
      case 'neg': { const a = this.value(e.a, taken); return {text: `(0 - ${a.text})`, vars: a.vars}; }
      case 'arith': {
        const a = this.value(e.a, taken), b = this.value(e.b, taken);
        // A left operand of the same precedence needs no parentheses of its own, so a
        // long sum stays shallow.
        const chain = e.a.op === 'arith' && (e.a.by === '*') === (e.by === '*');
        return {text: `(${chain ? a.text.slice(1, -1) : a.text} ${e.by} ${b.text})`, vars: union(a.vars, b.vars)};
      }
      case 'if': { const a = this.value(e.a, taken), b = this.value(e.b, taken); return this.choose(e.c, taken, a, b); }
      default: return this.choose(e, taken, fixed('1'), fixed('0'));
    }
  }
  // What `e` computes, with a bool as 0 or 1, or null when it overflows. Only
  // guards, loop exits and ranges use this. The guest still computes every value.
  evaluate(e, taken) {
    const flag = b => b ? 1n : 0n;
    switch (e.op) {
      case 'lit': return e.n;
      case 'flag': return flag(e.value);
      case 'local': return this.known[e.id];
      case 'input': return taken[e.i] === null ? 0n : this.known[taken[e.i]];
      case 'selected': return flag(taken[e.i] !== null);
      case 'if': {
        const c = this.evaluate(e.c, taken);
        return c === null ? null : this.evaluate(c ? e.a : e.b, taken);
      }
    }
    const a = this.evaluate(e.a, taken);
    if (a === null) return null;
    if (e.op === 'not') return flag(!a);
    if (e.op === 'and' && !a || e.op === 'or' && a) return a;
    const b = e.op === 'neg' ? 0n : this.evaluate(e.b, taken);
    if (b === null || e.op === 'and' || e.op === 'or') return b;
    if (e.op === 'compare') {
      switch (e.by) {
        case '==': return flag(a === b);
        case '!=': return flag(a !== b);
        case '<=': return flag(a <= b);
        case '>=': return flag(a >= b);
        case '<': return flag(a < b);
        default: return flag(a > b);
      }
    }
    const n = e.op === 'neg' ? -a : e.by === '+' ? a + b : e.by === '-' ? a - b : a * b;
    return n > MAX || n < -MAX - 1n ? null : n;
  }
  lower(e, taken) {
    return this.dry ? {text: '0', vars: new Set(), known: null}
      : {...this.value(e, taken), known: this.evaluate(e, taken)};
  }
  store(code) {
    if (this.dry) return 0;
    this.body.push(`  val int s${this.values} = ${code.text};\n`);
    this.known.push(code.known);
    return this.values++;
  }

  initializer() {
    if (!this.is('await')) { const e = this.expr(); return {code: this.lower(e, []), type: typeOf(e)}; }
    const at = this.at++;
    let site;
    if (this.is('select')) site = this.select();
    else {
      const from = this.at, name = this.name(), slot = this.slots.get(name);
      if (!slot) this.failAt(from, 'SCOPE', `unknown name ${name}`);
      if (slot.kind !== 'future') this.failAt(from, 'TYPE', `${name} is not a Future`);
      if (slot.loop !== this.loops.length) this.failAt(from, 'SCOPE', `${name} would be awaited on every pass of this loop`);
      if (slot.used) this.failAt(from, 'SCOPE', `${name} was already awaited`);
      slot.used = true;
      site = slot.site;
    }
    const {arms, winner, type} = this.sites[site];
    if (this.dry) return {code: this.lower(null, []), type};
    if (!winner && arms.every(arm => this.counters[arm.wins] >= arm.limit))
      this.failAt(at, 'EXHAUSTED', arms.some(arm => arm.limit === 0n)
        ? 'every arm of this select has a false guard or has reached its limit' : 'every arm of this select has reached its limit');
    if (!winner) this.failAt(at, 'NEVER_READY', 'no arm of this select can ever commit');
    return {code: this.lower(winner.body, winner.taken), type};
  }
  fresh() {
    const at = this.at, name = this.name();
    if (this.slots.has(name)) this.failAt(at, 'SCOPE', `${name} is already declared`);
    return name;
  }
  bind(name, slot) { this.slots.set(name, slot); this.names.push(name); }
  // Every Future declared since `from` must have been awaited.
  settled(from) {
    for (const name of this.names.slice(from)) {
      const s = this.slots.get(name);
      if (s.kind === 'future' && !s.used) throw error('UNUSED_FUTURE', 'this Future is never awaited', s.line, s.col);
    }
  }
  declare() {
    const constant = this.eat('const'), writable = !constant || this.eat('mut');
    const mutable = !constant && !this.eat('val');
    if (mutable) this.need('let');
    if (this.is('Channel')) {
      if (!writable) this.fail('TYPE', 'a Channel binds with val');
      this.at++;
      const type = this.typeArgument(), name = this.fresh();
      for (const w of ['=', 'Channel', '.', 'new']) this.need(w);
      const at = this.at;
      this.expectType(at + 1, this.typeArgument(), type);
      this.need('(');
      if (this.token.text === '0') this.fail('UNSUPPORTED', 'unbuffered channels are not in this profile');
      const capacity = Number(this.number(CAPACITY_LIMIT, 'LIMIT'));
      this.need(')');
      this.bind(name, {kind: 'channel', id: this.channels.length});
      this.channels.push({type, capacity, queue: []});
      return;
    }
    let declared = null;
    const future = this.eat('Future');
    if (future) { if (this.is('<')) declared = this.typeArgument(); } else declared = this.tryType();
    const {line, col} = this.token, name = this.fresh();
    if (!declared && !future && this.eat(':')) declared = this.scalarType();
    this.need('=');
    if (['nb', 'try', 'do'].some(w => this.is(w))) this.waitMode();
    const from = this.at;
    if (this.is('select') && (future || !declared)) {
      const site = this.select();
      if (declared) this.expectType(from, this.sites[site].type, declared);
      this.bind(name, {kind: 'future', site, used: false, line, col, loop: this.loops.length});
      return;
    }
    if (future) this.fail('TYPE', 'a Future is initialized by select');
    if (this.is('select')) this.fail('TYPE', 'select yields a Future, use await select');
    const {code, type} = this.initializer();
    if (declared) this.expectType(from, type, declared);
    this.bind(name, {kind: 'value', id: this.store(code), type, mutable});
  }
  waitMode() {
    if (this.is('nb')) this.fail('SYNTAX', 'nb select is retired, use select or await select');
    this.fail('UNSUPPORTED', 'try select and do select are not in this profile');
  }
  assign() {
    const step = () => this.pair('+', '+') ? '+' : this.pair('-', '-') ? '-' : '';
    let by = step();
    const at = this.at, name = this.name(), slot = this.slots.get(name);
    if (!slot) this.failAt(at, 'SCOPE', `unknown name ${name}`);
    if (!slot.mutable) this.failAt(at, 'TYPE', `${name} is not a let value`);
    const old = {op: 'local', id: slot.id, type: slot.type};
    let code, right = {op: 'lit', n: 1n};
    by ||= step();
    if (!by && this.pair('<', '-')) {
      const from = this.at, value = this.initializer();
      this.expectType(from, value.type, slot.type);
      code = value.code;
    } else {
      this.expectType(at, slot.type, 'int');
      if (!by) {
        by = ['+', '-', '*'].find(op => this.pair(op, '='));
        if (!by) this.fail('SYNTAX', 'set needs <-, +=, -=, *=, ++ or --');
        const from = this.at, value = this.initializer();
        this.expectType(from, value.type, 'int');
        right = {op: 'local', id: this.store(value.code), type: 'int'};
      }
      code = this.lower({op: 'arith', by, a: old, b: right}, []);
    }
    const id = this.store(code);
    if (!this.dry) slot.id = id;
  }

  // The value a loop or a guard depends on. A dry pass only checks, so any value will do.
  decide(at, e, problem = 'loop cannot be followed') {
    const n = this.dry ? 0n : this.evaluate(e, []);
    if (n === null) this.failAt(at, 'UNSUPPORTED', `this value overflows, so the ${problem}`);
    return n;
  }
  bound() {
    const at = this.at, e = this.expr();
    this.expectType(at, typeOf(e), 'int');
    return this.decide(at, e);
  }
  step() {
    if (!this.dry && ++this.steps > STATEMENT_LIMIT)
      this.fail('LIMIT', this.loops.length ? 'loops run more than 256 statements' : 'main exceeds 256 statements');
  }
  // A loop is checked once without effects, then followed pass by pass.
  loop() {
    this.enter();
    const word = this.token.text, dry = this.dry, sites = this.sites.length;
    this.at++;
    let name = '', low = 0n, high = 0n, more = true;
    if (word === 'for') {
      if (this.token.kind !== 'word' || !this.nextIs(1, 'in'))
        this.fail('UNSUPPORTED', 'only for name in start..end is in this profile');
      name = this.fresh();
      this.at++;
      low = this.bound();
      if (!this.pair('.', '.')) this.fail('SYNTAX', 'expected ..');
      const inclusive = this.eat('=');
      high = this.bound();
      more = inclusive ? low <= high : low < high;
      if (more && !inclusive) high--;
    }
    const start = this.at;
    this.dry = true;
    this.loops.push({from: this.names.length, counters: new Map()});
    this.pass(start, word, name, low);
    this.loops.pop();
    this.sites.length = sites;
    this.dry = dry;
    const after = this.at;
    if (word === 'loop' && this.is('while'))
      this.fail('UNSUPPORTED', 'loop with a trailing while is not in this profile, end the loop with ;');
    if (!dry) {
      this.loops.push({from: this.names.length, counters: new Map()});
      while (more && this.pass(start, word, name, low)) {
        more = word !== 'for' || low < high;
        if (more) low++;
      }
      this.loops.pop();
    }
    this.at = after;
    this.depth--;
  }
  // One pass through a loop. False when the loop ends here.
  pass(start, word, name, n) {
    this.at = start;
    this.step();
    this.operators = 0;
    if (word === 'while') {
      const c = this.condition();
      if (!this.decide(start, c) && !this.dry) return false;
    }
    const open = this.eat('do'), braced = this.eat('{'), {from} = this.loops.at(-1);
    if (!open && !braced) this.need('{');
    if (name) this.bind(name, {kind: 'value', id: this.store({text: literal(n), known: n}), type: 'int', mutable: false});
    let exit = '';
    while (!exit && !(braced ? this.is('}') : this.is('end') || this.is('done'))) exit = this.statement();
    if (!exit) this.at++;
    this.settled(from);
    for (const gone of this.names.splice(from)) this.slots.delete(gone);
    return exit !== 'break';
  }
  // `break;` or `continue;`. Returns the word when this pass takes it.
  exit(taken, inIf = false) {
    const word = this.token.text;
    if (!this.loops.length) this.fail('SYNTAX', `${word} outside a loop`);
    this.at++;
    if (inIf) this.lastSemicolon();
    else this.need(';');
    this.settled(this.loops.at(-1).from);
    return taken && !this.dry ? word : '';
  }
  // Runs one statement. Returns 'break' or 'continue' when it leaves the pass.
  statement() {
    this.step();
    this.operators = 0;
    if (['loop', 'while', 'for'].some(w => this.is(w))) { this.loop(); this.eat(';'); return ''; }
    const leaves = () => this.is('break') || this.is('continue');
    if (leaves()) return this.exit(true);
    if (this.is('if') || this.is('do') && this.nextIs(1, 'if')) {
      const prefixed = this.eat('do');
      this.at++;
      const from = this.at, c = this.condition(), close = this.eat('{') ? '}' : 'fi';
      if (close === 'fi') this.opener(prefixed);
      if (!leaves()) this.fail('UNSUPPORTED', 'a statement if can only break or continue in this profile');
      const exit = this.exit(this.decide(from, c) !== 0n, true);
      this.need(close);
      this.eat(';');
      return exit;
    }
    if (this.loops.length && (this.is('return') || this.is('^')))
      this.fail('UNSUPPORTED', 'return inside a loop is not in this profile, use break');
    this.simple();
    this.need(';');
    return '';
  }
  simple() {
    if (this.eat('set')) return this.assign();
    if (['val', 'const', 'let'].some(w => this.is(w))) return this.declare();
    if (this.is('await')) { this.store(this.initializer().code); return; }
    if (this.is('select')) this.fail('UNUSED_FUTURE', 'bind this Future or use await select');
    if (['nb', 'try', 'do'].some(w => this.is(w))) this.waitMode();
    const at = this.at;
    let id;
    if (this.eat('writech')) { id = this.channel(); this.need(','); }
    else if (this.nextIs(1, '<<')) { id = this.channel(); this.at++; }
    else this.fail('SYNTAX', 'expected a declaration, write, await or return');
    const from = this.at, e = this.expr(), channel = this.channels[id];
    this.expectType(from, typeOf(e), channel.type);
    if (this.dry) return;
    if (channel.queue.length >= channel.capacity)
      this.failAt(at, 'WOULD_BLOCK', 'this write can never complete, the channel is full');
    channel.queue.push(this.store(this.lower(e, [])));
    for (const site of this.sites) this.commit(site);
  }
  program() {
    this.eat('pub');
    if (!this.eat('susp')) this.need('suspends');
    for (const w of ['fnc', 'main', '(', ')', ':']) this.need(w);
    if (!(this.eat('int') || this.eat('i64') || this.eat('int64'))) this.fail('TYPE', 'main returns int');
    this.need('{');
    while (!this.is('return') && !this.is('^')) this.statement();
    this.at++;
    this.operators = 0;
    const from = this.at, {code, type} = this.initializer();
    this.expectType(from, type, 'int');
    this.need(';');
    this.need('}');
    if (this.token.kind !== 'end') this.fail('SYNTAX', 'expected the end of the file');
    if (!this.selects) this.fail('SYNTAX', 'main has no select');
    this.settled(0);
    return `${this.helpers.join('')}pub fnc main(): int {\n${this.body.join('')}  return ${code.text};\n}\n`;
  }
}

/** Check `source` and lower it to scalar Atto, or throw SelectArmsError. */
export function lowerSelectArmsV1(source) { return new Compiler(lex(source)).program(); }
