// Compatibility adapter for the shared #187 snake-case resolver record.
// One canonical encoder, incorporated from #399; no parallel framing logic.
import {canonicalDeclarationId} from './incremental-declaration-id.mjs';
export function canonicalDeclId({package_instance,scope_kind,scope,enclosing,kind,name,overload=[]}){
 return canonicalDeclarationId({packageInstance:package_instance,scopeKind:scope_kind,scope,enclosing,kind,name,overload});
}
