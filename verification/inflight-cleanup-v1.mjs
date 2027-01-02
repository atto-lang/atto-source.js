// Independent logical oracle; no claim of concurrent JS execution.
for(let mode=0;mode<4;mode++)for(let rep=0;rep<64;rep++){
  const a={stored:2,flight:0,done:0,cancel:false},b={stored:1,flight:0,done:0,cancel:false};
  const claim=x=>{if(x.flight||!x.stored)throw Error('invalid claim');x.stored--;x.flight=1;};
  const commit=x=>{if(!x.flight)throw Error('invalid commit');x.flight=0;x.done++;};
  claim(a);a.cancel=Boolean(mode&1);b.cancel=Boolean(mode&2);claim(b);commit(b);
  const fresh={stored:1,flight:0,done:0};claim(fresh);commit(fresh);commit(a);claim(a);commit(a);
  console.log([mode,rep,+b.cancel,+a.cancel,a.done,b.done,fresh.done].join('\t'));
}
