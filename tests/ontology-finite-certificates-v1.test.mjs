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
