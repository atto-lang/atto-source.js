import { test } from "node:test";
import { schemaHeaderFromTokens, formatSchemaHeader, resolveSchemaHeaders } from "../src/schema-header-resolution-v1.mjs";

function runSchemaTests(schemaHeaderFromTokens,formatSchemaHeader,resolveSchemaHeaders){
  const tokens=s=>[...s.replaceAll(","," , ").trim().split(/\s+/).map(v=>({kind:v===","?"sym":"id",value:v})),{kind:"eof",value:"<eof>"}];
  let checks=0;const check=x=>{if(!x)throw Error("check "+checks);checks++};
  const equal=(a,b)=>check(JSON.stringify(a)===JSON.stringify(b));
  const reject=f=>{let rejected=false;try{f()}catch{rejected=true}check(rejected)};
  for(const value of [undefined,null,1,{},["X"]]){const malformed=tokens("define schema X as");malformed[2].value=value;reject(()=>schemaHeaderFromTokens(malformed))}
  const clauses=["extends Z","implements A,B","conforms C,D"];
  let valid=0,invalid=0;
  for(let len=0,count=1;len<=5;len++,count*=3)for(let n=0;n<count;n++){
    let code=n;const indexes=[];
    for(let i=0;i<len;i++){indexes.push(code%3);code=Math.floor(code/3)}
    const source=["define schema X",...indexes.map(i=>clauses[i]),"as"].join(" ");
    if(new Set(indexes).size!==len){reject(()=>schemaHeaderFromTokens(tokens(source)));invalid++;continue}
    const h=schemaHeaderFromTokens(tokens(source));
    equal(formatSchemaHeader(h),["define schema X",...clauses.filter((_,i)=>indexes.includes(i)).map(x=>x.replaceAll(",",", ")),"as"].join(" "));
    equal(schemaHeaderFromTokens(tokens(formatSchemaHeader(h))),h);valid++;
  }
  equal([valid,invalid],[16,348]);
  const d=(n,b=null,sealed=false,ifs=[],cs=[])=>({header:{name:n,pub:false,extends:b,implements:ifs,conforms:cs},sealed});
  const obligations=[{name:"I",kind:"interface"},{name:"T",kind:"trait"},{name:"C",kind:"contract"},{name:"D",kind:"contract"}];
  const ds=[d("A",null,false,["I"],["C"]),d("B","A",false,["T"],["D"]),d("Z","B")];
  equal(resolveSchemaHeaders(ds,obligations).at(-1),{name:"Z",ancestors:["B","A"],interfaces:["I","T"],contracts:["C","D"]});
  equal(resolveSchemaHeaders(ds,obligations),resolveSchemaHeaders([...ds].reverse(),[...obligations].reverse()));
  for(const bad of [[d("A","Missing")],[d("A","I")],[d("A","A")],[d("A","B"),d("B","A")],[d("A",null,true),d("B","A")],[d("A"),d("A")],[d("I")],[d("A",null,false,["C"])],[d("A",null,false,[],["I"])],[d("A",null,false,["I","I"])],[d("A",null,false,[],["C","C"])]])reject(()=>resolveSchemaHeaders(bad,obligations));
  let acyclic=0,cyclic=0;
  for(let code=0;code<625;code++){
    let n=code;const graph=[],reach=Array.from({length:4},()=>Array(4).fill(false));
    for(let i=0;i<4;i++){const p=n%5-1;n=Math.floor(n/5);graph.push(d("S"+i,p<0?null:"S"+p));if(p>=0)reach[i][p]=true}
    for(let k=0;k<4;k++)for(let i=0;i<4;i++)for(let j=0;j<4;j++)reach[i][j]||=reach[i][k]&&reach[k][j];
    if(reach.some((row,i)=>row[i])){reject(()=>resolveSchemaHeaders(graph,[]));cyclic++;continue}
    const result=resolveSchemaHeaders(graph,[]);
    for(let i=0;i<4;i++)equal([...result[i].ancestors].sort(),reach[i].flatMap((r,j)=>r?["S"+j]:[]));
    equal(result,resolveSchemaHeaders([...graph].reverse(),[]));acyclic++;
  }
  equal([acyclic,cyclic],[125,500]);
  return {checks,valid,invalid,acyclic,cyclic};
}

test("bounded schema header and inheritance parity",()=>{const r=runSchemaTests(schemaHeaderFromTokens,formatSchemaHeader,resolveSchemaHeaders);console.log(r)});
