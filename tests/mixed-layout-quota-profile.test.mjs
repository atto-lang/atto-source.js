import test from 'node:test';
import {MixedLayoutGeometry} from '../src/mixed-layout-geometry.mjs';
import {WorkerMixedLayout} from '../src/worker-mixed-layout.mjs';
function checks(G,S){
 const require=(v)=>{if(!v)throw Error("quota profile mismatch")};
 const reject=fn=>{let ok=false;try{fn()}catch(e){ok=e instanceof RangeError}require(ok)};
 let cases=0,decisions=0,stores=0,gaps=0;
 for(const types of [["f64","bool","u32"],["u32","f64","bool"],["bool","u32","f64"]]){
 const fields=types.map((type,i)=>({name:"f"+i,type}));
 for(const rows of [0,1,2,3,7,8,9,17,33]){
 for(const layout of ["aos","soa","aosoa","soaos"]){
 const variants=layout==="aosoa"?Array.from({length:11},(_,i)=>({tileWidth:2**i})):layout==="soaos"?[{groups:[["f0","f1"],["f2"]]},{groups:[["f2"],["f0","f1"]]}]:[{}];
 for(const variant of variants){
 const o={fields,rows,layout,...variant};const base=new G(o);
 const extent=base.byteLength,alignment=Math.max(...base.segments.map(s=>s.alignment));
 let reservation=extent;while(reservation%alignment)reservation++;
 require(base.quotaProfile==="occupied"&&base.chargedBytes===extent&&base.alignedReservationBytes===reservation);
 for(let maxBytes=Math.max(0,extent-1);maxBytes<=reservation;maxBytes++){
 for(const quotaProfile of ["occupied","aligned-reservation"]){
 const expected=quotaProfile==="occupied"?extent:reservation;
 if(maxBytes<expected)reject(()=>new G({...o,maxBytes,quotaProfile}));
 else {const g=new G({...o,maxBytes,quotaProfile});require(g.byteLength===extent&&g.chargedBytes===expected&&g.quotaProfile===quotaProfile);for(let row=0;row<rows;row++)for(const f of fields)require(g.offsetAt(row,f.name)===base.offsetAt(row,f.name));}
 decisions++;
 }}
 if(reservation>extent)gaps++;
 if(rows){const store=new S({...o,maxBytes:reservation,quotaProfile:"aligned-reservation",initialLength:0});require(store.chargedBytes===reservation&&store.byteLength===extent&&store.rows===0);reject(()=>store.read(0,"f0"));require(store.appendZeroedRow()===0);for(const f of fields){const v=f.type==="bool"?true:f.type==="f64"?-0:0xffffffff;store.write(0,f.name,v);require(Object.is(store.read(0,f.name),v));}store.retire();stores++;}
 cases++;
 }}}}
 for(const quotaProfile of ["",null,0,{},true,"reserved"])reject(()=>new G({fields:[{name:"x",type:"f64"}],rows:0,layout:"soa",quotaProfile}));
 return {cases,decisions,stores,gaps};
}
test('explicit occupied and aligned reservation accounting',()=>console.log(JSON.stringify(checks(MixedLayoutGeometry,WorkerMixedLayout))));
