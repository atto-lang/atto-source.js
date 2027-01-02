// Opt-in typed frontend for closed numeric functions. Reuse Program V2's
// lexer. All bindings become numbered locals and all calls resolve statically.
import {tokenizeDenseSource} from './program-v2.mjs';
import {runtime} from './dense-runtime.mjs';

const array = t => t==='int[]' || t==='float[]';
const element = t => t.slice(0,-2);
const view = t => t==='int[]' ? 'ints' : 'reals';
const number = t => t==='int' || t==='float';
const precedence = new Map([
  ['or',1],['and',2],['eq',3],['neq',3],['==',3],['!=',3],
  ['<',4],['>',4],['<=',4],['>=',4],['+',5],['-',5],['*',6]
]);
const reserved = new Set(('fnc pub set do fi if else return for mut let val const '+
  'import module from borrow take new Array int float bool void true false and or eq neq').split(' '));

const intrinsic = (id,count,type) => ({
  id, type, params:Array.from({length:count},()=>({type:'int',mut:false}))
});
const modules = new Map([
  ['core.fp64_storage',new Map([
    ['fp64_storage_fits',intrinsic('fits',2,'bool')],
    ['fp64_index_fits',intrinsic('indexFits',3,'bool')]
  ])],
  ['alloc.arena',new Map([['advance',intrinsic('advance',4,'int')]])]
]);

class Dense {
  constructor(source,warn) {
    this.tokens=tokenizeDenseSource(source);
    this.warn=warn;
    this.pos=0;
    this.depth=0;
    this.loans=new Map();
    this.functions=new Map();
    this.imports=new Map();
    for (const token of this.tokens) {
      if (!['sym','id','int','float','borrow','eof'].includes(token.kind))
        this.fail('unsupported token','E_DENSE_PROFILE',token);
    }
  }
  fail(reason,code='E_DENSE_PROFILE',at=this.tokens[this.pos]) {
    throw new SyntaxError(code+' at '+at.line+':'+at.col+' '+reason);
  }
  peek() { return this.tokens[this.pos].value; }
  eat(word) {
    if (this.peek()!==word) return false;
    this.pos++;
    return true;
  }
  need(word) { if (!this.eat(word)) this.fail('expected '+word); }
  name() {
    if (this.tokens[this.pos].kind!=='id' || reserved.has(this.peek()) || this.peek().includes('!')) this.fail('expected identifier');
    return this.tokens[this.pos++].value;
  }
  type(result=false) {
    if (this.eat('Array')) {
      this.need('<');
      if (!number(this.peek())) this.fail('numeric element type required');
      const t=this.tokens[this.pos++].value;
      this.need('>');
      return t+'[]';
    }
    if (number(this.peek()) || this.peek()==='bool' || (result && this.peek()==='void'))
      return this.tokens[this.pos++].value;
    this.fail('expected scalar or array type');
  }
  match(actual,expected) {
    if (actual!==expected) this.fail('expected '+expected+', got '+actual,'E_TYPE');
  }
  enter() { if (++this.depth>128) this.fail('nesting limit','E_SOURCE_LIMIT'); }

  // Index headers first so the order of function definitions is immaterial.
  declarations() {
    while (this.eat('import')) {
      this.need('module');
      const alias=this.name();
      this.need('from');
      const layer=this.name();
      this.need('.');
      const unit=modules.get(layer+'.'+this.name());
      if (!unit || this.imports.has(alias)) this.fail('unknown or repeated import');
      this.imports.set(alias,unit);
      this.need(';');
    }
    while (this.peek()!=='<eof>') {
      this.eat('pub');
      this.need('fnc');
      const name=this.name(), params=[];
      if (this.functions.has(name) || this.imports.has(name)) this.fail('duplicate function');
      this.need('(');
      if (!this.eat(')')) {
        do {
          const mut=this.eat('mut'), type=this.type();
          if (mut && !array(type)) this.fail('only mutable array parameters supported');
          params.push({name:this.name(),type,mut});
        } while (this.eat(','));
        this.need(')');
      }
      this.need(':');
      const type=this.type(true);
      this.need('{');
      this.functions.set(name,{id:'f'+this.functions.size,params,type,start:this.pos,calls:new Set()});
      if (params.length>128 || this.functions.size>512) this.fail('signature budget','E_SOURCE_LIMIT');
      let braces=1;
      while (braces) {
        if (this.peek()==='<eof>') this.fail('unterminated function');
        if (this.peek()==='{') braces++;
        if (this.peek()==='}') braces--;
        this.pos++;
      }
    }
    const main=this.functions.get('main');
    if (!main || main.params.length || main.type!=='int') this.fail('expected main(): int');
    return main;
  }

  define(name,type,mut,rebind,param=false) {
    if (this.env.has(name) || this.imports.has(name) || this.functions.has(name)) this.fail('duplicate or shadowing binding '+name);
    const ref={id:'v'+this.serial++,type,mut,rebind,param,scope:this.env};
    this.env.set(name,ref);
    return ref;
  }
  local(name) {
    const v=this.env.get(name);
    if (!v) this.fail('unknown binding '+name);
    if (this.loans.get(v)) this.fail('read during exclusive loan','E_BORROW');
    if (v.moved) this.fail('use after move','E_MOVED');
    return v;
  }
  writable(v) {
    if (!array(v.type) || !v.mut) this.fail('mutable array required','E_BORROW');
  }
  move(value) {
    if (!value.ref) return;
    const v=value.ref;
    if (v.param || v.scope!==this.env || !v.mut) this.fail('cannot transfer borrowed or outer storage','E_BORROW');
    v.moved=true;
  }
  call(fn) {
    if (!fn) this.fail('unknown function');
    if (fn.calls) this.fn.calls.add(fn);
    this.need('(');
    const outer=this.loans;
    const args=[], loans=this.loans=new Map(outer);
    for (const p of fn.params) {
      if (args.length) this.need(',');
      if (array(p.type)) {
        const explicit=this.eat('borrow!');
        if (this.peek()==='mut') this.fail('use borrow!','E_CALLSITE_MUT_REQUIRES_BORROW');
        if (p.mut && !explicit) this.fail('borrow! required','E_BORROW');
        const v=this.local(this.name());
        this.match(v.type,p.type);
        if (p.mut) this.writable(v);
        if (loans.get(v) || (p.mut && loans.has(v))) this.fail('overlapping arguments','E_BORROW');
        loans.set(v,p.mut);
        args.push(v.id);
      } else {
        args.push(this.typed(p.type));
      }
    }
    this.need(')');
    this.loans=outer;
    return {type:fn.type,code:fn.id+'('+args.join(',')+')'};
  }

  typed(type) {
    const v=this.expr();
    this.match(v.type,type);
    return v.code;
  }
  atom() {
    const tok=this.tokens[this.pos];
    if (this.eat('(')) {
      const expr=this.expr();
      this.need(')');
      return expr;
    }
    if (this.eat('!')) {
      const arg=this.expr(7);
      this.match(arg.type,'bool');
      return {type:'bool',code:'(!'+arg.code+')'};
    }
    if (this.eat('-')) {
      if (this.tokens[this.pos].kind==='int' && this.peek().replaceAll('_','')==='9223372036854775808') {
        this.pos++;
        return {type:'int',code:'(-9223372036854775808n)'};
      }
      const arg=this.expr(7);
      if (!number(arg.type)) this.fail('expected numeric operand','E_TYPE');
      return {type:arg.type,code:(arg.type==='int'?'checked':'')+'(-'+arg.code+')'};
    }
    if (tok.kind==='int') {
      const digits=tok.value.replaceAll('_','');
      if (!/^[0-9]{1,19}$/.test(digits) || BigInt(digits)>9223372036854775807n) this.fail('integer range','E_TYPE');
      this.pos++;
      return {type:'int',code:BigInt(digits)+'n'};
    }
    if (tok.kind==='float') {
      const value=Number(tok.value);
      if (!Number.isFinite(value)) this.fail('non-finite literal','E_TYPE');
      this.pos++;
      return {type:'float',code:String(value)};
    }
    if (this.eat('true') || this.eat('false')) return {type:'bool',code:tok.value};
    const name=this.name();
    if (this.imports.has(name)) {
      this.need('.');
      return this.call(this.imports.get(name).get(this.name()));
    }
    if (this.peek()==='(') return this.call(this.functions.get(name));
    const v=this.local(name);
    if (array(v.type) && this.eat('.')) {
      this.need('size');
      return {type:'int',code:'ints['+v.id+']'};
    }
    if (array(v.type) && this.eat('[')) {
      const i=this.typed('int');
      this.need(']');
      return {type:element(v.type),code:view(v.type)+'[cell('+v.id+','+i+')]'};
    }
    return {type:v.type,code:v.id,ref:v};
  }
  expr(min=1) {
    this.enter();
    let a=this.atom(), chain=0;
    while (precedence.get(this.peek())>=min) {
      if (++chain>128) this.fail('expression chain limit','E_SOURCE_LIMIT');
      const op=this.tokens[this.pos++].value;
      const b=this.expr(precedence.get(op)+1);
      this.match(b.type,a.type);
      let sign=op, type='bool', wrap='';
      if (op==='and' || op==='or') {
        this.match(a.type,'bool');
        sign=op==='and'?'&&':'||';
      } else if (['eq','neq','==','!='].includes(op)) {
        if (array(a.type) || a.type==='void') this.fail('scalar comparison required','E_TYPE');
        sign=op==='eq'||op==='=='?'===':'!==';
      } else {
        if (!number(a.type)) this.fail('numeric operands required','E_TYPE');
        if (['+','-','*'].includes(op)) {
          type=a.type;
          if (type==='int') wrap='checked';
        }
      }
      a={type,code:wrap+'('+a.code+' '+sign+' '+b.code+')'};
    }
    this.depth--;
    return a;
  }

  init(expected) {
    if (this.eat('new')) {
      const type=this.type();
      if (!array(type)) this.fail('expected array constructor');
      this.need('(');
      this.need(')');
      return {type,code:'make('+view(type)+',[])'};
    }
    if (!this.eat('[')) return this.expr();
    let type=expected;
    const values=[];
    if (!this.eat(']')) {
      do {
        const v=this.expr();
        if (!number(v.type)) this.fail('numeric array required','E_TYPE');
        type??=v.type+'[]';
        this.match(v.type+'[]',type);
        values.push(v.code);
      } while(this.eat(','));
      this.need(']');
    }
    if (!array(type)) this.fail('empty array needs an element type','E_TYPE');
    return {type,code:'make('+view(type)+',['+values.join(',')+'])'};
  }
  binding() {
    const token=this.tokens[this.pos++];
    const rebind=token.value==='let';
    const mutable=this.eat('mut');
    if (token.value==='val' && mutable) this.warn('W_REDUNDANT_VAL_MUT at '+token.line+':'+token.col);
    const mut=rebind || token.value==='val' || mutable;
    const expected=['int','float','bool','Array'].includes(this.peek()) ? this.type() : null;
    const name=this.name();
    this.need('=');
    const v=this.init(expected);
    if (expected) this.match(v.type,expected);
    if (v.type==='void') this.fail('cannot bind void','E_TYPE');
    if (array(v.type)) this.move(v);
    const variable=this.define(name,v.type,mut,rebind);
    return (rebind?'let ':'const ')+variable.id+'='+v.code;
  }
  update() {
    this.need('set');
    const v=this.local(this.name());
    if (!v.rebind || array(v.type)) this.fail('expected rebindable scalar','E_REBIND');
    this.need('<-');
    return v.id+'='+this.typed(v.type);
  }
  block(...end) {
    this.enter();
    const outer=this.env;
    this.env=new Map(outer);
    let code='', returns=false;
    while (!end.includes(this.peek())) {
      if (this.eat('return')) {
        if (this.fn.type==='void') code+='return;';
        else {
          const value=this.expr();
          this.match(value.type,this.fn.type);
          if (array(value.type) && value.ref?.param) this.fail('borrow escapes through return','E_BORROW');
          code+='return '+value.code+';';
        }
        this.need(';');
        returns=true;
      } else if (this.eat('if')) {
        const test=this.typed('bool');
        this.need('do');
        const yes=this.block('else','fi');
        code+='if('+test+'){'+yes.code+'}';
        if (this.eat('else')) {
          const no=this.block('fi');
          code+='else{'+no.code+'}';
          returns ||= yes.returns && no.returns;
        }
        this.need('fi');
      } else if (this.eat('for')) {
        const env=this.env;
        this.env=new Map(env);
        this.need('(');
        if (this.peek()!=='let') this.fail('expected loop binding');
        const init=this.binding();
        this.need(';');
        const test=this.typed('bool');
        this.need(';');
        const step=this.update();
        this.need(')');
        this.need('{');
        const body=this.block('}');
        this.need('}');
        this.env=env;
        code+='for('+init+';'+test+';'+step+'){'+body.code+'}';
      } else {
        if (['let','val','const','@'].includes(this.peek())) code+=this.binding();
        else if (this.peek()==='set') code+=this.update();
        else {
          const name=this.name();
          if (this.peek()==='(') {
            const call=this.call(this.functions.get(name));
            this.match(call.type,'void');
            code+=call.code;
          } else {
            const v=this.local(name);
            this.writable(v);
            if (this.eat('.')) {
              this.need('add');
              if (v.param) this.fail('cannot resize borrowed storage','E_BORROW');
              this.need('(');
              code+='append('+view(v.type)+','+v.id+','+this.typed(element(v.type))+')';
              this.need(')');
            } else {
              this.need('[');
              const index=this.typed('int');
              this.need(']');
              this.need('=');
              code+=view(v.type)+'[cell('+v.id+','+index+')]='+this.typed(element(v.type));
            }
          }
        }
        this.need(';');
        code+=';';
      }
      code+='\n';
    }
    this.env=outer;
    this.depth--;
    return {code,returns};
  }

  emit() {
    const main=this.declarations();
    let out=runtime;
    for (const fn of this.functions.values()) {
      this.fn=fn;
      this.pos=fn.start;
      this.env=new Map();
      this.serial=0;
      const names=fn.params.map(p=>this.define(p.name,p.type,p.mut,false,true).id);
      const body=this.block('}');
      if (!body.returns && fn.type!=='void') this.fail('function may fall through','E_TYPE');
      out+='function '+fn.id+'('+names.join(',')+'){\n'+body.code+'}\n';
    }
    const visit=(fn,depth)=>{
      if (fn.height===0 || depth+(fn.height??1)>64) this.fail('recursive or deep call graph');
      if (fn.height) return fn.height;
      fn.height=0;
      let height=1;
      for (const child of fn.calls) height=Math.max(height,1+visit(child,depth+1));
      return fn.height=height;
    };
    for (const fn of this.functions.values()) visit(fn,0);
    return out+'function main(){ top=0; panic_code.value=0; return '+main.id+'(); }\n'+
      'return {exports:{main,panic_code}};\n}\n';
  }
}

export function compileDenseFP64(source,warn=()=>{}) {
  return new Dense(source,warn).emit();
}
