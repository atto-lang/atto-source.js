// Explicit, bounded attached-value source compiler. No host eval, dynamic property
// names, guest host-object arguments, native ABI, or zero-GC claim.
import {planContextualMake} from './contextual-struct-construction.mjs';
import {bindBundle,refineInferred} from './parametric-bundle.mjs';
const fail=message=>{throw new Error('E_ATTACHED_STRUCT: '+message)};
const demand=(v,m)=>{if(!v)fail(m)};
const MIN=-(1n<<63n),MAX=(1n<<63n)-1n;
const reserved=new Set('define struct type with constructor mtd mut int bool void const let val return self pub fnc main true false copy new actor class task await suspends import export use namespace module if else while for defer recover unsafe take share borrow move destroy free alloc ref deref unref'.split(' '));
function tokens(source){
  demand(typeof source==='string'&&source.length<=65536,'source limit');
  demand(new TextEncoder().encode(source).length<=65536,'byte limit');
  demand(!/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\u0085\u061c\u200e\u200f\u2028\u2029\u202a-\u202e\u2066-\u2069\ud800-\udfff]/u.test(source),'unsupported source controls');
  const out=[];out.lineBreaks=new Set();let i=0,lastEnd=0;
  while(i<source.length){
    const rest=source.slice(i);let m;
    if((m=/^[ \t\r\n]+/.exec(rest))){i+=m[0].length;continue}
    if(rest.startsWith('//')){i+=2;while(i<source.length&&!/[\r\n]/.test(source[i]))i++;continue}
    if(rest.startsWith('/*')){i+=2;let d=1;while(i<source.length&&d){if(source.startsWith('/*',i)){demand(++d<=64,'comment depth');i+=2}else if(source.startsWith('*/',i)){d--;i+=2}else i++}demand(!d,'unterminated comment');continue}
    m=/^(?:(?:copy|take)!(?=[ \t\r\n])|[A-Za-z_][A-Za-z0-9_]*|[0-9]+|\?\?=|\?=|\?\?|\?|::|->|<-|&&|\|\||==|!=|<=|>=|[{}\[\]().,;:=+*\-<>•])/.exec(rest);
    demand(m,'unsupported token at '+i);demand(m[0].length<=128,'token length');if(/[\r\n]/.test(source.slice(lastEnd,i)))out.lineBreaks.add(out.length);
    out.push(m[0]);i+=m[0].length;lastEnd=i;
    demand(out.length<=8192,'token budget');
  }
  return out;
}
const scalar=t=>t==='int'||t==='bool';
// Null is disjoint from both scalar representations (BigInt and Boolean).
const option=t=>t==='int?'||t==='bool?';
const accepts=(p,a)=>!!p&&(a.hole?!!p.fallback:a.type===p.type||(a.type==='?none'&&option(p.type)));
const val=(type,code)=>({type,code});
const prec=new Map([['||',1],['&&',2],['==',3],['!=',3],['<',4],['<=',4],['>',4],['>=',4],['+',5],['-',5],['*',6]]);
// Independent linear checker for compiler-owned functional graph certificates.
// Exact ranks are distance to the terminal, not merely an ordering hint.
// Owned storage ABI for synchronous embedders. acquire reserves one slot or
// throws before ownership passes. release consumes a ticket and must not throw.
// Tickets never enter guest values. Every invocation has a private owner stack.
const ownedPrelude=`export function main(storage){
const acquire=storage.acquire.bind(storage), release=storage.release.bind(storage);
const owners=new Array(128);
let count=0, failed=false, cleanupFailed=false, cleanupError;
function begin(size){
  const row=new Array(size).fill(undefined);
  const owner={row,tickets:new Array(size).fill(undefined),live:0};
  owners[count++]=owner;
  return row;
}
function init(row,slot,value){
  const owner=owners[count-1];
  const ticket=acquire(slot,value);
  owner.tickets[owner.live++]=ticket;
  row[slot]=value;
}
function destroy(owner){
  while(owner.live){
    const index=--owner.live;
    try{release(owner.tickets[index]);}
    catch(error){if(!cleanupFailed){cleanupFailed=true;cleanupError=error;}}
    owner.tickets[index]=undefined;
  }
}
function replace(old,next){
  for(let i=count-2;i>=0;i--){
    if(owners[i]?.row===old){
      const owner=owners[i];
      owners[i]=undefined;
      destroy(owner);
      if(cleanupFailed)throw cleanupError;
      return next;
    }
  }
  throw new Error("invalid storage owner");
}
function duplicate(value){
  const row=begin(value.length);
  for(let i=0;i<value.length;i++)init(row,i,value[i]);
  return row;
}`;

export function validateDelegationRanks(edges,ranks){
  demand(Array.isArray(edges)&&Array.isArray(ranks)&&edges.length===ranks.length&&edges.length>=1&&edges.length<=64,'invalid delegation certificate size');
  const n=edges.length;
  for(let i=0;i<n;i++){
    const e=edges[i],r=ranks[i];
    demand(Number.isInteger(e)&&e>=-1&&e<n&&Number.isInteger(r)&&r>=0&&r<n,'invalid delegation certificate entry');
    if(e===-1)demand(r===0,'invalid delegation terminal rank');
    else demand(Number.isInteger(ranks[e])&&ranks[e]>=0&&ranks[e]<n&&r===ranks[e]+1,'invalid delegation rank edge');
  }
}
// Locally scoped type variables range over int and bool only. Prefixes
// cannot occur in source identifiers. Alpha-rename the two scopes apart.
const variable=t=>typeof t==='string'&&t.startsWith('$');
function signaturesOverlap(left,right){
  if(left.length!==right.length)return false;
  const parents=new Map();
  function root(x){
    while(parents.has(x))x=parents.get(x);
    return x;
  }
  for(let i=0;i<left.length;i++){
    const l=left[i].type,r=right[i].type;
    if(!variable(l)&&!variable(r)){
      if(l!==r)return false;
      continue;
    }
    if((!variable(l)&&!scalar(l))||(!variable(r)&&!scalar(r)))return false;
    const a=root(variable(l)?l+'L':l),b=root(variable(r)?r+'R':r);
    if(a===b)continue;
    if(variable(a))parents.set(a,b);
    else if(variable(b))parents.set(b,a);
    else return false;
  }
  return true;
}
function bindSignature(member,slots){
  const types=new Map();
  const valid=slots.every((a,i)=>{
    const p=member.formals[i];
    if(!variable(p?.type))return accepts(p,a);
    if(!scalar(a.type))return false;
    if(!types.has(p.type))types.set(p.type,a.type);
    return types.get(p.type)===a.type;
  });
  if(!valid)return null;
  return variable(member.result)?{...member,result:types.get(member.result)}:member;
}
class Reader{
  constructor(source,delegation=false){this.delegation=delegation;this.t=tokens(source);this.i=0;this.templates=new Map();this.owners=new Map();this.values=new Map();this.code=[];this.nodes=0;this.members=0;this.seed=null;this.capture=null;this.array=null;}
  peek(){return this.t[this.i]}
  eat(t){if(this.peek()===t){this.i++;return true}return false}
  need(t){demand(this.eat(t),'expected '+t)}
  name(){const s=this.peek();demand(typeof s==='string'&&/^[A-Za-z_][A-Za-z0-9_]*$/.test(s)&&!reserved.has(s),'identifier');this.i++;return s}
  ownerName(n=this.name()){
    if(!this.templates.has(n))return n;
    this.need('<');
    const arg=this.ownerVar&&this.peek()===this.ownerVar?this.ownerArg:this.peek();
    demand(scalar(arg),'expected explicit scalar type argument');
    this.i++;this.need('>');
    return n+'<'+arg+'>';
  }
  type(){
    if(this.typeVars?.has(this.peek()))return '$'+this.name();
    if(this.ownerVar&&this.eat(this.ownerVar))return this.ownerArg;
    for(const t of ['int','bool'])if(this.eat(t))return t;
    const n=this.ownerName();
    demand(this.owners.has(n),'unknown/recursive nominal type');return n;
  }
  leaves(t){return scalar(t)?[{path:'',type:t}]:this.owners.get(t).leaves}
  formalType(){
    if(this.omission&&this.peek()==='Option'&&this.t[this.i+1]==='<'){
      this.i+=2;
      const inner=this.type();this.need('>');
      demand(scalar(inner),'scalar Option required');
      return inner+'?';
    }
    const t=this.type();
    if(!this.omission||!this.eat('?'))return t;
    demand(scalar(t),'scalar Option required');
    return t+'?';
  }
  literalDefault(type){
    if(option(type)&&this.eat('None'))return val(type,'null');
    const wrap=option(type)&&this.eat('Some');
    if(wrap)this.need('(');
    const token=this.peek();
    demand(token==='-'?/^[0-9]+$/.test(this.t[this.i+1]):/^(true|false|[0-9]+)$/.test(token),'literal default required');
    const value=this.atom(null,0);
    if(wrap)this.need(')');
    demand(value.type===(option(type)?type.slice(0,-1):type),'default type mismatch');
    return val(type,value.code);
  }
  omissionDefault(type,prior){
    if(option(type))return this.literalDefault(type);
    const params=new Map(prior.map((p,i)=>[p.name,val(p.type,'_p'+i)]));
    const start=this.i;
    const expr=this.expr({self:null,params,defaultExpression:true});
    demand(expr.type===type,'default type mismatch');
    if(this.i===start+1&&!params.has(this.t[start]))return val(type,expr.code);
    // Keep the checked expression in one helper. Calls pass already evaluated
    // earlier slots, never guest names, caller source or the receiver.
    const helper='_default'+this.code.length;
    const args=prior.map((_,i)=>'_p'+i);
    this.code.push('function '+helper+'('+args.join(',')+'){return '+expr.code+';}');
    return {type,helper};
  }
  formals(){
    this.need('(');
    const f=[];
    if(this.eat(')'))return f;
    do{
      const named=this.omission&&(this.t[this.i+1]===':'||(this.t[this.i+1]==='?'&&this.t[this.i+2]===':'));
      let type,name,omittable;
      if(named){
        name=this.name();omittable=this.eat('?');this.need(':');type=this.formalType();
      }else{
        type=this.formalType();name=this.name();omittable=this.eat('?');
      }
      demand(!f.some(x=>x.name===name)&&!this.owners.has(name),'duplicate formal');
      let fallback,none;
      if(this.eat('?=')||this.eat('??')){
        demand(option(type),'None default requires Option');
        none=this.literalDefault(type);
      }
      if(omittable){
        demand(this.omission&&(scalar(type)||option(type)),'scalar omission profile required');
        if(this.eat('??='))fallback=this.omissionDefault(type,f);
        else { demand(option(type),'omission default required');fallback=val(type,'null'); }
      }
      f.push({type,name,fallback,none});
      demand(f.length<=8&&f.reduce((n,x)=>n+(option(x.type)||variable(x.type)?1:this.leaves(x.type).length),0)<=8,'formal budget');
    }while(this.eat(','));
    this.need(')');
    return f;
  }
  // Positional lookup accepts omission only beyond the last required slot.
  // Named lookup binds sparse slots without enumerating presence subsets.
  indexMember(owner,name,member){
    if(!owner.calls.has(name))owner.calls.set(name,{next:new Map(),members:[],labels:new Map(),aligned:true});
    const family=owner.calls.get(name);
    if(member.generic||family.generic){
      for(const other of family.members){
        if(member.generic||other.generic)
          demand(!signaturesOverlap(member.formals,other.formals),'overlapping generic signature '+name);
      }
      family.generic=true;
    }
    family.members.push(member);
    member.formals.forEach(({name:label},i)=>{
      if((family.labels.has(label)&&family.labels.get(label)!==i)||
          (family.byIndex?.[i]!==undefined&&family.byIndex[i]!==label))family.aligned=false;
      family.labels.set(label,i);
      (family.byIndex??=[])[i]=label;
    });
    let node=family;
    const lastRequired=member.formals.findLastIndex(p=>!p.fallback);
    for(const [index,formal] of member.formals.entries()){
      if(index>lastRequired)node.omitted=node.omitted===undefined?member:null;
      if(!node.next.has(formal.type))node.next.set(formal.type,{next:new Map()});
      node=node.next.get(formal.type);
    }
    demand(!node.exact,'duplicate signature');
    node.exact=member;
  }
  resolveCall(owner,name,args,missing=name==='constructor'?'constructor identity':'method identity'){
    let node=owner.calls.get(name);
    if(node?.generic||args.some(a=>a.label!==undefined||a.type==='?none'||a.hole)){
      demand(node,missing);
      if(args.some(a=>a.label!==undefined))demand(node.aligned,'inconsistent labels');
      const slots=[];
      args.forEach((arg,i)=>{
        const j=arg.label===undefined?i:node.labels.get(arg.label);
        demand(j!==undefined,'unknown label '+arg.label);
        demand(slots[j]===undefined,'duplicate argument');
        slots[j]=arg;
      });
      const typed=node.members.map(c=>bindSignature(c,slots)).filter(Boolean);
      demand(typed.length,'argument type');
      const viable=typed.filter(c=>c.formals.every((p,i)=>slots[i]||p.fallback));
      demand(viable.length,'missing argument');
      const full=viable.filter(c=>c.formals.length===args.length&&!args.some(a=>a.hole));
      const choices=full.length?full:viable;
      demand(choices.length===1,'ambiguous overload '+name);
      const target=choices[0];
      if(args.some(a=>a.label!==undefined))args.source=args.filter(a=>!a.hole);
      args.splice(0,args.length,...target.formals.map((p,i)=>slots[i]&&!slots[i].hole?slots[i]:p.fallback));
      return target;
    }
    for(const arg of args)node=node?.next.get(arg.type);
    const target=node?.exact??node?.omitted;
    demand(target!==null,'ambiguous overload '+name+'('+args.map(a=>a.type).join(',')+')');
    if(!target&&node?.next.size&&this.omission)fail(missing+' (missing required parameter)');
    demand(target,this.omission?missing+' (argument type or arity)':missing);
    for(const formal of target.formals.slice(args.length))args.push(formal.fallback);
    return target;
  }
  callArgs(operand,scope=this.values){
    const args=[];
    let named=false;
    if(!this.eat(')')){
      do{
        demand(args.length<8,'argument limit');
        let label;
        if([':', '='].includes(this.t[this.i+1])){
          demand(this.omission,'named arguments require omission profile');
          label=this.name();this.i++;named=true;
        }else demand(!named,'positional after named');
        if(this.omission&&!scope.has(this.peek())&&['omit','_'].includes(this.peek())&&[',',')'].includes(this.t[this.i+1])){
          demand(!named,'named omission payload');this.i++;args.push({hole:true});continue;
        }
        const value=operand(args,label);
        args.push(label===undefined?value:{...value,label});
      }while(this.eat(','));
      this.need(')');
    }
    return args;
  }
  methodArgs(depth){return this.callArgs(()=>this.expr(null,1,depth))}
  emitCall(target,args,receiver){
    const prefix=receiver===undefined?[]:[receiver];
    const invoke=values=>{
      let omitted=0;
      const actual=values.map((code,i)=>{
        const p=target.formals[i];
        if(args[i]===p.fallback){omitted|=1<<i;return code;}
        return p.none?'(('+code+')??('+p.none.code+'))':code;
      });
      if(target.formals.some(p=>p.observesOmission))actual.push(String(omitted));
      return target.id+'('+prefix.concat(actual).join(',')+')';
    };
    if(args.some((a,i)=>a===target.formals[i].fallback&&a.helper)){
      // Stage supplied expressions once, in lexical order. Then bind slots
      // left to right, keeping explicit None distinct from omission.
      const supplied=args.source??args.filter((a,i)=>a!==target.formals[i].fallback);
      const names=supplied.map((_,i)=>'_input'+i);
      const bindings=[],slots=[];
      let omitted=0;
      for(const [i,p] of target.formals.entries()){
        const arg=args[i];
        let code;
        if(arg===p.fallback){
          omitted|=1<<i;
          code=arg.helper?arg.helper+'('+slots.join(',')+')':arg.code;
        }else{
          const input=names[supplied.indexOf(arg)];
          demand(input!==undefined,'unbound argument');
          code=p.none?'('+input+'??('+p.none.code+'))':input;
        }
        const slot='_slot'+i;
        bindings.push('const '+slot+'='+code+';');
        slots.push(slot);
      }
      if(target.formals.some(p=>p.observesOmission))slots.push(String(omitted));
      const body=bindings.join('')+'return '+target.id+'('+prefix.concat(slots).join(',')+');';
      return '(('+names.join(',')+')=>{'+body+'})('+supplied.map(a=>a.code).join(',')+')';
    }
    if(!args.source)return invoke(args.map(a=>a.code));
    // Stage supplied expressions before permuting slots or applying defaults.
    const names=args.source.map((_,i)=>'_named'+i);
    const body=invoke(args.map(a=>names[args.source.indexOf(a)]??a.code));
    return '(('+names.join(',')+')=>'+body+')('+args.source.map(a=>a.code).join(',')+')';
  }
  path(){let n=this.name();while(this.eat('.')){n+='.'+this.name();demand(n.length<=1024,'path budget')}return n}
  decl(){
    const named=this.peek()==='define';let name;if(this.eat('define')){this.need('struct');name=this.name()}else{this.need('type');name=this.name();this.need('=');this.need('struct')}
    demand(!this.owners.has(name)&&!this.templates.has(name),'duplicate owner/limit');
    if(named&&this.eat('<')){
      demand(this.genericOverloads,'generic overload profile disabled');
      const parameter=this.name();
      demand(!this.owners.has(parameter)&&!this.templates.has(parameter)&&parameter!==name&&parameter!=='Option','invalid owner parameter');
      this.need('>');
      this.templates.set(name,parameter);
      this.specializations(name,parameter,owner=>this.ownerBody(owner,named));
    }else this.ownerBody(name,named);
  }
  // One finite scalar parameter only. Check both substitutions even for
  // uncalled members so an unused specialization cannot hide a collision.
  specializations(name,parameter,parse){
    const start=this.i;
    let end;
    for(const arg of ['int','bool']){
      this.i=start;this.ownerVar=parameter;this.ownerArg=arg;
      parse(name+'<'+arg+'>');
      demand(end===undefined||end===this.i,'inconsistent generic declaration boundary');
      end=this.i;
    }
    this.ownerVar=this.ownerArg=null;
  }
  ownerBody(name,named){
    demand(this.owners.size<16,'duplicate owner/limit');
    const o={name,index:this.owners.size,fields:[],leaves:[],ctors:[],ctorKeys:new Set(),calls:new Map(),methods:new Map()};
    const close=named&&this.eat('as')?'end':'}';
    if(close==='}')this.need('{');
    while(!this.eat(close)){const type=this.type(),field=this.name();if(!this.eat(';'))demand(this.t.lineBreaks.has(this.i),'expected field terminator');demand(!o.fields.some(f=>f.name===field),'duplicate field');o.fields.push({name:field,type});for(const l of this.leaves(type))o.leaves.push({path:field+(l.path?'.'+l.path:''),type:l.type});demand(o.fields.length<=8&&o.leaves.length<=8,'leaf limit')}
    while(this.eat('with')){if(this.eat('{')){demand(this.peek()!=='}','empty attachment');while(!this.eat('}'))this.member(o)}else this.member(o)}
    this.owners.set(name,o);
  }
  // Experimental opt-in v2 subset: one exact sibling edge, no extra body.
  resolveDelegates(o){
    if(!o.ctors.some(c=>c.delegate))return;
    demand(o.ctors.length<=64,'invalid delegation certificate size');
    // Bind the original argument list before adding defaults. Check every
    // declaration, including unreachable cycles and omission ambiguities.
    const indices=new Map(o.ctors.map((ctor,i)=>[ctor,i]));
    const edges=o.ctors.map(c=>{
      if(!c.delegate)return -1;
      const args=c.delegate.slice();
      const selected=this.resolveCall(o,'constructor',args,'unresolved constructor delegation');
      c.boundDelegate=args;
      return indices.get(selected);
    });
    // Each vertex enters the active path at most once. Reuse a certified
    // suffix instead of traversing it once per predecessor.
    const ranks=edges.map(e=>e===-1?0:-1);
    const active=new Uint8Array(edges.length),path=new Uint8Array(edges.length);
    for(let start=0;start<edges.length;start++){
      let current=start,length=0;
      while(ranks[current]<0){
        demand(!active[current],'constructor delegation cycle');
        active[current]=1;
        path[length++]=current;
        current=edges[current];
      }
      let rank=ranks[current];
      while(length){
        const vertex=path[--length];
        ranks[vertex]=++rank;
        active[vertex]=0;
      }
    }
    validateDelegationRanks(edges,ranks);
    // Rebind every checked edge to its exact source signature before emission.
    for(let i=0;i<o.ctors.length;i++){
      const c=o.ctors[i],edge=edges[i];
      if(edge===-1){demand(!c.delegate,'missing delegation edge');continue;}
      const target=o.ctors[edge];
      demand(c.boundDelegate.length===target.formals.length&&target.formals.every((p,j)=>
        accepts(p,c.boundDelegate[j])&&c.boundDelegate[j]===(c.delegate.find((a,k)=>!a.hole&&(a.label===undefined?k===j:a.label===p.name))??p.fallback)),'delegation signature certificate mismatch');
      const params=c.formals.map((_,i)=>'_a'+i);if(c.formals.some(p=>p.observesOmission))params.push('_omitted');
      this.code.push('function '+c.id+'('+params.join(',')+'){return '+this.emitCall(target,c.boundDelegate)+';}');
    }
  }
  // Keep the fieldwise fast path only for syntactically direct formal copies.
  // Every other body must pass the existing checked scalar initialization
  // parser; this lookahead is not a proof or a new initialization authority.
  constructorNeedsCheckedBody(formals){
    const names=new Set(formals.map(p=>p.name));
    for(let i=this.i;i<this.t.length;i+=6){
      if(this.t[i]==='}')return false;
      if(this.t[i]!=='self'||this.t[i+1]!=='.'||this.t[i+3]!=='='||
         !names.has(this.t[i+4])||this.t[i+5]!==';')return true;
    }
    return true;
  }
  constructorBranchBody(o,env,initialized,budget,depth=0){
    demand(depth<16,'constructor branch depth');
    const body=[];
    while(!this.eat('}')){
      demand(++budget.statements<=64,'constructor statement budget');
      if(this.eat('if')){
        const condition=this.expr({...env,initialized});
        demand(condition.type==='bool','constructor condition type');
        this.need('{');
        const yes=this.constructorBranchBody(o,env,initialized,budget,depth+1);
        let no={initialized,code:''};
        if(this.eat('else')){
          this.need('{');
          no=this.constructorBranchBody(o,env,initialized,budget,depth+1);
        }
        demand(yes.initialized===no.initialized,'constructor branches initialize different fields');
        initialized=yes.initialized;
        body.push('if('+condition.code+'){'+yes.code+'}else{'+no.code+'}');
        continue;
      }
      demand(this.peek()!=='constructor','delegation must be first');
      this.need('self');this.need('.');
      const field=this.name(),slot=o.fields.findIndex(x=>x.name===field);
      demand(slot>=0,'unknown constructor field');
      const bit=1<<slot;
      demand((initialized&bit)===0,'duplicate constructor initialization');
      this.need('=');
      const value=this.expr({...env,initialized});
      if(this.peek()!=='}'||!this.t.lineBreaks.has(this.i))this.need(';');
      demand(value.type===o.fields[slot].type,'constructor field type');
      body.push(this.owned?'init(_self,'+slot+','+value.code+');':'_self['+slot+']='+value.code+';');
      initialized|=bit;
    }
    return {initialized,code:body.join('')};
  }
  // Collect nominal owners first so a declaration can precede its owner.
  externalMember(){
    const named=this.eat('define');
    const visible=this.eat('pub');
    const kind=this.peek();
    demand(kind==='constructor'||kind==='mtd','expected constructor or mtd');
    this.i++;
    if(named)this.need('on');
    else { demand(kind==='constructor','expected owner header');this.need('('); }
    const owner=this.name();
    let parameter;
    if(this.genericOverloads&&this.eat('<')){parameter=this.name();this.need('>');}
    if(!named)this.need(')');
    else if(kind==='constructor')this.eat('with');
    const start=this.i;
    while(this.peek()!=='{'){
      demand(this.peek()!==undefined&&this.peek()!=='define','missing member body');
      this.i++;
    }
    this.need('{');
    let depth=1;
    while(depth){
      demand(this.peek()!==undefined,'unterminated member body');
      const token=this.t[this.i++];
      if(token==='{')depth++;
      if(token==='}')depth--;
    }
    return {owner,parameter,kind,start,end:this.i,visible,legacy:!named};
  }
  declarations(){
    const pending=[];
    while(['define','type','constructor'].includes(this.peek())||(this.peek()==='pub'&&this.t[this.i+1]==='constructor')){
      if(this.peek()==='type'&&this.t[this.i+2]==='='&&this.t[this.i+3]==='<'){
        this.seedBundle();
        continue;
      }
      demand(!this.seed,'nominal declarations must precede seed');
      if(this.peek()!=='type'&&!(this.peek()==='define'&&this.t[this.i+1]==='struct'))pending.push(this.externalMember());
      else this.decl();
    }
    const resume=this.i;
    for(const item of pending){
      this.i=item.start;
      const attach=name=>{
      const owner=this.owners.get(name);
      demand(owner,'unknown member owner');
      this.member(owner,item.kind,item.legacy);
      demand(this.i===item.end,'invalid member boundary');
      if(item.kind==='constructor')owner.ctors.at(-1).pub=item.visible;
      else [...owner.methods.values()].at(-1).pub=item.visible;
      };
      if(item.parameter){
        demand(this.templates.get(item.owner)===item.parameter,'generic owner mismatch');
        this.specializations(item.owner,item.parameter,attach);
      }else attach(item.owner);
    }
    this.i=resume;
    for(const owner of this.owners.values()){
      // A field-only owner admits positional braces. Calls still require a constructor.
      for(const ctor of owner.ctors)this.indexMember(owner,'constructor',ctor);
      this.resolveDelegates(owner);
      for(const method of owner.methods.values())this.indexMember(owner,method.name,method);
    }
  }
  methodFormals(o){
    this.typeVars=new Set();
    if(this.eat('<')){
      demand(this.genericOverloads,'generic overload profile disabled');
      do{
        const n=this.name();
        demand(n!==o.name&&n!==this.ownerVar&&!this.templates.has(n)&&!this.owners.has(n)&&!this.typeVars.has(n)&&n!=='Option','invalid type parameter');
        this.typeVars.add(n);
        demand(this.typeVars.size<=8,'type parameter limit');
      }while(this.eat(','));
      this.need('>');
    }
    const f=this.formals();
    for(const n of this.typeVars)demand(f.some(p=>p.type==='$'+n),'uninferable type parameter');
    return f;
  }
  member(o,kind=null,legacy=false){
    demand(++this.members<=64,'member limit');
    if(kind==='constructor'||(!kind&&this.eat('constructor'))){
      const f=this.formals(),assign=new Map(),key=f.map(x=>x.type).join(',');
      demand(!o.ctorKeys.has(key),'duplicate constructor');
      o.ctorKeys.add(key);
      if(legacy&&this.eat(':'))this.need('self');
      this.need('{');
      if(this.eat('constructor')){
        demand(this.delegation,'constructor delegation profile disabled');
        this.need('(');const env={self:null,params:new Map(f.map((p,i)=>[p.name,{...val(p.type,'_a'+i),formal:p,bit:p.fallback?1<<i:0}]))};
        const args=this.callArgs(()=>this.expr(env),env.params);
        this.need(';');demand(this.eat('}'),'delegation must be the only executable statement');
        o.ctors.push({formals:f,id:'_c'+o.index+'_'+o.ctors.length,delegate:args});return;
      }
      if(this.owned||f.some(p=>option(p.type))||this.constructorNeedsCheckedBody(f)){
        demand(o.fields.every(field=>scalar(field.type))&&f.every(p=>scalar(p.type)||option(p.type)),'checked constructor requires scalar fields and formals');
        const id='_c'+o.index+'_'+o.ctors.length,params=f.map((_,i)=>'_a'+i);
        const env={self:o,params:new Map(f.map((p,i)=>[p.name,{...val(p.type,params[i]),formal:p,bit:p.fallback?1<<i:0}]))};
        const body=this.constructorBranchBody(o,env,0,{statements:0});
        demand(body.initialized===(1<<o.fields.length)-1,'missing initialization');
        if(f.some(p=>p.observesOmission))params.push('_omitted');
        const allocation=this.owned?'begin('+o.fields.length+')':'[]';
        this.code.push('function '+id+'('+params.join(',')+'){const _self='+allocation+';'+body.code+'return _self;}');
        o.ctors.push({formals:f,id,branch:true});return;
      }
      while(!this.eat('}')){demand(this.peek()!=='constructor','delegation must be first');this.need('self');this.need('.');const field=this.name();this.need('=');const param=this.name();this.need(';');const a=o.fields.find(x=>x.name===field),j=f.findIndex(x=>x.name===param);demand(!assign.has(field),'duplicate initialization');demand(a&&j>=0&&a.type===f[j].type,'invalid initialization');assign.set(field,j)}
      demand(assign.size===o.fields.length,'missing initialization');
      const id='_c'+o.index+'_'+o.ctors.length;
      const params=f.map((_,i)=>'_a'+i);
      const slots=[];for(const field of o.fields){const j=assign.get(field.name);if(scalar(field.type))slots.push(params[j]);else for(let k=0;k<this.leaves(field.type).length;k++)slots.push(params[j]+'['+k+']')}
      if(f.some(p=>p.observesOmission))params.push('_omitted');
      this.code.push('function '+id+'('+params.join(',')+'){return ['+slots.join(',')+'];}');o.ctors.push({formals:f,id,fieldParams:o.fields.map(field=>assign.get(field.name))});return;
    }
    const mut=!kind&&this.eat('mut');if(!kind)this.need('mtd');let name,f,result;
    if(['int','bool','void'].includes(this.peek())){result=this.peek();this.i++;demand(this.eat('•')||this.eat('<-')||this.eat('*'),'return marker');name=this.name();f=this.methodFormals(o)}
    else{name=this.name();f=this.methodFormals(o);demand(this.eat('->')||this.eat(':'),'result marker');result=this.eat('void')?'void':this.type()}
    const generic=this.typeVars.size>0;
    this.typeVars=null;
    const key=name+":" +f.map(x=>x.type).join(",");
    demand(!o.methods.has(key),'duplicate method signature');
    demand(f.every(x=>scalar(x.type)||option(x.type)||variable(x.type)),'method profile');demand(o.leaves.length+f.length<=8,'method frame budget');
    const env={self:o,params:new Map(f.map((x,i)=>[x.name,{...val(x.type,'_a'+i),formal:x,bit:x.fallback?1<<i:0}]))};const id='_m'+o.index+'_'+o.methods.size;const params=['_self',...f.map((_,i)=>'_a'+i)];let body=[];
    this.need('{');
    if(mut){demand(result==='void','mutable result');while(!this.eat('}')){if(this.eat('return')){this.need(';');this.need('}');break}this.need('self');this.need('.');const path=this.path(),i=o.leaves.findIndex(l=>l.path===path);demand(i>=0,'unknown field');this.need('=');const e=this.expr(env);this.need(';');demand(e.type===o.leaves[i].type,'mutation type');body.push('_self['+i+']='+e.code+';');demand(body.length<=16,'write budget')}demand(body.length,'empty mutable method')}
    else{demand(scalar(result)||variable(result),'readonly profile');this.need('return');const e=this.expr(env);demand(e.type===result,'return type');this.need(';');this.need('}');body.push('return '+e.code+';')}
    o.methods.set(key,{name,id,mut,result,formals:f,generic});
    if(f.some(p=>p.observesOmission))params.push('_omitted');
    this.code.push('function '+id+'('+params.join(',')+'){'+body.join('')+'}');
  }
  expr(env,min=1,depth=0){
    demand(depth<32&&++this.nodes<=1024,'expression budget');let a=this.atom(env,depth+1),links=0;
    while((prec.get(this.peek())??0)>=min){demand(++links<=16,'operator chain');const op=this.peek(),p=prec.get(op);this.i++;const b=this.expr(env,p+1,depth+1);const optionEq=['==','!='].includes(op)&&((option(a.type)&&(a.type===b.type||b.type==='?none'))||(option(b.type)&&a.type==='?none'));
      demand(optionEq||(a.type===b.type&&(scalar(a.type)||(variable(a.type)&&['==','!='].includes(op)))),'operand types');let result;
      if(['+','-','*'].includes(op)){demand(a.type==='int','integer operator');result=val('int','_checked(('+a.code+')'+op+'('+b.code+'))')}
      else if(['&&','||'].includes(op)){demand(a.type==='bool','boolean operator');result=val('bool','(('+a.code+')'+op+'('+b.code+'))')}
      else{demand(['==','!='].includes(op)||a.type==='int','comparison type');result=val('bool','(('+a.code+')'+(op==='=='?'===':op==='!='?'!==':op)+'('+b.code+'))')}a=result;
    }return a
  }
  atom(env,depth){
    const intrinsic=this.omission&&!(env?.params??this.values).has(this.peek());
    if(intrinsic&&this.eat('None'))return val('?none','null');
    if(intrinsic&&this.peek()==='Some'&&this.t[this.i+1]==='('){
      this.i+=2;
      const inner=this.expr(env,1,depth);this.need(')');
      demand(scalar(inner.type),'scalar Some payload required');
      return val(inner.type+'?',inner.code);
    }
    if(this.eat('(')){const a=this.expr(env,1,depth);this.need(')');return a}
    if(this.eat('-')){if(this.peek()==='9223372036854775808'){this.i++;return val('int','(-9223372036854775808n)')}const a=this.expr(env,7,depth);demand(a.type==='int','negative type');return val('int','_checked(-('+a.code+'))')}
    if(this.eat('true'))return val('bool','true');if(this.eat('false'))return val('bool','false');
    if(/^[0-9]+$/.test(this.peek()??'')){const n=this.peek();this.i++;demand(n.length<=19&&BigInt(n)<=MAX,'integer range');return val('int',BigInt(n).toString()+'n')}
    if(env){
      if(this.eat('self')){demand(!env.defaultExpression,'self unavailable in default');demand(env.self,'self unavailable during constructor delegation');demand(this.peek()==='.'||env.initialized===undefined,'constructor self escape');this.need('.');const path=this.path(),i=env.self.leaves.findIndex(l=>l.path===path);demand(i>=0,'unknown self leaf');demand(env.initialized===undefined||(env.initialized&(1<<i))!==0,'constructor read before initialization');return val(env.self.leaves[i].type,'_self['+i+']')}
      const n=this.name();demand(env.params.has(n),'unknown parameter');const param=env.params.get(n);
      if(this.omission&&this.eat('is')){
        this.need('omitted');demand(param.bit,'required parameter has no omission provenance');
        param.formal.observesOmission=true;
        return val('bool','((_omitted&'+param.bit+')!==0)');
      }
      return param
    }
    const n=this.name();
    if(this.array&&(n===this.seed.name||n===this.capture.name)){
      this.need('.');this.need('size');return val('int',String(n===this.seed.name?this.seed.size:this.capture.size)+'n');
    }
    if(this.array&&n===this.array.name){
      this.need('.');this.need('columns');this.need('.');const field=this.path(),slot=this.array.fields.indexOf(field);
      demand(slot>=0,'unknown array column');const row=this.fixedIndex(this.array.size);
      return val('int',this.array.id+'['+this.arrayOffset(slot,row)+']');
    }
    const v=this.values.get(n);demand(v,'unknown value');const o=this.owners.get(v.type);
    this.need('.');const first=this.name();
    if(this.eat('(')){const args=this.methodArgs(depth),m=this.resolveCall(o,first,args);demand(!m.mut,'readonly method');return val(m.result,this.emitCall(m,args,v.code))}
    let path=first;while(this.eat('.'))path+='.'+this.name();
    const i=o.leaves.findIndex(l=>l.path===path);demand(i>=0,'unknown field');return val(o.leaves[i].type,v.code+'['+i+']')
  }
  operand(){const v=this.values.get(this.peek());if(v&&this.t[this.i+1]!=='.'){this.i++;return val(v.type,v.code)}return this.expr(null)}
  makeValue(expected,depth=0,destination=false){
    demand(!this.delegation,'contextual braces unavailable in constructor delegation profile');
    demand(depth<16&&++this.nodes<=1024,'contextual construction depth/node budget');
    this.need('make');const type=this.peek()==='{'?expected:this.name();
    const o=this.owners.get(type);demand(o&&(!expected||expected===type),'missing or incompatible expected nominal owner');
    this.need('{');const entries=[];
    if(!this.eat('}')){do{
      demand(entries.length<8,'field budget');const name=this.name(),field=o.fields.find(f=>f.name===name);
      demand(field&&!entries.some(e=>e.name===name),'unknown or duplicate contextual field');this.need(':');
      if(this.peek()==='new')fail('reference construction cannot initialize an attached value struct');
      const nested=this.peek()==='make'&&(this.t[this.i+1]==='{'||this.t[this.i+2]==='{');
      const value=nested?this.makeValue(field.type,depth+1,destination):this.operand();
      demand(value.type===field.type,'contextual field type mismatch');entries.push({name,type:value.type,code:value.code,leaves:value.leaves});
    }while(this.eat(','));this.need('}')}
    demand(!o.ctors.some(c=>c.branch),'contextual braces unavailable for branch constructor owner');
    const plan=planContextualMake(o,entries);
    // Every level must select a unique bijective fieldwise constructor.
    // Flatten nested value leaves in lexical initializer order; existing
    // values are snapshotted as scalars, not aliased or cloned as row arrays.
    if(destination){
      demand(o.leaves.every(f=>f.type==='int'),'direct row requires int leaves');
      const leaves=[];
      for(const e of entries){
        if(e.type==='int'){leaves.push({name:e.name,code:e.code});continue}
        const child=e.leaves??this.leaves(e.type).map((l,i)=>({name:l.path,code:e.code+'['+i+']'}));
        for(const l of child)leaves.push({name:e.name+'.'+l.name,code:l.code});
      }
      demand(leaves.length===o.leaves.length&&new Set(leaves.map(l=>l.name)).size===leaves.length&&leaves.every(l=>o.leaves.some(f=>f.path===l.name)),'invalid flattened row');
      return {type,leaves};
    }
    const params=entries.map((_,i)=>'_f'+i);
    return val(type,'(('+params.join(',')+')=>'+plan.id+'('+plan.order.map(i=>params[i]).join(',')+'))('+entries.map(e=>e.code).join(',')+')');
  }
  // Count the complete syntactic argument list before contextual inference.
  // Nested delimiters and comments are already tokenized. This scan never
  // parses or evaluates an initializer, and consumes no input.
  constructorArity(layout){
    if(this.peek()===')')return 0;
    const stack=[];let count=1,content=false;
    for(let i=this.i;i<this.t.length;i++){
      const token=this.t[i];
      if(token==='('||token==='{'){stack.push(token==='('?')':'}');content=true;demand(stack.length<=64,'constructor argument depth');continue}
      if(token===')'||token==='}'){
        if(stack.length){demand(stack.pop()===token,'constructor argument delimiter');continue}
        demand(token===')'&&content,'constructor argument delimiter');return count;
      }
      if(!stack.length&&!content&&[':', '='].includes(this.t[i+1]))layout.named=true;
      if(token===','&&!stack.length){demand(content&&++count<=8,'constructor argument limit');content=false;continue}
      content=true;
    }
    fail('unterminated constructor arguments');
  }
  constructorOperand(owner,prior,arity,label,layout){
    if(this.peek()==='new')fail('reference construction cannot initialize an attached value argument');
    if(this.shapeAhead())
      return this.nestedShape(0);
    if(this.peek()!=='make'||(this.t[this.i+1]!=='{'&&this.t[this.i+2]!=='{'))return this.operand();
    // Only context shared by all viable prefix signatures may supply an
    // omitted owner. Later arguments never retroactively guess its identity.
    if(label!==undefined){
      const family=owner.calls.get('constructor');
      demand(family.aligned,'inconsistent labels');
      const index=family.labels.get(label);
      demand(index!==undefined,'unknown label '+label);
      // Prior arguments can constrain the nominal owner. Never inspect
      // later argument values or use labels to choose between signatures.
      const viable=family.members.filter(c=>c.formals.length>=arity&&
        c.formals.filter(f=>!f.fallback).length<=arity&&prior.every((a,k)=>
          accepts(c.formals[a.label===undefined?k:family.labels.get(a.label)],a)));
      const expected=new Set(viable.map(c=>c.formals[index]?.type).filter(Boolean));
      if(this.t[this.i+1]==='{')demand(expected.size===1,'ambiguous contextual constructor argument owner');
      return this.makeValue(expected.size===1?[...expected][0]:null);
    }
    const viable=owner.ctors.filter(c=>c.formals.length>=arity&&(layout.named?c.formals.filter(f=>!f.fallback).length<=arity:c.formals.slice(arity).every(f=>f.fallback))&&c.formals.length>prior.length&&prior.every((a,i)=>accepts(c.formals[i],a)));
    const expected=new Set(viable.map(c=>c.formals[prior.length].type));
    if(this.t[this.i+1]==='{')demand(expected.size===1,'ambiguous or missing contextual constructor argument owner');
    const made=this.makeValue(expected.size===1?[...expected][0]:null);
    demand(expected.has(made.type),'contextual constructor argument type mismatch');
    return made;
  }
  bundleName(){const n=this.name();demand(!this.owners.has(n)&&!this.values.has(n)&&!['Array','infer','from','make','size','layout','T','Option','Result','Pointer','Vector','List','Map','Set','String','Symbol','Future','Channel'].includes(n),'invalid bundle identifier');return n}
  sizeLiteral(){const n=this.peek();demand(/^[0-9]+$/.test(n??'')&&n.length<=4&&Number(n)<=1024,'invalid fixed array size');this.i++;return Number(n)}
  layoutLiteral(){const kind=this.name();if(kind==='aos'||kind==='soa')return kind;demand(kind==='aosoa','invalid layout');this.need('(');const lanes=this.sizeLiteral();demand(lanes>=1,'invalid AoSoA lane count');this.need(')');return 'aosoa('+lanes+')'}
  seedBundle(){
    demand(!this.seed,'only one seed bundle');this.need('type');const name=this.bundleName();this.need('=');this.need('<');const args=[];
    do{demand(args.length<3,'bundle formal limit');const key=this.name();this.need('=');const value=key==='size'?this.sizeLiteral():key==='layout'?this.layoutLiteral():this.name();args.push([key,value])}while(this.eat(','));
    this.need('>');this.need(';');
    const schema=[{name:'T',accepts:n=>this.owners.has(n)},{name:'size',accepts:n=>Number.isInteger(n)&&n>=0&&n<=1024},{name:'layout',accepts:n=>n==='soa'||n==='aos'||/^aosoa\([1-9][0-9]{0,3}\)$/.test(n)&&Number(n.slice(6,-1))<=1024}];
    const values=bindBundle(schema,[],args,'application');demand(values.length===3,'incomplete seed bundle');const o=Object.fromEntries(values);
    demand(this.owners.get(o.T).leaves.every(f=>f.type==='int'),'only int array leaves');this.seed={name,schema,values,...o};
  }
  fixedIndex(size){this.need('[');const i=this.sizeLiteral();this.need(']');demand(i<size,'array bounds');return i}
  arrayOffset(field,row){const a=this.array;demand(field>=0&&field<a.fields.length&&row>=0&&row<a.size,'array cell bounds');if(a.lanes)return Math.floor(row/a.lanes)*a.fields.length*a.lanes+field*a.lanes+row%a.lanes;return a.layout==='soa'?field*a.size+row:row*a.fields.length+field}
  bindArray(){
    demand(this.seed&&!this.array,'one seeded array required');this.need('let');const name=this.bundleName();demand(name!==this.seed.name,'array conflicts with seed');this.need(':');this.need('Array');this.need('<');this.need('infer');const capture=this.bundleName();demand(capture!==name&&capture!==this.seed.name,'bundle capture collision');this.need('from');this.need(this.seed.name);this.need('>');this.need('=');this.need('[');
    const rows=[];if(!this.eat(']')){do{demand(rows.length<1024,'array row limit');demand(this.peek()==='make','inline array requires value construction');rows.push(this.makeValue(this.seed.T,0,true).leaves)}while(this.eat(','));this.need(']')}
    let values=this.seed.values;if(this.eat('with')){this.need('{');this.need('size');this.need('=');values=this.eat('infer')?refineInferred(this.seed.schema,this.seed.values,[],['size'],[['size',rows.length]]):bindBundle(this.seed.schema,this.seed.values,[['size',this.sizeLiteral()]],'refinement');this.need('}')}
    this.need(';');const {size,layout}=Object.fromEntries(values);demand(size===rows.length,'fixed size must equal explicit row count');
    const fields=this.owners.get(this.seed.T).leaves.map(f=>f.path),id='_array';const lanes=layout.startsWith('aosoa(')?Number(layout.slice(6,-1)):0;this.capture={name:capture,size};this.array={name,id,fields,size,layout,lanes};
    const physicalRows=lanes?Math.ceil(size/lanes)*lanes:size;
    demand(physicalRows*fields.length<=16384,'array physical cell budget');
    let code='const '+id+'=new BigInt64Array('+physicalRows*fields.length+');';
    for(const [row,entries] of rows.entries()){
      // Evaluate every initializer exactly once in written order, before any
      // store for that row. The destination is private until initialization
      // finishes; do not create an intermediate row array or invoke a ctor.
      code+='{';
      for(const [i,e] of entries.entries())code+='const _f'+i+'='+e.code+';';
      for(const [i,e] of entries.entries())code+=id+'['+this.arrayOffset(fields.indexOf(e.name),row)+']=_f'+i+';';
      code+='}';
    }
    return code;
  }
  mutateArray(){const a=this.array;this.need(a.name);const row=this.fixedIndex(a.size);this.need('.');const field=a.fields.indexOf(this.path());demand(field>=0,'unknown array field');this.need('+');this.need('=');const delta=this.expr(null);demand(delta.type==='int','array mutation type');this.need(';');const cell=a.id+'['+this.arrayOffset(field,row)+']';return cell+'=_checked('+cell+'+('+delta.code+'));'}
  bind(){
    if(this.peek()!=='const'&&this.t[this.i+2]===':'&&this.t[this.i+3]==='Array'){demand(!this.owned,'owned storage excludes arrays');return this.bindArray();}
    const rebind=!this.eat('const')&&!this.eat('val');
    if(rebind)this.need('let');
    const mut=this.eat('mut');
    let name=this.name(),annotation=null;if(this.eat(':')){annotation=this.type();demand(this.owners.has(annotation),'expected nominal value type')}else if(this.templates.has(name)||this.owners.has(name)){annotation=this.ownerName(name);name=this.name()}
    demand(!this.values.has(name)&&!this.templates.has(name)&&!this.owners.has(name)&&name!==this.seed?.name&&name!==this.capture?.name&&name!==this.array?.name&&this.values.size<64,'binding identity/limit');this.need('=');const rhs=this.bindingValue(annotation,true);
    demand(!annotation||annotation===rhs.type,'binding nominal identity');this.need(';');
    const id='_v'+this.values.size;this.values.set(name,{type:rhs.type,code:id,mut,rebind});
    return (rebind?'let ':'const ')+id+'='+rhs.code+';'
  }
  // Only qualified positional braces select direct field initialization.
  shapeValue(o,depth=0){
    demand(depth<16,'shape nesting limit');
    this.need('{');
    // A fieldless owner consumes no operands. It still has a nominal identity.
    const slots=[];
    let mismatch;
    for(const [index,field] of o.fields.entries()){
      demand(this.peek()!=='}','field count mismatch: missing positional fields');
      if(index)this.need(',');
      const value=this.shapeAhead()
        ?this.nestedShape(depth+1):this.operand();
      if(value.type!==field.type)mismatch??=scalar(field.type)?'shape field type mismatch':'shape field type mismatch: field owner';
      // Flatten a fresh snapshot, evaluating each operand exactly once.
      slots.push(scalar(field.type)?value.code:'...('+value.code+')');
    }
    demand(this.eat('}'),'field count mismatch: extra positional fields');
    if(mismatch)fail(mismatch);
    return val(o.name,'['+slots.join(',')+']');
  }
  shapeAhead(){
    const j=this.i+(this.templates.has(this.peek())?4:1);
    return this.t[j]==='::'&&this.t[j+1]==='make'&&this.t[j+2]==='{';
  }
  nestedShape(depth){
    const owner=this.owners.get(this.ownerName());
    demand(owner,'unknown shape owner');
    this.need('::');this.need('make');
    return this.shapeValue(owner,depth);
  }
  bindingValue(annotation,fresh=false){
    if(this.owned&&this.eat('take!')){
      demand(fresh,'take requires a fresh binding');
      const source=this.name(),prior=this.values.get(source);
      demand(prior,'take requires a live owner');
      // Tombstone the name without recycling its emitted local or storage.
      this.values.set(source,null);
      return {type:prior.type,code:prior.code};
    }
    const copy=this.eat('copy!');let type,code;
    // Contextual make before an explicit nominal owner and parenthesized arguments.
    // Keep make(...) as an ordinary owner spelling and make {...} as the legacy profile.
    const explicitMake=this.peek()==='make'&&/^[A-Za-z_][A-Za-z0-9_]*$/.test(this.t[this.i+1]??'')&&
      (['(','::'].includes(this.t[this.i+2])||(this.templates.has(this.t[this.i+1])&&this.t[this.i+2]==='<'));
    const prior=this.values.get(this.peek());
    if(this.peek()==='new')fail('reference construction cannot initialize an attached value struct');
    if(this.peek()==='make' && (this.t[this.i+1]==='{' || this.t[this.i+2]==='{')){
      demand(!this.owned,'owned storage requires constructor');demand(!copy,'copy operand');const made=this.makeValue(annotation);type=made.type;code=made.code;
    }
    else if(!explicitMake&&prior&&this.t[this.i+1]!=='.'){this.i++;type=prior.type;code=this.owned?'duplicate('+prior.code+')':prior.code+'.slice()'}
    else{demand(!copy,'copy operand');if(explicitMake)this.need('make');type=this.ownerName();const o=this.owners.get(type);demand(o,'unknown owner');
      // Parentheses continue through normal overload resolution.
      if(this.eat('::')){
        demand(!explicitMake,'cannot combine prefix and qualified construction');
        demand(this.peek()!=='new','::new requires an identity class');
        this.need('make');
        if(this.peek()==='{'){demand(!this.owned,'owned storage requires constructor');return this.shapeValue(o);}
      }
      this.need('(');
      demand(o.ctors.length,'constructor identity');
      const layout={named:false},arity=this.constructorArity(layout);
      const args=this.callArgs((prior,label)=>this.constructorOperand(o,prior,arity,label,layout));
      code=this.emitCall(this.resolveCall(o,'constructor',args),args);
    }
    return {type,code};
  }
  // `set name <- value`, whose arrow may be one token or two. `name = value` is an error.
  updateAhead(){
    if(this.t[this.i+1]==='=')fail('E_ASSIGN_NEEDS_ARROW: write `set '+this.peek()+' <- value` to give a variable a new value');
    if(this.peek()==='set'&&this.t[this.i+2]==='=')fail('E_ASSIGN_NEEDS_ARROW: write `set '+this.t[this.i+1]+' <- value` to give a variable a new value');
    return this.peek()==='set'&&(this.t[this.i+2]==='<-'||this.t[this.i+2]==='<'&&this.t[this.i+3]==='-');
  }
  reassign(){
    this.need('set');
    const name=this.name(),target=this.values.get(name);
    demand(target?.rebind,'immutable or unknown binding');
    if(!this.eat('<-')){this.need('<');this.need('-');}
    const rhs=this.bindingValue(target.type);
    demand(rhs.type===target.type,'replacement nominal identity');this.need(';');
    // JS evaluates the complete RHS before publishing the replacement.
    // Never mutate the existing row or install another binding's array.
    if(this.owned)return target.code+'=replace('+target.code+','+rhs.code+');';
    return target.code+'='+rhs.code+';';
  }
  invoke(){
    const n=this.name(),v=this.values.get(n);
    demand(v?.mut,'immutable receiver');this.need('.');
    const name=this.name();this.need('(');
    const args=this.methodArgs(0),m=this.resolveCall(this.owners.get(v.type),name,args);
    demand(m.mut,'mutable method');this.need(';');
    return this.emitCall(m,args,v.code)+';';
  }
  finish(){
    this.declarations();
    demand(this.owners.size,'owner required');this.eat('pub');this.need('fnc');this.need('main');this.need('(');this.need(')');demand(this.eat('->')||this.eat(':'),'main result');this.need('int');this.need('{');const statements=[];
    while(this.peek()!=='return'){demand(statements.length<128,'statement limit');statements.push((this.peek()==='let'||this.peek()==='val'||this.peek()==='const')?this.bind():this.array&&this.peek()===this.array.name?this.mutateArray():this.updateAhead()?this.reassign():this.invoke())}
    this.need('return');const e=this.expr(null);demand(e.type==='int','main result type');this.need(';');this.need('}');demand(this.i===this.t.length,'trailing source');
    return ['// Checked attached struct ESM v1; flattened private scalar values.',
      'function _checked(v){if(v<-(1n<<63n)||v>(1n<<63n)-1n)throw new RangeError("E_OVERFLOW");return v;}',
      ...(this.owned
        ?[ownedPrelude,...this.code,'try{'+statements.join('')+'return '+e.code+';}catch(error){failed=true;throw error;}finally{while(count){const owner=owners[--count];if(owner)destroy(owner);}if(!failed&&cleanupFailed)throw cleanupError;}}']
        :[...this.code,'export function main(){'+statements.join('')+'return '+e.code+';}'])].join('\n')+'\n';
  }
}
export function compileAttachedStruct(source,{constructorDelegation=false,omissionDefaults=false,genericOverloads=false,ownedScalarStorage=false}={}){
  const reader=new Reader(source,constructorDelegation===true);
  reader.owned=ownedScalarStorage===true;
  reader.genericOverloads=genericOverloads===true;
  reader.omission=omissionDefaults===true;
  return reader.finish();
}
