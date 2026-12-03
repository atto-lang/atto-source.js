// Bounded direct-call scalar const lambda -> ESM profile.
// Plain local const lambdas may use preceding immutable i64 literal bindings;
// explicit const fnc and module-scope callables remain capture-free.
// Inputs MUST already be tokenized and screened by the main source frontend.
// This is not first-class closure storage, a runtime lambda ABI, or Wasm codegen.
const MAX_TOKENS = 128;
const MAX_PARAMS = 8;
const MAX_I64 = (1n << 63n) - 1n;
const MIN_I64 = -(1n << 63n);
const IDENT = /^[A-Za-z_][A-Za-z0-9_]*$/;
const RESERVED = new Set(['fnc','const','val','let','pub','main','return','int','bool','void','true','false']);

export class IntConstLambdaError extends Error {
  constructor(code, reason, token) {
    super(`error: ${code}: ${reason}${token ? ` at ${token.line}:${token.col}` : ''}`);
    this.name = 'IntConstLambdaError';
    this.code = code;
  }
}

export function compileIntConstLambdaDirect(tokens) {
  if (!Array.isArray(tokens) || tokens.length < 17 || tokens.length > MAX_TOKENS)
    throw new IntConstLambdaError('E_UNSUPPORTED', 'bounded int const lambda source required');
  let i = 0;
  const peek = () => tokens[i] ?? tokens[tokens.length - 1];
  const has = value => peek()?.value === value;
  const take = value => { if (has(value)) { i++; return true; } return false; };
  const fail = (code, message, token = peek()) => { throw new IntConstLambdaError(code, message, token); };
  const expect = value => { if (!take(value)) fail('E_SYNTAX', `expected ${value}`); };
  const name = () => {
    const t = peek();
    if (t.kind !== 'id' || !IDENT.test(t.value) || RESERVED.has(t.value))
      fail('E_SYNTAX', 'invalid or reserved callable identifier');
    i++;
    return t.value;
  };
  const scalarType = () => {
    if (take('int')) return 'int';
    if (take('bool')) return 'bool';
    fail('E_TYPE', 'only int and bool parameter values supported');
  };
  const number = () => {
    const t = peek();
    const neg = take('-');
    const n = peek();
    if (n.kind !== 'int' || !/^[0-9]+(?:_[0-9]+)*$/.test(n.value))
      fail('E_TYPE', 'expected signed i64 literal', t);
    i++;
    const v = BigInt(n.value.replaceAll('_','')) * (neg ? -1n : 1n);
    if (v < MIN_I64 || v > MAX_I64) fail('E_TYPE', 'integer outside signed i64', n);
    return v;
  };
  const typedLocalHead = () => (has('val') || has('const')) && tokens[i+1]?.kind === 'id' && tokens[i+2]?.value === ':' && tokens[i+3]?.value === 'fnc';
  const captures = new Map();
  const parseHead = (explicit = false) => {
    let functionName, signature = null;
    let explicitFnc = false;
    if (explicit) {
      if (!take('val')) expect('const');
      functionName = name(); expect(':'); expect('fnc'); expect('(');
      signature = [];
      if (!has(')')) do {
        if (signature.length >= MAX_PARAMS) fail('E_UNSUPPORTED', 'too many callable signature parameters');
        signature.push(scalarType());
      } while (take(','));
      expect(')'); expect('->'); expect('int');
    } else {
      expect('const'); explicitFnc = take('fnc'); functionName = name();
      if (captures.has(functionName)) fail('E_DUPLICATE', 'callable shadows preceding scalar binding');
    }
    if (captures.size && (explicit || explicitFnc)) fail('E_CONST', 'only plain local const lambdas admit literal captures');
    expect('=');
    const wrappedResult = take('<');
    const leadingResult = wrappedResult || (peek().kind === 'id' && tokens[i+1]?.value === '•');
    if (leadingResult) {
      if (!take('int')) fail('E_TYPE', 'leading result must be int in the closed scalar profile');
      expect(wrappedResult ? '>' : '•');
    }
    expect('|');
    const params = [];
    if (!has('|')) {
      do {
        if (params.length >= MAX_PARAMS) fail('E_UNSUPPORTED', 'too many direct parameters');
        let n; let type = null;
        if (has('int') || has('bool')) {
          type = scalarType(); n = name();
        } else {
          n = name();
          if (take(':')) type = scalarType();
        }
        // Each underscore is an independent discarded slot, never a binding.
        if (n !== '_' && params.some(p => p.name === n)) fail('E_DUPLICATE', 'duplicate lambda parameter');
        params.push({name:n,type});
      } while (take(','));
    }
    expect('|');
    if (signature !== null) {
      if (params.length !== signature.length) fail('E_ARITY', 'lambda signature arity mismatch');
      params.forEach((p,k) => {
        if (p.type !== null && p.type !== signature[k]) fail('E_TYPE', 'lambda signature parameter mismatch');
        p.type = signature[k];
      });
    }
    let block = false;
    let declared = true;
    // Every explicit result spelling requires exactly int in this bounded
    // profile. Grouped clauses are recognized only after the pipe head.
    if (leadingResult) {
      if (has(':') || has('=>') || (has('(') && [':', '=>'].includes(tokens[i+1]?.value)))
        fail('E_SYNTAX', 'duplicate lambda result annotation');
      expect('->');
      if (has('<') || (has('int') && tokens[i+1]?.value === '{') ||
          (has('(') && tokens[i+1]?.value === 'int' && tokens[i+2]?.value === ')'))
        fail('E_SYNTAX', 'duplicate lambda result annotation');
    } else if (has('(') && tokens[i+1]?.kind === 'sym' &&
        [':', '=>'].includes(tokens[i+1].value)) {
      expect('(');
      if (!take(':')) expect('=>');
      expect('int'); expect(')'); expect('->');
    } else if (take(':') || take('=>')) {
      expect('int'); expect('->');
    } else {
      expect('->');
      if (take('<')) { expect('int'); expect('>'); }
      else if (has('(') && tokens[i+1]?.value === 'int' && tokens[i+2]?.value === ')') {
        expect('('); expect('int'); expect(')');
      } else if (take('int')) {
        expect('{'); block = true;
      } else {
        declared = false; // the bounded postfix contract is required below
      }
    }
    if (!block && take('{')) block = true;
    if (block) expect('return');
    // Resolve parameters before preceding immutable literal bindings. Never
    // splice source identifiers into emitted code. At most one operation.
    let body;
    if (has('-') || peek().kind === 'int') {
      body = {kind:'literal',value:number()};
    } else if (peek().kind === 'id') {
      const identifier = name();
      if (identifier === '_') fail('E_CONST', 'discarded parameter cannot be read');
      const index = params.findIndex(p => p.name === identifier);
      if (index < 0 && !captures.has(identifier))
        fail('E_CONST', 'unknown or unsupported capture');
      if (index >= 0 && params[index].type === 'bool') fail('E_TYPE', 'bool value cannot be returned as int');
      const times = take('*');
      const plus = !times && take('+');
      const minus = !times && !plus && leadingResult && params.every(p=>p.type==='int') && take('-');
      const op = times || plus || minus;
      let operand = 0n, rhsIndex = -1;
      if (op) {
        if (peek().kind === 'id') {
          const rhs = name();
          const right = params.findIndex(p => p.name === rhs);
          if (leadingResult && right >= 0 && right !== index && rhs !== '_' && params.every(p=>p.type==='int')) rhsIndex = right;
          else {
            if (rhs === '_' || right >= 0 || !captures.has(rhs))
              fail('E_CONST', 'right operand must be a literal or unshadowed immutable scalar binding');
            operand = captures.get(rhs);
          }
        } else operand = number();
      }
      body = index >= 0
        ? {kind:'param',index,times,minus,operand,rhsIndex}
        : {kind:'capture',value:captures.get(identifier),times,minus,operand,rhsIndex};
    } else fail('E_SYNTAX', 'only a bounded scalar lambda body is lowered');
    if (block) { expect(';'); expect('}'); }
    if (take('as')) {
      if (declared) fail('E_SYNTAX', 'duplicate lambda result annotation');
      expect('<'); expect('int'); expect('>');
      declared = true;
      if (has('as')) fail('E_SYNTAX', 'duplicate lambda result annotation');
      expect(';');
    } else {
      if (!declared) fail('E_SYNTAX', 'explicit int result annotation required in this profile');
      if (block) take(';'); else expect(';');
    }
    return {functionName,params,body,leadingResult};
  };
  const parseMainHeader = () => {
    expect('pub'); expect('fnc'); expect('main'); expect('('); expect(')');
    if (!take(':')) expect('->');
    expect('int'); expect('{');
  };
  const moduleScope = has('const');
  let binding;
  if (moduleScope) {
    binding = parseHead();
    // Module callable ABI is committed prior to visiting any call site.
    if (binding.params.some(p => p.type === null))
      fail('E_INFER', 'module-scope const fnc requires typed parameters');
    parseMainHeader();
  } else {
    parseMainHeader();
    // Only preceding, non-effectful plain const i64 literals are admitted.
    // Scope and source order are explicit; mutable locals and expressions
    // remain outside this profile. No runtime closure allocation is added.
    while (has('const') && tokens[i+1]?.kind === 'id' &&
           tokens[i+2]?.value === '=' &&
           (tokens[i+3]?.kind === 'int' || tokens[i+3]?.value === '-')) {
      if (captures.size >= MAX_PARAMS) fail('E_UNSUPPORTED', 'too many literal captures');
      expect('const');
      const n = name();
      if (n === '_' || n === 'tuple' || captures.has(n))
        fail('E_DUPLICATE', 'invalid or duplicate scalar binding');
      expect('=');
      const value = number();
      expect(';');
      captures.set(n,value);
    }
    if (!typedLocalHead() && (has('val') || has('let'))) {
      // A legacy anonymous function head is a syntax error, NOT a runtime
      // capture. Keep canonical diagnostics stable for mandatory |...|.
      const startsUnpiped = tokens[i + 2]?.value === '=' &&
        ((tokens[i + 3]?.value === 'fnc' && tokens[i + 4]?.value === '(') ||
          (tokens[i + 3]?.value === '(' && tokens[i + 4]?.kind === 'id' &&
            tokens[i + 5]?.kind === 'id' && tokens[i + 6]?.value === ')' &&
            tokens[i + 7]?.value === '->'));
      if (startsUnpiped)
        fail('E_SYNTAX', 'anonymous function expressions require |...| parameter delimiters');
      fail('E_CONST', 'runtime captures unsupported in closed const fnc profile');
    }
    binding = parseHead(typedLocalHead());
  }
  // Scalarize only literal, immutable tuples in this closed source profile.
  // No general tuple object, ownership-sensitive projection or adapter ABI.
  const parseArgs = (tupleSyntax = false) => {
    const args = [];
    let separated = false;
    expect('(');
    if (!has(')')) {
      do {
        if (args.length >= binding.params.length) fail('E_ARITY', 'too many lambda arguments');
        const token = peek();
        let value; let type;
        if (take('true')) { value = true; type = 'bool'; }
        else if (take('false')) { value = false; type = 'bool'; }
        else if (has('-') || token.kind === 'int') { value = number(); type = 'int'; }
        else fail('E_TYPE', 'direct lambda arguments must be scalar literals');
        const p = binding.params[args.length];
        if (p.type !== null && p.type !== type) fail('E_TYPE', 'lambda argument type mismatch', token);
        args.push({type,value});
        if (!take(',')) break;
        separated = true;
        if (tupleSyntax && has(')')) break;
      } while (true);
    }
    if (tupleSyntax && args.length === 1 && !separated)
      fail('E_SYNTAX', 'a one-element tuple requires a trailing comma');
    expect(')');
    return args;
  };
  const literalTuple = () => {
    if (has('(')) return parseArgs(true);
    if (binding.functionName === 'tuple')
      fail('E_UNSUPPORTED', 'tuple constructor identity is shadowed');
    expect('tuple');
    return parseArgs();
  };
  let saved;
  if (take('val')) {
    const identifier = name();
    if (identifier === binding.functionName || identifier === 'tuple' || captures.has(identifier))
      fail('E_DUPLICATE', 'tuple binding shadows callable or constructor');
    expect('=');
    saved = {identifier, args:literalTuple()};
    expect(';');
  }
  const tupleOperand = () => {
    if (saved && has(saved.identifier)) { i++; return saved.args; }
    if (saved) fail('E_UNSUPPORTED', 'unused tuple binding is unsupported');
    return literalTuple();
  };
  const requireCallable = () => {
    if (name() !== binding.functionName)
      fail('E_CONST', 'only direct calls to the closed const binding are supported');
  };
  expect('return');
  let args, terminal = null, needsChecked = false;
  // Closed fully typed leading-result callables may compose direct calls in
  // checked scalar expressions. Keep legacy tuple/call/apply paths unchanged.
  const composed = !saved && !moduleScope && binding.leadingResult &&
    binding.params.every(p=>p.type==='int') &&
    ((has(binding.functionName) && tokens[i+1]?.value==='(') ||
     (has('(') && tokens[i+1]?.value===binding.functionName));
  if (composed) {
    let budget=0, calls=0;
    const scalar=(allowCall,min=0,depth=0)=>{
      if(++budget>128||depth>16)fail('E_UNSUPPORTED','scalar expression budget exceeded');
      let left;
      if(take('(')){
        left=scalar(allowCall,0,depth+1);expect(')');
      }else if(allowCall && has(binding.functionName)){
        i++;expect('(');
        if(++calls>16)fail('E_UNSUPPORTED','too many direct call instances');
        const actuals=[];
        for(let k=0;k<binding.params.length;k++){
          if(k)expect(',');
          if(has(')'))fail('E_ARITY','missing lambda arguments');
          actuals.push(scalar(false,0,depth+1));
        }
        if(!has(')'))fail('E_ARITY','too many lambda arguments');
        expect(')');
        left='_lambda('+actuals.join(',')+')';
      }else if(has('-')||peek().kind==='int'){
        left=String(number())+'n';
      }else fail('E_TYPE','expected closed signed i64 argument or direct invocation');
      for(;;){
        const op=peek().value, prec=op==='*'?20:op==='+'||op==='-'?10:-1;
        if(prec<min)return left;
        if(++budget>128)fail('E_UNSUPPORTED','scalar expression budget exceeded');
        i++;
        const right=scalar(allowCall,prec+1,depth+1);
        needsChecked=true;
        left='_checked(('+left+')'+op+'('+right+'))';
      }
    };
    terminal=scalar(true);
    if(!calls)fail('E_CONST','direct invocation required');
    args=[];
  } else if (has('(') || (has('tuple') && binding.functionName !== 'tuple') || (saved && has(saved.identifier))) {
    args = tupleOperand();
    expect('|>'); requireCallable(); expect('.'); expect('apply');
  } else {
    requireCallable();
    if (take('.')) {
      if (take('call')) {
        if (saved) fail('E_UNSUPPORTED', 'unused tuple binding is unsupported');
        args = parseArgs();
      } else if (take('apply')) {
        expect('('); args = tupleOperand(); expect(')');
      } else fail('E_UNSUPPORTED', 'unsupported callable member');
    } else {
      if (saved) fail('E_UNSUPPORTED', 'unused tuple binding is unsupported');
      args = parseArgs();
    }
  }
  expect(';'); expect('}');
  for (let k = 0; k < args.length; k++) {
    const p = binding.params[k];
    if (p.type !== null && p.type !== args[k].type) fail('E_TYPE', 'lambda argument type mismatch');
    if (p.type === null) p.type = args[k].type;
  }
  if (peek()?.kind !== 'eof') fail('E_SYNTAX', 'trailing source not admitted');
  if (terminal === null && args.length !== binding.params.length) fail('E_ARITY', 'missing lambda arguments');
  if (binding.body.kind === 'param' && binding.params[binding.body.index].type !== 'int')
    fail('E_TYPE', 'lambda result requires int input');
  // Emit only compiler-generated identifiers and source-checked scalar
  // literals. The code includes no source-spliced executable identifier.
  const paramNames = binding.params.map((_,k) => `_p${k}`);
  const checks = binding.params.map((p,k) => p.type === 'int'
    ? `if(typeof _p${k}!=="bigint"||_p${k}<-(1n<<63n)||_p${k}>(1n<<63n)-1n)throw new TypeError("E_TYPE: int argument");`
    : `if(typeof _p${k}!=="boolean")throw new TypeError("E_TYPE: bool argument");`);
  const expr = binding.body.kind === 'literal'
    ? `${binding.body.value}n`
    : `${binding.body.kind === 'capture' ? '('+binding.body.value+'n)' : '_p'+binding.body.index}${binding.body.times ? '*' : binding.body.minus ? '-' : '+'}(${binding.body.rhsIndex >= 0 ? '_p'+binding.body.rhsIndex : binding.body.operand+'n'})`;
  const checkedReturn = `const _result=${expr};if(_result<-(1n<<63n)||_result>(1n<<63n)-1n)throw new RangeError("E_OVERFLOW: checked signed i64");return _result;`;
  const argText = args.map(arg => arg.type === 'int' ? `${arg.value}n` : String(arg.value)).join(',');
  return [
    '// Checked, nonescaping scalar const fnc. No closure environment or host imports.',
    'export function main(){',
    `function _lambda(${paramNames.join(',')}){${checks.join('')}${checkedReturn}}`,
    ...(needsChecked ? ['function _checked(v){if(v<-(1n<<63n)||v>(1n<<63n)-1n)throw new RangeError("E_OVERFLOW: checked signed i64");return v;}'] : []),
    terminal === null ? `return _lambda(${argText});` : `return ${terminal};`,
    '}',
    ''
  ].join('\n');
}
