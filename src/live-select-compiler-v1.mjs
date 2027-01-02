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

export function compileLiveSelectUnit(source) { return parseUnit(source,false,true); }

// Structured lowering for native consumers. No emitted ESM or guest names
// enter this interface. Decimal strings preserve all signed 64-bit literals.
// Only opt in for an emitter that can reserve both sides of a handoff.
export function lowerLiveSelectV1(source,{rendezvous=false,groupRendezvous=false,mixedGroups=false}={}) {
  return parseUnit(source,true,rendezvous===true,groupRendezvous===true,mixedGroups===true);
}
function parseUnit(source,ir,rendezvous=false,groupRendezvous=false,mixedGroups=false) {
  const sites=[];
  const tokens = tokenizeCountedProfileSource(source);
  let i = 0, selections = 0, statements = 0;
  const slots = new Map(), body = [];
  const peek = () => tokens[i];
  function checkGroupEndpoint(channels,ch) {
    if (ir && !groupRendezvous && ch.unbuffered) fail('unbuffered compound group');
    if (ir && !mixedGroups && channels.length && channels[0].unbuffered!==ch.unbuffered)
      fail('mixed buffered and unbuffered compound group');
  }
  function fail(reason) {
    throw Error('E_LIVE_SELECT_PROFILE: '+reason+' at '+peek().line+':'+peek().col);
  }
  function eat(word) {
    if (!['sym','id'].includes(peek().kind) || peek().value !== word) return false;
    i++;
    return true;
  }
  function need(word) { if (!eat(word)) fail('expected '+word); }
  // The lexer yields two > tokens. Only an unspaced >> is a receive.
  function receive() {
    const [a,b]=[peek(),tokens[i+1]];
    if (a.value!=='>' || b?.value!=='>' || a.line!==b.line || a.col+1!==b.col) fail('expected >>');
    i+=2;
  }
  function name() {
    if (peek().kind !== 'id' || reserved.has(peek().value)) fail('identifier required');
    return tokens[i++].value;
  }
  function ref(type) {
    const slot = slots.get(name());
    if (slot?.type==='unproven') fail('expected available '+slot.payload+' binding, guard with selected()');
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
    if (eat('true')) return ir?'1':'true';
    if (eat('false')) return ir?'0':'false';
    return ref('bool').id;
  }
  function planInput() {
    const channel=ref('Channel');
    if (channel.payload!=='int') fail('SelectPlan<int> requires Channel<int>');
    return channel.id;
  }
  function compileProjection(hir,mir,mode,bindings) {
    const partial=hir.shape==='alternatives';
    function hide(j) {
      slots.set(bindings[j],{type:'unproven',payload:hir.inputs[j].payload});
    }
    function bind(j) {
      const input=hir.inputs[j];
      const raw=partial ? '_m'+j+'.value' :
        mode ? '_r.values['+input.ordinal+'].value' : '_r.value';
      slots.set(bindings[j],{type:input.payload,id:ir?['member',j,mir.decode[j]]:mir.decode[j]==='bool01'?'_bool('+raw+')':raw});
    }
    // A presence check refines exactly one binding in its true branch.
    // Use the source ordinal, never the compact receipt rank or payload truthiness.
    function branch(depth) {
      if (depth>64) fail('projection nesting limit');
      if (eat('return') || eat('^')) { const code=integer(); need(';'); return code; }
      need('if');
      let guard, member=-1;
      if (peek().value==='selected' && tokens[i+1]?.value==='(') {
        i+=2;
        member=bindings.indexOf(name());
        if (!partial || member<0 || slots.get(bindings[member])?.type!=='unproven') fail('expected unresolved arm binding');
        need(')');
        bind(member);
        guard=ir?['selected',member]:'_m'+member+'!==undefined';
      } else guard=boolean();
      need('then');
      const yes=branch(depth+1);
      if (member>=0) hide(member);
      // `if c then ... else ... fi` ends the block; without else it continues.
      const otherwise=eat('else');
      if (!otherwise) need('fi');
      const no=branch(depth+1);
      if (otherwise) { need('fi'); eat(';'); }
      if (ir) return ['if',guard,yes,no];
      const expr='('+guard+'?'+yes+':'+no+')';
      if (member<0) return expr;
      return '((_m'+member+')=>'+expr+')(_r.values.find(v=>v.index==='+member+'))';
    }
    bindings.forEach((_,j)=>partial ? hide(j) : bind(j));
    let code;
    if (eat('{')) { code=branch(0); need('}'); }
    else code=integer();
    for (const local of bindings) slots.delete(local);
    return ir?code:'(_r)=>'+code;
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
        if (mode) checkGroupEndpoint(channels,ch);
        if (++endpoints>256 || channels.length>=64) fail('arm capacity');
        channels.push(ch);
        receive(); need('val');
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
      projections.push(compileProjection(hir,mir,mode,bindings));
      // Either separator; the last arm needs none.
      if (!eat(';') && !eat(',') && peek().value!==end) fail('expected ; or , between arms');
      const sources=mir.sources.map(slot=>'_s'+slot);
      arms.push(mir.mode==='single' ? sources[0] :
        '["'+mir.mode+'",'+(mir.mode==='quorum'?mir.take:'undefined')+',['+sources.join(',')+']]');
    }
    sites.push(site);
    if (!arms.length) fail('empty select');
    if (ir) return ['static',site.map(({mir},j)=>[mir,projections[j]])];
    return '_arms(['+arms.join(',')+'],['+projections.join(',')+'])';
  }
  function start(expected) {
    need('select');
    selections++;
    const scalar = peek().value === '<';
    if (expected && expected!==(scalar?'int':'Selection')) fail('select result type mismatch');
    if (scalar) return scalarArms();
    const live = eat('live');
    need('from');
    const plan = ref('SelectPlan');
    if (!live && plan.widths.size===plan.paused.size) fail('empty snapshot plan');
    return ir?['start',plan.slot,live]:'_start('+plan.id+','+live+')';
  }
  function join(expected) {
    need('await');
    if (peek().value === 'select') {
      const expr=start(expected);
      return ir?['join',expr]: 'await _join('+expr+')';
    }
    const f = ref('Future');
    if (expected && f.result!==expected) fail('await result type mismatch');
    f.used = true;
    return ir?['join',f.id]:'await _join('+f.id+')';
  }
  function operand() {
    if (slots.get(peek().value)?.type==='bool' || ['true','false'].includes(peek().value)) fail('expected available int, got bool');
    if (peek().kind === 'int' || peek().value === '-')
      return literal(-(1n<<63n),(1n<<63n)-1n)+(ir?'':'n');
    if (slots.get(peek().value)?.type === 'int') return ref('int').id;
    const s = ref('Selection');
    need('.');
    if (eat('value_at') || eat('ordinal_at')) {
      const value = tokens[i-1].value==='value_at';
      need('('); const rank=literal(0n,63n); need(')');
      return ir?['part',s.slot,rank,value]:'_part('+s.id+','+rank+','+value+')';
    }
    for (const field of ['value','key','index','version'])
      if (eat(field)) return ir?['field',s.slot,field]:'_field('+s.id+',"'+field+'")';
    fail('unknown selection field');
  }
  function integer() {
    let code = operand();
    for (let n=0; peek().value==='+' || peek().value==='-'; n++) {
      if (n>=64) fail('expression limit');
      const op = eat('+') ? '+' : (need('-'), '-');
      code = ir?[op,code,operand()]:'_checked('+code+' '+op+' '+operand()+')';
    }
    return code;
  }
  function declare() {
    let mutable = eat('val');
    if (!mutable) { need('const'); mutable = eat('mut'); }
    const type = ['Channel','SelectPlan','Future','Selection','ArmHandle','int','bool'].find(eat);
    if (!type) fail('unsupported type');
    let result,payload;
    if (type === 'Future') {
      need('<');
      if (eat('int')) result='int';
      else { need('Selection'); generic(); result='Selection'; }
      need('>');
    }
    else if (type==='Channel') payload=channelType();
    else if (type==='Selection' || type==='SelectPlan') generic();
    if ((type === 'SelectPlan' || type === 'Channel') && !mutable)
      fail('mutable plan and channel storage requires val');
    const key = name();
    if (slots.has(key)) fail('duplicate binding');
    need('=');
    let code,handle,unbuffered=false;
    if (type==='ArmHandle') {
      const owner=ref('SelectPlan');
      need('.'); need('arm_handle'); need('(');
      const arm=literal(0n,9007199254740991n);
      need(')');
      handle=owner.identities.get(arm);
      if (!handle) fail('arm handle requires an existing key');
      code=ir?['handle',owner.slot,arm]:owner.id+'.plan.armHandle('+arm+')';
    } else if (type === 'Channel' || type === 'SelectPlan') {
      need(type); need('.'); need('new');
      if (type==='Channel') {
        if (channelType()!==payload) fail('channel initializer type mismatch');
      } else generic();
      need('(');
      if (type==='Channel') {
        const n=literal(rendezvous?0n:1n,256n);
        unbuffered=n==='0';
        code=ir?['channel',n,payload]:unbuffered?'_Channel.rendezvous()':'new _Channel('+n+')';
      } else code=ir?['plan']:'_plan()';
      need(')');
    } else if (type === 'Future') code = start(result);
    else if (type === 'Selection' || peek().value==='await') code = join(type);
    else if (type==='bool') code=boolean();
    else code = integer();
    const id = ir?['local',slots.size]:'_s'+slots.size;
    // Straight-line profile: membership and widths are exactly known
    // here. Charge physical endpoints, even for a single logical arm.
    const widths = type==='SelectPlan' ? new Map() : null;
    slots.set(key,{id,slot:slots.size,type,payload,unbuffered,result,used:false,widths,paused:widths && new Set(),identities:widths && new Map(),handle});
    return ir?['let',slots.size-1,type,code]:'const '+id+'='+code;
  }
  function statement() {
    if (['val','const'].includes(peek().value)) return declare();
    if (peek().value === 'await') return join();
    if (eat('writech')) {
      const ch = ref('Channel');
      need(',');
      if (ir) return ['write',ch.slot,ch.payload==='bool'?boolean():integer()];
      const encoded=ch.payload==='bool'?'('+boolean()+'?1n:0n)':integer();
      if (ch.unbuffered) return '_handoff('+ch.id+','+encoded+')';
      return 'if (!'+ch.id+'.tryWrite('+encoded+')) throw Error("E_LIVE_WRITE_WOULD_BLOCK")';
    }
    if (slots.get(peek().value)?.type==='Future') {
      const f=ref('Future');
      need('.'); need('cancel'); need('('); need(')');
      return ir?['cancel',f.slot]:f.id+'.cancel()';
    }
    return planEdit(null);
  }
  function planEdit(owner) {
    const plan=ref('SelectPlan');
    if (owner && owner!==plan) fail('edit must target its own plan');
    const {widths,paused,identities}=plan;
    const p=owner ? '_draft' : plan.id;
    need('.');
    if (eat('edit')) {
      if (owner) fail('nested plan edit');
      need('{');
      const edits=[];
      while (!eat('}')) {
        if (++statements>256) fail('statement limit');
        edits.push(ir?planEdit(plan):planEdit(plan)+';');
        need(';');
      }
      return ir?['edit',plan.slot,edits]:p+'.plan.edit(plan=>{const _draft={plan};'+edits.join('')+'})';
    }
    if (eat('remove_arm')) {
      need('(');
      const h=ref('ArmHandle');
      need(')');
      const key=h.handle.key;
      // Identity is unique per installation, including replacements in a draft.
      if (identities.get(key)===h.handle) {
        widths.delete(key); paused.delete(key); identities.delete(key);
      }
      return ir?['remove_arm',plan.slot,h.slot]:p+'.plan.removeArm('+h.id+')';
    }
    const method = ['enable','disable','clear','put','put_write','remove','put_after','add_all','add_any','add_quorum'].find(eat);
    if (!method) fail('unsupported plan method');
    need('(');
    if (method==='clear') {
      need(')'); widths.clear(); paused.clear(); identities.clear();
      return ir?['clear',plan.slot]:p+'.plan.clear()';
    }
    const key = literal(0n,9007199254740991n);
    if (method==='disable' || method==='enable') {
      need(')');
      if (widths.has(key)) {
        if (method==='disable') paused.add(key);
        else paused.delete(key);
      }
      return ir?[method,plan.slot,key]:p+'.plan.'+method+'('+key+')';
    }
    paused.delete(key);
    let code, width=1;
    if (method === 'remove') code = ir?['remove',plan.slot,key]:'_remove('+p+','+key+')';
    else if (method==='put_write') {
      need(',');
      const ch=ref('Channel');
      need(',');
      const value=ir?(ch.payload==='bool'?boolean():integer()):ch.payload==='bool'?'('+boolean()+'?1n:0n)':integer();
      code=ir?['send',plan.slot,key,ch.slot,value]:p+'.plan.putWrite('+key+','+ch.id+','+value+')';
    }
    else if (method.startsWith('add_')) {
      const mode=method.slice(4), channels=[];
      let count;
      if (mode==='quorum') { need(','); count=Number(literal(1n,64n)); }
      const bindings=[];
      do {
        need(',');
        const ch=ref('Channel');
        if (channels.includes(ch)) fail('duplicate endpoint');
        checkGroupEndpoint(channels,ch);
        channels.push(ch);
        if (peek().value==='>') {
          receive(); need('val');
          const local=name();
          if (slots.has(local) || bindings.includes(local)) fail('duplicate arm binding');
          bindings.push(local);
        }
      } while (peek().value===',');
      if (channels.length<2 || channels.length>64 || count>channels.length)
        fail('invalid combination size');
      width=channels.length;
      const hir=receiveHIR(method,mode,count,channels), mir=lowerReceive(hir);
      sites.push([{hir,mir}]);
      let project=ir?null:'undefined';
      if (bindings.length) {
        if (bindings.length!==width) fail('bind every projected input');
        need('->');
        project=compileProjection(hir,mir,mode,bindings);
      } else if (channels.some(c=>c.payload!=='int')) fail('SelectPlan<int> requires Channel<int>');
      const ids=mir.sources.map(slot=>'_s'+slot);
      code=ir?['group',plan.slot,key,mir,project]:'_group('+p+','+key+',"'+mode+'",'+count+',['+ids.join(',')+'],'+project+')';
    }
    else {
      need(',');
      if (ir) code=method==='put'?['put',plan.slot,key,planInput()[1]]:['after',plan.slot,key,literal(0n,60000n)];
      else code = method === 'put' ? '_put('+p+','+key+','+planInput()+')'
        : '_after('+p+','+key+','+literal(0n,60000n)+'n)';
    }
    need(')');
    if (method==='remove') { widths.delete(key); identities.delete(key); }
    else { widths.set(key,width); identities.set(key,{key}); }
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
    body.push(ir?statement():statement()+';');
    need(';');
  }
  body.push(ir?['return',integer()]:'return '+integer()+';');
  need(';'); need('}');
  if (peek().kind !== 'eof' || !selections) fail('requires one select main');
  for (const s of slots.values())
    if (s.type === 'Future' && !s.used) fail('unconsumed selection Future');
  if (ir) return {version:1,sites,body};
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
function _group(p,k,mode,count,channels,project) {
  p.plan.putCombination(k,channels,mode,count,{},project);
}
function _plan() { return {plan:new _Plan()}; }
function _handoff(channel,value) {
  const p=new _Plan();
  p.putWrite(0,channel,value);
  if (p.trySelect()?.kind!=='written') throw Error('E_LIVE_WRITE_WOULD_BLOCK');
}
function _put(p,k,c) { p.plan.put(k,c); }
function _remove(p,k) { p.plan.remove(k); }
function _after(p,k,ms) {
  p.plan.putDeadline(k,BigInt(Math.floor(performance.now()))+ms);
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
    const pinned=p.plan.hasDeadline;
    const ticket={result:null,hasTimer:live?()=>p.plan.hasDeadline:()=>pinned};
    ticket.cancel=_lane.park(p.plan,r=>{
      ticket.result=r;
      if (r.kind==='cancelled' || r.kind==='failed') return;
      if (r.projection) {
        try {
          const {key,index,version}=r;
          ticket.result={kind:'value',key,index,version,value:r.projection(r)};
        } catch (error) { ticket.failure=error; }
      } else if (projections) {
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
      else if (ticket.hasTimer()) await new Promise(resolve=>{wake=resolve;});
      else throw Error('E_LIVE_SELECT_NO_PRODUCER');
    }
    if (ticket.result.kind==='cancelled') throw Error('E_SELECT_CANCELLED');
    if (ticket.result.kind==='failed') throw ticket.result.error;
    if (ticket.failure) throw ticket.failure;
    return ticket.value ?? ticket.result;
  }
  try {
`;
