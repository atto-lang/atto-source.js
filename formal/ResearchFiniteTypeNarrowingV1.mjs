// Research draft: Prototype finite nominal tag set narrowing and match coverage
// Elixir set-theoretic typing; finite closed nominal tags only, not general structural or recursive subtyping; preserves tag identity.
// Host-only finite oracle; NOT guest/compiler/runtime evidence or a general proof.
// Run: node formal/ResearchFiniteTypeNarrowingV1.mjs
// Wave 2: exhaustive finite model and regression assertions; not guest evidence.
(function suite(){
 const check=(x,m)=>{if(!x)throw Error(m)};
 function coverage(universe,arms){const rem=new Set(universe),unreachable=[];for(let i=0;i<arms.length;i++){let matched=false;for(const x of arms[i])if(rem.delete(x))matched=true;if(!matched)unreachable.push(i);}return {missing:[...rem],unreachable};}
 const all=[Symbol("ready"),Symbol("ready"),Symbol("failed")];const subset=m=>new Set(all.filter((_,i)=>m&(1<<i)));
 let checked=0;for(let a=0;a<8;a++)for(let b=0;b<8;b++)for(let c=0;c<8;c++){const arms=[subset(a),subset(b),subset(c)],v=coverage(all,arms);
 // Independent value-by-value first-match interpreter.
 const hit=all.map(x=>arms.findIndex(s=>s.has(x)));
 check(v.missing.length===hit.filter(x=>x<0).length&&v.missing.every(x=>hit[all.indexOf(x)]<0),"missing identity");
 check(v.unreachable.join(",")===[0,1,2].filter(i=>!hit.includes(i)).join(","),"first-match reachability");checked++;}
 check(checked===512,"coverage");check(coverage(all,[new Set([all[0],all[2]])]).missing[0]===all[1],"same spelling different nominal identity");
 check(coverage(all,[new Set([Symbol("ready")])]).missing.length===3,"unknown tag never matches");
})();
console.log("host model assertions passed");
