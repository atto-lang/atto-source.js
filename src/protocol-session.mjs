// Static preflight for a single, payload-free unary protocol and a straight-line
// client. All exits reject emission until actor lowering authenticates replies.
export function checkSession(tokens, fail) {
  if (tokens[0]?.kind !== 'id' || tokens[0].value !== 'define' ||
      tokens[1]?.kind !== 'id' || tokens[1].value !== 'protocol') return;
  let i = 2;
  const at = () => tokens[i];
  const deny = (code, reason) => fail(code + ': ' + reason, at(), code);
  const unsupported = () => deny('E_PROTOCOL_CFG_UNSUPPORTED', 'expected a sequential unary session');
  const take = value => {
    if (at()?.value !== value || !['id','sym'].includes(at().kind)) return false;
    i++;
    return true;
  };
  const expect = value => { if (!take(value)) unsupported(); };
  const name = () => {
    if (at()?.kind !== 'id') unsupported();
    return tokens[i++].value;
  };
  const protocol = name();
  const inventory = () => {
    const set = new Set();
    do {
      const id = name();
      if (set.has(id)) deny('E_PROTOCOL_HEADER_MISMATCH','duplicate inventory entry');
      set.add(id);
    } while (take(','));
    return set;
  };
  let sends, receives;
  if (take('sends')) {
    sends = inventory();
    expect('receives');
    receives = inventory();
  }
  expect('as');
  expect('initial');
  const initial = name();
  const states = new Map(), terminal = new Set(), messages = new Set(), replies = new Set();
  const badState = () => deny('E_PROTOCOL_STATE','invalid state or transition target');
  while (!take('end')) {
    const legacy = take('terminal');
    expect('state');
    const state = name();
    if (states.has(state)) badState();
    const edges = new Map();
    states.set(state, edges);
    if (legacy) { terminal.add(state); continue; }
    expect('as');
    if (take('terminal')) {
      terminal.add(state);
      if (!take('end')) badState();
      continue;
    }
    while (take('on')) {
      const message = name();
      if (edges.has(message)) badState();
      expect('->');
      const target = name();
      expect('replies');
      const reply = name();
      edges.set(message, {target,reply});
      messages.add(message);
      replies.add(reply);
    }
    if (!edges.size || !take('end')) badState();
  }
  if (!states.has(initial) || !terminal.size) badState();
  for (const edges of states.values()) {
    for (const edge of edges.values()) if (!states.has(edge.target)) badState();
  }
  const same = (a,b) => a.size === b.size && [...a].every(x => b.has(x));
  if (sends && (!same(sends,messages) || !same(receives,replies))) {
    deny('E_PROTOCOL_HEADER_MISMATCH','inventory differs from transitions');
  }
  expect('define'); expect('actor');
  const actor = name();
  expect('implements'); expect(protocol); expect('as'); expect('end');
  expect('pub'); expect('fnc'); expect('main'); expect('('); expect(')');
  if (!take(':')) expect('->');
  expect('int'); expect('{');
  const handles = new Map(), pending = new Map(), used = new Set();
  const affine = () => deny('E_PROTOCOL_AFFINE_HANDLE','consumed or duplicate binding');
  const fresh = id => {
    if (used.has(id) || id === '_') affine();
    used.add(id);
  };
  const incomplete = () => deny('E_PROTOCOL_TERMINAL_INCOMPLETE','terminal completion required');
  const missing = () => deny('E_PROTOCOL_REPLY_REQUIRED','expected outstanding checked reply');
  while (!take('return')) {
    if (!take('val')) {
      if (at()?.value === 'spawn') unsupported();
      const owner = name();
      if (!used.has(owner)) unsupported();
      if (!handles.has(owner)) affine();
      expect('.'); expect('complete_protocol'); expect('('); expect(')'); expect(';');
      if (!terminal.has(handles.get(owner))) incomplete();
      handles.delete(owner);
      continue;
    }
    if (take('(')) {
      const reply = name();
      if (reply !== '_') fresh(reply);
      const annotation = take(':') ? name() : null;
      expect(',');
      const next = name();
      fresh(next);
      expect(')'); expect('='); expect('await');
      const ticket = name();
      const edge = pending.get(ticket);
      if (!edge || !take('?')) missing();
      expect(';');
      if (annotation !== null && annotation !== edge.reply)
        deny('E_PROTOCOL_REPLY_MISMATCH','wrong nominal reply');
      pending.delete(ticket);
      handles.set(next,edge.target);
      continue;
    }
    const binding = name();
    fresh(binding);
    expect('=');
    if (take('await')) {
      expect('spawn'); expect(actor); expect('('); expect(')'); expect(';');
      handles.set(binding,initial);
      continue;
    }
    if (at()?.value === 'spawn') unsupported();
    const owner = name();
    if (!handles.has(owner)) affine();
    expect('.'); expect('call'); expect('(');
    const edge = states.get(handles.get(owner)).get(name());
    if (!edge) deny('E_PROTOCOL_ILLEGAL_MESSAGE_STATE','message unavailable in current state');
    expect('('); expect(')'); expect(')'); expect(';');
    handles.delete(owner);
    pending.set(binding,edge);
  }
  if (pending.size) missing();
  if (handles.size) incomplete();
  if (at()?.kind !== 'int') unsupported();
  i++;
  expect(';'); expect('}');
  if (at()?.kind !== 'eof') unsupported();
  deny('E_PROTOCOL_RUNTIME_UNSUPPORTED','actor session lowering is unavailable');
}
