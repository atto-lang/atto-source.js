// Metadata only: reuse the actual program-v2 lexer, not JS guest execution.
import {tokenizeCountedProfileSource} from './program-v2.mjs';
const reserved=new Set('abstract actor and as async await bool borrow break case catch class const continue contract copy critical declare define defer dyn else end enum false fnc for guard if implements import in int let match mtd mut namespace null or pub private receive recover return routine rt select self share state struct suspends take then trait true type use val void while xor panic raise throw trap init send end_with_cleanup tear_down handle_state on_panic on_throw on_throws on_raise on_recover on_start on_stop on_restart unsafe'.split(' '));
const deny=reason=>{throw Error('JS_ACTOR_SCALAR_HEADER: '+reason);};
class Cursor {
  constructor(source){
    if(typeof source!=='string'||source.length===0||source.length>65536)deny('source budget');
    const tokens=tokenizeCountedProfileSource(source);
    if(new TextEncoder().encode(source).length>65536||tokens.length>8192)deny('source or token budget');
    this.tokens=tokens;this.i=0;
  }
  peek(){return this.tokens[this.i];}
  eat(kind,value){const t=this.peek();if(t?.kind!==kind||t.value!==value||kind==='eof')return false;this.i++;return true;}
  word(value){if(!this.eat('id',value))deny('expected keyword '+value);}
  sym(value){if(!this.eat('sym',value))deny('expected delimiter '+value);}
  name(){
    const t=this.peek();
    if(t?.kind!=='id'||!/^[A-Za-z_][A-Za-z0-9_]*$/.test(t.value)||reserved.has(t.value)||t.spelling||t.lexeme)deny('invalid identifier');
    this.i++;return t.value;
  }
  namespace(){this.eat('id','use');this.word('namespace');const name=this.name();this.sym(';');return name;}
  finish(){if(this.peek()?.kind!=='eof'||this.i!==this.tokens.length-1)deny('trailing declarations');}
  type(result){for(const t of result?['int','bool','void']:['int','bool'])if(this.eat('id',t))return t;deny('unsupported scalar or ownership');}
  signature(){
    const name=this.name();this.sym('(');const params=[],names=new Set();
    if(!this.eat('sym',')'))while(true){
      if(params.length>=32)deny('parameter budget');
      const type=this.type(false),mutable=this.eat('id','mut'),binding=this.name();
      if(names.has(binding))deny('duplicate parameter');names.add(binding);
      params.push({type,mutable});if(this.eat('sym',')'))break;this.sym(',');
    }
    this.sym(':');return {name,params,result:this.type(true)};
  }
  body(){
    this.sym('{');let depth=1;
    while(depth){
      const t=this.peek();if(!t||t.kind==='eof')deny('unclosed body');
      if(t.kind==='sym'&&t.value==='{'&&++depth>128)deny('body nesting budget');
      if(t.kind==='sym'&&t.value==='}')depth--;this.i++;
    }
  }
}
export function verifyActorScalarHeaders(actor,contract,method){
  const a=new Cursor(actor),ns=a.namespace();
  a.word('declare');a.word('pub');a.word('actor');const owner=a.name();
  a.word('implements');const api=a.name();a.sym(';');a.finish();
  const c=new Cursor(contract);if(c.namespace()!==ns)deny('contract namespace mismatch');
  c.word('define');c.word('pub');c.word('contract');if(c.name()!==api)deny('contract identity mismatch');
  c.word('for');c.word('actor');c.word('as');c.word('mtd');const req=c.signature();c.sym(';');c.word('end');c.finish();
  const m=new Cursor(method);if(m.namespace()!==ns)deny('method namespace mismatch');
  m.word('pub');m.word('mtd');m.sym('(');if(m.name()!==owner)deny('actor identity mismatch');
  m.word('self');m.sym(')');const act=m.signature();m.body();m.finish();
  return req.name===act.name&&req.result===act.result&&req.params.length===act.params.length&&
    req.params.every((p,i)=>p.type===act.params[i].type&&p.mutable===act.params[i].mutable)?'accept_metadata_only':'reject';
}
