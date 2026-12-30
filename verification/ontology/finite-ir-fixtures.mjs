// Shared specification corpus, byte-identical to the original pinned generators.
// Latin-1 strings preserve the deliberate non-ASCII fixture byte.
function generateFixtures(kind) {
  const H="ATTO-ONTOLOGY-FINITE/1\n", rows=[];
  const emit=(status,name,data)=>rows.push([status,name,data]);
  const replace=(s,a,b)=>s.split(a).join(b);
  const pad=i=>String(i).padStart(3,"0");
  if(kind==="vectors"){
    const base=H+"C|a|N\nC|b|N\nR|edge|N|N\nR|reach|N|N\nF|edge|a|b\nQ|base|reach,?x,?y|edge,?x,?y\n";
    emit("COMPLETE","empty",H);
    emit("COMPLETE","zero-arity-ground-rule",H+"R|p\nQ|rule|p\n");
    emit("COMPLETE","512-records",H+Array.from({length:512},(_,i)=>`C|a${pad(i)}|N\n`).join(""));
    emit("COMPLETE","64-byte-id",H+"C|"+"a".repeat(64)+"|N\n");
    emit("COMPLETE","eight-arguments",H+"C|a|N\nR|p"+"|N".repeat(8)+"\nF|p"+"|a".repeat(8)+"\n");
    emit("COMPLETE","eight-body-atoms",H+"R|p\nQ|r|p"+"|p".repeat(8)+"\n");
    for(const [name,a,b] of [
      ["wrong-version","FINITE/1","FINITE/2"],["crlf","\n","\r\n"],
      ["duplicate-id","C|a|N\n","C|a|N\nC|a|Other\n"],
      ["duplicate-relation","R|edge|N|N\n","R|edge|N|N\nR|edge|N|Other\n"],
      ["unbound-head","reach,?x,?y","reach,?x,?z"],["variable-fact","F|edge|a|b","F|edge|?x|b"],
      ["wrong-arity","F|edge|a|b","F|edge|a"],["wrong-type","C|b|N","C|b|Other"],
      ["unknown-constant","F|edge|a|b","F|edge|a|z"],["unknown-relation","edge,?x,?y","other,?x,?y"],
      ["empty-field","C|a|N","C|a|"]
    ])emit("INVALID",name,replace(base,a,b));
    for(const [name,data] of [["unknown-tag",base+"X|unknown\n"],["blank-record",base+"\n"],["duplicate-rule-id",base+"Q|base|reach,?x,?y|reach,?x,?y\n"],["65-byte-id",H+"C|"+"a".repeat(65)+"|N\n"],["conflicting-variable-type",H+"R|p|N|Other\nQ|r|p,?x,?x|p,?x,?x\n"],["empty-input",""]])emit("INVALID",name,data);
    for(const [name,data] of [["byte-limit","x".repeat(65537)],["record-limit",H+"C|a|N\n".repeat(513)],["line-limit",H+"C|"+"a".repeat(1025)+"|N\n"],["arity-limit",H+"R|p"+"|N".repeat(9)+"\n"],["body-limit",H+"R|p\nQ|r|p"+"|p".repeat(9)+"\n"]])emit("INDETERMINATE",name,data);
    for(let mask=0;mask<512;mask++){
      let wire=H+"C|a|N\nC|b|N\nC|c|N\nR|e|N|N\nR|r|N|N\n";
      for(let i=0;i<9;i++)if(mask&(1<<i))wire+=`F|e|${"abc"[Math.floor(i/3)]}|${"abc"[i%3]}\n`;
      wire+="Q|b|r,?x,?y|e,?x,?y\nQ|t|r,?x,?z|r,?x,?y|e,?y,?z\n";
      emit("COMPLETE",`graph-${mask}`,wire);
      emit("INVALID",`missing-lf-${mask}`,wire.slice(0,-1));
      emit("INVALID",`reorder-${mask}`,replace(wire,"C|a|N\nC|b|N\n","C|b|N\nC|a|N\n"));
      emit("INVALID",`duplicate-${mask}`,replace(wire,"C|a|N\n","C|a|N\nC|a|N\n"));
      emit("INVALID",`non-ascii-${mask}`,replace(wire,"C|a|N","C|\xff|N"));
    }
  }else if(kind==="grounding"){
    let accepted=0;
    const types=["A","B"],terms=["a","b","?x","?y"],ids=["a","b"];
    const type=t=>t==="a"?"A":"B",val=(t,x,y)=>t==="?x"?x:t==="?y"?y:t;
    for(const a of types)for(const b of types)for(const c of types)
    for(const h of terms)for(const p of terms)for(const q of terms){
      const good=(!h.startsWith("?")||h===p||h===q)&&ids.some(x=>ids.some(y=>type(val(h,x,y))===a&&type(val(p,x,y))===b&&type(val(q,x,y))===c));
      if(good)accepted++;
      emit(good?"COMPLETE":"INVALID",`grounding-${[a,b,c,h,p,q].join("-")}`,H+`C|a|A\nC|b|B\nR|h|${a}\nR|p|${b}\nR|q|${c}\nQ|r|h,${h}|p,${p}|q,${q}\n`);
    }
    if(accepted!==100)throw Error("grounding enumeration");
    const records=Array.from({length:512},(_,i)=>`C|a${pad(i)}`+"x".repeat(60)+"|"+"T".repeat(60)+"\n");
    records[0]=records[0].slice(0,-1-H.length)+"\n";
    const exact=H+records.join("");
    if(exact.length!==65536)throw Error("byte boundary");
    emit("COMPLETE","exact-byte-limit",exact);
    emit("INDETERMINATE","one-byte-over-limit",exact.slice(0,-1)+"T\n");
    const constant="a".repeat(60),atom="p"+(","+constant).repeat(8),prefix=H+"C|"+constant+"|N\nR|p"+"|N".repeat(8)+"\n";
    const rule="Q|"+"r".repeat(42)+"|"+atom+"|"+atom;
    if(rule.length!==1024)throw Error("record boundary");
    emit("COMPLETE","exact-record-byte-limit",prefix+rule+"\n");
    emit("INDETERMINATE","one-record-byte-over-limit",prefix+rule.replace("Q|r","Q|rr")+"\n");
  }else throw Error("unknown corpus");
  return rows;
}

export { generateFixtures };
