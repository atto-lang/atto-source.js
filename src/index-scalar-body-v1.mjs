// Narrow, position-free projection of already checked root integer IR.
// Unsupported expressions discard the entire function's provisional body rows.
export function projectBody(fn, functions, indexLocals=new Map()) {
  const id=fn.name+'/'+fn.params.length, rows=[];
  let visited=0;
  const scope=new Map(),names=new Set(fn.params),latest=new Map(),seenSlots=new Set();
  function append(record) {
    if(rows.length>=4096)throw Error('body budget');
    rows.push({...record,fn:id,line:0,col:0,guard:null});
  }
  function reads(e,depth=0) {
    if(!e||depth>32||++visited>4096)throw Error('body profile');
    switch(e.kind){
      case 'int':return [];
      case 'param':{
        if(!Number.isInteger(e.index)||e.index<0||e.index>=fn.params.length)throw Error('parameter identity');
        const binding=id+'#'+fn.params[e.index]+'@0';
        append({kind:'ref',binding,access:'read'});
        return [binding];
      }
      case 'capture':{
        const binding=scope.get(e.slot);
        if(binding===undefined)throw Error('unbound source-local slot');
        append({kind:'ref',binding,access:'read'});
        return [binding];
      }
      case 'neg':return reads(e.inner,depth+1);
      case 'binary':
        if(!['+','-','*'].includes(e.op))throw Error('unsupported operator');
        return [...new Set([...reads(e.left,depth+1),...reads(e.right,depth+1)])];
      default:throw Error('unsupported body');
    }
  }
  const flow=(dst,src,rel)=>append({kind:'flow',dst,src,rel});
  const direct=e=>e.kind==='param'||e.kind==='capture';
  function value(e,dst){
    if(e.kind==='call'){
      if(!Number.isInteger(e.target)||e.target<0||e.target>=functions.length)throw Error('target identity');
      const target=functions[e.target];
      if(e.paramOrder!==undefined||e.argOrder!==undefined||!Array.isArray(e.args)||e.args.length!==target.params.length)throw Error('argument inventory');
      const callee=target.name+'/'+target.params.length;
      const args=e.args.map((arg,i)=>{
        const keys=reads(arg),isDirect=direct(arg);
        for(const src of keys)flow(callee+'#param'+i,src,isDirect?'PASSED_AS':'PASSED_DERIVED');
        return {reads:keys,direct:isDirect};
      });
      append({kind:'call',callee,call_kind:'call',certainty:'EXACT',args});
      flow(dst,callee+'#return','RETURNED_FROM');
    }else{
      for(const src of reads(e))flow(dst,src,direct(e)?'COPIED_FROM':'DERIVED_FROM');
    }
  }
  try {
    let e=fn.body;
    while(e?.kind==='local'){
      if(++visited>4096||!Number.isSafeInteger(e.slot)||e.slot<0||seenSlots.has(e.slot))throw Error('invalid local slot');
      seenSlots.add(e.slot);
      const meta=indexLocals.get(e.slot);
      if(!meta||typeof meta.mutable!=='boolean'||!/^[A-Za-z_][A-Za-z0-9_]{0,127}(?![\s\S])/.test(meta.name))throw Error('unretained local identity');
      const key=id+'#'+meta.name+'@0';
      if(meta.previousSlot!==undefined){
        if(meta.mutable!==true||latest.get(meta.name)!==meta.previousSlot||
           scope.get(meta.previousSlot)!==key||
           indexLocals.get(meta.previousSlot)?.mutable!==true)
          throw Error('unproven mutable rebind');
        value(e.init,key); // read the old version before publishing the write
        append({kind:'ref',binding:key,access:'write'});
        scope.delete(meta.previousSlot); // no stale capture admission
      }else{
        if(names.has(meta.name))throw Error('duplicate source binding');
        if(rows.length>=4096)throw Error('body budget');
        rows.push({kind:'binding',id:key,fn:id,name:meta.name,type:'int',mutable:meta.mutable,role:'local',param_index:null,line:0,col:0});
        value(e.init,key); // previous scope only
        append({kind:'ref',binding:key,access:'write'});
        names.add(meta.name);
      }
      scope.set(e.slot,key);latest.set(meta.name,e.slot);
      e=e.body;
    }
    value(e,id+'#return');
    return rows;
  }catch{return null;}
}
