import { test } from "node:test";
import { evaluateFiniteOntology, certifyFiniteOntology, verifyFiniteOntologyCertificate } from "../src/ontology-finite-ir-v1.mjs";

function verifyCertificates({evaluateFiniteOntology:evaluate,certifyFiniteOntology:certify,verifyFiniteOntologyCertificate:verify}){
  const b=s=>Uint8Array.from(s,c=>c.charCodeAt(0)), str=a=>String.fromCharCode(...a);
  const H="ATTO-ONTOLOGY-FINITE/1\n", T="ATTO-ONTOLOGY-TRACE/1\n";
  const check=(x,msg)=>{if(!x)throw Error(msg);};
  let graphs=0,programs=0,typed=0,mutations=0,cuts=0;
  const round=(wire,expected)=>{
    const data=b(wire),proof=certify(data),normal=evaluate(data);
    check(proof.status==="COMPLETE"&&normal.status==="COMPLETE","producer");
    check(JSON.stringify(proof.facts)===JSON.stringify(expected),"producer oracle");
    check(JSON.stringify(proof.facts)===JSON.stringify(normal.facts),"legacy parity");
    const result=verify(data,proof.certificate);
    check(result.status==="COMPLETE"&&JSON.stringify(result.facts)===JSON.stringify(expected),"checker oracle");
    check(str(proof.certificate)===str(certify(data).certificate),"deterministic proof");
    check(verify(data,proof.certificate,proof.facts.length,result.work).status==="COMPLETE","exact proof cap");
    if(result.work){
      const cut=verify(data,proof.certificate,4096,result.work-1);
      check(cut.status==="INDETERMINATE"&&!Object.hasOwn(cut,"facts"),"checker cutoff");cuts++;
    }
    if(proof.work){
      const cut=certify(data,4096,proof.work-1);
      check(cut.status==="INDETERMINATE"&&!Object.hasOwn(cut,"certificate")&&!Object.hasOwn(cut,"facts"),"producer cutoff");cuts++;
    }
    const lines=str(proof.certificate).trimEnd().split("\n");
    if(lines.length>1){
      check(verify(data,b(lines.slice(0,-1).join("\n")+"\n")).status==="INVALID","truncated productive trace");mutations++;
      check(verify(data,b(str(proof.certificate)+lines[1]+"\n")).status==="INVALID","duplicate trace step");mutations++;
      check(verify(data,b(str(proof.certificate).replace(/^P\|[^|\n]+/m,"P|unknown"))).status==="INVALID","unknown rule");mutations++;
    }
  };
  for(let mask=0;mask<512;mask++){
    const m=Array.from({length:3},(_,i)=>Array.from({length:3},(_,j)=>!!(mask&(1<<(3*i+j)))));
    const asserted=[];
    for(let i=0;i<3;i++)for(let j=0;j<3;j++)if(m[i][j])asserted.push(["e","abc"[i],"abc"[j]]);
    let wire=H+"C|a|N\nC|b|N\nC|c|N\nR|e|N|N\nR|r|N|N\n"+asserted.map(t=>"F|"+t.join("|")+"\n").join("")+"Q|b|r,?x,?y|e,?x,?y\nQ|t|r,?x,?z|r,?x,?y|e,?y,?z\n";
    for(let k=0;k<3;k++)for(let i=0;i<3;i++)for(let j=0;j<3;j++)m[i][j] ||= m[i][k]&&m[k][j];
    const expected=asserted.slice();
    for(let i=0;i<3;i++)for(let j=0;j<3;j++)if(m[i][j])expected.push(["r","abc"[i],"abc"[j]]);
    round(wire,expected);graphs++;
  }
  for(let p=0;p<256;p++)for(let initial=0;initial<4;initial++){
    const rules=[];for(let i=0;i<8;i++)if(p&(1<<i))rules.push({head:i>>2,body:i&3,id:`r${i}`});
    let least=3;
    for(let m=0;m<4;m++)if((m&initial)===initial&&rules.every(r=>(m&r.body)!==r.body||!!(m&(1<<r.head))))least&=m;
    let wire=H+"R|a\nR|b\n";
    for(let i=0;i<2;i++)if(initial&(1<<i))wire+="F|"+"ab"[i]+"\n";
    for(const r of rules)wire+="Q|"+r.id+"|"+"ab"[r.head]+[0,1].filter(i=>r.body&(1<<i)).map(i=>"|"+"ab"[i]).join("")+"\n";
    round(wire,[0,1].filter(i=>least&(1<<i)).map(i=>["ab"[i]]));programs++;
  }
  // Independent typed grounding: one representative per type, two unary body atoms.
  const ids=["a","b"],types=["A","B"],terms=["a","b","?x","?y"];
  const value=(t,x,y)=>t==="?x"?x:t==="?y"?y:t, type=t=>t==="a"?"A":"B";
  for(const a of types)for(const c of types)for(const d of types)
  for(const h of terms)for(const l of terms)for(const r of terms){
    const envs=[];for(const x of ids)for(const y of ids)if(type(value(h,x,y))===a&&type(value(l,x,y))===c&&type(value(r,x,y))===d)envs.push([x,y]);
    const legal=(!h.startsWith("?")||h===l||h===r)&&envs.length>0;
    for(let m=0;m<4;m++){
      const p=c==="A"?"a":"b",q=d==="A"?"a":"b";
      const wire=H+`C|a|A\nC|b|B\nR|h|${a}\nR|p|${c}\nR|q|${d}\n`+(m&1?`F|p|${p}\n`:"")+(m&2?`F|q|${q}\n`:"")+`Q|r|h,${h}|p,${l}|q,${r}\n`;
      if(!legal){
        check(certify(b(wire)).status==="INVALID","invalid program producer");
        check(verify(b(wire),b(T)).status==="INVALID","invalid program checker");
      }else{
        const expected=[];
        if(m===3&&envs.some(([x,y])=>value(l,x,y)===p&&value(r,x,y)===q))expected.push(["h",a==="A"?"a":"b"]);
        if(m&1)expected.push(["p",p]);if(m&2)expected.push(["q",q]);
        round(wire,expected);
      }typed++;
    }
  }
  const cycle=b(H+"R|a\nR|b\nQ|r|a|b\nQ|s|b|a\n");
  check(verify(cycle,b(T+"P|r\nP|s\n")).status==="INVALID","unsupported cycle");
  const wire=b(H+"C|a|A\nC|b|B\nR|p|A\nR|q|A\nF|p|a\nQ|r|q,?x|p,?x\n");
  for(const bad of [T+"P|r|b\n",T+"P|r|x\n",T+"P|r\n",T+"P|r|a|a\n",T+"P|r|a",T+"P|r|a\r\n",T+"\n",T+"P|r|\xff\n",T.replace("TRACE/1","TRACE/2")]){
    check(verify(wire,b(bad)).status==="INVALID","malformed proof");mutations++;
  }
  check(verify(wire,new Uint8Array(262145)).status==="INDETERMINATE","proof byte cap");
  if(typeof SharedArrayBuffer!=="undefined")check(verify(wire,new Uint8Array(new SharedArrayBuffer(24))).status==="INVALID","shared proof");
  // An empty domain is legal and gives no grounding, not a fabricated fact.
  const noDomain=H+"R|p|Missing\nR|q|Missing\nQ|r|q,?x|p,?x\n";round(noDomain,[]);
  return {graphs,programs,typed,mutations,cuts};
}

test("typed proof production, independent saturation and negative controls",()=>{ console.log(JSON.stringify(verifyCertificates({evaluateFiniteOntology,certifyFiniteOntology,verifyFiniteOntologyCertificate}))); });

test("independent typed-domain cardinality, body-only witnesses and reversed relation arguments",()=>{
  const H="ATTO-ONTOLOGY-FINITE/1\n",T="ATTO-ONTOLOGY-TRACE/1\n",b=s=>Uint8Array.from(s,c=>c.charCodeAt(0));
  const require=(condition,message)=>{if(!condition)throw Error(message);};
  let cases=0,cuts=0,mutants=0,steps=0,maxWork=0;
  for(let nx=0;nx<=3;nx++)for(let ny=0;ny<=3;ny++)for(let m=0;m<(1<<(nx*ny));m++){
    const xs="abc".slice(0,nx).split(""),ys="def".slice(0,ny).split("");
    let p=H+xs.map(x=>"C|"+x+"|X\n").join("")+ys.map(y=>"C|"+y+"|Y\n").join("")+"R|e|X|Y\nR|g|X\nR|h\nR|rev|Y|X\n";
    const facts=[],g=new Set();let h=false;
    for(let i=0;i<nx;i++)for(let j=0;j<ny;j++)if(m&(1<<(i*ny+j))){facts.push(["e",xs[i],ys[j]]);g.add(xs[i]);h=true;}
    p+=facts.map(f=>"F|"+f.join("|")+"\n").join("");
    p+="Q|a|g,?x|e,?x,?y\nQ|b|h|e,?x,?y\nQ|c|rev,?y,?x|e,?x,?y\n";
    const expected=facts.concat([...g].map(x=>["g",x]),h?[["h"]]:[],facts.map(f=>["rev",f[2],f[1]])).sort((a,c)=>JSON.stringify(a)<JSON.stringify(c)?-1:JSON.stringify(a)>JSON.stringify(c)?1:0);
    const producer=certifyFiniteOntology(b(p));
    require(producer.status==="COMPLETE"&&JSON.stringify(producer.facts)===JSON.stringify(expected),"producer");
    const t=String.fromCharCode(...producer.certificate),n=g.size+Number(h)+facts.length;
    const work=nx+ny+facts.length+6+n*3+3*(1+nx+nx*ny)+expected.length;
    const v=verifyFiniteOntologyCertificate(b(p),producer.certificate,4096,work);
    require(v.status==="COMPLETE"&&v.work===work&&JSON.stringify(v.facts)===JSON.stringify(expected),"exact work/closure");
    cuts++;
    if(work){const low=verifyFiniteOntologyCertificate(b(p),producer.certificate,4096,work-1);require(low.status==="INDETERMINATE"&&!Object.hasOwn(low,"facts"),"budget");cuts++;}
    if(expected.length){const low=verifyFiniteOntologyCertificate(b(p),producer.certificate,expected.length-1,1000000);require(low.status==="INDETERMINATE"&&!Object.hasOwn(low,"facts"),"fact cap");cuts++;}
    const controls=[t+"P|unknown\n"];
    if(n){
      controls.push(t.substring(0,t.lastIndexOf("\n",t.length-2)+1),t+t.slice(T.length));
      controls.push(t.replace(/^(P\|[abc])\|([abc])\|([def])$/m,"$1|$3|$2"));
    }
    for(const bad of controls){require(verifyFiniteOntologyCertificate(b(p),b(bad)).status==="INVALID","mutant");mutants++;}
    cases++;steps+=n;maxWork=Math.max(maxWork,work);
  }
  require(cases===689&&cuts===2051&&mutants===2708&&steps===5077&&maxWork===121,"case counts");
  console.log(JSON.stringify({cases,cuts,mutants,steps,maxWork}));
});

test("portable tuple output ordering differs from canonical wire record order",()=>{
  const H="ATTO-ONTOLOGY-FINITE/1\n",T="ATTO-ONTOLOGY-TRACE/1\n";
  const bytes=s=>Uint8Array.from(s,c=>c.charCodeAt(0));
  const names=["a","a-","a.","a0","a:","aA","a_","aa","b"];
  let disagreements=0;
  for(let mask=0;mask<512;mask++){
    const rows=names.filter((_,i)=>mask&(1<<i)).flatMap(n=>names.filter((_,i)=>(i+mask)%3===0).map(c=>[n,c]));
    const wire=H+names.map(n=>"C|"+n+"|N").sort().join("\n")+"\n"
      +names.map(n=>"R|"+n+"|N").sort().join("\n")+"\n"
      +rows.map(r=>"F|"+r.join("|")).sort().map(x=>x+"\n").join("");
    const expected=rows.slice().sort((a,b)=>{
      for(let i=0;i<Math.min(a.length,b.length);i++)if(a[i]!==b[i])return a[i]<b[i]?-1:1;
      return a.length-b.length;
    });
    const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
    const evaluated=evaluateFiniteOntology(bytes(wire)),verified=verifyFiniteOntologyCertificate(bytes(wire),bytes(T));
    if(evaluated.status!=="COMPLETE"||verified.status!=="COMPLETE"||!same(evaluated.facts,expected)||!same(verified.facts,expected))throw Error("tuple order "+mask);
    if(!same(rows.map(r=>r.join(",")).sort().map(x=>x.split(",")),expected))throw Error("key order "+mask);
    if(!same(rows.map(r=>"F|"+r.join("|")).sort().map(x=>x.slice(2).split("|")),expected))disagreements++;
    const exact=verifyFiniteOntologyCertificate(bytes(wire),bytes(T),expected.length,verified.work);
    if(exact.status!=="COMPLETE"||!same(exact.facts,expected))throw Error("exact boundary "+mask);
  }
  if(disagreements!==254)throw Error("negative control count");
  console.log(JSON.stringify({tupleOrderCases:512,pipeOrderDisagreements:disagreements,exactBoundaries:512}));
});

test("exhaustive repeated-variable, literal and multi-premise joins",()=>{
  const H="ATTO-ONTOLOGY-FINITE/1\n",T="ATTO-ONTOLOGY-TRACE/1\n";
  const bytes=s=>Uint8Array.from(s,c=>c.charCodeAt(0));
  const xs=["a","b"],ys=["c","d"];
  const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
  const check=(ok,msg)=>{if(!ok)throw Error(msg);};
  let programs=0,steps=0,cuts=0,mutants=0;
  for(let em=0;em<16;em++)for(let fm=0;fm<16;fm++)for(let dm=0;dm<16;dm++){
    const rows=[],derived=[];
    const e=(i,j)=>!!(em&(1<<(2*i+j)));
    const f=(j,i)=>!!(fm&(1<<(2*j+i)));
    const d=(i,j)=>!!(dm&(1<<(2*i+j)));
    for(let i=0;i<2;i++)for(let j=0;j<2;j++){
      if(e(i,j))rows.push(["e",xs[i],ys[j]]);
      if(f(j,i))rows.push(["f",ys[j],xs[i]]);
      if(d(i,j))rows.push(["d",xs[i],xs[j]]);
    }
    for(let i=0;i<2;i++){
      const diag=d(i,i),mut=ys.some((_,j)=>e(i,j)&&f(j,i));
      if(diag)derived.push(["diag",xs[i]]);
      if(mut)derived.push(["mut",xs[i]]);
      if(diag&&mut)derived.push(["ok",xs[i]]);
      if(ys.some((_,j)=>e(i,j)))derived.push(["both",xs[i]]);
    }
    if(ys.some((_,j)=>e(0,j)&&f(j,1)))derived.push(["hit"]);
    const wire=H+"C|a|X\nC|b|X\nC|c|Y\nC|d|Y\n"
      +"R|both|X\nR|diag|X\nR|d|X|X\nR|e|X|Y\nR|f|Y|X\nR|hit\nR|mut|X\nR|ok|X\n"
      +rows.map(r=>"F|"+r.join("|")).sort().map(s=>s+"\n").join("")
      +"Q|a|diag,?x|d,?x,?x\nQ|b|mut,?x|e,?x,?y|f,?y,?x\n"
      +"Q|c|hit|e,a,?y|f,?y,b\nQ|d|ok,?x|diag,?x|mut,?x\nQ|e|both,?x|e,?x,?y|e,?x,?y\n";
    const expected=rows.concat(derived).sort((a,b)=>a.join(",")<b.join(",")?-1:a.join(",")>b.join(",")?1:0);
    const data=bytes(wire),p=certifyFiniteOntology(data),n=evaluateFiniteOntology(data);
    check(p.status==="COMPLETE"&&n.status==="COMPLETE"&&same(p.facts,expected)&&same(n.facts,expected),"join oracle "+em+"/"+fm+"/"+dm);
    const records=String.fromCharCode(...p.certificate).slice(T.length).trimEnd().split("\n").filter(Boolean);
    check(records.length===derived.length,"productive count");
    const bindings=records.reduce((sum,r)=>sum+r.split("|").length-2,0);
    const work=4+rows.length+10+records.length+bindings+23+expected.length;
    const result=verifyFiniteOntologyCertificate(data,p.certificate,expected.length,work);
    check(result.status==="COMPLETE"&&same(result.facts,expected)&&result.work===work,"exact work");
    const cut=verifyFiniteOntologyCertificate(data,p.certificate,4096,work-1);
    check(same(cut,{status:"INDETERMINATE"}),"atomic work cutoff");cuts++;
    if(expected.length){
      check(same(verifyFiniteOntologyCertificate(data,p.certificate,expected.length-1,work),{status:"INDETERMINATE"}),"atomic fact cutoff");cuts++;
    }
    for(let i=0;i<records.length;i++){
      const removed=records.filter((_,j)=>i!==j);
      const proof=bytes(T+removed.map(r=>r+"\n").join(""));
      check(same(verifyFiniteOntologyCertificate(data,proof),{status:"INVALID"}),"omitted derivation");mutants++;
      const changed=records.slice(),fields=changed[i].split("|");
      fields[2]=fields[1]==="c"?"a":"c";changed[i]=fields.join("|");
      check(same(verifyFiniteOntologyCertificate(data,bytes(T+changed.map(r=>r+"\n").join(""))),{status:"INVALID"}),"wrong nominal binding");mutants++;
    }
    programs++;steps+=records.length;
  }
  check(programs===4096,"program count");
  console.log(JSON.stringify({joinPrograms:programs,productiveSteps:steps,cutoffs:cuts,rejectedMutations:mutants}));
});
