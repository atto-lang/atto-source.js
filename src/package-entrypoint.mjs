// This is a package ABI rule, not a language-wide identifier restriction.
// "then" is special to dynamic import Promise assimilation; "init" has no
// once-only lifecycle contract in schema v1.
const NAME=/^[A-Za-z_][A-Za-z0-9_]{0,127}$/;
export function isPackageEntrypoint(name){
  return typeof name==='string'&&NAME.test(name)&&name!=='then'&&name!=='init';
}
