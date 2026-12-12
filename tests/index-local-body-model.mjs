import {projectBody} from '../src/index-scalar-body-v1.mjs';
// Independent bounded source-local slot oracle for the actual projection helper.
// Constructed checked-domain IR only; compiler parser/validator integration is separate.
function checkLocalModel(projectBody){
  const id='relay/1', keys=[id+'#p@0',id+'#x@0',id+'#y@0'];
  const slots=[13,47]; // deliberately not source ordinals
  const metadata=new Map([[slots[0],{name:'x',mutable:false}],[slots[1],{name:'y',mutable:false}]]);
  const atom=[{kind:'int',value:'0'},{kind:'param',index:0},{kind:'capture',slot:slots[0]},{kind:'capture',slot:slots[1]}];
  const expressions=[...atom,...['+','-','*'].flatMap(op=>atom.flatMap(left=>atom.map(right=>({kind:'binary',op,left,right}))))];
  const owners=[{name:'relay',params:['p']}];
  const require=(ok,msg)=>{if(!ok)throw Error(msg)};
  function inventory(expr){
    const todo=[expr], list=[];
    while(todo.length){
      const e=todo.pop();
      if(e.kind==='binary')todo.push(e.right,e.left);
      else if(e.kind==='param')list.push(0);
      else if(e.kind==='capture')list.push(slots.indexOf(e.slot)+1);
    }
    return list;
  }
  function oracle(exprs){
    const dep=exprs.map(inventory);
    // x initializer sees only param; y initializer sees param+x;
    // return sees all. Lexical visibility is independent of slot number.
    if(dep.some((xs,i)=>xs.some(x=>x>i||x<0)))return null;
    const rows=[];
    for(let i=0;i<3;i++){
      const dst=i<2?keys[i+1]:id+'#return', expr=exprs[i];
      if(i<2)rows.push({kind:'binding',id:dst,fn:id,name:['x','y'][i],type:'int',mutable:false,role:'local',param_index:null,line:0,col:0});
      const fact=r=>({...r,fn:id,line:0,col:0,guard:null});
      rows.push(...dep[i].map(x=>fact({kind:'ref',binding:keys[x],access:'read'})));
      for(const x of new Set(dep[i]))rows.push(fact({kind:'flow',dst,src:keys[x],rel:expr.kind==='param'||expr.kind==='capture'?'COPIED_FROM':'DERIVED_FROM'}));
      if(i<2)rows.push(fact({kind:'ref',binding:dst,access:'write'}));
    }
    return rows;
  }
  function fn(a,b,ret){return {...owners[0],body:{kind:'local',slot:slots[0],init:a,body:{kind:'local',slot:slots[1],init:b,body:ret}}};}
  let worlds=0,accepted=0,denied=0,metadataDenials=0,duplicateReads=0;
  const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
  // Compare canonical object key order rather than requiring producer key order.
  const stable=x=>Array.isArray(x)?x.map(stable):x!==null&&typeof x==='object'?Object.fromEntries(Object.keys(x).sort().map(k=>[k,stable(x[k])])):x;
  for(const a of expressions)for(const b of expressions)for(const ret of expressions){
    const expected=oracle([a,b,ret]),actual=projectBody(fn(a,b,ret),owners,metadata);
    require(same(stable(actual),stable(expected)),'local oracle mismatch');
    worlds++;
    if(expected===null)denied++;
    else{
      accepted++;
      if([a,b,ret].some(e=>{const xs=inventory(e);return new Set(xs).size!==xs.length;}))duplicateReads++;
    }
  }
  const valid=fn(atom[0],atom[2],atom[3]);
  for(const bad of [new Map(),new Map([[13,metadata.get(13)]]),
    new Map([[13,{name:'p',mutable:false}],[47,metadata.get(47)]]),
    new Map([[13,metadata.get(13)],[47,{name:'x',mutable:false}]]),
    new Map([[13,{name:'x',mutable:true,previousSlot:99}],[47,metadata.get(47)]]),
    new Map([[13,{name:'$generated',mutable:false}],[47,metadata.get(47)]])]){
    require(projectBody(valid,owners,bad)===null,'unretained identity leaked');metadataDenials++;
  }
  require(projectBody({...valid,body:{...valid.body,body:{...valid.body.body,slot:13}}},owners,metadata)===null,'duplicate slot leaked');metadataDenials++;
  require(duplicateReads>0&&denied>0,'missing witness');
  return {worlds,accepted,denied,metadataDenials,duplicateReads};
}

console.log(JSON.stringify(checkLocalModel(projectBody)));
