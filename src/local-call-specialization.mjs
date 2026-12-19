// Fuse a nonescaping chain of immutable scalar bindings into one checked
// direct call before resolution. Never reorder an effect or duplicate a read.
// Keep ordinary receiver members and namespaces on their existing path.
export function specializeLocalCalls(program,fail,remaining,reserved){
  const roots=new Map(),occupied=new Set(program.modules);
  for(const f of program.functions)if(f.module===null){
    if(!roots.has(f.name))roots.set(f.name,[]);
    roots.get(f.name).push(f);
  }
  for(const c of [...program.classes,...program.generators])occupied.add(c.name);
  for(const owner of program.functions){
    const first=owner.body,op=first?.init;
    if(owner.module!==null||first?.kind!=='local'||op?.kind!=='call'||
       !['partial','curry'].includes(op.name)||!roots.has(op.qualifier)||
       occupied.has(op.qualifier)||owner.params.includes(op.qualifier))continue;
    const reject=reason=>fail('E_STATIC_CALLABLE: '+reason);
    const family=roots.get(op.qualifier);
    const scalar=f=>f.kind==='fnc'&&f.genericParameter===undefined&&
      f.throws===undefined&&f.paramTypes===undefined&&f.returnType===undefined;
    if(family.length!==1||!scalar(family[0])||!scalar(owner))
      reject('requires a unique fixed int signature');
    const arity=family[0].params.length;
    if(arity<2||arity>32)reject('requires 2..32 parameters');
    const used=new Set(owner.params);
    function binding(n){
      if(n.kind!=='local'||!n.constPairAlias||n.localType!=='inferredInt'||
         used.has(n.name)||roots.has(n.name)||occupied.has(n.name)||reserved(n.name)||n.name==='_')
        reject('requires fresh const bindings');
      used.add(n.name);
    }
    function inert(a){
      if(a.name!==null||!(a.expr.kind==='int'||
        (a.expr.kind==='variable'&&owner.params.includes(a.expr.name))))
        reject('only positional int literals and immutable parameters can be fused');
      return a;
    }
    function invoke(call,name,count){
      if(call?.kind!=='call'||call.qualifier!==null||call.name!==name||
         call.args.length!==count)reject('expected immediate use with '+count+' arguments');
      return call.args.map(inert);
    }
    binding(first);
    let args=[];
    if(op.name==='partial'){
      const holes=op.args.filter(a=>a.expr.kind==='partialHole').length;
      if(op.args.length!==arity||!holes||holes===arity)
        reject('partial requires one slot per parameter, at least one :: and one bound value');
      remaining-=holes;
      const supplied=invoke(first.body,first.name,holes);
      let index=0;
      args=op.args.map(a=>a.expr.kind==='partialHole'?supplied[index++]:inert(a));
    }else{
      if(op.args.length)reject('curry takes no arguments');
      let stage=first;
      for(let k=1;k<arity;k++){
        const next=stage.body;
        binding(next);
        args.push(...invoke(next.init,stage.name,1));
        stage=next;
      }
      args.push(...invoke(stage.body,stage.name,1));
    }
    owner.body={kind:'call',qualifier:null,name:op.qualifier,args};
  }
  if(remaining!==0)fail('E_PARTIAL_SLOT: unresolved :: outside a supported local specialization');
}
