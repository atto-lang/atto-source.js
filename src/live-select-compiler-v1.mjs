// Experimental single-root profile. Only typed slots and checked integers
// enter emitted code. No user identifier is emitted as a JS identifier.
import {tokenizeCountedProfileSource} from './program-v2.mjs';

const reserved = new Set(('pub susp suspends fnc main int true false const val let mut ' +
  'select live from await writech readch return nb try Channel SelectPlan Future Selection').split(' '));

export function compileLiveSelectV1(source) {
  const tokens = tokenizeCountedProfileSource(source);
  let i = 0, selections = 0, statements = 0;
  const slots = new Map(), body = [];
  const peek = () => tokens[i];
  function fail(reason) {
    throw Error('E_LIVE_SELECT_PROFILE: '+reason+' at '+peek().line+':'+peek().col);
  }
  function eat(word) {
    if (!['sym','id'].includes(peek().kind) || peek().value !== word) return false;
    i++;
    return true;
  }
  function need(word) { if (!eat(word)) fail('expected '+word); }
  function name() {
    if (peek().kind !== 'id' || reserved.has(peek().value)) fail('identifier required');
    return tokens[i++].value;
  }
  function ref(type) {
    const slot = slots.get(name());
    if (!slot || slot.type !== type || slot.used) fail('expected available '+type);
    return slot;
  }
  function literal(min, max) {
    const negative = eat('-');
    if (peek().kind !== 'int') fail('integer literal required');
    const text = peek().value.replaceAll('_','');
    if (text.length > 20) fail('integer too large');
    const n = BigInt(text) * (negative ? -1n : 1n);
    if (n < min || n > max) fail('integer out of range');
    i++;
    return String(n);
  }
  function generic() { need('<'); need('int'); need('>'); }
  function start() {
    need('select');
    const live = eat('live');
    need('from');
    const plan = ref('SelectPlan');
    selections++;
    return '_start('+plan.id+','+live+')';
  }
  function join() {
    need('await');
    if (peek().value === 'select') return 'await _join('+start()+')';
    const f = ref('Future');
    f.used = true;
    return 'await _join('+f.id+')';
  }
  function operand() {
    if (peek().kind === 'int' || peek().value === '-')
      return literal(-(1n<<63n),(1n<<63n)-1n)+'n';
    if (slots.get(peek().value)?.type === 'int') return ref('int').id;
    const s = ref('Selection');
    need('.');
    for (const field of ['value','key','index','version'])
      if (eat(field)) return '_field('+s.id+',"'+field+'")';
    fail('unknown selection field');
  }
  function integer() {
    let code = operand();
    for (let n=0; peek().value==='+' || peek().value==='-'; n++) {
      if (n>=64) fail('expression limit');
      const op = eat('+') ? '+' : (need('-'), '-');
      code = '_checked('+code+' '+op+' '+operand()+')';
    }
    return code;
  }
  function declare() {
    let mutable = eat('val');
    if (!mutable) { need('const'); mutable = eat('mut'); }
    const type = ['Channel','SelectPlan','Future','Selection','int'].find(eat);
    if (!type) fail('unsupported type');
    if (type === 'Future') { need('<'); need('Selection'); generic(); need('>'); }
    else if (type !== 'int') generic();
    if ((type === 'SelectPlan' || type === 'Channel') && !mutable)
      fail('mutable plan and channel storage requires val');
    const key = name();
    if (slots.has(key)) fail('duplicate binding');
    need('=');
    let code;
    if (type === 'Channel' || type === 'SelectPlan') {
      need(type); need('.'); need('new'); generic(); need('(');
      code = type === 'Channel' ? 'new _Channel('+literal(1n,256n)+')' : '_plan()';
      need(')');
    } else if (type === 'Future') code = start();
    else if (type === 'Selection') code = join();
    else code = integer();
    const id = '_s'+slots.size;
    slots.set(key,{id,type,used:false});
    return 'const '+id+'='+code;
  }
  function statement() {
    if (['val','const'].includes(peek().value)) return declare();
    if (peek().value === 'await') return join();
    if (eat('writech')) {
      const ch = ref('Channel');
      need(',');
      return 'if (!'+ch.id+'.tryWrite('+integer()+')) throw Error("E_LIVE_WRITE_WOULD_BLOCK")';
    }
    const p = ref('SelectPlan').id;
    need('.');
    const method = ['put','remove','put_after'].find(eat);
    if (!method) fail('unsupported plan method');
    need('(');
    const key = literal(0n,9007199254740991n);
    let code;
    if (method === 'remove') code = '_remove('+p+','+key+')';
    else {
      need(',');
      code = method === 'put' ? '_put('+p+','+key+','+ref('Channel').id+')'
        : '_after('+p+','+key+','+literal(0n,60000n)+'n)';
    }
    need(')');
    return code;
  }

  eat('pub');
  if (!eat('susp')) need('suspends');
  for (const word of ['fnc','main','(',')',':','int','{']) need(word);
  while (!eat('return')) {
    if (++statements > 256) fail('statement limit');
    body.push(statement()+';');
    need(';');
  }
  body.push('return '+integer()+';');
  need(';'); need('}');
  if (peek().kind !== 'eof' || !selections) fail('requires one select main');
  for (const s of slots.values())
    if (s.type === 'Future' && !s.used) fail('unconsumed selection Future');
  return prelude + body.join('\n') + '\n} finally { _lane.close(); }\n}\n';
}

const prelude = `import {DynamicI64ReadPlan as _Plan, SelectLane as _Lane} from '@atto-lang/source-js/reusable-i64-read-plan';
import {SelectableI64Channel as _Channel} from '@atto-lang/source-js/selectable-i64-channel';
function _checked(n) {
  if (BigInt.asIntN(64,n)!==n) throw RangeError('E_I64_OVERFLOW');
  return n;
}
function _field(result,field) {
  if (field==='value' && result.kind!=='value') throw Error('E_SELECTION_NO_VALUE');
  return BigInt(result[field]);
}
function _plan() { return {plan:new _Plan(),timers:new Set()}; }
function _put(p,k,c) { p.plan.put(k,c); p.timers.delete(k); }
function _remove(p,k) { p.plan.remove(k); p.timers.delete(k); }
function _after(p,k,ms) {
  p.plan.putDeadline(k,BigInt(Math.floor(performance.now()))+ms);
  p.timers.add(k);
}
export async function main() {
  let wake;
  const _lane = new _Lane(64, () => { const f=wake; wake=null; f?.(); });
  function _start(p,live) {
    const ticket={result:null,timers:live?p.timers:new Set(p.timers)};
    _lane.park(p.plan,r=>{ticket.result=r;},live);
    return ticket;
  }
  // All channels belong to this single straight-line main. Once it awaits,
  // only an armed timer or an already queued turn can make progress.
  async function _join(ticket) {
    while (!ticket.result) {
      if (_lane.ready) await _lane.runOne();
      else if (ticket.timers.size) await new Promise(resolve=>{wake=resolve;});
      else throw Error('E_LIVE_SELECT_NO_PRODUCER');
    }
    return ticket.result;
  }
  try {
`;
