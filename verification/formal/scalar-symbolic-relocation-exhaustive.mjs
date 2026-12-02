// Exhaustive finite abstract model: four unique declarations and up to three ordered calls.
// This models label relocation only, not parsing, type checking, lowering or full compiler correctness.
function verify(){
 const names=['a','b','c','d'];
 function* permutations(xs){if(!xs.length){yield [];return;}for(const x of xs)for(const tail of permutations(xs.filter(y=>y!==x)))yield [x,...tail];}
 function* sequences(n){if(!n){yield [];return;}for(const x of names)for(const tail of sequences(n-1))yield [x,...tail];}
 function template(order,owner,calls){
  const slots=[order.indexOf(owner)],ordinals=new Map();
  const numeric=calls.map(x=>order.indexOf(x));
  const tokens=numeric.map(slot=>{if(!ordinals.has(slot)){ordinals.set(slot,slots.length);slots.push(slot);}return ordinals.get(slot);});
  return {key:JSON.stringify([owner,numeric.map(slot=>order[slot])]),tokens:[0,...tokens],slots};
 }
 const orders=[...permutations(names)],bodies=[0,1,2,3].flatMap(n=>[...sequences(n)]);
 let checked=0,negative=0;
 for(const before of orders)for(const after of orders)for(const owner of names)for(const calls of bodies){
  const old=template(before,owner,calls),next=template(after,owner,calls);
  const cold=[owner,...calls].map(x=>after.indexOf(x));
  const rendered=old.tokens.map(t=>next.slots[t]);
  if(old.key!==next.key||JSON.stringify(rendered)!==JSON.stringify(cold))throw Error('relocation model mismatch');
  const stale=old.tokens.map(t=>old.slots[t]);
  if(JSON.stringify(stale)!==JSON.stringify(cold))negative++;
  checked++;
 }
 if(!negative||checked!==195840)throw Error('incomplete finite model');
 return {checked,negative};
}
console.log(JSON.stringify(verify()));
