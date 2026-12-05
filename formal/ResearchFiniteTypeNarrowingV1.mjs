// Research draft: Prototype finite nominal tag set narrowing and match coverage
// Elixir set-theoretic typing; finite closed nominal tags only, not general structural or recursive subtyping; preserves tag identity.
// Host-only finite oracle; NOT guest/compiler/runtime evidence or a general proof.
// Run: node formal/ResearchFiniteTypeNarrowingV1.mjs
(function suite(){
 const check=(v,m)=>{if(!v)throw Error(m)};
 const inter=(a,b)=>new Set([...a].filter(x=>b.has(x)));
 const sub=(a,b)=>new Set([...a].filter(x=>!b.has(x)));
 function coverage(universe,arms){let rem=new Set(universe);const unreachable=[];for(let i=0;i<arms.length;i++){const covered=inter(rem,arms[i]);if(!covered.size)unreachable.push(i);rem=sub(rem,covered);}return {missing:[...rem],unreachable};}
 const A=Symbol("ready"),B=Symbol("ready"),C=Symbol("failed");const all=new Set([A,B,C]);
 const v=coverage(all,[new Set([A]),new Set([A]),new Set([B,C])]);
 check(v.missing.length===0&&v.unreachable.join(",")==="1","duplicate identity and coverage");
 check(coverage(all,[new Set([A,C])]).missing[0]===B,"same spelling distinct nominal ID");
 check(coverage(all,[new Set()]).missing.length===3,"empty arm");
 check(coverage(all,[all,new Set([B])]).unreachable[0]===1,"wildcard first");
})();
console.log("host model assertions passed");
