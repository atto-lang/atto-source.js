import {architectureDeclarationsFromTokens} from '../src/architecture-declarations-v1.mjs';
function testArchitectureMetadata(parse){
 const lexFixture=s=>[...s.matchAll(/->|[A-Za-z_][A-Za-z0-9_]*|[:;]/g)].map(m=>({value:m[0],kind:/^[A-Za-z_]/.test(m[0])?"id":"sym"})).concat({kind:"eof",value:"<eof>"});
 const run=s=>parse(lexFixture(s));let count=0;
 const check=(x,m)=>{if(!x)throw Error(m);count++};
 const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
 const reject=s=>{let error=false;try{run(s)}catch{error=true}check(error,"expected rejection")};
 const long=run("define architecture Empty as end"),short=run("define arch Empty as end");
 check(same(long,short),"alias");check(!same(long,run("define arch Different as end")),"distinct");check(!long.complete,"not complete");
 check(run("define topic Event as payload: int; end").declarations[0].payload==="int","topic");
 check(run("define deployment Local as architecture: Empty; end define arch Empty as end").declarations.length===2,"forward reference");
 const a="define arch X as component A: ActorA; component B: ActorB; dependency A -> B: communication; require A reaches B; end";
 const b="define architecture X as require A reaches B; dependency A -> B: communication; component B: ActorB; component A: ActorA; end";
 check(same(run(a),run(b)),"permutation");
 check(run("define pub arch X as end").declarations[0].pub,"visibility");
 for(const s of ["define architecture Empty as end define arch Empty as end","define deployment Local as architecture: Missing; end","define architecture Empty as","define topic X as payload: int end","define arch X as component A: T; component A: U; end","define arch X as dependency A -> B: communication; end","define arch X as component A: T; component B: T; dependency A -> B: invalid; end","define arch X as component A: T; component B: T; dependency A -> B: build; dependency A -> B: build; end","define arch X as component A: T; require A reaches A; end","define arch X as component A: T; component B: T; require A reaches B only_through A; end","define topic X as payload: int; end define deployment Y as architecture: X; end","define actor X as end","define arch X as component A: T end"])reject(s);
 return count;
}
console.log('Architecture token fixture assertions:',testArchitectureMetadata(architectureDeclarationsFromTokens));
