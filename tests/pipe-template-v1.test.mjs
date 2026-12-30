import test from 'node:test';
import assert from 'node:assert/strict';
import {scanPipeTemplate,hasPipeTemplateOpener} from '../src/pipe-template-v1.mjs';
function verify(scan,has,assert){
  const tags=["","a","aa","333","<<EOF","###","${","{","@","\"","$","a$a"];
  const alphabet=["a","|","#","\\","$","{","}","\"","'","`","\n"];
  const encode=s=>s.replaceAll("\\","\\\\").replaceAll("|","\\|").replaceAll("$","\\$");
  let checked=0;
  function check(left,tag,expr,right){
    const prefix=tag?"@@"+tag+"|":"@|",close=tag+"|",suffix=";tail";
    const source=prefix+encode(left)+"${"+expr+"}"+encode(right)+close+suffix;
    const result=scan(source);const skip=scan(source,0,{collect:false});
    assert(result.segments.length===2&&result.segments[0]===left&&result.segments[1]===right,"segments");
    assert(result.ranges.length===1&&source.slice(result.ranges[0].begin,result.ranges[0].end)===expr,"range");
    assert(source.slice(result.end)===suffix&&skip.end===result.end&&skip.holes===result.holes&&skip.segments.length===0&&skip.ranges.length===0,"skip");
    const raw=prefix+encode(left)+close+suffix;const stat=scan(raw,0,{staticOnly:true});
    assert(stat.segments.length===1&&stat.segments[0]===left&&raw.slice(stat.end)===suffix&&stat.holes===0,"static");
    checked++;
  }
  function enumerate(value,depth){for(const tag of tags){check(value,tag,'f("}", /* } */ 1)',"");check("",tag,'f("}", /* } */ 1)',value);}if(depth)for(const ch of alphabet)enumerate(value+ch,depth-1);}
  enumerate("",4);
  check("café 漢字 😀\r\n","SQL",'f("SQL|}")',"`\\$|");
  check("","EOF","@@X|nested } EOF| X|","!");
  check("","EOF","`nested ${@|} |}`","");
  check("","EOF","f(1 // EOF| }\r\n)","");
  check("","EOF","f(/* /* } */ EOF| */ 1)","");
  check("","EOF","a | b","");
  check("","EOF",'f(#"}")',"");
  check("","EOF","{a: {b: 1}}","");
  for(const [source,code] of [
    ["@@|x|","EMPTY_TAG"],["@@x y|x|","TAG_CHAR"],["@@é|x|","TAG_CHAR"],["@@x\\y|x|","TAG_CHAR"],["@@EOF","OPENER"],["@@EOF|eof|","UNTERMINATED"],["@@"+"a".repeat(65)+"|x|","FENCE_LIMIT"],["@|${}|","EMPTY_HOLE"],["@|${/* comment */}|","EMPTY_HOLE"],["@|${x|","HOLE_UNTERMINATED"],["@|${f(\"x)}|","QUOTE"],["@|${f(/* x)}|","COMMENT"],["@|${f(|\"raw\"|)}|","RAW_NESTING_UNSUPPORTED"],["@|"+"${x}".repeat(1025)+"|","HOLE_LIMIT"],["@|"+"${`".repeat(17)+"x"+"`}".repeat(17)+"|","DEPTH_LIMIT"],["@|${"+"{".repeat(256)+"x"+"}".repeat(257)+"|","BRACE_LIMIT"],["@|${"+"/*".repeat(129)+"x"+"*/".repeat(129)+"x}|","COMMENT_LIMIT"]
  ]){let error;try{scan(source)}catch(e){error=e}assert(error instanceof SyntaxError&&error.message.includes(code),"reject "+code);checked++;}
  assert(scan("@|"+"${x}".repeat(1024)+"|").holes===1024,"limit");checked++;
  assert(scan("@@aa|aaa|").segments[0]==="a","overlap");checked++;
  assert(scan("@@EOF|EOF\\|EOF|").segments[0]==="EOF|","escape close");checked++;
  assert(scan("@@${|${\\|${|").segments[0]==="${|","dollar tag");checked++;
  assert(scan("@@{|\\${|").segments[0]==="$","brace tag");checked++;
  let error;try{scan("@@SQL|SELECT ${x}SQL|",0,{staticOnly:true})}catch(e){error=e}assert(error?.message.includes("INTERPOLATION_UNSUPPORTED"),"static hole");checked++;
  for(const s of ["@Doc","@333|","@#|"])assert(!has(s),"legacy opener");
  return checked;
}
test('bounded exhaustive custom delimiter and interpolation boundaries',()=>{assert.equal(verify(scanPipeTemplate,hasPipeTemplateOpener,(ok,label)=>assert.ok(ok,label)),386551);});
