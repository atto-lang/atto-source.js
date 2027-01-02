// Closed, private, integer-field class profile. No escaping receiver ABI.
// A method body is a list of field writes and then one return.
const REJECT='E_RECEIVER_FIELD: ';
const WRITE_OPERATORS=['=','<-','+=','-='];

// The classes of this file that need writable fields: `private let` classes,
// and private `let int` classes with a method that writes, inline or not.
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
      if(at(first)==='private'&&at(first+1)==='let')written.add(name);
      if(!pub&&(at(first)==='private'||at(first)==='let'&&at(first+1)==='int'))classes.set(name,i);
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

// `{ set self.a <- e; self.b = e; return e; }` after the signature. Field and
// parameter names are resolved later, because the class may follow the method.
export function readReceiverBody(p,fail,returnType){
  p.expect('{');
  const writes=[];
  for(;;){
    const set=p.eat('set');
    const receiver=p.fieldReceiver??'self';
    if(!set&&!(p.peek().value===receiver&&p.tokens[p.i+1]?.value==='.'))break;
    if(writes.length>=32)fail(REJECT+'update limit',p.peek());
    p.expect(receiver);p.expect('.');
    const destination=p.classIdentifier();
    if(!p.eat('<-'))p.expect('=');
    writes.push({destination,value:p.expression()});
    p.expect(';');
  }
  let output=null;
  if(p.eat('return')||p.eat('^')){
    if(returnType!=='void')output=p.expression();
    p.expect(';');
  }else if(returnType!=='void')
    fail(REJECT+'expected field writes and then a return',p.peek());
  p.expect('}');
  return {writes,output};
}

// Checks one method against the fields of its class.
function checkMethod(cls,name,method,fail){
  const {fields}=cls.scalarReceiver,{params,paramTypes,returnType}=method;
  const reject=reason=>fail(REJECT+reason+' in '+cls.name+'.'+name);
  if(!['int','void'].includes(returnType))reject('unsupported result type');
  if(paramTypes.some(type=>!['int','bool'].includes(type)))reject('unsupported parameter type');
  const field=key=>{if(!fields.has(key))reject('undeclared field '+key);return 'int';};
  function typeOf(e,depth=0){
    if(depth>128)reject('expression limit');
    const is=(inner,type)=>{if(typeOf(inner,depth+1)!==type)reject('expected '+type);};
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
        is(e.condition,'bool');
        const type=typeOf(e.yes,depth+1);is(e.no,type);return type;
      }
    }
    reject('unsupported expression');
  }
  for(const write of method.writes){
    field(write.destination);
    if(typeOf(write.value)!=='int')reject('expected int');
  }
  if(method.output&&typeOf(method.output)!=='int')reject('expected int');
  // `(X self)` promises not to write. `(X)` leaves it to the body.
  if(method.receiver==='read'&&method.writes.length)
    fail('E_RECEIVER_READONLY: '+cls.name+'.'+name+' writes a field through a read-only receiver; write (mut self: '+cls.name+')');
}

// Parse the complete declaration, including uncalled methods.
export function readScalarReceiver(parser,name,fail){
  const p=parser,fields=new Map(),methods=new Map();
  const fieldStart=()=>p.peek().value==='private'||p.peek().value==='let';
  do {
    p.eat('private');p.expect('let');p.expect('int');
    const field=p.classIdentifier();
    if(field==='self'||fields.has(field))fail('E_RECEIVER_FIELD: duplicate or reserved field');
    p.expect('=');
    fields.set(field,p.integer(p.eat('-')));
    p.expect(';');
  }while(fieldStart());
  while(!p.eat('end')){
    if(methods.size>=256)fail('E_RECEIVER_FIELD: method limit');
    const pub=p.eat('pub');p.eatMethodMarker();
    const method=p.classIdentifier();
    if(methods.has(method)||fields.has(method)||method==='self')fail('E_RECEIVER_FIELD: duplicate member');
    p.expect('(');
    const {params,paramTypes,receiver,receiverName}=p.receiverParameters();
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
      methods.set(method,{pub:true,target,params,paramTypes,returnType:'unaryInt'});
      continue;
    }
    const returnType=p.eat('void')?'void':(p.expect('int'),'int');
    p.fieldReceiver=receiverName;
    try {
      methods.set(method,{pub,params,paramTypes,returnType,receiver,...readReceiverBody(p,fail,returnType)});
    } finally { delete p.fieldReceiver; }
  }
  return {name,pub:false,methods:[],scalarReceiver:{fields,methods}};
}

// Adds a method declared outside its class.
export function attachReceiverMethod(cls,{name,...method},at,fail){
  const {fields,methods}=cls.scalarReceiver,known=methods.get(name);
  if(known?.params.length===method.params.length)
    fail('duplicate method name/arity '+cls.name+'.'+name+'/'+method.params.length,at);
  if(known)fail(REJECT+'overloads are not implemented for a class with written fields: '+cls.name+'.'+name,at,'E_UNSUPPORTED');
  if(fields.has(name))fail(REJECT+'duplicate member '+name,at);
  if(methods.size>=256)fail(REJECT+'method limit',at);
  methods.set(name,method);
}

// Once every method is known: resolve names and forward references.
export function checkScalarReceiver(cls,fail){
  const {methods}=cls.scalarReceiver;
  if(!methods.size)fail(REJECT+'missing method');
  for(const [name,m] of methods){
    if(!m.target){checkMethod(cls,name,m,fail);continue;}
    const target=methods.get(m.target);
    if(!target||target.target||target.paramTypes.join()!=='int'||target.returnType!=='int')
      fail('E_RECEIVER_CAPTURE: expected unary integer method on self');
  }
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
  program.classes=program.classes.filter(c=>!c.scalarReceiver);
  for(const fn of program.functions){
    let first=fn.body;
    while(first?.kind==='seqVoidCall'||first?.kind==='local'&&!(first.init.kind==='newClass'&&types.has(first.init.name)))
      first=first.body??first.value;
    if(first?.kind!=='local')continue;
    if(fn.kind!=='fnc'||fn.throws||fn.genericParameter||fn.paramTypes||fn.returnType)
      reject('requires a fixed integer function');
    const values=new Set(fn.params),objects=new Map(),refs=new Map(),locals=[];
    function callsReceiver(e){
      return e.kind==='call'||e.kind==='neg'&&callsReceiver(e.inner)||
        e.kind==='binary'&&(callsReceiver(e.left)||callsReceiver(e.right));
    }
    let version=0;
    const isAtom=e=>['int','bool','variable'].includes(e.kind);
    function save(init){
      if(isAtom(init))return init;
      if(locals.length>=512)reject('receiver expansion limit');
      const name='$receiver_update_'+version++;
      locals.push({kind:'local',name,init,localType:'inferredInt'});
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
    function select(base,name){
      const receiver=objects.get(base),method=receiver?.type.methods.get(name);
      if(!method)reject('unknown receiver or method');
      if(method.target)reject('handler factory result must be bound locally');
      if(!method.pub)reject('E_RECEIVER_PRIVATE: private method call '+name);
      const exclusive=method.receiver==='write'||method.writes.length>0;
      if(exclusive&&!receiver.mutable)reject('E_RECEIVER_MUT: write requires mutable receiver');
      receiver.loans=receiver.loans.filter(loan=>loan.until>=pos);
      if(receiver.loans.some(loan=>exclusive||loan.exclusive))
        fail('E_RECEIVER_LOAN: overlapping exclusive receiver access');
      const ref={receiver,method,exclusive,until:pos};
      receiver.loans.push(ref);
      return ref;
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
      const ref=e.qualifier===null?refs.get(e.name):select(e.qualifier,e.name);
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
      const only=method.writes.length===1&&args.length===1?method.writes[0].value:null;
      if(!(only?.kind==='binary'&&only.left.kind==='selfField'&&only.right.kind==='variable'))
        args.forEach((a,i)=>{args[i]=save(a);});
      const read=key=>receiver.versions.get(key)??{kind:'int',value:receiver.type.fields.get(key)};
      const inline=e=>e.kind==='selfField'?read(e.name):
        e.kind==='variable'?args[method.params.indexOf(e.name)]:
        e.kind==='neg'||e.kind==='not'?{...e,inner:inline(e.inner)}:
        e.kind==='if'?{...e,condition:inline(e.condition),yes:inline(e.yes),no:inline(e.no)}:
        e.left?{...e,left:inline(e.left),right:inline(e.right)}:e;
      for(const [i,w] of method.writes.entries()){
        const update=inline(w.value);
        if(i===method.writes.length-1&&method.output?.kind==='selfField'&&w.destination===method.output.name&&binding!==undefined){
          if(binding!==null)receiver.versions.set(w.destination,{kind:'variable',name:binding});
          return update;
        }
        receiver.versions.set(w.destination,save(update));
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
        const factory=init.kind==='call'&&objects.get(init.qualifier)?.type.methods.get(init.name);
        if(factory?.target){
          if(init.args.length||init.virtualPath||init.applyProduct||init.bareIntrinsic)
            reject('expected ordinary nullary handler factory');
          bind(name,select(init.qualifier,factory.target));
        }else if(init.kind==='methodRef'&&init.receiver.kind==='variable'){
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
