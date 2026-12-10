// Standalone logical SSA reference; not production compiler execution.
function makeLeafCorpus(){
 const cases=[], V=[0n,1n,-1n,17n,-19n,-(1n<<63n),(1n<<63n)-1n,0x123456789abcdefn];
 const b=(phis,defs,exit)=>({phis,defs,exit}),d=(id,op,v)=>({id,op,v}),p=(id,incoming)=>({id,incoming});
 for(const c of [0n,1n]){
  for(const a of V)for(const z of V)cases.push({blocks:[b([],[d(40,"const",c),d(2,"copy",40)],["branch",2,1,2]),b([],[d(100,"const",a)],["goto",3]),b([],[d(7,"const",z)],["goto",3]),b([p(9,[[1,100],[2,7]])],[d(8,"copy",9)],["return",8])],expected:c?a:z});
  for(const a of [0n,1n])for(const z of [0n,1n])cases.push({blocks:[b([],[d(1,"const",c)],["branch",1,1,2]),b([],[d(2,"const",a)],["goto",3]),b([],[d(3,"const",z)],["goto",3]),b([p(4,[[1,2],[2,3]])],[d(5,"copy",4)],["return",5])],expected:c?a:z});
  for(const c2 of [0n,1n])cases.push({blocks:[b([],[d(1,"const",c),d(2,"const",c2),d(3,"const",31n),d(4,"const",-47n)],["branch",1,1,2]),b([],[],["goto",3]),b([],[],["goto",3]),b([p(5,[[1,3],[2,4]]),p(6,[[1,4],[2,3]])],[],["branch",2,4,5]),b([],[],["return",5]),b([],[],["return",6])],expected:(c===c2)?31n:-47n});
 }
 cases.push({blocks:[b([],Array.from({length:128},(_,i)=>d(i,"const",BigInt(i-63))),["return",127])],expected:64n});
 cases.push({blocks:[b([],[d(4294967295,"const",1n)],["return",4294967295])],expected:1n});
 return cases;
}
function interpretLeaf(blocks,mutate=false){
 const v=new Map();let pc=0,pred=-1;
 const read=id=>{if(!v.has(id))throw Error("undefined");return v.get(id)};
 for(let fuel=0;fuel<blocks.length;fuel++){
  const b=blocks[pc],snapshot=b.phis.map(p=>{const incoming=p.incoming.find(([i])=>i===pred);if(!incoming)throw Error("missing incoming");return [p.id,read(incoming[1])]});
  for(const [id,val] of snapshot)v.set(id,val);
  for(const d of b.defs)v.set(d.id,d.op==="copy"?read(d.v):d.v);
  const [op,a,y,n]=b.exit;if(op==="return")return read(a);
  let next;if(op==="goto")next=a;else {const c=read(a);if(c!==0n&&c!==1n)throw Error("noncanonical");next=(mutate?c===0n:c===1n)?y:n;}
  if(next<=pc||next>=blocks.length)throw Error("bad forward edge");pred=pc;pc=next;
 }
 throw Error("fuel exhausted");
}
function runLeafCorpus(){
 const c=makeLeafCorpus();let mutants=0,unchanged=0;
 for(const x of c){if(interpretLeaf(x.blocks)!==x.expected)throw Error("oracle mismatch");if(interpretLeaf(x.blocks,true)!==x.expected)mutants++;else unchanged++;}
 return {cases:c.length,branchInversionMismatches:mutants,observationallyEquivalent:unchanged};
}
const result=runLeafCorpus();
if(JSON.stringify(result)!=="{\"cases\":142,\"branchInversionMismatches\":116,\"observationallyEquivalent\":26}")throw Error('census mismatch');
console.log(JSON.stringify(result));
