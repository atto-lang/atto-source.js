import {fncNames} from './fnc-names.mjs';
// Specialize nonescaping, fixed scalar callables before ordinary checked resolution.
// Only immutable scalar captures and read-only scalar or fieldless receivers qualify.
// Plans store stages in evaluation order. Bound both composition and expansion.
export function specializeLocalCalls(program,fail,remaining,reserved,transfers=new Set()){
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
  const scalarType=t=>t==='int'||t==='bool'||t==='float';
  const signature=f=>({inputs:f.paramTypes??f.params.map(()=>'int'),output:f.returnType??'int'});
  const reject=reason=>fail('E_STATIC_CALLABLE: '+reason);
  const variable=name=>({kind:'variable',name});
  const arg=expr=>({name:null,expr});
  // A private, nonescaping forwarder has no runtime callback ABI. Check
  // its entire body even if no call site reaches it.
  const forwarders=new Map();
  let budget=30000,temporary=0;
  const factories=new Map();
  // Type-check every branch, including unused factories. Resolve names
  // against the defining parameters before inserting caller-local slots.
  function lift(e,f,env,input,depth=0,expected='int'){
    if(depth>64||--budget<0)reject('owned callback expansion limit');
    const child=(node,type=expected)=>lift(node,f,env,input,depth+1,type);
    if(e.kind===expected)return e;
    if(e.kind==='variable'){
      if(e.name===f.lambdaInput&&expected==='int')return variable(input);
      const index=f.params.indexOf(e.name);
      if(index>=0&&f.paramTypes[index]===expected)return variable(env[index]);
    }
    if(e.kind==='if')return {...e,condition:child(e.condition,'bool'),yes:child(e.yes),no:child(e.no)};
    if(expected==='bool'){
      if(e.kind==='not')return {...e,inner:child(e.inner)};
      if(e.kind==='compare'&&['<','<=','>','>=','==','!='].includes(e.op))
        return {...e,left:child(e.left,'int'),right:child(e.right,'int')};
    }else{
      if(e.kind==='neg')return {...e,inner:child(e.inner)};
      if(e.kind==='binary'&&['+','-','*'].includes(e.op))
        return {...e,left:child(e.left),right:child(e.right)};
    }
    reject('expected closed immutable '+expected+' expression in lambda');
  }
  for(const f of program.functions)if(f.returnType==='unaryInt'){
    if(program.namespace||program.modules.length||program.exportDeclarations.length||
       roots.get(f.name)?.length!==1||occupied.has(f.name)||f.name==='main'||
       [f.name,...f.params,f.lambdaInput].some(n=>!n||reserved(n)||n==='_')||
       new Set([f.name,...f.params,f.lambdaInput]).size!==f.params.length+2)
      reject('expected unique private handler factory and distinct binders');
    lift(f.body,f,f.params,'$arg');
    factories.set(f.name,f);
    roots.delete(f.name);
    occupied.add(f.name);
  }
  program.functions=program.functions.filter(f=>!factories.has(f.name));
  const creates=e=>e.kind==='call'&&e.qualifier===null&&factories.has(e.name);
  // Validate the closed expression language even for unused definitions.
  // Only immutable int inputs and statically bound callback calls may occur.
  function checkBody(e,callback,input,depth=0){
    if(depth>64||--budget<0)reject('callback body limit');
    if(e.kind==='int'||(e.kind==='variable'&&e.name===input))return 0;
    if(e.kind==='neg')return checkBody(e.inner,callback,input,depth+1);
    if(e.kind==='binary'&&['+','-','*'].includes(e.op))
      return checkBody(e.left,callback,input,depth+1)+checkBody(e.right,callback,input,depth+1);
    if(e.kind==='call'&&e.qualifier===null&&e.name===callback&&
       e.args.length===1&&e.args[0].name===null)
      return 1+checkBody(e.args[0].expr,callback,input,depth+1);
    reject('expected checked arithmetic or a unary callback call');
  }
  for(const f of program.functions)if(f.paramTypes?.includes('unaryInt')){
    const [callback,input]=f.params,b=f.body;
    if(f.module!==null||f.pub||f.kind!=='fnc'||f.throws!==undefined||
       f.returnType!=='int'||f.paramTypes.join(',')!=='unaryInt,int'||
       roots.get(f.name)?.length!==1||occupied.has(f.name)||reserved(f.name)||
       f.name==='main'||f.params.some(n=>reserved(n)||n===f.name||n==='_')||
       !checkBody(b,callback,input))
      reject('expected a private unary integer callback forwarder');
    forwarders.set(f.name,b);
  }
  const forwards=e=>e.kind==='call'&&e.qualifier===null&&forwarders.has(e.name);
  function needsForwarding(root){
    if(!forwarders.size)return false;
    const pending=[root];
    while(pending.length){
      const e=pending.pop();
      if(--budget<0)reject('callback traversal limit');
      if(forwards(e))return true;
      if(e.kind==='binary')pending.push(e.left,e.right);
      else if(e.kind==='neg'||e.kind==='scalarCopy')pending.push(e.inner);
      else if(e.kind==='call'||e.kind==='methodCall')for(const arg of e.args)pending.push(arg.expr);
    }
    return false;
  }
  program.functions=program.functions.filter(f=>!f.paramTypes?.includes('unaryInt'));
  for(const owner of program.functions){
    const first=owner.body;
    // Only static signature descriptors use the string return ABI here.
    const descriptor=owner.returnType==='string';
    if(descriptor&&(owner.kind!=='fnc'||owner.module!==null||owner.params.length||
       owner.throws!==undefined||owner.genericParameter!==undefined))reject('expected a closed metadata function');
    if(owner.module!==null)continue;
    // Standard declarations in the fixed-int prelude. A nominal Fnc wins.
    const library=!occupied.has('Fnc')&&!roots.has('Fnc')&&!owner.params.includes('Fnc');
    const exports=new Set(fncNames);
    const builtin=e=>library&&e?.kind==='call'&&e.qualifier==='Fnc'&&
      !e.virtualPath&&exports.has(e.name);
    const isSignature=e=>e.virtualPath&&e.name==='signature'&&!e.args.length;
    let start=first;
    while(start?.kind==='local'||start?.kind==='seqVoidCall'){
      if(start.kind==='seqVoidCall'){start=start.value;continue;}
      const op=start.init;
      if(creates(op)||needsForwarding(op)||builtin(op)||isSignature(op)||['newClass','planArity','functionRef','methodRef','transform','invokePlan'].includes(op.kind)||
        (operation(op)&&roots.has(op.qualifier)&&!occupied.has(op.qualifier)&&
          !owner.params.includes(op.qualifier)))break;
      start=start.body;
    }
    if(descriptor){
      let tail=first;
      while(tail?.kind==='local')tail=tail.body;
      if(!tail?.virtualPath||tail.name!=='signature'||tail.args.length)
        reject('expected a terminal ::signature!');
    }
    if(!descriptor&&(!start||!needsForwarding(start)&&!builtin(start)&&!['local','invokePlan','planArity'].includes(start.kind)))continue;
    if(!descriptor&&!scalar(owner))reject('requires a unique fixed int signature');
    const fixedInts=new Map();
    const values=new Map(owner.params.map(name=>[name,'int'])),used=new Set(owner.params),plans=new Map(),instances=new Map(),readonly=new Set();
    // Fixed scalar roots keep the same runtime value after transfer.
    // Check later source reads, but leave already checked slots reusable.
    const moved=new Set();
    function checkRead(name){
      if(moved.has(name))fail('E_MOVED: use of moved value '+name);
    }
    function transfer(expr,expected){
      const source=expr.inner;
      if(source.kind!=='variable'||!values.has(source.name)||values.get(source.name)!==expected||
         !transfers.delete(expr.token))reject('take! requires a named scalar of the expected type');
      checkRead(source.name);
      moved.add(source.name);
      return source;
    }
    const aliases=new Map(),signatures=new Map();
    function libraryRef(e){
      if(e.kind==='methodRef'&&e.receiver.kind==='variable'&&e.receiver.name==='Fnc'&&
         library&&!used.has('Fnc')&&exports.has(e.name))return e.name;
      if(e.kind==='functionRef')e=e.target;
      if(e.kind==='variable')return aliases.get(e.name);
    }
    // A binary composition declaration can itself be specialized. Keep its
    // operand plan at the binding site to prevent a later name capture.
    function adapter(e){
      const op=e.kind==='transform'?libraryRef(e.target):
        e.kind==='call'&&e.virtualPath?aliases.get(e.qualifier):null;
      if(!['compose','and_then'].includes(op))return;
      if(e.name==='curry'){
        if(e.args.length&&(e.args.length!==2||e.args.some(a=>a.name!==null||a.expr.kind!=='partialHole')))
          reject('expected two curry slots');
        remaining-=e.args.length;
        return {op,curry:true};
      }
      if(e.name!=='partial')return;
      const index=e.args.findIndex(a=>a.expr.kind==='partialHole');
      if(e.args.length!==2||index<0||e.args.some(a=>a.name!==null))reject('expected two slots');
      const fixed=target(e.args[1-index].expr);
      if(fixed.arity!==1||fixed.curry)reject('expected unary operand');
      remaining--;
      return {op,index,fixed};
    }
    function normalize(e){
      if(e.kind!=='call')return e;
      const name=builtin(e)&&!used.has('Fnc')?e.name:
        e.qualifier===null?aliases.get(e.name):undefined;
      if(!name)return e;
      if(!e.args.length||e.args.some(a=>a.name!==null))reject('expected positional Fnc operands');
      const [first,...args]=e.args;
      if(typeof name==='object'){
        if(e.args.length!==1)reject('expected one callable');
        if(name.curry){
          const fixed=target(first.expr);
          if(fixed.arity!==1||fixed.curry)reject('expected unary operand');
          return {kind:'libraryStage',alias:{op:name.op,index:1,fixed}};
        }
        const fixed={kind:'boundPlan',plan:name.fixed};
        return {kind:'transform',name:name.op,target:name.index?fixed:first.expr,
          args:[arg(name.index?first.expr:fixed)]};
      }
      if(name==='arity'){
        if(args.length)reject('arity requires one callable');
        return {kind:'planArity',target:first.expr};
      }
      if(name==='apply'){
        const product=args[0]?.expr;
        if(e.applyProduct||args.length!==1||product?.kind!=='libraryProduct')
          reject('apply requires a callable and one immediate Tuple or Record');
        let fields=product.args;
        if(product.applyProduct==='record'){
          const family=roots.get(first.expr.name);
          if(family?.length!==1||used.has(first.expr.name))reject('expected declared record target');
          const params=family[0].params;
          const map=new Map(fields.map(a=>[a.name,a.expr]));
          // Reordering is safe only for inert literals.
          if(map.size!==fields.length||map.size!==params.length||
             params.some(k=>!scalarType(map.get(k)?.kind)))reject('expected exact literal record fields');
          fields=params.map(k=>arg(map.get(k)));
        }
        return {kind:'libraryInvoke',target:first.expr,args:fields};
      }
      if(name==='call')return {kind:'libraryInvoke',target:first.expr,args};
      return {kind:'transform',name,target:first.expr,args};
    }
    function binding(n){
      const receiver=n.localType==='receiver'&&n.init.kind==='newClass';
      // val and const mut both fix the binding. Neither grants write
      // access to the factory's immutable captured integer.
      const owned=creates(n.init)&&n.mutableReceiver===true;
      // val and const mut fix the root. Admit only scalar literal
      // locals here, never mutable plans, references or aliases.
      const fixedScalar=n.mutableReceiver===true&&!n.writable&&!n.lexicalLet&&!n.bindingTransfer&&
        (n.init.kind==='int'&&['int','inferredInt'].includes(n.localType)||
         n.init.kind==='bool'&&['bool','inferredInt'].includes(n.localType)||
         n.init.kind==='float'&&['float','inferredInt'].includes(n.localType));
      if((!receiver&&!fixedScalar&&((!n.constPairAlias&&!owned)||n.localType!=='inferredInt'))||used.has(n.name)||
         roots.has(n.name)||occupied.has(n.name)||reserved(n.name)||n.name==='_')
        reject('requires fresh const bindings');
      used.add(n.name);
    }
    function inert(a,expected){
      if(a.name===null&&a.expr.kind==='scalarTake')return arg(transfer(a.expr,expected));
      // A scalar copy of a proven scalar read is inert even if the
      // plan is reused. Keep the copy node for ordinary type checking.
      const read=a.expr.kind==='scalarCopy'?a.expr.inner:a.expr;
      if(a.name!==null||!(scalarType(a.expr.kind)||
        (read.kind==='variable'&&values.has(read.name))))
        reject('only positional scalar literals and immutable scalar values can be fused');
      if(read.kind==='variable')checkRead(read.name);
      const actual=read.kind==='variable'?values.get(read.name):a.expr.kind;
      if(actual!==expected)reject('bound value has the wrong scalar type');
      return a;
    }
    // The object that `e` names, for a call of `method` when there is one.
    function instance(e,method=null,arity=null){
      const obj=e.kind==='variable'?instances.get(e.name):e;
      if(method&&e.kind==='variable'&&readonly.has(e.name)&&classes.get(obj?.name)?.methods
        .some(m=>m.name===method&&m.mutableReceiver&&(arity===null||m.params.length===arity)))
        fail('E_RECEIVER_CAPTURE: write requires mutable receiver for '+obj.name+'.'+method);
      if(obj?.kind!=='newClass'||!classes.has(obj.name))reject('requires a known class');
      // Metadata may erase the constructor. Accept only total, inert inputs.
      if(classes.get(obj.name).finalInt){
        const [a]=obj.args;
        if(obj.args.length!==1||a.name!==null||a.expr.kind!=='int'||
           BigInt(a.expr.value)<-(1n<<63n)||BigInt(a.expr.value)>=(1n<<63n))
          reject('expected one positional integer literal');
      }else if(obj.args.length)reject('requires a fieldless class with an empty constructor');
      return obj;
    }
    function method(e){
      const receiver=instance(e.receiver,e.name);
      const family=classes.get(receiver.name).methods.filter(m=>m.name===e.name);
      const m=family[0];
      if(family.length!==1||!m.pub||!scalarType(m.returnType)||!m.paramTypes.every(scalarType))
        reject('requires a unique public scalar method');
      return {...signature(m),arity:m.params.length,stages:[{kind:'methodCall',receiver,name:e.name}]};
    }
    function fill(stage,positions){
      let index=0;
      const slots=stage.slots?stage.slots.map(x=>x??positions[index++]):positions;
      return {...stage,slots};
    }
    function target(e,d=0,expected=null){
      if(d>64)reject('chain limit');
      if(e.kind==='boundPlan')return e.plan;
      if(e.kind==='functionRef')return target(e.target,d+1,expected);
      if(e.kind==='methodRef')return method(e);
      if(e.kind==='variable'){
        if(plans.has(e.name))return plans.get(e.name);
        const candidates=roots.get(e.name);
        const family=expected===null?candidates:candidates?.filter(f=>f.params.length===expected);
        if(used.has(e.name)||occupied.has(e.name)||!family)
          reject('requires unshadowed unary integer functions or bound methods');
        const fn=family[0];
        if(family.length!==1||fn.kind!=='fnc'||fn.genericParameter!==undefined||fn.throws!==undefined||
           !signature(fn).inputs.every(scalarType)||!scalarType(signature(fn).output))
          reject('requires a unique fixed scalar signature');
        return {...signature(fn),arity:family[0].params.length,stages:[{kind:'call',name:e.name,qualifier:null}]};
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
        const [first,second]=e.name==='compose'?[right,left]:[left,right];
        if(first.output!==second.inputs[0])reject('incompatible composition types');
        return {arity:1,inputs:first.inputs,output:second.output,
          stages:first.stages.concat(second.stages)};
      }
      const n=left.arity;
      if(n<2||n>32||left.curry||left.stages.length!==1)
        reject('requires a fixed target with 2..32 parameters');
      const holes=e.args.filter(a=>a.expr.kind==='partialHole').length;
      if(e.name==='partial'){
        if(e.args.length!==n||!holes||holes===n)
          reject('partial requires one slot per parameter, at least one $ and one bound value');
        const slots=e.args.map((a,i)=>a.expr.kind==='partialHole'?null:inert(a,left.inputs[i]));
        remaining-=holes;
        return {arity:holes,inputs:left.inputs.filter((_,i)=>slots[i]===null),output:left.output,stages:[fill(left.stages[0],slots)]};
      }
      if(e.args.length&&(holes!==n||e.args.length!==n))
        reject('curry expects one $ per parameter or no slots. Use partial to bind values');
      remaining-=holes;
      return {...left,curry:[]};
    }
    function advance(prior,args){
      if(!prior?.curry||prior.arity<=1||args.length!==1)reject('expected one curry argument');
      const prefix=[...prior.curry,inert(args[0],prior.inputs[0])];
      const inputs=prior.inputs.slice(1);
      if(prior.arity===2)return {arity:1,inputs,output:prior.output,stages:[fill(prior.stages[0],[...prefix,null])]};
      return {...prior,inputs,arity:prior.arity-1,curry:prefix};
    }
    function execution(e){
      if(e.kind==='libraryInvoke')return target(e.target);
      if(e.kind==='invokePlan'){
        const base=e.target;
        if(base.kind==='boundPlan'||base.kind==='functionRef'||base.kind==='methodRef'||base.kind==='transform'||operation(base)&&!instances.has(base.qualifier))
          return target(base);
        return advance(execution(base),base.args);
      }
      if(e.kind!=='call')return null;
      if(e.qualifier===null)return plans.get(e.name);
      if(instances.has(e.qualifier))return method({receiver:variable(e.qualifier),name:e.name});
      if(e.name==='call'){
        if(e.virtualPath&&roots.has(e.qualifier))return target(variable(e.qualifier),0,e.args.length);
        return plans.get(e.qualifier);
      }
      return null;
    }
    // A void call runs in source order and has no value to specialize. The
    // ordinary resolver still proves that the target exists and returns void.
    function voidCall(e){
      const args=e.args.map(a=>({...a,expr:expand(a.expr)}));
      if(e.qualifier!==null&&instances.has(e.qualifier))
        return {kind:'methodCall',receiver:instance(variable(e.qualifier),e.name,args.length),name:e.name,args};
      if(e.qualifier!==null||used.has(e.name))reject('expected a supported direct invocation');
      return {...e,args};
    }
    const locals=[];
    let node=first;
    while(node?.kind==='local'||node?.kind==='seqVoidCall'){
      if(node.kind==='seqVoidCall'){
        locals.push({kind:'seqVoidCall',call:voidCall(node.call)});
        node=node.value;
        continue;
      }
      const init=normalize(node.init);
      const alias=libraryRef(init)??adapter(init)??(init.kind==='libraryStage'?init.alias:null);
      binding(node);
      if(creates(init)){
        const factory=factories.get(init.name);
        if(used.has(init.name)||init.args.length!==factory.params.length||
           init.virtualPath||init.applyProduct||init.bareIntrinsic)
          reject('expected exact snapshot arguments');
        const env=new Array(factory.params.length);
        let named=false;
        // Evaluate in source order. Only the slot references are permuted.
        for(const [position,a] of init.args.entries()){
          if(a.name!==null)named=true;
          else if(named)reject('positional argument after label');
          const index=a.name===null?position:factory.params.indexOf(a.name);
          if(index<0||env[index]!==undefined)reject('unknown or duplicate snapshot argument');
          const name='$owned_env_'+temporary++;
          env[index]=name;
          const localType=factory.paramTypes[index]==='bool'?'bool':'inferredInt';
          locals.push({kind:'local',name,localType,ownedSnapshot:true,init:expand(a.expr)});
        }
        plans.set(node.name,{inputs:['int'],arity:1,output:'int',
          stages:[{kind:'ownedLambda',env,factory}]});
      }else if(isSignature(init)){
        // Resolve unused metadata with the same checks as a returned descriptor.
        signatures.set(node.name,describe(init));
      }else if(alias)aliases.set(node.name,alias);
      else if(init.kind==='newClass'){
        // This profile stores a literal in the specialized receiver. A
        // shorthand may read a fixed integer local already checked above.
        const [item]=init.args;
        if(init.args.length===1&&item.expr.kind==='variable'&&fixedInts.has(item.expr.name)){
          checkRead(item.expr.name);
          instances.set(node.name,instance({...init,args:[{...item,expr:fixedInts.get(item.expr.name)}]}));
        }else instances.set(node.name,instance(init));
        if(!node.mutableReceiver)readonly.add(node.name);
      }
      else{
        const prior=execution(init);
        if(prior?.curry)plans.set(node.name,advance(prior,init.args));
        else if(init.kind==='functionRef'||init.kind==='methodRef'||init.kind==='transform'||
          (operation(init)&&!instances.has(init.qualifier))||
          (init.kind==='variable'&&(plans.has(init.name)||roots.has(init.name))))
          plans.set(node.name,target(init));
        else{
          // Keep scalar temporaries in source order, including unused traps.
          const localType=node.mutableReceiver&&['bool','float'].includes(init.kind)&&node.localType==='inferredInt'
            ?init.kind:node.localType;
          locals.push({...node,localType,init:expand(init)});
          if(init.kind==='int'&&!node.writable&&!node.lexicalLet&&!node.bindingTransfer)
            fixedInts.set(node.name,init);
          values.set(node.name,localType==='inferredInt'?'int':localType);
        }
      }
      node=node.body;
    }
    function describe(e){
        const plan=target(variable(e.qualifier));
        const inputs=plan.inputs.map(t=>'value '+t);
        const shape=plan.curry?
          inputs.reduceRight((tail,t)=>'fnc('+t+')->'+tail,plan.output):
          'fnc('+inputs.join(',')+')->'+plan.output;
        return {kind:'string',value:shape+';effects=undeclared'};
      }
    function expand(e,depth=0){
      if(depth>128||--budget<0)reject('composition expansion limit');
      e=normalize(e);
      if(e.kind==='binary'&&['+','-','*'].includes(e.op))
        return {...e,left:expand(e.left,depth+1),right:expand(e.right,depth+1)};
      if(e.kind==='neg'||e.kind==='scalarCopy')return {...e,inner:expand(e.inner,depth+1)};
      if(e.kind==='variable')checkRead(e.name);
      if(scalarType(e.kind)||(e.kind==='variable'&&values.has(e.name)))return e;
      if(descriptor&&isSignature(e))return describe(e);
      if(e.kind==='planArity'){
        const declaration=libraryRef(e.target);
        if(['compose','and_then'].includes(declaration))return {kind:'int',value:'2'};
      }
      if(e.kind==='planArity'||(e.virtualPath&&e.name==='arity'&&(plans.has(e.qualifier)||roots.has(e.qualifier))&&!e.args.length)){
        const p=e.kind==='planArity'?target(e.target):target(variable(e.qualifier));
        return {kind:'int',value:String(p.curry?1:p.arity)};
      }
      if(e.kind==='variable'&&signatures.has(e.name))reject('signature is not an integer');
      if(forwards(e)){
        if(used.has(e.name)||e.args.length!==2||e.args.some(a=>a.name!==null))
          reject('expected positional callback and integer');
        const callback=target(e.args[0].expr,0,1);
        if(callback.arity!==1||callback.curry||callback.inputs[0]!=='int'||callback.output!=='int')reject('expected unary int callback');
        const body=forwarders.get(e.name);
        const init=expand(e.args[1].expr,depth+1);
        // Preserve eager evaluation even when the body ignores or repeats x.
        // '$' is outside the source identifier alphabet. Never expose this
        // internal name to user resolution or inline the caller expression twice.
        if(body.kind==='call'&&body.args[0].expr.kind==='variable')
          return apply(callback,[arg(init)]);
        const name='$callback_input_'+temporary++;
        function instantiate(part,d){
          if(d>128||--budget<0)reject('callback expansion limit');
          if(part.kind==='variable')return variable(name);
          if(part.kind==='int')return part;
          if(part.kind==='neg')return {...part,inner:instantiate(part.inner,d+1)};
          if(part.kind==='binary')return {...part,left:instantiate(part.left,d+1),
            right:instantiate(part.right,d+1)};
          if(part.kind!=='call')reject('invalid callback expression');
          return apply(callback,[arg(instantiate(part.args[0].expr,d+callback.stages.length))]);
        }
        return {kind:'local',name,localType:'inferredInt',init,body:instantiate(body,depth+1)};
      }
      const plan=execution(e);
      if(!plan){
        if((e.kind==='call'&&e.qualifier===null&&roots.has(e.name)&&!used.has(e.name))||
           (e.kind==='methodCall'&&e.receiver.kind==='newClass'))
          return {...e,args:e.args.map(a=>({...a,expr:expand(a.expr,depth+1)}))};
        reject('expected a supported direct invocation');
      }
      if(e===node&&scalar(owner)&&plan.output!=='int')reject('incompatible callback return type');
      // Direct instance calls keep their labels for the checked method binder.
      // Callable composition and partial slots still require positional inputs.
      if(e.kind==='call'&&instances.has(e.qualifier)&&plan.stages.length===1&&
         plan.stages[0].kind==='methodCall'&&e.args.some(a=>a.name!==null)){
        return {...plan.stages[0],args:e.args.map(a=>({...a,expr:expand(a.expr,depth+1)}))};
      }
      if(e.args.length!==plan.arity||plan.curry||e.args.some(a=>a.name!==null))
        reject('wrong positional argument count');
      return apply(plan,e.args.map((a,i)=>arg(e===node&&a.expr.kind==='scalarTake'
        ?transfer(a.expr,plan.inputs[i]):expand(a.expr,depth+plan.stages.length))));
    }
    function apply(plan,args){
      const stages=plan.stages;
      if((budget-=stages.length)<0)reject('composition expansion limit');
      let value;
      for(const {slots,...stage} of stages){
        let i=0;
        const actual=slots?slots.map(slot=>slot??args[i++]):args;
        if(stage.kind==='ownedLambda'){
          if(actual.length!==1||actual[0].name!==null)reject('expected unary lambda operand');
          const input='$owned_arg_'+temporary++;
          value={kind:'local',name:input,localType:'inferredInt',init:actual[0].expr,
            body:lift(stage.factory.body,stage.factory,stage.env,input)};
        }else value={...stage,args:actual};
        args=[arg(value)];
      }
      return value;
    }
    if(descriptor&&locals.length)reject('cannot discard scalar evaluation for metadata');
    let result=expand(node);
    for(let i=locals.length-1;i>=0;i--)
      result=locals[i].kind==='seqVoidCall'?{...locals[i],value:result}:{...locals[i],body:result};
    owner.body=result;
  }
  if(remaining!==0)fail('E_PARTIAL_SLOT: unresolved $ outside a supported local specialization');
}
