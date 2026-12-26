// Experimental single-root profile. Only typed slots and checked integers
// enter emitted code. No user identifier is emitted as a JS identifier.
import {tokenizeCountedProfileSource} from './program-v2.mjs';

const reserved = new Set(('pub susp suspends fnc main int bool if then fi true false const val let mut ' +
  'select live from await writech readch return nb try Channel SelectPlan Future Selection').split(' '));

// Typed receive HIR is independent of the host channel storage. Keep the
// source ordinal even when physical endpoint order differs from source order.
function receiveHIR(introducer,mode,quorum,channels) {
  const inputs=channels.map(({slot,payload},ordinal)=>({slot,ordinal,payload,transfer:'copy'}));
  const required=mode==='all'?inputs.length:mode==='quorum'?quorum:1;
  return {introducer,mode:mode??'single',required,inputs,
    shape:required===inputs.length?'product':'alternatives'};
}

function lowerReceive(arm) {
  // One arbitration unit even for multiple inputs.
  return {op:'select_receive',sources:arm.inputs.map(x=>x.slot),take:arm.required,
    mode:arm.mode,decode:arm.inputs.map(x=>x.payload==='bool'?'bool01':'i64')};
}

export function compileLiveSelectV1(source) {
  return compileLiveSelectUnit(source).esm;
}

export function compileLiveSelectUnit(source) {
  const sites=[];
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
  function channelType() {
    need('<');
    const t=['bool','int'].find(eat);
    if (!t) fail('unsupported channel payload');
    need('>');
    return t;
  }
  function boolean() {
    if (peek().kind==='int' || peek().value==='-') fail('expected available bool, got int');
    if (eat('true')) return 'true';
    if (eat('false')) return 'false';
    return ref('bool').id;
  }
  function planInput() {
    const channel=ref('Channel');
    if (channel.payload!=='int') fail('SelectPlan<int> requires Channel<int>');
    return channel.id;
  }
  function projection() {
    if (!eat('{')) return integer();
    need('if'); const guard=boolean(); need('then'); need('return');
    const yes=integer(); need(';'); need('fi'); need('return');
    const no=integer(); need(';'); need('}');
    return '('+guard+'?'+yes+':'+no+')';
  }
  // Arm words are contextual. The existing lexer emits two > tokens
  // for receive. Each logical arm owns one projection and one FAIR slot.
  function scalarArms() {
    generic();
    const end = eat('{') ? '}' : (need('over'), 'end');
    const arms = [], projections = [], site=[];
    let endpoints = 0;
    while (!eat(end)) {
      const introducer=['case','when','upon','ready','once'].find(eat);
      if (!introducer) fail('expected select arm');
      let mode = null, quorum;
      if (eat('<')) {
        mode = ['all','any','quorum'].find(eat);
        if (!mode) fail('expected all, any or quorum');
        if (mode === 'quorum') { need('='); quorum=Number(literal(1n,64n)); }
        need('>'); need('(');
      }
      const channels = [], bindings = [];
      do {
        const ch = ref('Channel');
        if (channels.includes(ch)) fail('duplicate endpoint');
        if (++endpoints>256 || channels.length>=64) fail('arm capacity');
        channels.push(ch);
        need('>'); need('>'); need('val');
        const local = name();
        if (slots.has(local) || bindings.includes(local)) fail('duplicate arm binding');
        bindings.push(local);
      } while (mode && eat(','));
      if (mode) {
        need(')');
        if (channels.length<2 || quorum>channels.length) fail('invalid combination size');
      }
      need('->');
      // An ANY or partial quorum cannot expose unselected bindings.
      const hir=receiveHIR(introducer,mode,quorum,channels);
      const mir=lowerReceive(hir);
      site.push({hir,mir});
      if (hir.shape==='product') bindings.forEach((local,j)=>{
        const input=hir.inputs[j];
        const raw=mode ? '_r.values['+input.ordinal+'].value' : '_r.value';
        slots.set(local,{type:input.payload,id:mir.decode[j]==='bool01'?'_bool('+raw+')':raw});
      });
      projections.push('(_r)=>'+projection());
      for (const local of bindings) slots.delete(local);
      need(';');
      const sources=mir.sources.map(slot=>'_s'+slot);
      arms.push(mir.mode==='single' ? sources[0] :
        '["'+mir.mode+'",'+(mir.mode==='quorum'?mir.take:'undefined')+',['+sources.join(',')+']]');
    }
    sites.push(site);
    if (!arms.length) fail('empty select');
    return '_arms(['+arms.join(',')+'],['+projections.join(',')+'])';
  }
  function start(expected) {
    need('select');
    selections++;
    const scalar = peek().value === '<';
    if (expected && scalar !== (expected==='int')) fail('select result type mismatch');
    if (scalar) return scalarArms();
    const live = eat('live');
    need('from');
    const plan = ref('SelectPlan');
    if (!live && !plan.widths.size) fail('empty snapshot plan');
    return '_start('+plan.id+','+live+')';
  }
  function join(expected) {
    need('await');
    if (peek().value === 'select') return 'await _join('+start(expected)+')';
    const f = ref('Future');
    if (expected && f.result!==expected) fail('await result type mismatch');
    f.used = true;
    return 'await _join('+f.id+')';
  }
  function operand() {
    if (slots.get(peek().value)?.type==='bool' || ['true','false'].includes(peek().value)) fail('expected available int, got bool');
    if (peek().kind === 'int' || peek().value === '-')
      return literal(-(1n<<63n),(1n<<63n)-1n)+'n';
    if (slots.get(peek().value)?.type === 'int') return ref('int').id;
    const s = ref('Selection');
    need('.');
    if (eat('value_at') || eat('ordinal_at')) {
      const value = tokens[i-1].value==='value_at';
      need('('); const rank=literal(0n,63n); need(')');
      return '_part('+s.id+','+rank+','+value+')';
    }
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
    const type = ['Channel','SelectPlan','Future','Selection','int','bool'].find(eat);
    if (!type) fail('unsupported type');
    let result,payload;
    if (type === 'Future') {
      need('<');
      if (eat('int')) result='int';
      else { need('Selection'); generic(); result='Selection'; }
      need('>');
    }
    else if (type==='Channel') payload=channelType();
    else if (type !== 'int' && type !== 'bool') generic();
    if ((type === 'SelectPlan' || type === 'Channel') && !mutable)
      fail('mutable plan and channel storage requires val');
    const key = name();
    if (slots.has(key)) fail('duplicate binding');
    need('=');
    let code;
    if (type === 'Channel' || type === 'SelectPlan') {
      need(type); need('.'); need('new');
      if (type==='Channel') {
        if (channelType()!==payload) fail('channel initializer type mismatch');
      } else generic();
      need('(');
      code = type === 'Channel' ? 'new _Channel('+literal(1n,256n)+')' : '_plan()';
      need(')');
    } else if (type === 'Future') code = start(result);
    else if (type === 'Selection' || peek().value==='await') code = join(type);
    else if (type==='bool') code=boolean();
    else code = integer();
    const id = '_s'+slots.size;
    // Straight-line profile: membership and widths are exactly known
    // here. Charge physical endpoints, even for a single logical arm.
    const widths = type==='SelectPlan' ? new Map() : null;
    slots.set(key,{id,slot:slots.size,type,payload,result,used:false,widths});
    return 'const '+id+'='+code;
  }
  function statement() {
    if (['val','const'].includes(peek().value)) return declare();
    if (peek().value === 'await') return join();
    if (eat('writech')) {
      const ch = ref('Channel');
      need(',');
      const encoded=ch.payload==='bool'?'('+boolean()+'?1n:0n)':integer();
      return 'if (!'+ch.id+'.tryWrite('+encoded+')) throw Error("E_LIVE_WRITE_WOULD_BLOCK")';
    }
    const {id:p,widths} = ref('SelectPlan');
    need('.');
    const method = ['put','remove','put_after','add_all','add_any','add_quorum'].find(eat);
    if (!method) fail('unsupported plan method');
    need('(');
    const key = literal(0n,9007199254740991n);
    let code, width=1;
    if (method === 'remove') code = '_remove('+p+','+key+')';
    else if (method.startsWith('add_')) {
      const mode=method.slice(4), channels=[];
      let count;
      if (mode==='quorum') { need(','); count=Number(literal(1n,64n)); }
      do {
        need(',');
        const id=planInput();
        if (channels.includes(id)) fail('duplicate endpoint');
        channels.push(id);
      } while (peek().value===',');
      if (channels.length<2 || channels.length>64 || count>channels.length)
        fail('invalid combination size');
      width=channels.length;
      code='_group('+p+','+key+',"'+mode+'",'+count+',['+channels.join(',')+'])';
    }
    else {
      need(',');
      code = method === 'put' ? '_put('+p+','+key+','+planInput()+')'
        : '_after('+p+','+key+','+literal(0n,60000n)+'n)';
    }
    need(')');
    if (method==='remove') widths.delete(key);
    else widths.set(key,width);
    let total=0;
    for (const n of widths.values()) total+=n;
    if (total>256) fail('plan exceeds 256 physical endpoints');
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
  const esm=prelude + body.join('\n') + '\n} finally { _lane.close(); }\n}\n';
  return {sites,esm};
}

const prelude = `import {DynamicI64ReadPlan as _Plan, SelectLane as _Lane} from '@atto-lang/source-js/reusable-i64-read-plan';
import {SelectableI64Channel as _Channel} from '@atto-lang/source-js/selectable-i64-channel';
function _bool(n) {
  if (n!==0n && n!==1n) throw Error('E_SELECT_BOOL_ENCODING');
  return n===1n;
}
function _checked(n) {
  if (BigInt.asIntN(64,n)!==n) throw RangeError('E_I64_OVERFLOW');
  return n;
}
function _field(result,field) {
  if (field==='value' && result.kind!=='value') throw Error('E_SELECTION_NO_VALUE');
  return BigInt(result[field]);
}
function _part(r,rank,value) {
  if (r.kind!=='combination' || rank>=r.values.length) throw Error('E_SELECTION_MISSING_PART');
  return value ? r.values[rank].value : BigInt(r.values[rank].index);
}
function _group(p,k,mode,count,channels) {
  p.plan.putCombination(k,channels,mode,count);
  p.timers.delete(k);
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
  function _arms(arms,projections) {
    const p=_plan();
    arms.forEach((arm,i)=>{
      if (Array.isArray(arm)) _group(p,i,...arm);
      else _put(p,i,arm);
    });
    return _start(p,false,projections);
  }
  function _start(p,live,projections) {
    const ticket={result:null,timers:live?p.timers:new Set(p.timers)};
    _lane.park(p.plan,r=>{
      ticket.result=r;
      if (projections) {
        try { ticket.value=projections[r.index](r); }
        catch (error) { ticket.failure=error; }
      }
    },live);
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
    if (ticket.result.kind==='failed') throw ticket.result.error;
    if (ticket.failure) throw ticket.failure;
    return ticket.value ?? ticket.result;
  }
  try {
`;
