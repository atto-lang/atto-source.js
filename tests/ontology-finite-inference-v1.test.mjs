import { test } from "node:test";
import { evaluateFiniteOntology } from "../src/ontology-finite-ir-v1.mjs";

function verify(evaluate) {
  const assert=(p,msg)=>{if(!p)throw Error(msg);};
  const bytes=s=>Uint8Array.from(s,c=>c.charCodeAt(0));
  const H="ATTO-ONTOLOGY-FINITE/1\n";
  const graph=mask=>H+"C|a|N\nC|b|N\nC|c|N\nR|e|N|N\nR|r|N|N\n"+Array.from({length:9},(_,i)=>mask&(1<<i)?`F|e|${"abc"[Math.floor(i/3)]}|${"abc"[i%3]}\n`:"").join("")+"Q|b|r,?x,?y|e,?x,?y\nQ|t|r,?x,?z|r,?x,?y|e,?y,?z\n";
  let graphs=0,memberships=0,monotonic=0,budgetCuts=0,typed=0;
  for(let mask=0;mask<512;mask++){
    const mat=Array.from({length:3},(_,i)=>Array.from({length:3},(_,j)=>Boolean(mask&(1<<(i*3+j)))));
    for(let k=0;k<3;k++)for(let i=0;i<3;i++)for(let j=0;j<3;j++)mat[i][j] ||= mat[i][k]&&mat[k][j];
    const got=evaluate(bytes(graph(mask)));
    assert(got.status==="COMPLETE","graph complete");
    const keys=new Set(got.facts.map(x=>x.join(",")));
    assert(keys.size===got.facts.length,"unique");
    for(let i=0;i<3;i++)for(let j=0;j<3;j++){
      assert(keys.has(`r,${"abc"[i]},${"abc"[j]}`)===mat[i][j],"reachability");
      assert(keys.has(`e,${"abc"[i]},${"abc"[j]}`)===Boolean(mask&(1<<(3*i+j))),"preserve asserted");memberships+=2;
    }
    for(let i=0;i<9;i++)if(!(mask&(1<<i))){
      const bigger=evaluate(bytes(graph(mask|(1<<i))));
      assert(bigger.status==="COMPLETE","superset complete");
      const set=new Set(bigger.facts.map(x=>x.join(",")));
      assert([...keys].every(k=>set.has(k)),"monotonic");monotonic++;
    }
    assert(JSON.stringify(got)===JSON.stringify(evaluate(bytes(graph(mask)),got.facts.length,got.work)),"exact budget");
    if(got.facts.length){const cut=evaluate(bytes(graph(mask)),got.facts.length-1);assert(cut.status==="INDETERMINATE"&&!Object.hasOwn(cut,"facts"),"fact cutoff");}
    const cut=evaluate(bytes(graph(mask)),4096,got.work-1);assert(cut.status==="INDETERMINATE"&&!Object.hasOwn(cut,"facts"),"work cutoff");graphs++;
  }
  const wire=bytes(graph(10)),full=evaluate(wire);
  for(let n=0;n<full.work;n++){const out=evaluate(wire,4096,n);assert(out.status==="INDETERMINATE"&&!Object.hasOwn(out,"facts"),"every cutoff");budgetCuts++;}
  // Independently enumerate all typed ground substitutions for each unary
  // rule, against all four possible input subsets of p and q.
  for(const a of ["A","B"])for(const b of ["A","B"])for(const c of ["A","B"])
  for(const h of ["a","b","?x","?y"])for(const l of ["a","b","?x","?y"])for(const r of ["a","b","?x","?y"]){
    const val=(t,x,y)=>t==="?x"?x:t==="?y"?y:t;
    const type=t=>t==="a"?"A":"B";
    const assignments=[];
    for(const x of ["a","b"])for(const y of ["a","b"])if(type(val(h,x,y))===a&&type(val(l,x,y))===b&&type(val(r,x,y))===c)assignments.push([x,y]);
    const legal=(!h.startsWith("?")||h===l||h===r)&&assignments.length>0;
    for(let mask=0;mask<4;mask++){
      const p=b==="A"?"a":"b",q=c==="A"?"a":"b";
      const doc=H+`C|a|A\nC|b|B\nR|h|${a}\nR|p|${b}\nR|q|${c}\n`+(mask&1?`F|p|${p}\n`:"")+(mask&2?`F|q|${q}\n`:"")+`Q|r|h,${h}|p,${l}|q,${r}\n`;
      const got=evaluate(bytes(doc));
      if(!legal){assert(got.status==="INVALID"&&!Object.hasOwn(got,"facts"),"ill typed");}
      else{
        const expected=new Set();
        if(mask&1)expected.add(`p,${p}`);if(mask&2)expected.add(`q,${q}`);
        if(mask===3)for(const [x,y] of assignments)if(val(l,x,y)===p&&val(r,x,y)===q)expected.add(`h,${val(h,x,y)}`);
        assert(got.status==="COMPLETE"&&JSON.stringify(got.facts.map(t=>t.join(",")).sort())===JSON.stringify([...expected].sort()),"grounded rule");
      }
      typed++;
    }
  }
  const zero=evaluate(bytes(H+"R|p\nQ|r|p\n"));
  assert(zero.status==="COMPLETE"&&JSON.stringify(zero.facts)==='[["p"]]',"zero arity/body");
  const repeated=evaluate(bytes(H+"C|a|N\nC|b|N\nR|e|N|N\nR|s|N\nF|e|a|b\nF|e|b|b\nQ|r|s,?x|e,?x,?x\n"));
  assert(repeated.status==="COMPLETE"&&repeated.facts.some(x=>x.join(",")==="s,b")&&!repeated.facts.some(x=>x.join(",")==="s,a"),"repeated variable");
  for(const n of [-1,NaN,Infinity,4097,{},1.5])assert(evaluate(bytes(H),n).status==="INVALID","invalid limit");
  const empty=evaluate(bytes(H),0);assert(empty.status==="COMPLETE"&&empty.facts.length===0,"empty cap");
  return {graphs,memberships,monotonic,budgetCuts,typed,additionalControls:9};
}

test("bounded inference refinement against independent graph and grounding oracles",()=>{ console.log(JSON.stringify(verify(evaluateFiniteOntology))); });
