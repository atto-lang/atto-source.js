import {admitCensus} from '../src/checked-census-reference-v1.mjs';
const pin={producer:"RUST_CHECKED_CENSUS_V1",compiler:"a".repeat(40),source:"b".repeat(64),guest:"c".repeat(64),graph:"d".repeat(64),generation:"1",unit:"src/main.atto",profile:"STRICT",function_index:0};
const check=(x,m)=>{if(!x)throw Error(m)};
const run=(nodes,catches=[],events=[])=>admitCensus(pin,{pin,nodes,catches,events,opaque_regions:1});
let cases=0,accepted=0,rejected=0;
for(let mask=0;mask<4096;mask++){
 const nodes=Array.from({length:4},(_,i)=>({kind:"GAP",targets:[]}));
 let bit=0;for(let i=0;i<4;i++)for(let j=0;j<4;j++)if(i!==j){if(mask&(1<<bit))nodes[i].targets.push(j);bit++;}
 nodes.forEach(n=>{if(n.targets.length)n.kind="STEP"});
 const reach=nodes.map(n=>Array.from({length:4},(_,j)=>n.targets.includes(j)));
 for(let k=0;k<4;k++)for(let i=0;i<4;i++)for(let j=0;j<4;j++)reach[i][j] ||= reach[i][k]&&reach[k][j];
 const want=reach.every((r,i)=>!r[i])&&reach[0].slice(1).every(Boolean);
 let ok=true;try{run(nodes)}catch(e){if(!e.message.startsWith("E_CENSUS:"))throw e;ok=false}
 check(ok===want,"closure mismatch");cases++;if(ok)accepted++;else rejected++;
}
const nodes=[{kind:"GAP",targets:[]}];
const c={ordinal:1,saved_slot:0,snapshot_slot:1,outer_catch:null};
const e={ordinal:2,kind:"THROW",catch_candidate:1,operand:"FRESH_BUILTIN_ERROR",handle_slot:null};
const env={pin,nodes,catches:[c],events:[e],opaque_regions:1};
const r=admitCensus(pin,env);check(!r.complete&&!r.proof_available&&r.unknown_remainder&&r.events[0].site_key===null&&r.events[0].occurrence_id===null&&r.events[0].nominal_match==="UNKNOWN","promotion");
const denials=[
 {...env,pin:{...pin,source:"f".repeat(64)}},{...env,pin:{...pin,guest:"f".repeat(64)}},{...env,pin:{...pin,compiler:"f".repeat(40)}},{...env,pin:{...pin,generation:"2"}},{...env,pin:{...pin,graph:"f".repeat(64)}},{...env,pin:{...pin,function_index:1}},
 {...env,events:[{...e,ordinal:1}]},{...env,events:[{...e,catch_candidate:3}]},{...env,events:[{...e,kind:"RAISE"}]},
 {...env,events:[{...e,operand:"CAUGHT_BUILTIN_ERROR",handle_slot:9}]},{...env,catches:[{...c,outer_catch:1}]},{...env,events:[{...e,nominal_match:"YES"}]},
 {...env,nodes:[{kind:"RETURN",targets:[0]}]},{...env,nodes:[{kind:"GAP",targets:[]},{kind:"GAP",targets:[]}]}
];
for(const x of denials){let ok=false;try{admitCensus(pin,x)}catch(e){ok=e.message.startsWith("E_CENSUS:")}check(ok,"negative control");}
console.log(JSON.stringify({cases,accepted,rejected,negative:denials.length}));
