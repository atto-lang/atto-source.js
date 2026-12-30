// Closed, private, integer-field class profile. No escaping receiver ABI.
// Parse the complete declaration, including uncalled methods.
export function readScalarReceiver(parser,name,fail){
  const p=parser;
  const fields=new Map(),methods=new Map();
  do {
    p.expect('private');p.expect('let');p.expect('int');
    const field=p.classIdentifier();
    if(field==='self'||fields.has(field))fail('E_RECEIVER_FIELD: duplicate or reserved field');
    p.expect('=');
    fields.set(field,p.integer(p.eat('-')));
    p.expect(';');
  }while(p.peek().value==='private');
  function fieldAccess(){
    p.expect('self');p.expect('.');
    const key=p.classIdentifier();
    if(!fields.has(key))fail('E_RECEIVER_FIELD: undeclared field '+key);
    return key;
  }
  while(!p.eat('end')){
    if(methods.size>=256)fail('E_RECEIVER_FIELD: method limit');
    p.expect('pub');p.eatMethodMarker();
    const method=p.classIdentifier();
    if(methods.has(method)||fields.has(method)||method==='self')fail('E_RECEIVER_FIELD: duplicate member');
    p.expect('(');
    let param=null;
    if(!p.eat(')')){
      const arg=p.typedParameter(()=>p.classIdentifier());
      if(arg.type!=='int'||arg.name==='self')fail('E_RECEIVER_FIELD: integer parameter required');
      param=arg.name;
      p.expect(')');
    }
    if(!p.eat('->'))p.expect(':');
    if(p.unaryAliases.has(p.peek().value)){
      if(param!==null)fail('E_RECEIVER_CAPTURE: handler factory must be nullary');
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
      methods.set(method,{target,arity:0});
      continue;
    }
    p.expect('int');p.expect('{');
    function arithmetic(){
      const source=fieldAccess(),op=p.peek().value;
      if(!['+','-'].includes(op))fail('E_RECEIVER_FIELD: expected checked update');
      p.i++;
      if(param!==null)p.expect(param);
      return {source,op,delta:param===null?p.integer():null};
    }
    const writes=[];
    while(p.eat('set')){
      if(writes.length>=32)fail('E_RECEIVER_FIELD: update limit');
      const destination=fieldAccess();
      p.expect('<-');
      if(p.eat('if')){
        if(param===null)fail('E_RECEIVER_FIELD: condition requires parameter');
        p.expect(param);
        const op=p.peek().value;
        if(!['<','>','<=','>=','==','!=','eq','neq'].includes(op))
          fail('E_RECEIVER_FIELD: expected comparison');
        p.i++;
        const value=p.integer(p.eat('-'));
        p.expect('then');const yes=arithmetic();
        p.expect('else');const no=arithmetic();p.expect('fi');
        writes.push({destination,op:op==='eq'?'==':op==='neq'?'!=':op,value,yes,no});
      }else writes.push({destination,yes:arithmetic()});
      p.expect(';');
    }

    p.expect('return');const output=fieldAccess();p.expect(';');p.expect('}');
    methods.set(method,{writes,output,param,arity:param===null?0:1});
  }
  if(!methods.size)fail('E_RECEIVER_FIELD: missing method');
  // Resolve forward references even for unused factories.
  for(const m of methods.values())if(m.target&&methods.get(m.target)?.arity!==1)
    fail('E_RECEIVER_CAPTURE: expected unary integer method on self');
  return {name,pub:false,methods:[],scalarReceiver:{fields,methods}};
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
    while(first?.kind==='local'&&!(first.init.kind==='newClass'&&types.has(first.init.name)))first=first.body;
    if(first?.kind!=='local')continue;
    if(fn.kind!=='fnc'||fn.throws||fn.genericParameter||fn.paramTypes||fn.returnType)
      reject('requires a fixed integer function');
    const values=new Set(fn.params),objects=new Map(),refs=new Map(),locals=[];
    function scalar(e,depth=0){
      if(depth>128)reject('expression limit');
      if(e.kind==='int'||(e.kind==='variable'&&values.has(e.name)))return e;
      if(e.kind==='neg')return {...e,inner:scalar(e.inner,depth+1)};
      if(e.kind==='binary'&&['+','-','*'].includes(e.op))
        return {...e,left:scalar(e.left,depth+1),right:scalar(e.right,depth+1)};
      reject('expected nonescaping integer operand');
    }
    // Only the closed straight-line grammar below can use a loan. Record
    // last uses before erasing bindings. Alias creation extends the same loan.
    const last=new Map();
    let pos=0;
    for(let n=fn.body;;n=n.body){
      const e=n.kind==='local'?n.init:n;
      if(e.kind==='call'&&e.qualifier===null)last.set(e.name,pos);
      if(e.kind==='call'&&e.virtualPath&&e.name==='call')last.set(e.qualifier,pos);
      if(e.kind==='variable')last.set(e.name,pos);
      if(e.kind==='functionRef')last.set(e.target.name,pos);
      if(n.kind!=='local')break;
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
      const exclusive=method.writes.length>0;
      if(exclusive&&!receiver.mutable)reject('write requires mutable receiver');
      receiver.loans=receiver.loans.filter(loan=>loan.until>=pos);
      if(receiver.loans.some(loan=>exclusive||loan.exclusive))
        fail('E_RECEIVER_LOAN: overlapping exclusive receiver access');
      const ref={receiver,method,exclusive,until:pos};
      receiver.loans.push(ref);
      return ref;
    }
    let version=0;
    function result(e,binding=null){
      if(e.kind!=='call')return scalar(e);
      // ::do retains the root name. ::call carries it as qualifier.
      // Both names are also counted in the last-use scan above.
      if(e.virtualPath){
        const target=e.qualifier===null?e.name:e.name==='call'?e.qualifier:null;
        if(refs.has(target))e={...e,name:target,qualifier:null,virtualPath:false};
      }
      if(e.virtualPath||e.applyProduct||e.bareIntrinsic)reject('expected ordinary receiver call');
      const ref=e.qualifier===null?refs.get(e.name):select(e.qualifier,e.name);
      if(!ref||e.args.length!==ref.method.arity||e.args.some(a=>a.name!==null))
        reject('invalid bound call');
      const {receiver,method}=ref;
      const read=key=>receiver.versions.get(key)??{kind:'int',value:receiver.type.fields.get(key)};
      function save(init){
        if(locals.length>=512)reject('receiver expansion limit');
        const name='$receiver_update_'+version++;
        locals.push({kind:'local',name,init,localType:'inferredInt'});
        return {kind:'variable',name};
      }
      // Capture once before any writes. The lazy if node must never evaluate
      // arithmetic in the unselected arm, even when that arm would overflow.
      let argument=method.arity?scalar(e.args[0].expr):null;
      if(argument&&(method.writes.length!==1||method.writes[0].no))argument=save(argument);
      const arithmetic=arm=>({kind:'binary',op:arm.op,left:read(arm.source),
        right:argument??{kind:'int',value:arm.delta}});
      for(const [i,w] of method.writes.entries()){
        const update=w.no?{kind:'if',condition:{kind:'compare',op:w.op,left:argument,
          right:{kind:'int',value:w.value}},yes:arithmetic(w.yes),no:arithmetic(w.no)}:arithmetic(w.yes);
        if(i===method.writes.length-1&&w.destination===method.output){
          if(binding!==null)receiver.versions.set(w.destination,{kind:'variable',name:binding});
          return update;
        }
        receiver.versions.set(w.destination,save(update));
      }
      return read(method.output);
    }
    let node=fn.body;
    while(node.kind==='local'){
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
    let body=result(node);
    for(let i=locals.length-1;i>=0;i--)body={...locals[i],body};
    fn.body=body;
  }
}
