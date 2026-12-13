import {admitCensus,admitCensusWire} from '../src/checked-census-reference-v1.mjs';
const pin={producer:"RUST_CHECKED_CENSUS_V1",compiler:"a".repeat(40),source:"b".repeat(64),guest:"c".repeat(64),graph:"d".repeat(64),generation:"7",unit:"src/main.atto",profile:"STRICT",function_index:0};
const obj={pin,nodes:[{kind:"STEP",targets:[1]},{kind:"RETURN",targets:[]}],catches:[{ordinal:1,saved_slot:0,snapshot_slot:1,outer_catch:null}],events:[{ordinal:2,kind:"THROW",catch_candidate:1,operand:"FRESH_BUILTIN_ERROR",handle_slot:null}],opaque_regions:1};
const wire=JSON.stringify(obj);
const check=(x,m)=>{if(!x)throw Error(m)};
function deny(f){let d=false;try{f()}catch(e){if(!e.message.startsWith("E_CENSUS:"))throw e;d=true;}check(d,"accepted malformed input")}
const r=admitCensusWire(pin,wire);
check(r.events.length===1&&r.events[0].site_key===null&&!r.complete&&r.unknown_remainder,"promoted result");
const mutations=[
 s=>s.replace('"pin":','"pin":{},"pin":'),
 s=>s.replace('"generation":"7"','"generation":"7","generation":"7"'),
 s=>s.replace('"kind":"STEP"','"kind":"GAP","kind":"STEP"'),
 s=>s.replace('"ordinal":2','"ordinal":2,"ordinal":2'),
 s=>s.replace('"function_index":0','"function_index":-0'),
 s=>s.replace('"ordinal":2','"ordinal":2e0'),
 s=>s.replace('"opaque_regions":1','"opaque_regions":1.0'),
 s=>s.replace('"unit":"src/main.atto"','"unit":"src\\/main.atto"'),
 s=>s.replace('"kind":"RETURN"','"kind":"RET\\u0055RN"'),
 s=>" "+s,s=>s+"\n",s=>s+"{}",s=>s.replace(',"nodes"',', "nodes"'),
 s=>JSON.stringify({...obj,nodes:[{targets:[1],kind:"STEP"},obj.nodes[1]]}),
 s=>JSON.stringify({nodes:obj.nodes,pin,...Object.fromEntries(Object.entries(obj).slice(2))}),
 s=>s.replace('"graph":"'+pin.graph+'"','"graph":"'+pin.graph+'","graph":"'+pin.graph+'"'),
 s=>s.replace('"saved_slot":0','"saved_slot":0,"saved_slot":0'),
 s=>" ".repeat(1048577),s=>"\ufeff"+s
];
for(const m of mutations){const bad=m(wire);check(bad!==wire,"vacuous mutation");deny(()=>admitCensusWire(pin,bad))}
for(const k of ["compiler","source","guest","graph","generation","unit"]){
 const value=pin[k];for(const bad of [value+"\n",value.slice(0,-1)+"\n",value+"\r",value+"\u2028"]){
  const p={...pin,[k]:bad};deny(()=>admitCensus(p,{...obj,pin:p}));
 }
}
// Full nine-field pin substitution matrix: different valid field values.
const alternate={compiler:"e".repeat(40),source:"e".repeat(64),guest:"e".repeat(64),graph:"e".repeat(64),generation:"8",unit:"other.atto",profile:"COMPATIBILITY",function_index:1};
let pins=0;const keys=Object.keys(alternate);
for(let mask=0;mask<256;mask++){
 const p={...pin};keys.forEach((k,i)=>{if(mask&(1<<i))p[k]=alternate[k]});
 if(mask===0)check(admitCensusWire(p,wire).events.length===1,"valid pin");else deny(()=>admitCensusWire(p,wire));pins++;
}
console.log(JSON.stringify({wireMutations:mutations.length,malformedPinControls:24,pinCombinations:pins,exact:1}));
