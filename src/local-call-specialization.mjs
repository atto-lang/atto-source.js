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
       !['partial','curry','compose','and_then'].includes(op.name)||!roots.has(op.qualifier)||
       occupied.has(op.qualifier)||owner.params.includes(op.qualifier))continue;
    const reject=reason=>fail('E_STATIC_CALLABLE: '+reason);
    const family=roots.get(op.qualifier);
    const scalar=f=>f.kind==='fnc'&&f.genericParameter===undefined&&
      f.throws===undefined&&f.paramTypes===undefined&&f.returnType===undefined;
    if(family.length!==1||!scalar(family[0])||!scalar(owner))
      reject('requires a unique fixed int signature');
    const arity=family[0].params.length;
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
    if(op.name==='compose'||op.name==='and_then'){
      // Consecutive composition declarations are pure. Expand each use
      // independently without copying the input subtree or the definitions.
      const plans=new Map();
      let node=first;
      while(node?.kind==='local'){
        if(node!==first)binding(node);
        const init=node.init;
        if(init.kind!=='call'||!['compose','and_then'].includes(init.name)||
           init.args.length!==1||init.args[0].name!==null||init.args[0].expr.kind!=='variable')
          reject('composition requires exactly one function operand');
        const left=init.qualifier,right=init.args[0].expr.name;
        for(const id of [left,right]){
          const targets=roots.get(id);
          if(targets?.length!==1||!scalar(targets[0])||targets[0].params.length!==1||
             occupied.has(id)||used.has(id))
            reject('composition requires two unshadowed unary integer functions');
        }
        plans.set(node.name,init.name==='compose'?[left,right]:[right,left]);
        node=node.body;
      }
      const call=(name,expr)=>({kind:'call',qualifier:null,name,args:[{name:null,expr}]});
      function expand(e,depth=0){
        if(depth>64)reject('composition nesting limit');
        if(e.kind==='binary'&&['+','-','*'].includes(e.op))
          return {...e,left:expand(e.left,depth+1),right:expand(e.right,depth+1)};
        if(e.kind==='int'||(e.kind==='variable'&&owner.params.includes(e.name)))return e;
        if(e.kind!=='call'||e.qualifier!==null||!plans.has(e.name)||
           e.args.length!==1||e.args[0].name!==null)
          reject('expected a unary invocation of a local composition');
        const [outer,inner]=plans.get(e.name);
        return call(outer,call(inner,expand(e.args[0].expr,depth+1)));
      }
      owner.body=expand(node);
      continue;
    }
    if(arity<2||arity>32)reject('requires 2..32 parameters');
    let args=[];
    if(op.name==='partial'){
      const holes=op.args.filter(a=>a.expr.kind==='partialHole').length;
      if(op.args.length!==arity||!holes||holes===arity)
        reject('partial requires one slot per parameter, at least one $ and one bound value');
      remaining-=holes;
      const supplied=invoke(first.body,first.name,holes);
      let index=0;
      args=op.args.map(a=>a.expr.kind==='partialHole'?supplied[index++]:inert(a));
    }else{
      // An explicit curry shape checks the arity without binding a value.
      if(op.args.length){
        if(op.args.length!==arity||op.args.some(a=>a.name!==null||a.expr.kind!=='partialHole'))
          reject('curry expects one $ per parameter or no slots. Use partial to bind values');
        remaining-=arity;
      }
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
  if(remaining!==0)fail('E_PARTIAL_SLOT: unresolved $ outside a supported local specialization');
}
