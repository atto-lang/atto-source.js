import { test } from "node:test";
import assert from "node:assert/strict";
import { evaluateFiniteOntology } from "../src/ontology-finite-ir-v1.mjs";
import { costOracle, workCases } from "../verification/ontology/finite-ir-work-oracle-v1.mjs";

test("portable logical work equals independent typed-prefix cardinality", () => {
  const cases = workCases();
  assert.equal(cases.length, 1541);
  for (const [id, wire] of cases) {
    const input = Buffer.from(wire, "ascii");
    const expected = costOracle(wire);
    const got = evaluateFiniteOntology(input);
    assert.equal(got.status, "COMPLETE", id);
    assert.equal(got.work, expected.work, id);
    assert.deepEqual(got.facts.map(x=>x.join(",")).sort(), expected.facts, id);
    const exact = evaluateFiniteOntology(input, expected.facts.length, expected.work);
    assert.deepEqual(exact, got, id);
    assert.deepEqual(evaluateFiniteOntology(input, 4096, expected.work-1), {status:"INDETERMINATE"}, id);
  }
});
