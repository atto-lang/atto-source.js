import {projectBody} from '../src/index-scalar-body-v1.mjs';
// Bounded independent multiset oracle for actual checked-body projection helper.
// No parser, typechecker, or guest execution claim.
function verify(projectBody) {
  const atoms=[{kind:"int",value:1},{kind:"param",index:0},{kind:"param",index:1}];
  const extend=xs=>[...atoms,...["+","-","*"].flatMap(op=>xs.flatMap(left=>xs.map(right=>({kind:"binary",op,left,right}))))];
  const shallow=extend(atoms), deep=extend(shallow);
  const id="relay/2", target="target/2", bindings=[id+"#x@0",id+"#y@0"];
  const fns=[{name:"target",params:["a","b"]},{name:"relay",params:["x","y"]}];
  const wrap=row=>({...row,fn:id,line:0,col:0,guard:null});
  const flow=(dst,src,rel)=>wrap({kind:"flow",dst,src,rel});
  // Independent iterative left-to-right leaf inventory, not a recursion
  // over exporter records. Multiplicity is retained before deduplication.
  function leaves(expr){
    const pending=[expr], indices=[];
    while(pending.length){
      const e=pending.pop();
      if(e.kind==="param")indices.push(e.index);
      else if(e.kind==="binary")pending.push(e.right,e.left);
      else if(e.kind!=="int")throw Error("oracle domain");
    }
    return indices.map(i=>bindings[i]);
  }
  const distinct=xs=>xs.filter((v,i)=>xs.indexOf(v)===i);
  const references=xs=>xs.map(binding=>wrap({kind:"ref",binding,access:"read"}));
  const canonical=rows=>rows.map(r=>JSON.stringify(r,Object.keys(r).sort())).sort();
  // Canonical recursive encoding keeps argument arrays ordered, keys sorted.
  function stable(value){
    if(Array.isArray(value))return "["+value.map(stable).join(",")+"]";
    if(value!==null&&typeof value==="object")return "{"+Object.keys(value).sort().map(k=>JSON.stringify(k)+":"+stable(value[k])).join(",")+"}";
    return JSON.stringify(value);
  }
  const multiset=rows=>stable(rows.map(stable).sort());
  const require=(ok,msg)=>{if(!ok)throw Error(msg);};
  let bodies=0,calls=0,denials=0;
  const mutations={dedup_refs:0,sort_reads:0,flip_direct:0,swap_args:0,drop_return:0};
  for(const body of deep){
    const refs=leaves(body);
    const expected=[...references(refs),...distinct(refs).map(src=>flow(id+"#return",src,body.kind==="param"?"COPIED_FROM":"DERIVED_FROM"))];
    const actual=projectBody({...fns[1],body},fns);
    require(Array.isArray(actual)&&multiset(actual)===multiset(expected),"scalar body mismatch");
    bodies++;
  }
  for(const a of shallow)for(const b of shallow){
    const exprs=[a,b], inventories=exprs.map(leaves);
    const args=inventories.map((xs,i)=>({reads:distinct(xs),direct:exprs[i].kind==="param"}));
    const expected=[...references(inventories.flat()),
      ...args.flatMap((arg,i)=>arg.reads.map(src=>flow(target+"#param"+i,src,arg.direct?"PASSED_AS":"PASSED_DERIVED"))),
      wrap({kind:"call",callee:target,call_kind:"call",certainty:"EXACT",args}),
      flow(id+"#return",target+"#return","RETURNED_FROM")];
    const actual=projectBody({...fns[1],body:{kind:"call",target:0,args:exprs}},fns);
    require(Array.isArray(actual)&&multiset(actual)===multiset(expected),"call body mismatch");
    const mutants={
      dedup_refs:expected.filter((r,i)=>r.kind!=="ref"||expected.findIndex(q=>stable(q)===stable(r))===i),
      sort_reads:expected.map(r=>r.kind==="call"?{...r,args:r.args.map(x=>({...x,reads:[...x.reads].sort()}))}:r),
      flip_direct:expected.map(r=>r.kind==="call"?{...r,args:r.args.map(x=>({...x,direct:!x.direct}))}:r),
      swap_args:expected.map(r=>r.kind==="call"?{...r,args:[...r.args].reverse()}:r),
      drop_return:expected.filter(r=>r.rel!=="RETURNED_FROM")};
    for(const [k,v] of Object.entries(mutants))if(multiset(v)!==multiset(expected))mutations[k]++;
    calls++;
  }
  for(const a of shallow){
    const nested={kind:"call",target:0,args:[a,atoms[0]]};
    for(const b of [{kind:"call",target:0,args:[a,nested]},{kind:"binary",op:"+",left:a,right:nested},{kind:"call",target:99,args:[a,atoms[0]]}]){
      require(projectBody({...fns[1],body:b},fns)===null,"unsupported body leaked prefix");
      denials++;
    }
  }
  require(Object.values(mutations).every(n=>n>0),"unobserved mutation");
  return {bodies,calls,denials,mutations};
}

console.log(JSON.stringify(verify(projectBody)));
