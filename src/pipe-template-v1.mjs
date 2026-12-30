// Lexical helper only; compilation-unit source admission belongs to the caller.
// UTF-16 offsets are source-local, not checked-source byte identities.
export function hasPipeTemplateOpener(s,i=0){return s.startsWith("@|",i)||s.startsWith("@@",i);}
export function scanPipeTemplate(s,start=0,{collect=true,staticOnly=false}={}){
  if(typeof s!=="string"||s.length>262144||!Number.isSafeInteger(start)||start<0||!hasPipeTemplateOpener(s,start))throw new SyntaxError("E_PIPE_TEMPLATE_OPENER");
  let holes=0;
  const fail=(code,at)=>{throw new SyntaxError(code+" at UTF-16 offset "+at)};
  const depthCheck=(depth,at)=>{if(depth>32)fail("E_PIPE_TEMPLATE_DEPTH_LIMIT",at)};
  const addHole=at=>{if(++holes>1024)fail("E_PIPE_TEMPLATE_HOLE_LIMIT",at)};
  const lineEnd=c=>c==="\r"||c==="\n"||c==="\u0085"||c==="\u2028"||c==="\u2029";
  function quoted(i,depth){
    const at=i,quote=s[i++];depthCheck(depth,at);
    while(i<s.length){
      if(s[i]==="\\"){if(i+1>=s.length)fail("E_PIPE_TEMPLATE_QUOTE",at);i+=2;}
      else if(s[i]===quote)return i+1;
      else if(quote==="`"&&s.startsWith("${",i)){addHole(i);i=hole(i+2,depth+1)+1;}
      else i++;
    }
    fail("E_PIPE_TEMPLATE_QUOTE",at);
  }
  function hole(i,depth){
    const at=i;depthCheck(depth,at);let braces=1,code=false;
    while(i<s.length){
      const c=s[i];
      if(s.startsWith("//",i)){i+=2;while(i<s.length&&!lineEnd(s[i]))i++;continue;}
      if(s.startsWith("/*",i)){let nested=1;i+=2;while(i<s.length&&nested){if(s.startsWith("/*",i)){if(++nested>128)fail("E_PIPE_TEMPLATE_COMMENT_LIMIT",i);i+=2;}else if(s.startsWith("*/",i)){nested--;i+=2;}else i++;}if(nested)fail("E_PIPE_TEMPLATE_COMMENT",at);continue;}
      if(hasPipeTemplateOpener(s,i)){code=true;i=pipe(i,depth+1,false).end;continue;}
      if(c==="'"||c==='"'||c==="`"){code=true;i=quoted(i,depth+1);continue;}
      if(c==="|"){code=true;while(s[i]==="|")i++;if(s[i]==="'"||s[i]==='"'||s[i]==="`")fail("E_PIPE_TEMPLATE_RAW_NESTING_UNSUPPORTED",i);continue;}
      if(c==="{"){code=true;if(++braces>256)fail("E_PIPE_TEMPLATE_BRACE_LIMIT",i);}
      else if(c==="}"){if(--braces===0){if(!code)fail("E_PIPE_TEMPLATE_EMPTY_HOLE",at);return i;}code=true;}
      else if(!/\s/u.test(c)&&c!=="\u0085")code=true;
      i++;
    }
    fail("E_PIPE_TEMPLATE_HOLE_UNTERMINATED",at);
  }
  function pipe(at,depth,keep){
    depthCheck(depth,at);let i=at+2,tag="";
    if(s[at+1]==="@"){
      const from=i;
      while(i<s.length&&s[i]!=="|"){
        const c=s.charCodeAt(i);if(c<33||c>126||s[i]==="\\")fail("E_PIPE_TEMPLATE_TAG_CHAR",i);
        if(i-from===64)fail("E_PIPE_TEMPLATE_FENCE_LIMIT",i);i++;
      }
      if(i===s.length)fail("E_PIPE_TEMPLATE_OPENER",at);
      if(i===from)fail("E_PIPE_TEMPLATE_EMPTY_TAG",at);
      tag=s.slice(from,i++);
    }
    const close=tag+"|",escaped=tag+"\\|",segments=[],ranges=[];let text="";
    while(i<s.length){
      if(s.startsWith(close,i)){if(keep)segments.push(text);return {end:i+close.length,segments,ranges};}
      if(tag&&s.startsWith(escaped,i)){if(keep)text+=close;i+=escaped.length;continue;}
      if(s[i]==="\\"&&i+1<s.length&&["\\","|","$"].includes(s[i+1])){if(keep)text+=s[i+1];i+=2;continue;}
      if(s.startsWith("${",i)){
        if(staticOnly)fail("E_PIPE_TEMPLATE_INTERPOLATION_UNSUPPORTED",i);
        addHole(i);const begin=i+2,end=hole(begin,depth+1);
        if(keep){segments.push(text);text="";ranges.push({begin,end});}
        i=end+1;continue;
      }
      if(keep)text+=s[i];i++;
    }
    fail("E_PIPE_TEMPLATE_UNTERMINATED",at);
  }
  const result=pipe(start,0,collect);
  return {...result,holes};
}
