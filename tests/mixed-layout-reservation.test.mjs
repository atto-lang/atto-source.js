import test from 'node:test';
import {MixedLayoutGeometry} from '../src/mixed-layout-geometry.mjs';
function checks(Geometry){
  let cases=0,cells=0,quota=0,padding=0;
  const require=(v)=>{if(!v)throw Error("mixed reservation mismatch");};
  const permutations=a=>a.length===0?[[]]:a.flatMap((v,i)=>permutations(a.filter((_,j)=>j!==i)).map(t=>[v,...t]));
  const pad=(v,a)=>{while(v%a)v++;return v;};
  for(const types of [["bool","f64","u32"],["bool","f64","u32","ref32"]]){
    const fields=types.map((type,i)=>({name:"f"+i,type}));
    const widths=types.map(t=>t==="bool"?1:t==="f64"?8:4);
    for(const order of permutations(fields.map(x=>x.name))){
      const ordered=order.map(name=>fields.find(f=>f.name===name));
      for(const n of [0,1,2,3,5,7,8,9,17,33]){
        const layouts=[{layout:"aos"},{layout:"soa"},...Array.from({length:11},(_,i)=>({layout:"aosoa",tileWidth:2**i}))];
        for(let cuts=0;cuts<2**(order.length-1);cuts++){
          const groups=[[]];order.forEach((name,i)=>{groups.at(-1).push(name);if(cuts&(1<<i))groups.push([]);});
          layouts.push({layout:"soaos",groups});
        }
        for(const spec of layouts){
          const options={fields:ordered,rows:n,...spec};
          const g=new Geometry(options);
          let cursor=0;
          const offsets=Array.from({length:n},()=>({}));
          const width=name=>widths[Number(name.slice(1))];
          const record=(names,count)=>{const a=Math.max(...names.map(width));cursor=pad(cursor,a);for(let row=0;row<count;row++){for(const name of names){cursor=pad(cursor,width(name));offsets[row][name]=cursor;cursor+=width(name);}cursor=pad(cursor,a);}};
          if(spec.layout==="aos")record(order,n);
          else if(spec.layout==="soa")for(const name of order)record([name],n);
          else if(spec.layout==="soaos")for(const group of spec.groups)record(group,n);
          else {
            const lanes=spec.tileWidth,a=Math.max(...widths);
            for(let start=0;start<n;start+=lanes){
              for(const name of order){cursor=pad(cursor,width(name));for(let l=0;l<lanes;l++){if(start+l<n)offsets[start+l][name]=cursor;cursor+=width(name);}}
              cursor=pad(cursor,a);
            }
          }
          const a=Math.max(...widths),rounded=pad(cursor,a);
          require(g.byteLength===cursor&&g.allocationAlignment===a&&g.alignedReservationBytes===rounded);
          if(rounded!==cursor)padding++;
          for(let row=0;row<n;row++)for(const name of order){require(g.offsetAt(row,name)===offsets[row][name]);cells++;}
          require(new Geometry({...options,maxBytes:cursor}).byteLength===cursor);quota++;
          if(cursor){let denied=false;try{new Geometry({...options,maxBytes:cursor-1});}catch(e){denied=e instanceof RangeError;}require(denied);quota++;}
          cases++;
        }
      }
    }
  }
  let touched=false;
  const tooLong=new Array(10000);Object.defineProperty(tooLong,0,{get(){touched=true;throw Error("must not inspect oversized group");}});
  let rejected=false;try{new Geometry({fields:[{name:"x",type:"f64"}],rows:1,layout:"soaos",groups:[tooLong]});}catch(e){rejected=e instanceof TypeError;}
  require(rejected&&!touched);
  return {cases,cells,quota,padding};
}
test('mixed layouts distinguish occupied and aligned reservation extents',()=>{console.log(JSON.stringify(checks(MixedLayoutGeometry)));});
