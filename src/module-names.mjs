// Dotted module names (atto-spec import-selectors-v1, sections 2 and 4).
//
// `define module foo.bar.baz as ... end` declares one flat logical name. It is
// not nested in `foo.bar`, and no prefix has to exist. Every declared dotted
// path becomes one identifier token, in its header and where it qualifies a
// member. Source without a dotted module keeps its exact tokens.
import {isIdentifier} from './portable-unicode-identifier-v1.mjs';

export const MAX_MODULE_COMPONENTS=8;
export const isModuleName=value=>typeof value==='string'&&value.length<=128&&
  value.split('.').length<=MAX_MODULE_COMPONENTS&&value.split('.').every(isIdentifier);

// The keyword table of atto-spec chapter 16. None of them names a module.
const KEYWORDS=new Set(`
  abstract actor arr as async await block break catch cb class conforms const continue
  contract cpu def default defer define do done elif else elseif end eq extends false fi
  finally fnc for from generator gpu if ifnot impl implements import interface is isoactor
  let loop match matches module mut namespace nb neq new nlex null obj of over panic private
  pub quantum raise readch recover return routine rt select self shared spawn static struct
  super suspends switch then throw trait trap true try type typeof types unless untrusted
  val void while writech yield`.trim().split(/\s+/));
export const reservedModuleWord=name=>KEYWORDS.has(name);

const word=(tokens,at)=>tokens[at]?.kind==='id'?tokens[at].value:null;
const symbol=(tokens,at,value)=>tokens[at]?.kind==='sym'&&tokens[at].value===value;
const dot=(tokens,at)=>symbol(tokens,at,'.');
function components(tokens,at) {
  if(word(tokens,at)===null)return 0;
  let count=1;
  while(dot(tokens,at+2*count-1)&&word(tokens,at+2*count)!==null)count++;
  return count;
}
const path=(tokens,at,count)=>Array.from({length:count},(_,i)=>word(tokens,at+2*i)).join('.');

/** Component count of the longest known path at `at` that qualifies a member. */
function qualifier(tokens,at,known) {
  if(dot(tokens,at-1))return 0;
  for(let count=Math.min(components(tokens,at),MAX_MODULE_COMPONENTS);count>0;count--)
    if(dot(tokens,at+2*count-1)&&known.has(path(tokens,at,count)))return count;
  return 0;
}

/** `fail(message, token, code)` reports an error and throws. */
export function joinModuleNames(tokens,fail) {
  const known=new Set(),heads=new Map();
  for(let at=0;at<tokens.length;at++){
    if(word(tokens,at)!=='module'||word(tokens,at+1)===null)continue;
    const before=word(tokens,at-1);
    if(before!=='define'&&!(before==='pub'&&word(tokens,at-2)==='define'))continue;
    const count=components(tokens,at+1);
    if(count>MAX_MODULE_COMPONENTS)
      fail('module name exceeds eight components',tokens[at+1],'E_SOURCE_LIMIT');
    for(let part=at+1;part<=at+2*count;part+=2)
      if(reservedModuleWord(word(tokens,part)))
        fail(`'${word(tokens,part)}' is a reserved word and cannot be used in a module name`,tokens[part],'E_RESERVED');
    heads.set(at+1,count);known.add(path(tokens,at+1,count));
  }
  if(![...known].some(name=>name.includes('.')))return tokens;
  const joined=[],scopes=new Scopes(fail);
  for(let at=0;at<tokens.length;){
    const token=tokens[at];
    scopes.enter(tokens,at);
    const name=word(tokens,at);
    if(name===null){joined.push(token);at++;continue;}
    let count=heads.get(at)??0;
    if(!count){
      count=qualifier(tokens,at,known);
      // A one-component qualifier such as `foo.f()` declares nothing.
      if(count>1)scopes.used.push([name,token]);
      else if(!count&&!dot(tokens,at-1)&&!symbol(tokens,at+1,'('))scopes.name(name);
    }
    joined.push(count>1?{...token,value:path(tokens,at,count),modulePath:true}:token);
    at+=count>1?2*count-1:1;
  }
  scopes.finishClass();
  return joined;
}

// The names that could also own a dotted path: the parameters and locals of
// one callable, and the fields of the class around it. Methods need no keyword,
// so inside a class a callable also ends where its body closes. Neither reading
// of such a path may win silently. A callable that does not use the path keeps
// the name free.
class Scopes {
  used=[];names=new Set();depth=0;parens=0;classHeader=false;class=null;
  constructor(fail){this.fail=fail;}
  enter(tokens,at) {
    const value=tokens[at].value,named=word(tokens,at+1)!==null;
    if(tokens[at].kind==='id'){
      if(value==='define')this.finishClass();
      else if(['class','actor','struct'].includes(value)&&named){this.finishClass();this.classHeader=true;}
      else if(value==='as'&&this.classHeader)this.openClass();
      else if(['fnc','routine','mtd'].includes(value)&&named)this.finish();
      else if((value==='pub'||value==='private')&&this.class)this.finish();
      else if(value==='end'&&this.memberLevel())this.finishClass();
      return;
    }
    if(tokens[at].kind!=='sym')return;
    if(value==='('||value==='[')this.parens++;
    else if(value===')'||value===']')this.parens=Math.max(0,this.parens-1);
    else if(value==='{'){this.depth++;if(this.classHeader)this.openClass();}
    else if(value==='}'){
      this.depth=Math.max(0,this.depth-1);
      if(this.class&&this.depth<this.class.depth)this.finishClass();
      else if(this.memberLevel())this.finish();
    }
  }
  openClass(){this.classHeader=false;this.class={depth:this.depth,used:[],fields:new Set()};}
  memberLevel(){return this.parens===0&&this.class?.depth===this.depth;}
  name(name){(this.memberLevel()?this.class.fields:this.names).add(name);}
  /** Ends one callable. Its paths still count against the class's fields. */
  finish() {
    this.reject(this.used,this.names);
    this.names=new Set();this.class?.used.push(...this.used);this.used=[];
  }
  finishClass() {
    this.finish();this.classHeader=false;
    const cls=this.class;this.class=null;
    if(cls)this.reject(cls.used,cls.fields);
  }
  reject(used,names) {
    for(const [root,token] of used)if(names.has(root))
      this.fail(`'${root}' starts a dotted module name and is also a name in this scope; `+
        "rename it or import the module with 'as'",token,'E_MODULE_PATH_AMBIGUOUS');
  }
}
