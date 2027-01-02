// Classes with integer fields. Objects made in this file never escape, so they
// become plain values. A pub class also keeps its fields, for the host.
// A method body is a list of steps, field writes and void calls, and then one return.
const REJECT='E_RECEIVER_FIELD: ';
const WRITE_OPERATORS=['=','<-','+=','-='];

// The classes of this file that need field storage: `private let` classes,
// `let int` classes with a method that writes, inline or not, and every
// `let int` class that is pub or has a pub field first.
export function scalarReceiverClasses(tokens){
  const at=i=>tokens[i]?.value,written=new Set(),classes=new Map();
  const writes=i=>at(i)==='mut'&&['self','this'].includes(at(i+1))||
    ['self','this'].includes(at(i))&&at(i+1)==='.'&&WRITE_OPERATORS.includes(at(i+3));
  for(let i=0;i<tokens.length;i++){
    if(at(i)==='class'&&['define','pub','private'].includes(at(i-1))){
      const name=at(i+1),pub=at(i-1)==='pub'||at(i-1)==='define'&&at(i-2)==='pub';
      let j=i+2;
      while(j<tokens.length&&at(j)!=='as')j++;
      const first=++j;
      for(let depth=0;j<tokens.length&&(depth||at(j)!=='end');j++){
        if(at(j)==='{')depth++;else if(at(j)==='}')depth--;
        if(writes(j))written.add(name);
      }
      const marked=['private','pub'].includes(at(first)),field=at(first+(marked?1:0))==='let'&&at(first+(marked?2:1))==='int';
      if(marked&&at(first+1)==='let'||pub&&field)written.add(name);
      if(field||!pub&&at(first)==='private')classes.set(name,i);
      i=j;
    }else if(at(i)==='mtd'&&at(i+1)==='('){
      let owner=null,writer=false;
      for(i+=2;i<tokens.length&&at(i)!==')';i++){
        if(at(i)==='mut')writer=true;
        else if(tokens[i].kind==='id'&&!['self','_'].includes(at(i)))owner=at(i);
      }
      while(i<tokens.length&&!['{','end'].includes(at(i)))i++;
      for(let depth=0;i<tokens.length;i++){
        if(at(i)==='{')depth++;else if(at(i)==='}'&&--depth<=0)break;
        if(writes(i))writer=true;
      }
      if(writer)written.add(owner);
    }
  }
  return new Set([...classes.keys()].filter(name=>written.has(name)));
}

// `{ set self.a <- e; self.b = e; self.reset(); return e; }` after the signature.
// Names are resolved later, because the class may follow the method.
export function readReceiverBody(p,fail,returnType){
  p.expect('{');
  const steps=[];
  for(;;){
    const set=p.eat('set');
    const receiver=p.fieldReceiver??'self';
    if(!set&&!(p.peek().value===receiver&&p.tokens[p.i+1]?.value==='.'))break;
    if(steps.length>=32)fail(REJECT+'update limit',p.peek());
    if(!set&&p.tokens[p.i+3]?.value==='('){
      const at=p.peek(),call=p.expression();
      if(call.kind!=='selfCall')fail(REJECT+'expected one method call as a statement',at);
      steps.push({kind:'call',call});
    }else{
      p.expect(receiver);p.expect('.');
      const destination=p.classIdentifier();
      if(!p.eat('<-'))p.expect('=');
      steps.push({kind:'set',destination,value:p.expression()});
    }
    p.expect(';');
  }
  let output=null;
  if(p.eat('return')||p.eat('^')){
    if(returnType!=='void')output=p.expression();
    p.expect(';');
  }else if(returnType!=='void')
    fail(REJECT+'expected field writes and then a return',p.peek());
  p.expect('}');
  return {steps,output};
}

const slot=(name,arity)=>name+'/'+arity;
const overloads=(methods,name)=>[...methods.values()].filter(m=>m.name===name);

// Checks one method against the fields of its class.
// Returns the methods it calls, and whether the call is in an `if` value.
function checkMethod(cls,method,fail){
  const {fields,methods}=cls.scalarReceiver,{name,params,paramTypes,returnType}=method,calls=[];
  const reject=reason=>fail(REJECT+reason+' in '+cls.name+'.'+name);
  if(!['int','void'].includes(returnType))reject('unsupported result type');
  if(paramTypes.some(type=>!['int','bool'].includes(type)))reject('unsupported parameter type');
  const field=key=>{if(!fields.has(key))reject('undeclared field '+key);return 'int';};
  function typeOf(e,depth=0,conditional=false){
    if(depth>128)reject('expression limit');
    const is=(inner,type,arm=conditional)=>{if(typeOf(inner,depth+1,arm)!==type)reject('expected '+type);};
    switch(e.kind){
      case 'int':case 'bool':return e.kind;
      case 'selfField':return field(e.name);
      case 'variable':
        if(!params.includes(e.name))reject('unresolved identifier '+e.name);
        return paramTypes[params.indexOf(e.name)];
      case 'neg':is(e.inner,'int');return 'int';
      case 'not':is(e.inner,'bool');return 'bool';
      case 'binary':
        if(!['+','-','*'].includes(e.op))reject('unsupported operator '+e.op);
        is(e.left,'int');is(e.right,'int');return 'int';
      case 'compare':is(e.left,'int');is(e.right,'int');return 'bool';
      case 'if':{
        is(e.condition,'bool',true);
        const type=typeOf(e.yes,depth+1,true);is(e.no,type,true);return type;
      }
      case 'selfCall':{
        const target=methods.get(slot(e.name,e.args.length));
        if(!target)reject((overloads(methods,e.name).length?'wrong number of arguments for ':'unknown method ')+e.name);
        if(target.target)reject('a handler factory cannot be called on self');
        if(e.args.some(a=>a.name!==null))reject('named arguments in a call on self are not implemented');
        e.args.forEach((a,i)=>is(a.expr,target.paramTypes[i]));
        calls.push({target,conditional});
        return target.returnType;
      }
    }
    reject('unsupported expression');
  }
  for(const step of method.steps){
    if(step.kind==='call'){
      if(typeOf(step.call)!=='void')reject('the value of '+step.call.name+' must be used');
      continue;
    }
    field(step.destination);
    if(typeOf(step.value)!=='int')reject('expected int');
  }
  if(method.output&&typeOf(method.output)!=='int')reject('expected int');
  return calls;
}

// Follows the calls between methods. `changes` means that a call may write a
// field, `exclusive` that it needs a writable object.
function checkCalls(cls,calls,fail){
  const done=new Set(),active=new Set();
  function visit(method){
    if(done.has(method))return;
    const label=cls.name+'.'+method.name;
    if(active.has(method))fail(REJECT+'methods that call themselves are not implemented: '+label,null,'E_UNSUPPORTED');
    active.add(method);
    const writes=method.steps.some(step=>step.kind==='set');
    method.changes=writes;method.exclusive=writes||method.receiver==='write';
    for(const {target,conditional} of calls.get(method)){
      visit(target);
      if(conditional&&target.changes)
        fail(REJECT+'an if value cannot call '+target.name+', which writes a field, in '+label,null,'E_UNSUPPORTED');
      method.changes||=target.changes;method.exclusive||=target.exclusive;
      // `(X self)` promises not to write. `(X)` leaves it to the body.
      if(method.receiver==='read'&&target.exclusive)
        fail('E_RECEIVER_READONLY: '+label+' calls '+target.name+', which needs a writable object, through a read-only receiver; write (mut self: '+cls.name+')');
    }
    if(method.receiver==='read'&&writes)
      fail('E_RECEIVER_READONLY: '+label+' writes a field through a read-only receiver; write (mut self: '+cls.name+')');
    active.delete(method);done.add(method);
  }
  for(const method of calls.keys())visit(method);
}

// Parse the complete declaration, including uncalled methods.
export function readScalarReceiver(parser,name,pub,fail){
  const p=parser,fields=new Map(),methods=new Map(),pubFields=new Set();
  const fieldStart=()=>['private','let'].includes(p.peek().value)||
    p.peek().value==='pub'&&p.tokens[p.i+1]?.value==='let';
  do {
    const visible=p.eat('pub');if(!visible)p.eat('private');
    p.expect('let');p.expect('int');
    const field=p.classIdentifier();
    if(field==='self'||fields.has(field))fail('E_RECEIVER_FIELD: duplicate or reserved field');
    p.expect('=');
    fields.set(field,p.integer(p.eat('-')));
    if(visible)pubFields.add(field);
    p.expect(';');
  }while(fieldStart());
  while(!p.eat('end')){
    if(methods.size>=256)fail('E_RECEIVER_FIELD: method limit');
    const pub=p.eat('pub');p.eatMethodMarker();
    const method=p.classIdentifier();
    if(fields.has(method)||method==='self')fail('E_RECEIVER_FIELD: duplicate member');
    p.expect('(');
    const {params,paramTypes,receiver,receiverName}=p.receiverParameters();
    const key=slot(method,params.length);
    if(methods.has(key))fail('E_RECEIVER_FIELD: duplicate member');
    if(!p.eat('->'))p.expect(':');
    if(p.unaryAliases.has(p.peek().value)){
      if(!pub||receiverName!=='self')fail('E_RECEIVER_CAPTURE: expected public self factory');
      if(params.length)fail('E_RECEIVER_CAPTURE: handler factory must be nullary');
      p.patternAliasUses.add(p.i++);
      p.expect('{');p.expect('return');
      const start=p.i;
      p.expect('self');p.expect('.');const target=p.classIdentifier();
      p.expect('::');p.expect('ref');
      for(let i=start;i<p.i-1;i++){
        const a=p.tokens[i],b=p.tokens[i+1];
        if(a.line!==b.line||a.col+a.value.length!==b.col)
          fail('E_CALLABLE_REF: expected contiguous bound reference');
      }
      p.expect(';');p.expect('}');
      methods.set(key,{name:method,pub:true,target,params,paramTypes,returnType:'unaryInt'});
      continue;
    }
    const returnType=p.eat('void')?'void':(p.expect('int'),'int');
    p.fieldReceiver=receiverName;
    try {
      methods.set(key,{name:method,pub,params,paramTypes,returnType,receiver,...readReceiverBody(p,fail,returnType)});
    } finally { delete p.fieldReceiver; }
  }
  return {name,pub,methods:[],scalarReceiver:{fields,methods,pubFields}};
}

// Adds a method declared outside its class.
export function attachReceiverMethod(cls,method,at,fail){
  const {fields,methods}=cls.scalarReceiver,{name}=method,key=slot(name,method.params.length);
  if(methods.has(key))fail('duplicate method name/arity '+cls.name+'.'+key,at);
  if(fields.has(name))fail(REJECT+'duplicate member '+name,at);
  if(methods.size>=256)fail(REJECT+'method limit',at);
  methods.set(key,method);
}

// Once every method is known: resolve names and forward references.
export function checkScalarReceiver(cls,fail){
  const {methods,pubFields}=cls.scalarReceiver,calls=new Map();
  if(!methods.size&&!pubFields.size)fail(REJECT+'missing method');
  for(const m of methods.values()){
    if(!m.target){calls.set(m,checkMethod(cls,m,fail));continue;}
    if(cls.pub)fail(REJECT+'a handler factory in a pub class is not implemented: '+cls.name+'.'+m.name,null,'E_UNSUPPORTED');
    const target=methods.get(slot(m.target,1));
    if(!target||target.target||target.paramTypes.join()!=='int'||target.returnType!=='int')
      fail('E_RECEIVER_CAPTURE: expected unary integer method on self');
  }
  checkCalls(cls,calls,fail);
}

// The class that the host sees, with real fields.
function storedClass({name,pub,scalarReceiver:{fields,methods,pubFields}}){
  return {name,pub,
    fields:[...fields].map(([field,initial])=>({name:field,pub:pubFields.has(field),initial})),
    methods:[...methods.values()].map(m=>({name:m.name,pub:m.pub,params:m.params,paramTypes:m.paramTypes,
      returnType:m.returnType,steps:m.steps,body:m.output}))};
}

// Scalar replacement is legal only for straight-line code whose only
// observation of a receiver is its checked integer result. Each operation
// produces the next immutable version in the original statement position.
export function lowerScalarReceivers(program,fail,reserved){
  const types=new Map(program.classes.filter(c=>c.scalarReceiver).map(c=>[c.name,c.scalarReceiver]));
  if(!types.size)return;
  const reject=reason=>fail('E_RECEIVER_CAPTURE: '+reason);
  const names=new Set([...program.functions,...program.classes,...program.generators].map(x=>x.name));
  if(program.namespace||program.modules.length||program.exportDeclarations.length||
     program.functions.some(f=>types.has(f.name)))reject('expected closed root declarations');
  program.classes=program.classes.filter(c=>!c.scalarReceiver||c.pub).map(c=>c.scalarReceiver?storedClass(c):c);
  for(const fn of program.functions){
    let first=fn.body;
    while(first?.kind==='seqVoidCall'||first?.kind==='local'&&!(first.init.kind==='newClass'&&types.has(first.init.name)))
      first=first.body??first.value;
    if(first?.kind!=='local')continue;
    if(fn.kind!=='fnc'||fn.throws||fn.genericParameter||fn.paramTypes||fn.returnType)
      reject('requires a fixed integer function');
    const values=new Set(fn.params),objects=new Map(),refs=new Map();
    function callsReceiver(e){
      return e.kind==='call'||e.kind==='neg'&&callsReceiver(e.inner)||
        e.kind==='binary'&&(callsReceiver(e.left)||callsReceiver(e.right));
    }
    let locals=[],version=0,entered=0;
    const isAtom=e=>['int','bool','variable'].includes(e.kind);
    function save(init,type='int'){
      if(isAtom(init))return init;
      if(locals.length>=512||version>=512)reject('receiver expansion limit');
      const name='$receiver_update_'+version++;
      locals.push({kind:'local',name,init,localType:type==='bool'?'bool':'inferredInt'});
      return {kind:'variable',name};
    }
    function scalar(e,depth=0){
      if(depth>128)reject('expression limit');
      if(e.kind==='int'||(e.kind==='variable'&&values.has(e.name)))return e;
      if(e.kind==='neg')return {...e,inner:scalar(e.inner,depth+1)};
      if(e.kind==='binary'&&['+','-','*'].includes(e.op)){
        let left=scalar(e.left,depth+1);
        // A call on the right may write fields first, so finish the left side before it.
        if(callsReceiver(e.right))left=save(left);
        return {...e,left,right:scalar(e.right,depth+1)};
      }
      if(e.kind==='call')return save(result(e));
      const read=fieldRead(e);
      if(read)return read;
      reject('expected nonescaping integer operand');
    }
    // Only the closed straight-line grammar below can use a loan. Record
    // last uses before erasing bindings. Alias creation extends the same loan.
    const last=new Map();
    let pos=0;
    for(let n=fn.body;;n=n.body??n.value){
      const e=n.kind==='local'?n.init:n.kind==='seqVoidCall'?n.call:n;
      if(e.kind==='call'&&e.qualifier===null)last.set(e.name,pos);
      if(e.kind==='call'&&e.virtualPath&&e.name==='call')last.set(e.qualifier,pos);
      if(e.kind==='variable')last.set(e.name,pos);
      if(e.kind==='functionRef')last.set(e.target.name,pos);
      if(n.kind!=='local'&&n.kind!=='seqVoidCall')break;
      pos++;
    }
    pos=0;
    function bind(name,ref){
      ref.until=Math.max(ref.until,last.get(name)??pos);
      refs.set(name,ref);
    }
    function select(base,name,arity=null){
      const receiver=objects.get(base),family=receiver?overloads(receiver.type.methods,name):[];
      if(!family.length)reject('unknown receiver or method');
      const method=family.length===1?family[0]:family.find(m=>m.params.length===arity);
      if(!method)reject(arity===null?'E_RECEIVER_OVERLOAD: '+name+' has more than one form, so a reference to it is not clear':
        'E_RECEIVER_ARITY: no form of '+name+' takes '+arity+' arguments');
      if(method.target)reject('handler factory result must be bound locally');
      if(!method.pub)reject('E_RECEIVER_PRIVATE: private method call '+name);
      const {exclusive}=method;
      if(exclusive&&!receiver.mutable)reject('E_RECEIVER_MUT: write requires mutable receiver');
      receiver.loans=receiver.loans.filter(loan=>loan.until>=pos);
      if(receiver.loans.some(loan=>exclusive||loan.exclusive))
        fail('E_RECEIVER_LOAN: overlapping exclusive receiver access');
      const ref={receiver,method,exclusive,until:pos};
      receiver.loans.push(ref);
      return ref;
    }
    // `c.count`, when count is a field and not a method. Only a pub field is visible here.
    function fieldRead(e){
      const receiver=e.kind==='methodRef'&&e.receiver.kind==='variable'&&objects.get(e.receiver.name);
      if(!receiver||!receiver.type.fields.has(e.name))return null;
      if(!receiver.type.pubFields.has(e.name))reject('E_RECEIVER_PRIVATE: private field '+e.name);
      if(receiver.loans.some(loan=>loan.exclusive&&loan.until>=pos))
        fail('E_RECEIVER_LOAN: overlapping exclusive receiver access');
      return receiver.versions.get(e.name)??{kind:'int',value:receiver.type.fields.get(e.name)};
    }
    // The value of an expression: for the local `binding`, for the final return
    // (null), or for a place where later reads still need the written fields. A
    // void call has no value, and needs `statement`.
    function result(e,binding,statement=false){
      if(e.kind!=='call')return scalar(e);
      // ::do retains the root name. ::call carries it as qualifier.
      // Both names are also counted in the last-use scan above.
      if(e.virtualPath){
        const target=e.qualifier===null?e.name:e.name==='call'?e.qualifier:null;
        if(refs.has(target))e={...e,name:target,qualifier:null,virtualPath:false};
      }
      if(e.virtualPath||e.applyProduct||e.bareIntrinsic)reject('expected ordinary receiver call');
      const ref=e.qualifier===null?refs.get(e.name):select(e.qualifier,e.name,e.args.length);
      if(ref&&e.args.length!==ref.method.params.length)reject('E_RECEIVER_ARITY: invalid bound call');
      if(!ref||e.args.some(a=>a.name!==null))
        reject('invalid bound call');
      const {receiver,method}=ref;
      // An unbound call ends its loan with the call itself.
      if(e.qualifier!==null)receiver.loans=receiver.loans.filter(loan=>loan!==ref);
      if(statement!==(method.returnType==='void'))
        reject(statement?'the value of this call must be used':'a void call has no value');
      const args=e.args.map((a,i)=>{
        if(callsReceiver(a.expr))reject('expected nonescaping integer operand');
        if(method.paramTypes[i]==='int')return scalar(a.expr);
        if(a.expr.kind!=='bool')reject('expected true or false for a bool parameter');
        return a.expr;
      });
      // Evaluate each argument once, before any write. Only `field op argument`
      // already evaluates its one argument once and first.
      const only=method.steps.length===1&&args.length===1?method.steps[0].value:null;
      if(!(only?.kind==='binary'&&only.left.kind==='selfField'&&only.right.kind==='variable'))
        args.forEach((a,i)=>{args[i]=save(a);});
      return enter(receiver,method,args,binding);
    }
    // The body of one call. Calls on self are entered in turn, in source order.
    function enter(receiver,method,args,binding){
      if(++entered>512)reject('receiver expansion limit');
      const read=key=>receiver.versions.get(key)??{kind:'int',value:receiver.type.fields.get(key)};
      const call=({name,args:given})=>{
        const target=receiver.type.methods.get(slot(name,given.length)),values=[];
        for(const [i,a] of given.entries())values.push(save(inline(a.expr),target.paramTypes[i]));
        return enter(receiver,target,values);
      };
      // A branch runs only when it is chosen, so its saved values stay inside it.
      function branch(e){
        const outer=locals;locals=[];
        let value=inline(e);
        for(let i=locals.length-1;i>=0;i--)value={...locals[i],body:value};
        locals=outer;
        return value;
      }
      function inline(e){
        switch(e.kind){
          case 'selfField':return read(e.name);
          case 'variable':return args[method.params.indexOf(e.name)];
          case 'selfCall':return call(e);
          case 'neg':case 'not':return {...e,inner:inline(e.inner)};
          case 'if':return {...e,condition:inline(e.condition),yes:branch(e.yes),no:branch(e.no)};
        }
        if(!e.left)return e;
        // Saved values never change, so a write by a call on the right cannot reach the left side.
        const left=inline(e.left);
        return {...e,left,right:inline(e.right)};
      }
      for(const [i,step] of method.steps.entries()){
        if(step.kind==='call'){call(step.call);continue;}
        const update=inline(step.value);
        if(i===method.steps.length-1&&method.output?.kind==='selfField'&&step.destination===method.output.name&&binding!==undefined){
          if(binding!==null)receiver.versions.set(step.destination,{kind:'variable',name:binding});
          return update;
        }
        receiver.versions.set(step.destination,save(update));
      }
      return method.output&&inline(method.output);
    }
    let node=fn.body;
    while(node.kind==='local'||node.kind==='seqVoidCall'){
      if(node.kind==='seqVoidCall'){
        result(node.call,undefined,true);
        pos++;node=node.value;
        continue;
      }
      const {name,init}=node;
      if(names.has(name)||reserved(name)||name==='_'||objects.has(name)||refs.has(name)||values.has(name))
        reject('duplicate or reserved binding');
      if(init.kind==='newClass'){
        const type=types.get(init.name);
        if(!type||init.args.length||!['inferredInt','receiver'].includes(node.localType))reject('expected fresh receiver');
        objects.set(name,{type,mutable:node.mutableReceiver,loans:[],versions:new Map()});
      }else{
        if(!node.constPairAlias||node.localType!=='inferredInt')reject('expected immutable local');
        const factory=init.kind==='call'&&objects.has(init.qualifier)&&
          overloads(objects.get(init.qualifier).type.methods,init.name).find(m=>m.target);
        if(factory?.target){
          if(init.args.length||init.virtualPath||init.applyProduct||init.bareIntrinsic)
            reject('expected ordinary nullary handler factory');
          bind(name,select(init.qualifier,factory.target,1));
        }else if(init.kind==='methodRef'&&init.receiver.kind==='variable'&&
                 !objects.get(init.receiver.name)?.type.fields.has(init.name)){
          bind(name,select(init.receiver.name,init.name));
        }else if(init.kind==='functionRef'||(init.kind==='variable'&&refs.has(init.name))){
          const source=init.target??init;
          if(source.kind!=='variable'||!refs.has(source.name))reject('unsupported alias');
          bind(name,refs.get(source.name));
        }else{
          const expr=result(init,name);
          locals.push({...node,init:expr});
          values.add(name);
        }
      }
      pos++;node=node.body;
    }
    let body=result(node,null);
    for(let i=locals.length-1;i>=0;i--)body={...locals[i],body};
    fn.body=body;
  }
}
