// Build-time typed compiler records only. No guest property traversal.
// A layout is an exclusive tree. Physical IDs follow declaration order.
import {lowerOwnedRegion} from './rir2-core.mjs';

function check(ok) {
  if (!ok) throw new TypeError('RIR2 invalid composite region');
}

function shape(obj,keys) {
  check(obj && Object.getPrototypeOf(obj)===Object.prototype &&
        Reflect.ownKeys(obj).length===keys.length);
  for (const key of keys) {
    const desc=Object.getOwnPropertyDescriptor(obj,key);
    check(desc && Object.hasOwn(desc,'value'));
  }
}

function list(items,max) {
  check(Array.isArray(items) && items.length>=1 && items.length<=max &&
        Reflect.ownKeys(items).length===items.length+1);
  for (let i=0;i<items.length;i++) {
    const desc=Object.getOwnPropertyDescriptor(items,i);
    check(desc && Object.hasOwn(desc,'value'));
  }
}

const base=['kind','ownership','mutable'];
export function flattenLayout(root) {
  const seen=new Set(), paths=new Map(), slots=[];
  function visit(node,path,writable,depth) {
    check(depth<=8 && !seen.has(node));
    seen.add(node);
    const kind=Object.getOwnPropertyDescriptor(node,'kind')?.value;
    check(kind==='scalar' || kind==='record' || kind==='array');
    check(depth!==0 || kind==='record');
    const keys=kind==='record' ? ['fields'] : kind==='array' ? ['length','items'] : ['type','value'];
    shape(node,[...base,...keys]);
    check(node.ownership==='owned' && typeof node.mutable==='boolean');
    const mutable=writable && node.mutable;
    // Shape signatures prohibit heterogeneous fixed array elements, including
    // records with reordered fields. Values never enter a signature.
    if (kind==='scalar') {
      const {type,value}=node;
      check(slots.length<16 && ['mod8','mod16','mod32','mod64'].includes(type) &&
            (!slots.length || type===slots[0].type) && typeof value==='bigint' &&
            value>=0n && value<(1n<<BigInt(type.slice(3))) && !paths.has(path));
      const id=slots.length, name='v'+id;
      slots.push({id,name,type,value,mutable,ownership:'owned'});
      paths.set(path,name);
      return type+':'+node.mutable;
    }
    if (kind==='array') {
      list(node.items,16);
      check(node.length===node.items.length);
      let signature;
      for (let i=0;i<node.length;i++) {
        const element=visit(node.items[i],path+'['+i+']',mutable,depth+1);
        if (i===0) signature=element;
        else check(element===signature);
      }
      return '['+node.length+':'+node.mutable+':'+signature+']';
    }
    list(node.fields,16);
    const names=new Set(), fields=[];
    for (const field of node.fields) {
      shape(field,['name','node']);
      const {name}=field;
      check(typeof name==='string' && /^[a-z_][a-z_0-9]{0,63}$/.test(name) &&
            !names.has(name));
      names.add(name);
      const child=path ? path+'.'+name : name;
      fields.push(name+':'+visit(field.node,child,mutable,depth+1));
    }
    return '{'+node.mutable+':'+fields.join(',')+'}';
  }
  visit(root,'',true,0);
  check(slots.length>=2);
  return {slots,paths};
}

// Each instruction resolves to one known scalar. Unroll only static, nonempty
// loops. Charge each nested body against the remaining expanded row budget
// before allocating copies, even when a body contains only another loop.
export function expandSteps(paths,steps) {
  function expand(body,budget,depth) {
    check(depth<=8);
    list(body,budget);
    const out=[];
    for (const item of body) {
      const remaining=budget-out.length;
      check(remaining>0);
      if (Object.hasOwn(item,'repeat')) {
        shape(item,['repeat','body']);
        const count=item.repeat;
        check(Number.isInteger(count) && count>=1 && count<=remaining);
        const nested=expand(item.body,Math.floor(remaining/count),depth+1);
        for (let n=0;n<count;n++) out.push(...nested);
      } else {
        shape(item,['op','dst','src']);
        const {op,dst,src}=item;
        check(['a','s','x','w'].includes(op) && paths.has(dst) && paths.has(src) &&
              paths.get(dst)!==paths.get(src));
        out.push({op,dst:paths.get(dst),src:paths.get(src)});
      }
    }
    return out;
  }
  return expand(steps,256,0);
}

export function lowerLayout(root,steps) {
  const {slots,paths}=flattenLayout(root);
  return {...lowerOwnedRegion(slots,expandSteps(paths,steps)),paths};
}
