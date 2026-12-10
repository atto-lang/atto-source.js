// Internal emitter seam: input is the already validated program-v2 IR.
// No schema, cache, or default compiler change. Host stack traces and resource
// exhaustion are outside the closed scalar profile's observable contract.
export function projectedWrapperPlans(program) {
  const deny=()=>{throw new Error('E_PROJECTED_WRAPPER_PROFILE: closed scalar only');};
  const fs=program.functions;
  if(program.sourceNamespace!==null||program.modules.length||program.classes?.length||
     program.generators?.length||program.fileExports?.length||fs.length>64)deny();
  const edges=fs.map(()=>new Set());
  let nodes=0;
  function scan(e,owner,depth) {
    if(depth>32||++nodes>4096)deny();
    switch(e.kind){
      case 'int':case 'param':return;
      case 'neg':scan(e.inner,owner,depth+1);return;
      case 'binary':
        if(!['+','-','*'].includes(e.op))deny();
        scan(e.left,owner,depth+1);scan(e.right,owner,depth+1);return;
      case 'call':case 'namedCall':
        edges[owner].add(e.target);
        for(const a of e.args)scan(a,owner,depth+1);
        return;
      default:deny();
    }
  }
  fs.forEach((f,i)=>{
    if(f.module!==null||f.kind!=='fnc'||f.params.length>8||f.throws!==undefined||
       (f.returnType??'int')!=='int'||f.paramTypes?.some(t=>t!=='int'))deny();
    scan(f.body,i,0);
  });
  const plans=new Map();
  fs.forEach((f,i)=>{
    const b=f.body;
    if(f.pub||b.kind!=='call'||edges[b.target].size||
       !b.args.every(a=>a.kind==='param'))return;
    plans.set(i,{target:b.target,slots:b.args.map(a=>a.index)});
  });
  return plans;
}

// Evaluate ALL expressions in lexical order before the wrapper's parameter
// checks. Do not duplicate producer strings or drop unused producer checks.
// Numeric targets and slot indexes come only from the validated IR plan.
export function emitProjectedCall(plan,actuals) {
  const declarations=actuals.map((expr,i)=>'const _wrap'+i+'='+expr+';');
  const checks=actuals.map((_,i)=>'_check(_wrap'+i+');');
  const args=plan.slots.map(i=>'_wrap'+i).join(',');
  return '(()=>{'+declarations.join('')+checks.join('')+'return _f'+plan.target+'('+args+');})()';
}
