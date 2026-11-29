// Narrow, position-free projection of already checked root integer IR.
// Unsupported expressions discard the entire function's provisional body rows.
export function projectBody(fn, functions) {
  const id=fn.name+'/'+fn.params.length, rows=[];
  let visited=0;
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
      case 'neg':return reads(e.inner,depth+1);
      case 'binary':
        if(!['+','-','*'].includes(e.op))throw Error('unsupported operator');
        return [...new Set([...reads(e.left,depth+1),...reads(e.right,depth+1)])];
      default:throw Error('unsupported body');
    }
  }
  const flow=(dst,src,rel)=>append({kind:'flow',dst,src,rel});
  try {
    const e=fn.body, dst=id+'#return';
    if(e.kind==='call'){
      if(!Number.isInteger(e.target)||e.target<0||e.target>=functions.length)throw Error('target identity');
      const target=functions[e.target];
      if(!Array.isArray(e.args)||e.args.length!==target.params.length)throw Error('argument inventory');
      const callee=target.name+'/'+target.params.length;
      const args=e.args.map((arg,i)=>{
        const keys=reads(arg),direct=arg.kind==='param';
        for(const src of keys)flow(callee+'#param'+i,src,direct?'PASSED_AS':'PASSED_DERIVED');
        return {reads:keys,direct};
      });
      append({kind:'call',callee,call_kind:'call',certainty:'EXACT',args});
      flow(dst,callee+'#return','RETURNED_FROM');
    }else{
      for(const src of reads(e))flow(dst,src,e.kind==='param'?'COPIED_FROM':'DERIVED_FROM');
    }
    return rows;
  }catch{return null;}
}
