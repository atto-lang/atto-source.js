// Restricted source + trusted semantic descriptor integration. This does not
// check SQL semantics, authenticate receipts or execute foreign code.
import {assembleDeclaredSqlCensus} from './sql-declared-descriptor-census.node.mjs';
import {publishSourceBoundStrings,matchesSourceBoundStrings} from './checked-string-bundle.node.mjs';
import {completePublishedV3} from './checked-string-published-gate.node.mjs';
export function publishDeclaredSqlArtifacts(root,pkg,path,source,descriptors){
  const census=assembleDeclaredSqlCensus(pkg,path,source,descriptors);
  publishSourceBoundStrings(root,census.entries,census.source);
}
export function matchesDeclaredSqlArtifacts(root,pkg,path,source,descriptors){
  try{
    const census=assembleDeclaredSqlCensus(pkg,path,source,descriptors);
    return matchesSourceBoundStrings(root,census.entries,census.source);
  }catch(e){if(e instanceof TypeError)return false;throw e;}
}
export function completeDeclaredSqlAdmission(root,pkg,path,source,descriptors,context,receipts){
  try{
    const census=assembleDeclaredSqlCensus(pkg,path,source,descriptors);
    return completePublishedV3(root,census.entries,census.source,context,receipts);
  }catch(e){if(e instanceof TypeError)return false;throw e;}
}
