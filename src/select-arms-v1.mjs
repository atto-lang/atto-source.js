// Port of select_arms_v1.rs (canonical source: atto-common-source,
// shared/select_arms_v1). Same source in, same bytes out, rejections included.
const SOURCE_LIMIT = 65536, DEPTH_LIMIT = 64, OPERATOR_LIMIT = 256, ARM_LIMIT = 64;
const GROUP_LIMIT = 16, ENDPOINT_LIMIT = 256, STATEMENT_LIMIT = 256, HELPER_LIMIT = 1024, CAPTURE_LIMIT = 8;
const CAPACITY_LIMIT = 256n, COUNT_LIMIT = 2147483647n, MAX = 9223372036854775807n;
const WIDE = new Set(['>>', '<<', '->', '=>', '&&', '||', '==', '!=', '<=', '>=']);
const COMPARISONS = ['==', '!=', '<=', '>=', '<', '>'];
const RESERVED = new Set(('pub susp suspends fnc int i64 int64 bool if then else fi true false ' +
  'val let const mut select await writech readch return nb try do Channel Future over end default').split(' '));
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
  comparison() {
    const start = this.at, left = this.sum();
    for (const op of COMPARISONS) {
      if (!this.is(op)) continue;
      this.operator();
      const from = this.at, right = this.sum();
      if (op !== '==' && op !== '!=') this.expectType(start, typeOf(left), 'int');
      this.expectType(from, typeOf(right), typeOf(left));
      if (COMPARISONS.some(o => this.is(o))) this.fail('SYNTAX', 'comparisons do not chain');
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
        e = {op: 'lit', text: n === 0n ? '0' : n > MAX ? '(0 - 9223372036854775807 - 1)' : `(0 - ${n})`};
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
    if (this.token.kind === 'int') return {op: 'lit', text: String(this.number(MAX, 'TYPE'))};
    if (this.eat('true')) return {op: 'flag', value: true};
    if (this.eat('false')) return {op: 'flag', value: false};
    if (this.eat('(')) { const e = this.expr(); this.need(')'); return e; }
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
  block() {
    this.enter();
    let e;
    if (this.eat('return') || this.eat('^')) { e = this.expr(); this.need(';'); }
    else if (this.eat('if')) {
      const c = this.condition();
      this.need('then');
      let saved = this.assume(c, true);
      const a = this.block();
      this.restore(saved);
      const hasElse = this.eat('else');
      if (!hasElse) this.need('fi');
      saved = this.assume(c, false);
      const from = this.at, b = this.block();
      this.restore(saved);
      this.expectType(from, typeOf(b), typeOf(a));
      if (hasElse) this.need('fi');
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
  // null without a combination, otherwise {take}; take 0 means every input.
  policies(once) {
    let group = null;
    if (!this.eat('<')) return group;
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
      let n = 0n;
      if (['quorum', 'limit', 'count', 'rl', 'burst'].includes(key)) {
        this.need('=');
        n = this.number(COUNT_LIMIT, 'POLICY');
        if (n === 0n) this.failAt(at, 'POLICY', `${key} must be positive`);
      } else if (key === 'per' || key === 'cooldown') { this.need('='); n = this.duration(); }
      else if (key === 'guard') this.failAt(at, 'UNSUPPORTED', 'guard policies are not in this profile');
      else if (!combination) this.failAt(at, 'POLICY', `unknown policy ${key}`);
      if (combination) group = {take: key === 'all' ? 0 : key === 'any' ? 1 : Number(n)};
      seen.set(key, n);
    } while (this.eat(','));
    this.need('>');
    const rl = seen.get('rl') ?? 0n;
    if (rl === 0n && (seen.has('per') || seen.has('burst'))) this.failAt(open, 'POLICY', 'per and burst require rl');
    if ((seen.get('burst') ?? 0n) > rl) this.failAt(open, 'POLICY', 'burst cannot exceed rl');
    return group;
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
    if (!this.eat('first')) this.eat('fair');
    const close = this.eat('over') ? 'end' : '}';
    if (close === '}') this.need('{');
    const arms = [];
    let fallback = false, endpoints = 0;
    while (!this.is(close)) {
      if (fallback) this.fail('SYNTAX', 'default must be the last arm');
      const at = this.at, channels = [], inputs = [];
      if (arms.length >= ARM_LIMIT) this.fail('LIMIT', 'select exceeds 64 arms');
      let take = 0, partial = false;
      if (this.eat('default')) { this.eat(':'); fallback = true; }
      else {
        const once = this.is('once');
        if (!['case', 'when', 'upon', 'ready', 'once'].some(w => this.is(w)))
          this.fail('SYNTAX', 'expected case, when, upon, ready, once or default');
        this.at++;
        const group = this.policies(once);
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
      arms.push({channels, take, body});
      const ended = this.tokens[this.at - 1].text === '}';
      if (!this.eat(';') && !this.eat(',') && !ended && !this.is(close)) this.fail('SYNTAX', 'expected ; or , between arms');
    }
    this.at++;
    if (!arms.length) this.failAt(start, 'SYNTAX', 'select needs at least one arm');
    this.sites.push({arms, type: result, winner: null});
    this.commit(this.sites.at(-1));
    return this.sites.length - 1;
  }
  commit(site) {
    if (site.winner) return;
    for (const arm of site.arms) {
      let left = arm.take;
      const chosen = arm.channels.map(c => {
        const yes = left > 0 && this.channels[c].queue.length > 0;
        if (yes) left--;
        return yes;
      });
      if (left > 0) continue;
      site.winner = {body: arm.body, taken: arm.channels.map((c, k) => chosen[k] ? this.channels[c].queue.shift() : null)};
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
    return this.helper(`  if ${l.text} ${op} ${r.text} then return ${yes.text}; fi\n  return ${no.text};\n`,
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
      case 'lit': return fixed(e.text);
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
  store(code) { this.body.push(`  val int s${this.values} = ${code.text};\n`); return this.values++; }

  initializer() {
    if (!this.is('await')) { const e = this.expr(); return {code: this.value(e, []), type: typeOf(e)}; }
    const at = this.at++;
    let site;
    if (this.is('select')) site = this.select();
    else {
      const from = this.at, name = this.name(), slot = this.slots.get(name);
      if (!slot) this.failAt(from, 'SCOPE', `unknown name ${name}`);
      if (slot.kind !== 'future') this.failAt(from, 'TYPE', `${name} is not a Future`);
      if (slot.used) this.failAt(from, 'SCOPE', `${name} was already awaited`);
      slot.used = true;
      site = slot.site;
    }
    const {winner, type} = this.sites[site];
    if (!winner) this.failAt(at, 'NEVER_READY', 'no arm of this select can ever commit');
    return {code: this.value(winner.body, winner.taken), type};
  }
  fresh() {
    const at = this.at, name = this.name();
    if (this.slots.has(name)) this.failAt(at, 'SCOPE', `${name} is already declared`);
    return name;
  }
  declare() {
    const constant = this.eat('const'), writable = !constant || this.eat('mut');
    if (!constant && !this.eat('val')) this.need('let');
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
      this.slots.set(name, {kind: 'channel', id: this.channels.length});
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
      this.slots.set(name, {kind: 'future', site, used: false, line, col});
      return;
    }
    if (future) this.fail('TYPE', 'a Future is initialized by select');
    if (this.is('select')) this.fail('TYPE', 'select yields a Future, use await select');
    const {code, type} = this.initializer();
    if (declared) this.expectType(from, type, declared);
    this.slots.set(name, {kind: 'value', id: this.store(code), type});
  }
  waitMode() {
    if (this.is('nb')) this.fail('SYNTAX', 'nb select is retired, use select or await select');
    this.fail('UNSUPPORTED', 'try select and do select are not in this profile');
  }
  statement() {
    this.operators = 0;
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
    if (channel.queue.length >= channel.capacity)
      this.failAt(at, 'WOULD_BLOCK', 'this write can never complete, the channel is full');
    channel.queue.push(this.store(this.value(e, [])));
    for (const site of this.sites) this.commit(site);
  }
  program() {
    this.eat('pub');
    if (!this.eat('susp')) this.need('suspends');
    for (const w of ['fnc', 'main', '(', ')', ':']) this.need(w);
    if (!(this.eat('int') || this.eat('i64') || this.eat('int64'))) this.fail('TYPE', 'main returns int');
    this.need('{');
    for (let count = 1; !this.is('return') && !this.is('^'); count++) {
      if (count > STATEMENT_LIMIT) this.fail('LIMIT', 'main exceeds 256 statements');
      this.statement();
      this.need(';');
    }
    this.at++;
    this.operators = 0;
    const from = this.at, {code, type} = this.initializer();
    this.expectType(from, type, 'int');
    this.need(';');
    this.need('}');
    if (this.token.kind !== 'end') this.fail('SYNTAX', 'expected the end of the file');
    if (!this.sites.length) this.fail('SYNTAX', 'main has no select');
    const [unused] = [...this.slots.values()].filter(s => s.kind === 'future' && !s.used)
      .sort((x, y) => x.line - y.line || x.col - y.col);
    if (unused) throw error('UNUSED_FUTURE', 'this Future is never awaited', unused.line, unused.col);
    return `${this.helpers.join('')}pub fnc main(): int {\n${this.body.join('')}  return ${code.text};\n}\n`;
  }
}

/** Check `source` and lower it to scalar Atto, or throw SelectArmsError. */
export function lowerSelectArmsV1(source) { return new Compiler(lex(source)).program(); }
