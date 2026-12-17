import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { checkFiniteOntology } from "../src/ontology-finite-ir-v1.mjs";

const bytes = s => Buffer.from(s, "latin1");
const header = "ATTO-ONTOLOGY-FINITE/1\n";

test("exact 2588-vector spec byte corpus", () => {
  const generator = fileURLToPath(new URL("../verification/ontology/ontology_finite_ir_vectors.py", import.meta.url));
  const output = execFileSync("python3", [generator], { maxBuffer: 4 * 1024 * 1024 });
  assert.equal(createHash("sha256").update(output).digest("hex"),
    "aee5344ca2f4c155775ff6f7e8c28ecfdf4e4199cd8972d355e96a85958acd1e");
  const rows = output.toString("ascii").trimEnd().split("\n");
  assert.equal(rows.length, 2588);
  const ids = new Set();
  for (const row of rows) {
    const fields = row.split("\t");
    // Empty hex field is permitted for the empty-input fixture.
    assert.equal(fields.length, 3);
    const [expected, id, hex] = fields;
    assert.match(hex, /^(?:[a-f0-9]{2})*$/);
    assert.ok(!ids.has(id), id);
    ids.add(id);
    assert.equal(checkFiniteOntology(Buffer.from(hex, "hex")), expected, id);
  }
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
