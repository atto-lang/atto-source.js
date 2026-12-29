// Specialize nonescaping, fixed-int callables before ordinary checked resolution.
// Only immutable scalar captures and identity-free fieldless receivers qualify.
// Plans store stages in evaluation order. Bound both composition and expansion.
export function specializeLocalCalls(program,fail,remaining,reserved){
  const roots=new Map(),classes=new Map(),occupied=new Set(program.modules);
  for(const f of program.functions)if(f.module===null){
    if(!roots.has(f.name))roots.set(f.name,[]);
    roots.get(f.name).push(f);
  }
  for(const c of program.classes)classes.set(c.name,c);
  for(const c of [...program.classes,...program.generators])occupied.add(c.name);
  const operation=e=>e?.kind==='call'&&['partial','curry','compose','and_then'].includes(e.name);
  const scalar=f=>f.kind==='fnc'&&f.genericParameter===undefined&&
    f.throws===undefined&&f.paramTypes===undefined&&f.returnType===undefined;
  const reject=reason=>fail('E_STATIC_CALLABLE: '+reason);
  const variable=name=>({kind:'variable',name});
  const arg=expr=>({name:null,expr});
  let budget=30000;
  for(const owner of program.functions){
    const first=owner.body;
    if(owner.module!==null)continue;
    let start=first;
    while(start?.kind==='local'){
      const op=start.init;
      if(['newClass','planArity','functionRef','methodRef','transform','invokePlan'].includes(op.kind)||
        (operation(op)&&roots.has(op.qualifier)&&!occupied.has(op.qualifier)&&
          !owner.params.includes(op.qualifier)))break;
      start=start.body;
    }
    if(!start||!['local','invokePlan','planArity'].includes(start.kind))continue;
    if(!scalar(owner))reject('requires a unique fixed int signature');
    const values=new Set(owner.params),used=new Set(owner.params),plans=new Map(),instances=new Map();
    function binding(n){
      if(!n.constPairAlias||n.localType!=='inferredInt'||used.has(n.name)||
         roots.has(n.name)||occupied.has(n.name)||reserved(n.name)||n.name==='_')
        reject('requires fresh const bindings');
      used.add(n.name);
    }
    function inert(a){
      if(a.name!==null||!(a.expr.kind==='int'||
        (a.expr.kind==='variable'&&values.has(a.expr.name))))
        reject('only positional int literals and immutable scalar values can be fused');
      return a;
    }
    function instance(e){
      const obj=e.kind==='variable'?instances.get(e.name):e;
      if(obj?.kind!=='newClass'||obj.args.length||!classes.has(obj.name))
        reject('requires a fieldless class with an empty constructor');
      return obj;
    }
    function method(e){
      const receiver=instance(e.receiver);
      const family=classes.get(receiver.name).methods.filter(m=>m.name===e.name);
      const m=family[0];
      if(family.length!==1||!m.pub||m.returnType!=='int'||m.paramTypes.some(t=>t!=='int'))
        reject('requires a unique public integer method');
      return {arity:m.params.length,stages:[{kind:'methodCall',receiver,name:e.name}]};
    }
    function fill(stage,positions){
      let index=0;
      const slots=stage.slots?stage.slots.map(x=>x??positions[index++]):positions;
      return {...stage,slots};
    }
    function target(e,d=0){
      if(d>64)reject('chain limit');
      if(e.kind==='functionRef')return target(e.target,d+1);
      if(e.kind==='methodRef')return method(e);
      if(e.kind==='variable'){
        if(plans.has(e.name))return plans.get(e.name);
        const family=roots.get(e.name);
        if(used.has(e.name)||occupied.has(e.name)||!family)
          reject('requires unshadowed unary integer functions or bound methods');
        if(family.length!==1||!scalar(family[0]))reject('requires a unique fixed int signature');
        return {arity:family[0].params.length,stages:[{kind:'call',name:e.name,qualifier:null}]};
      }
      if(e.kind!=='transform'&&!operation(e))reject('expected a callable transformation');
      if(e.emptyParens)fail('E_INVOKE_ZERO: empty virtual call requires !');
      const left=target(e.kind==='transform'?e.target:variable(e.qualifier),d+1);
      if(e.name==='compose'||e.name==='and_then'){
        if(e.args.length!==1||e.args[0].name!==null)
          reject('composition requires exactly one function operand');
        const right=target(e.args[0].expr,d+1);
        if(left.arity!==1||right.arity!==1||left.curry||right.curry)
          reject('requires unshadowed unary integer functions or bound methods');
        if(left.stages.length+right.stages.length>64)reject('chain limit');
        return {arity:1,stages:e.name==='compose'?
          right.stages.concat(left.stages):left.stages.concat(right.stages)};
      }
      const n=left.arity;
      if(n<2||n>32||left.curry||left.stages.length!==1)
        reject('requires a fixed target with 2..32 parameters');
      const holes=e.args.filter(a=>a.expr.kind==='partialHole').length;
      if(e.name==='partial'){
        if(e.args.length!==n||!holes||holes===n)
          reject('partial requires one slot per parameter, at least one $ and one bound value');
        const slots=e.args.map(a=>a.expr.kind==='partialHole'?null:inert(a));
        remaining-=holes;
        return {arity:holes,stages:[fill(left.stages[0],slots)]};
      }
      if(e.args.length&&(holes!==n||e.args.length!==n))
        reject('curry expects one $ per parameter or no slots. Use partial to bind values');
      remaining-=holes;
      return {...left,curry:[]};
    }
    function advance(prior,args){
      if(!prior?.curry||prior.arity<=1||args.length!==1)reject('expected one curry argument');
      const prefix=[...prior.curry,inert(args[0])];
      if(prior.arity===2)return {arity:1,stages:[fill(prior.stages[0],[...prefix,null])]};
      return {...prior,arity:prior.arity-1,curry:prefix};
    }
    function execution(e){
      if(e.kind==='invokePlan'){
        const base=e.target;
        if(base.kind==='functionRef'||base.kind==='methodRef'||base.kind==='transform'||operation(base)&&!instances.has(base.qualifier))
          return target(base);
        return advance(execution(base),base.args);
      }
      if(e.kind!=='call')return null;
      if(e.qualifier===null)return plans.get(e.name);
      if(instances.has(e.qualifier))return method({receiver:variable(e.qualifier),name:e.name});
      if(e.name==='call')return plans.get(e.qualifier);
      return null;
    }
    const locals=[];
    let node=first;
    while(node?.kind==='local'){
      binding(node);
      const init=node.init;
      if(init.kind==='newClass')instances.set(node.name,instance(init));
      else{
        const prior=execution(init);
        if(prior?.curry)plans.set(node.name,advance(prior,init.args));
        else if(init.kind==='functionRef'||init.kind==='methodRef'||init.kind==='transform'||
          (operation(init)&&!instances.has(init.qualifier))||
          (init.kind==='variable'&&(plans.has(init.name)||roots.has(init.name))))
          plans.set(node.name,target(init));
        else{
          // Keep scalar temporaries in source order, including unused traps.
          locals.push({...node,init:expand(init)});
          values.add(node.name);
        }
      }
      node=node.body;
    }
    function expand(e,depth=0){
      if(depth>128||--budget<0)reject('composition expansion limit');
      if(e.kind==='binary'&&['+','-','*'].includes(e.op))
        return {...e,left:expand(e.left,depth+1),right:expand(e.right,depth+1)};
      if(e.kind==='neg'||e.kind==='scalarCopy')return {...e,inner:expand(e.inner,depth+1)};
      if(e.kind==='int'||(e.kind==='variable'&&values.has(e.name)))return e;
      if(e.kind==='planArity'||(e.virtualPath&&e.name==='arity'&&plans.has(e.qualifier)&&!e.args.length)){
        const p=e.kind==='planArity'?target(e.target):plans.get(e.qualifier);
        return {kind:'int',value:String(p.curry?1:p.arity)};
      }
      const plan=execution(e);
      if(!plan){
        if((e.kind==='call'&&e.qualifier===null&&roots.has(e.name)&&!used.has(e.name))||
           (e.kind==='methodCall'&&e.receiver.kind==='newClass'))
          return {...e,args:e.args.map(a=>({...a,expr:expand(a.expr,depth+1)}))};
        reject('expected a supported direct invocation');
      }
      if(e.args.length!==plan.arity||plan.curry||e.args.some(a=>a.name!==null))
        reject('wrong positional argument count');
      const stages=plan.stages;
      if((budget-=stages.length)<0)reject('composition expansion limit');
      let args=e.args.map(a=>arg(expand(a.expr,depth+stages.length)));
      let value;
      for(const {slots,...stage} of stages){
        let i=0;
        value={...stage,args:slots?slots.map(slot=>slot??args[i++]):args};
        args=[arg(value)];
      }
      return value;
    }
    let result=expand(node);
    for(let i=locals.length-1;i>=0;i--)result={...locals[i],body:result};
    owner.body=result;
  }
  if(remaining!==0)fail('E_PARTIAL_SLOT: unresolved $ outside a supported local specialization');
}
