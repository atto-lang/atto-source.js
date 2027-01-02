// Library units are named with dots: `from core.bool;` or `from "core.bool";`.
// The older path spellings (`"atto.core/bool"`, `"core/bool"`) stay valid.
const DOTTED=/^(core|alloc|std)((?:\.[a-z_][a-z_0-9]*)+)$/;

/** The path of a dotted library name (`core.bool` is `atto.core/bool`), or null. */
export function dottedLibraryPath(name) {
  const match=DOTTED.exec(name);
  return match?'atto.'+match[1]+match[2].replaceAll('.','/'):null;
}

/** Turns dotted library names after `from` in import declarations into path
 * strings. A name after `from pkg` is a package and is left alone. */
export function joinLibraryNames(tokens) {
  const out=[];
  let importing=false;
  for(let i=0;i<tokens.length;i++) {
    const token=tokens[i];
    if(token.kind==='id'&&token.value==='import')importing=true;
    else if(token.kind==='sym'&&token.value===';')importing=false;
    out.push(token);
    if(!importing||token.kind!=='id'||token.value!=='from')continue;
    const first=tokens[i+1];
    if(first?.kind==='str') {
      const path=dottedLibraryPath(first.value);
      if(path!==null){out.push({...first,value:path});i++;}
      continue;
    }
    let end=i+1,name=String(first?.value??'');
    while(tokens[end+1]?.value==='.'&&typeof tokens[end+2]?.value==='string') {
      name+='.'+tokens[end+2].value;
      end+=2;
    }
    const path=tokens[end+1]?.value===';'?dottedLibraryPath(name):null;
    if(path!==null){out.push({...first,kind:'str',value:path});i=end;}
  }
  return out;
}
