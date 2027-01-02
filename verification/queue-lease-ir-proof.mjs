// Fail-closed translation of the comparison-only queue guard IR subgraph.
export function buildGuardProof(ir) {
  const check=(v,m)=>{if(!v)throw Error(m)};
  const keys=(o,k)=>check(o&&typeof o==="object"&&!Array.isArray(o)&&Object.keys(o).sort().join(",")===k.split(",").sort().join(","),"unexpected node shape");
  const names=["clock_ok","claim_allowed","complete_allowed","renew_allowed"];
  const args=[["now","watermark"],["settled_flag","now","watermark","deadline","ttl"],["settled_flag","now","watermark","deadline","token","epoch"],["settled_flag","now","watermark","deadline","token","epoch","proposed"]];
  const ops={"<":"bvslt",">":"bvsgt","==":"="};
  const z="(_ bv0 64)",o="(_ bv1 64)",bv="(_ BitVec 64)";
  keys(ir,"schemaVersion,dialect,integerModel,sourceNamespace,modules,functions");
  check(ir.schemaVersion===2&&ir.dialect==="oreslang.program"&&ir.integerModel==="signed-i64-checked-provisional"&&ir.sourceNamespace===null&&Array.isArray(ir.modules)&&ir.modules.length===0&&Array.isArray(ir.functions)&&ir.functions.length===9,"unexpected IR profile");
  function lower(fs,prefix){
    return names.map((name,i)=>{
      const f=fs[i];keys(f,"module,name,kind,pub,params,body");
      check(f.name===name&&f.module===null&&f.kind==="fnc"&&f.pub===true&&JSON.stringify(f.params)===JSON.stringify(args[i]),"unexpected guard signature");
      function expr(n,depth=0){
        check(depth<32&&n&&typeof n==="object","invalid guard expression");
        const sub=x=>expr(x,depth+1);
        switch(n.kind){
          case "int":keys(n,"kind,value");check(n.value==="0"||n.value==="1","unsupported literal");return n.value==="0"?z:o;
          case "param":keys(n,"kind,index");check(Number.isInteger(n.index)&&n.index>=0&&n.index<args[i].length,"bad parameter");return args[i][n.index];
          case "call":keys(n,"kind,target,args");check(Number.isInteger(n.target)&&n.target>=0&&n.target<i&&Array.isArray(n.args)&&n.args.length===args[n.target].length,"unsupported call");return `(${prefix}${n.target} ${n.args.map(sub).join(" ")})`;
          case "if":keys(n,"kind,condition,yes,no");keys(n.condition,"kind,op,left,right");check(n.condition.kind==="compare"&&Object.hasOwn(ops,n.condition.op),"unsupported comparison");return `(ite (${ops[n.condition.op]} ${sub(n.condition.left)} ${sub(n.condition.right)}) ${sub(n.yes)} ${sub(n.no)})`;
          default:throw Error("unsupported expression "+n.kind);
        }
      }
      return `(define-fun ${prefix}${i} (${args[i].map(a=>`(${a} ${bv})`).join(" ")}) ${bv} ${expr(f.body)})`;
    });
  }
  const spec=["(and (bvsge now "+z+") (bvsge now watermark))","(and (bvsge now "+z+") (bvsge now watermark) (= settled_flag "+z+") (bvsle deadline now) (bvsgt ttl "+z+"))","(and (bvsge now "+z+") (bvsge now watermark) (= settled_flag "+z+") (bvslt now deadline) (bvsgt token "+z+") (= token epoch))","(and (bvsge now "+z+") (bvsge now watermark) (= settled_flag "+z+") (bvslt now deadline) (bvsgt token "+z+") (= token epoch) (bvsgt proposed deadline))"];
  const lines=["(set-logic QF_BV)",...[...new Set(args.flat())].map(a=>`(declare-const ${a} ${bv})`),...lower(ir.functions,"f")];
  function query(i,prefix,label){lines.push(`(echo "${label}")`,`(push)(assert (distinct (${prefix}${i} ${args[i].join(" ")}) (ite ${spec[i]} ${o} ${z})))(check-sat)(pop)`)}
  names.forEach((n,i)=>query(i,"f","actual-"+n));
  const mutations=[
    fs=>{fs[0].body.no.condition.op=">"},
    fs=>{fs[1].body.no.condition.op=">"},
    fs=>{fs[2].body.no.no.condition.op=">"},
    fs=>{fs[3].body.no.condition.op=">"}
  ];
  mutations.forEach((m,i)=>{const fs=JSON.parse(JSON.stringify(ir.functions));m(fs);const prefix="m"+i+"_";lines.push(...lower(fs,prefix));query(i,prefix,"mutant-"+names[i])});
  const rejects=[fs=>{fs[0].body.kind="binary"},fs=>{fs[1].body.condition.left.target=1},fs=>{fs[0].body.extra=true},fs=>{fs[0].body.condition.left.index=2},fs=>{fs[0].body.condition.op="<="},fs=>{fs[0].body.yes.value="2"}];
  for(const mutate of rejects){const fs=JSON.parse(JSON.stringify(ir.functions));mutate(fs);let denied=false;try{lower(fs,"bad")}catch{denied=true}check(denied,"unsupported IR accepted")}
  return lines.join("\n")+"\n";
}
