// Closed, private, single-field class profile. No escaping receiver ABI.
// Parse the complete declaration, including uncalled methods.
export function readScalarReceiver(parser,name,fail){
  const p=parser;
  p.expect('private');p.expect('let');p.expect('int');
  const field=p.classIdentifier();
  if(field==='self')fail('E_RECEIVER_FIELD: reserved field');
  p.expect('=');
  const initial=p.integer(p.eat('-'));
  p.expect(';');
  const methods=new Map();
  function fieldAccess(){p.expect('self');p.expect('.');p.expect(field);}
  while(!p.eat('end')){
    if(methods.size>=256)fail('E_RECEIVER_FIELD: method limit');
    p.expect('pub');p.eatMethodMarker();
    const method=p.classIdentifier();
    if(methods.has(method)||method===field||method==='self')fail('E_RECEIVER_FIELD: duplicate member');
    p.expect('(');
    let param=null;
    if(!p.eat(')')){
      const arg=p.typedParameter(()=>p.classIdentifier());
      if(arg.type!=='int'||arg.name==='self')fail('E_RECEIVER_FIELD: integer parameter required');
      param=arg.name;
      p.expect(')');
    }
    if(!p.eat('->'))p.expect(':');
    p.expect('int');p.expect('{');
    let op=null,delta=null;
    if(p.eat('set')){
      fieldAccess();p.expect('<-');fieldAccess();
      op=p.peek().value;
      if(!['+','-'].includes(op))fail('E_RECEIVER_FIELD: expected checked update');
      p.i++;
      if(param!==null)p.expect(param);
      else delta=p.integer();
      p.expect(';');
    }else if(param!==null)fail('E_RECEIVER_FIELD: getter must be nullary');
    p.expect('return');fieldAccess();p.expect(';');p.expect('}');
    methods.set(method,{op,delta,arity:param===null?0:1});
  }
  if(!methods.size)fail('E_RECEIVER_FIELD: missing method');
  return {name,pub:false,methods:[],scalarReceiver:{initial,methods}};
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
    function select(base,name){
      const receiver=objects.get(base),method=receiver?.type.methods.get(name);
      if(!method)reject('unknown receiver or method');
      if(method.op&&!receiver.mutable)reject('write requires mutable receiver');
      return {receiver,method};
    }
    function result(e){
      if(e.kind!=='call')return scalar(e);
      if(e.virtualPath||e.applyProduct||e.bareIntrinsic)reject('expected ordinary receiver call');
      const ref=e.qualifier===null?refs.get(e.name):select(e.qualifier,e.name);
      if(!ref||e.args.length!==ref.method.arity||e.args.some(a=>a.name!==null))
        reject('invalid bound call');
      const {receiver,method}=ref;
      if(!method.op)return receiver.value;
      return {kind:'binary',op:method.op,left:receiver.value,
        right:method.arity?scalar(e.args[0].expr):{kind:'int',value:method.delta}};
    }
    let node=fn.body;
    while(node.kind==='local'){
      const {name,init}=node;
      if(names.has(name)||reserved(name)||name==='_'||objects.has(name)||refs.has(name)||values.has(name))
        reject('duplicate or reserved binding');
      if(init.kind==='newClass'){
        const type=types.get(init.name);
        if(!type||init.args.length||node.localType!=='inferredInt')reject('expected fresh receiver');
        objects.set(name,{type,mutable:node.mutableReceiver,value:{kind:'int',value:type.initial}});
      }else{
        if(!node.constPairAlias||node.localType!=='inferredInt')reject('expected immutable local');
        if(init.kind==='methodRef'&&init.receiver.kind==='variable'){
          refs.set(name,select(init.receiver.name,init.name));
        }else if(init.kind==='functionRef'||(init.kind==='variable'&&refs.has(init.name))){
          const source=init.target??init;
          if(source.kind!=='variable'||!refs.has(source.name))reject('unsupported alias');
          refs.set(name,refs.get(source.name));
        }else{
          const expr=result(init);
          locals.push({...node,init:expr});
          if(init.kind==='call'){
            const ref=init.qualifier===null?refs.get(init.name):select(init.qualifier,init.name);
            if(ref.method.op)ref.receiver.value={kind:'variable',name};
          }
          values.add(name);
        }
      }
      node=node.body;
    }
    let body=result(node);
    for(let i=locals.length-1;i>=0;i--)body={...locals[i],body};
    fn.body=body;
  }
}
