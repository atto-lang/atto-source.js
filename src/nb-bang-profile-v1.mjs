// Explicit closed source profile; never a fallback for the general compiler.
import {tokenizeCountedProfileSource} from './program-v2.mjs';
import {compileNbBangTokens} from './nb-bang-profile-core.mjs';

export function compileNbBangV1(source){
  const emitted=compileNbBangTokens(tokenizeCountedProfileSource(source));
  // Only fixed compiler-owned import lines are rewritten. Guest identifiers
  // and literals never enter those lines. Package self-reference permits
  // placing the emitted ESM anywhere in a package resolving the runtime.
  return emitted
    .replace("from './selectable-i64-channel.mjs';", "from '@atto-lang/source-js/selectable-i64-channel';")
    .replace("from './required-operation-scope-v1.mjs';", "from '@atto-lang/source-js/required-operation-scope-v1';")
    .replace("from './required-i64-operation-v1.mjs';", "from '@atto-lang/source-js/required-i64-operation-v1';")
    .replace("from './required-i64-pump-v1.mjs';", "from '@atto-lang/source-js/required-i64-pump-v1';")
    .replace("from './required-root-shutdown.node.mjs';", "from '@atto-lang/source-js/required-root-shutdown.node';");
}
