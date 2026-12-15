// Closed typed token-to-ESM profile. The caller supplies production lexer tokens.
// Only local buffered Channel<int>, int, Future<int/void>, and nb! are admitted.
// No arbitrary JS interpolation, imports, actors, general tasks, or guest grants.
const MIN=-(1n<<63n),MAX=(1n<<63n)-1n;
const reserved=new Set('pub susp suspends fnc main int void bool true false const val let Channel Future new await return nb readch writech select task'.split(' '));
class Parser {
  constructor(tokens){if(!Array.isArray(tokens)||tokens.length>4096)throw Error('E_NB_PROFILE: token budget');this.t=tokens;this.i=0;this.slots=new Map();this.code=[];this.operations=0;}
  peek(){return this.t[this.i];}
  fail(m){const t=this.peek();throw Error('E_NB_PROFILE: '+m+' at '+(t?.line??0)+':'+(t?.col??0));}
  is(v){const t=this.peek();return (t?.kind==='id'||t?.kind==='sym')&&t.value===v;}
  eat(v){if(!this.is(v))return false;this.i++;return true;}
  need(v){if(!this.eat(v))this.fail('expected '+v);}
  adjacent(a,b){return a?.line===b?.line&&a?.col+a?.value.length===b?.col;}
  pair(v){const a=this.peek(),b=this.t[this.i+1];if(a?.kind==='sym'&&b?.kind==='sym'&&a.value===v&&b.value===v&&this.adjacent(a,b)){this.i+=2;return true;}return false;}
  name(){const t=this.peek();if(t?.kind!=='id'||reserved.has(t.value)||!/^[A-Za-z_][A-Za-z0-9_]{0,63}$/.test(t.value))this.fail('expected lexical name');this.i++;return t.value;}
  lookup(kind){const s=this.slots.get(this.name());if(!s||s.type!==kind||s.used)this.fail('expected live '+kind);return s;}
  integer(){let sign=this.eat('-')?-1n:1n;const t=this.peek();if(t?.kind!=='int'||!/^\d+(?:_\d+)*$/.test(t.value)||t.value.length>64)this.fail('expected bounded integer');this.i++;const v=sign*BigInt(t.value.replaceAll('_',''));if(v<MIN||v>MAX)this.fail('i64 range');return v;}
  scalar(){if(this.peek()?.kind==='int'||this.is('-'))return this.integer()+'n';return this.lookup('int').id;}
  type(){if(this.eat('int'))return 'int';if(this.eat('Channel')){this.need('<');this.need('int');this.need('>');return 'channel';}if(this.eat('Future')){this.need('<');const t=this.eat('int')?'future-int':this.eat('void')?'future-void':this.fail('Future payload');this.need('>');return t;}this.fail('type unsupported');}
  operation(allowBare=false){this.operations++;const n=this.peek();this.need('nb');if(!this.adjacent(n,this.peek()))this.fail('nb! must be contiguous');this.need('!');
    if(this.eat('readch'))return {type:'int',fn:'_read',args:this.lookup('channel').id};
    if(this.eat('writech')){const ch=this.lookup('channel').id;this.need(',');return {type:'void',fn:'_write',args:ch+','+this.scalar()};}
    const wrapped=this.eat('(');if(!wrapped&&!allowBare)this.fail('expected (');let op;
    if(wrapped&&this.pair('<'))op={type:'int',fn:'_read',args:this.lookup('channel').id};
    else if(this.slots.get(this.peek()?.value)?.type==='channel'){
      const left=this.lookup('channel').id;
      if(this.pair('<')){
        if(this.slots.get(this.peek()?.value)?.type==='channel')op=this.pump(this.lookup('channel').id,left);
        else op={type:'void',fn:'_write',args:left+','+this.scalar()};
      }else if(this.pair('>'))op=this.pump(left,this.lookup('channel').id);
      else this.fail('expected directional channel operation');
    }else{const value=this.scalar();if(!this.pair('>'))this.fail('expected >> write');op={type:'void',fn:'_write',args:this.lookup('channel').id+','+value};}
    if(wrapped)this.need(')');return op;
  }
  pump(source,sink){if(source===sink)this.fail('distinct pump endpoints required');return {type:'void',fn:'_pump',args:source+','+sink};}
  start(op,mode){if(op.fn==='_pump'){if(mode==='value')this.fail('pump has void completion');return '_pump(_s,'+op.args+(mode==='join'?',16,"join"':'')+')';}return op.fn+'(_s,'+op.args+','+JSON.stringify(mode)+')';}
  awaited(type){if(this.eat('(')){const op=this.operation();this.need(')');if(type!=='void'&&op.type!==type)this.fail('await payload mismatch');return 'await _join('+this.start(op,type==='void'?'join':'value')+')';}
    const s=this.slots.get(this.name());if(!s||s.used||!s.type.startsWith('future-')||(type!=='void'&&s.type!=='future-'+type))this.fail('expected matching live Future');s.used=true;return 'await _join('+s.id+')';}
  binding(){const type=this.type(),name=this.name();if(this.slots.has(name)||this.slots.size>=128)this.fail('duplicate or excessive binding');this.need('=');let expr;
    if(type==='channel'){this.need('Channel');this.need('.');this.need('new');this.need('<');this.need('int');this.need('>');this.need('(');const cap=this.integer();if(cap<1n||cap>64n)this.fail('positive capacity 1..64 required');this.need(')');expr='new _Channel('+cap+')';}
    else if(type.startsWith('future-')){const op=this.operation();if('future-'+op.type!==type)this.fail('Future payload mismatch');expr=this.start(op,op.type==='int'?'value':'join');}
    else expr=this.eat('await')?this.awaited('int'):this.scalar();
    this.need(';');const id='_v'+this.slots.size;this.slots.set(name,{type,id,used:false});this.code.push('const '+id+'='+expr+';');
  }
  parse(){this.eat('pub');this.need('suspends');this.need('fnc');this.need('main');this.need('(');this.need(')');this.need(':');this.need('int');this.need('{');
    while(!this.is('return')){if(this.code.length>=256)this.fail('statement budget');if(this.eat('const')||this.eat('val'))this.binding();else if(this.eat('await')){this.code.push(this.awaited('void')+';');this.need(';');}else if(this.is('nb')){this.code.push(this.start(this.operation(true),'discard')+';');this.need(';');}else if(this.slots.get(this.peek()?.value)?.type==='channel'){const ch=this.lookup('channel').id;this.need('.');this.need('close');this.need('(');this.need(')');this.need(';');this.code.push(ch+'.close();');}else this.fail('unsupported statement');}
    this.need('return');const ret=this.eat('await')?this.awaited('int'):this.scalar();this.need(';');this.need('}');if(this.peek()?.kind!=='eof'||this.i!==this.t.length-1)this.fail('trailing tokens');if(this.operations===0)this.fail('requires nb! operation');
    return this.code.join('\n')+'\n_result='+ret+';';
  }
}
// The emitted module is placed beside the trusted host runtime modules.
const prelude=`import {MessageChannel as _Liveness} from 'node:worker_threads';
import {SelectableI64Channel as _Channel} from './selectable-i64-channel.mjs';
import {createRequiredOperationScope as _scope} from './required-operation-scope-v1.mjs';
import {startRequiredI64Read as _read,startRequiredI64Write as _write} from './required-i64-operation-v1.mjs';
import {startRequiredI64Pump as _pump} from './required-i64-pump-v1.mjs';
import {finishRequiredRoot as _finish} from './required-root-shutdown.node.mjs';
async function _join(op){const r=await op.completion;if(r.kind!=='ok')throw r.error??Error('E_REQUIRED_CANCELLED');return r.value;}
const _outputs={shutdown:exitCode=>({exitCode}),quiescence:Promise.resolve({ok:true})};
export async function main(signal){if(signal!==undefined&&!(signal instanceof AbortSignal))throw TypeError('AbortSignal required');
const _s=_scope(64,true),{port1,port2}=new _Liveness();port1.ref();let _result;const cancel=()=>_s.requestCancel();
try{if(signal){signal.addEventListener('abort',cancel,{once:true});if(signal.aborted)cancel();}
try{`;
const suffix=`\n}catch(error){_s.requestCancel();const d=await _finish(_s,_outputs);if(d.required.failures)throw d.required.firstFailure;throw error;}
const d=await _finish(_s,_outputs);if(d.required.failures)throw d.required.firstFailure;if(d.output.exitCode!==0)throw Error('E_REQUIRED_CANCELLED');return _result;
}finally{signal?.removeEventListener('abort',cancel);port1.close();port2.close();}}
`;
export function compileNbBangTokens(tokens){return prelude+'\n'+new Parser(tokens).parse()+suffix;}
