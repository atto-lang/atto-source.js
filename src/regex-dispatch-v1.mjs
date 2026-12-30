import {booleanInstructions} from './text-pattern-v1.mjs';

// BFS over joint epsilon-closed subsets. Every discovered subset has a
// shortest replayable prefix. Each output is the first accepting arm or
// the sentinel sources.length, which denotes the uncovered complement.
export function regexDispatch(sources, first, fallback, fail) {
  if (!sources.length || sources.length > 16) fail('E_REGEX_ARM_LIMIT');
  const starts=[], ops=[];
  for (const [arm,source] of sources.entries()) {
    const base=ops.length;
    starts.push(base);
    let code;
    try { code=booleanInstructions(source); }
    catch(e) { fail('E_REGEX_COMPILE: '+e.message); }
    if(base+code.length>1024) fail('E_REGEX_PROGRAM_LIMIT');
    for(const op of code) ops.push({...op,base,arm});
  }
  // Every predicate is constant between literal/range endpoints. Include
  // ASCII escapes, dot/newlines and the parser's non-ASCII whitespace.
  const points=new Set(Array.from({length:129},(_,i)=>i));
  for(const cp of [0xa0,0x2028,0x2029,0xfeff,0xe000,...Array.from(sources.join(''),c=>c.codePointAt(0))]){
    points.add(cp);
    if(cp<0x10ffff) points.add(cp+1);
  }
  let work=1000000, previous=null;
  function charge(){if(--work<0) fail('E_REGEX_PROOF_BUDGET');}
  const cuts=[], classes=[];
  for(const cp of [...points].sort((a,b)=>a-b)){
    if(cp>=0xd800&&cp<0xe000)continue;
    const hits=new Set();
    for(const [i,op] of ops.entries()){
      charge();
      if(op.op==='char'&&op.pred(cp))hits.add(i);
    }
    const signature=[...hits].join(',');
    if(signature!==previous){cuts.push(cp);classes.push(hits);}
    previous=signature;
  }
  const ids=new Map(),states=[],words=[],rows=[],winners=[],live=new Set();
  function intern(stack,word){
    const seen=new Set(), terminals=[];
    while(stack.length){
      charge();
      const i=stack.pop();
      if(seen.has(i))continue;
      seen.add(i);
      const op=ops[i];
      switch(op.op){
        case 'save':stack.push(i+1);break;
        case 'jmp':stack.push(op.base+op.to);break;
        case 'split':stack.push(op.base+op.x,op.base+op.y);break;
        case 'char':case 'match':terminals.push(i);break;
        default:fail('E_REGEX_INSTRUCTION');
      }
    }
    terminals.sort((a,b)=>a-b);
    const key=terminals.join(',');
    if(ids.has(key))return ids.get(key);
    if(states.length>=512||(states.length+1)*cuts.length>16384)fail('E_REGEX_PROOF_BUDGET');
    const accepting=terminals.filter(i=>ops[i].op==='match').map(i=>ops[i].arm);
    if(!first&&accepting.length>1)
      fail('E_REGEX_OVERLAP: arms '+accepting.map(i=>i+1).join(',')+' witness '+JSON.stringify(word));
    const winner=accepting[0]??sources.length;
    live.add(winner);
    winners.push(winner);
    ids.set(key,states.length);
    words.push(word);
    states.push(terminals);
    return states.length-1;
  }
  intern(starts,'');
  for(const [q,state] of states.entries()){
    rows.push(classes.map((hits,k)=>{
      const next=[];
      for(const i of state){charge();if(hits.has(i))next.push(i+1);}
      return intern(next,words[q]+String.fromCodePoint(cuts[k]));
    }));
  }
  for(let i=0;i<sources.length;i++)if(!live.has(i))fail('E_REGEX_UNREACHABLE: arm '+(i+1));
  const uncovered=winners.indexOf(sources.length);
  if(!fallback&&uncovered>=0)fail('E_REGEX_COVERAGE: witness '+JSON.stringify(words[uncovered]));
  if(fallback&&uncovered<0)fail('E_REGEX_UNREACHABLE: fallback');
  return {cuts,rows,winners};
}
