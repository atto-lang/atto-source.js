import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { generateFixtures } from "../verification/ontology/finite-ir-fixtures.mjs";
import { test } from "node:test";
import { checkFiniteOntology } from "../src/ontology-finite-ir-v1.mjs";

const bytes = s => Buffer.from(s, "latin1");
const header = "ATTO-ONTOLOGY-FINITE/1\n";

for (const [kind, count, digest] of [
  ["vectors", 2588, "aee5344ca2f4c155775ff6f7e8c28ecfdf4e4199cd8972d355e96a85958acd1e"],
  ["grounding", 516, "c22fee23382cd61de374384231dbcbc946c62e544d0e98bdbc1713f5c9500218"]
]) test(`exact ${count}-vector spec ${kind} corpus`, () => {
  const rows = generateFixtures(kind);
  assert.equal(rows.length, count);
  const hash = createHash("sha256");
  const ids = new Set();
  for (const [expected, id, wire] of rows) {
    const data = bytes(wire);
    hash.update(`${expected}\t${id}\t${data.toString("hex")}\n`);
    assert.ok(!ids.has(id), id);
    ids.add(id);
    assert.equal(checkFiniteOntology(data), expected, id);
  }
  assert.equal(hash.digest("hex"), digest);
});

test("512 exhaustive typed rules against independent grounding oracle", () => {
  let accepted = 0, rejected = 0;
  for (const a of ["A","B"]) for (const b of ["A","B"]) for (const c of ["A","B"])
    for (const h of ["a","b","?x","?y"]) for (const l of ["a","b","?x","?y"]) for (const r of ["a","b","?x","?y"]) {
      const expected = (!h.startsWith("?") || h===l || h===r) && ["a","b"].some(x => ["a","b"].some(y => {
        const val = t => ({a:"A",b:"B"}[t==="?x"?x:t==="?y"?y:t]);
        return val(h)===a && val(l)===b && val(r)===c;
      }));
      if (expected) accepted++; else rejected++;
      const wire = header+"C|a|A\nC|b|B\nR|h|"+a+"\nR|p|"+b+"\nR|q|"+c+"\nQ|r|h,"+h+"|p,"+l+"|q,"+r+"\n";
      assert.equal(checkFiniteOntology(bytes(wire)), expected ? "COMPLETE" : "INVALID", wire);
    }
  assert.equal(accepted, 100);
  assert.equal(rejected, 412);
});

test("intrinsic brands and private snapshot boundary", () => {
  assert.equal(checkFiniteOntology({}), "INVALID");
  assert.equal(checkFiniteOntology(new Uint16Array([1])), "INVALID");
  assert.equal(checkFiniteOntology(new Uint8Array(new SharedArrayBuffer(24))), "INVALID");
  assert.equal(checkFiniteOntology(new Uint8Array(new ArrayBuffer(24,{maxByteLength:48}))), "INVALID");
  const odd = bytes(header);
  Object.defineProperty(odd, "length", {value:1});
  Object.defineProperty(odd, "buffer", {value:null});
  Object.defineProperty(odd, Symbol.iterator, {value:() => {throw Error("must not call guest iterator");}});
  assert.equal(checkFiniteOntology(odd), "COMPLETE");
  const backing = new Uint8Array(80);
  backing.set(bytes(header), 5);
  assert.equal(checkFiniteOntology(backing.subarray(5, 5+header.length)), "COMPLETE");
  const detached = new Uint8Array(bytes(header));
  structuredClone(detached.buffer, {transfer:[detached.buffer]});
  assert.equal(checkFiniteOntology(detached), "INVALID");
});
