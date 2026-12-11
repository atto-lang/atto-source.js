//! Shared, fail-closed replay for five unchanged abstract conformance models.
use std::{fs, io::Write, process::{Command, Stdio}};
struct Mutation { name: &'static str, old: &'static str, new: &'static str, queries: &'static [usize] }
struct Spec { key: &'static str, model: &'static str, hash: &'static str, expected: &'static [&'static str], first_only: bool, mutations: &'static [Mutation] }
const SPECS: &[Spec] = &[
    Spec { key: "topology", model: "formal/AttachedStateTopologyInduction.smt2", hash: "dca3eff1c8fc1544e0d66e3819273890f1fe53aa", expected: &["unsat", "unsat", "unsat", "unsat", "unsat", "unsat", "unsat", "unsat", "unsat", "sat", "sat", "sat", "sat", "sat", "sat"], first_only: false, mutations: &[Mutation { name: "duplicate-owner", old: "(= oc 1) ov (= ac 1) av", new: "(>= oc 1) ov (= ac 1) av", queries: &[3] },
        Mutation { name: "duplicate-attachment", old: "(= ac 1) av))", new: "(>= ac 1) av))", queries: &[4] },
        Mutation { name: "foreign-owner", old: "(ite (and localOwner canonical) 1 0)", new: "(ite canonical 1 0)", queries: &[6] },
        Mutation { name: "foreign-attachment", old: "(ite (and localAttachment schemaOK) 1 0)", new: "(ite schemaOK 1 0)", queries: &[7] },
        Mutation { name: "ignore-owner-kind", old: "(= oc 1) ov (= ac 1) av", new: "(= oc 1) (= ac 1) av", queries: &[3] },
        Mutation { name: "ignore-pins", old: "(and pinsOK scopeOK complete (= oc 1) ov (= ac 1) av)", new: "(and scopeOK complete (= oc 1) ov (= ac 1) av)", queries: &[5] },
        Mutation { name: "incomplete-scan", old: "(and pinsOK scopeOK complete (= oc 1) ov (= ac 1) av)", new: "(and pinsOK scopeOK (= oc 1) ov (= ac 1) av)", queries: &[5] }] },
    Spec { key: "stride", model: "formal/CheckedI32WidenedStrideArithmetic.smt2", hash: "f1116ec682692242a018c793eec4465fe2540914", expected: &["unsat", "unsat", "unsat", "unsat", "unsat", "sat", "sat", "sat", "unsat", "unsat", "sat"], first_only: false, mutations: &[Mutation { name: "narrow_negation_bound", old: "(> delta 2147483648)", new: "(> delta 2147483647)", queries: &[1] },
        Mutation { name: "missing_product_lower_bound", old: "(<= q p)", new: "true", queries: &[3] },
        Mutation { name: "missing_remainder_upper_bound", old: "(< r m)", new: "true", queries: &[4] },
        Mutation { name: "cap_65", old: "(<= k 64)", new: "(<= k 65)", queries: &[9] },
        Mutation { name: "narrow_terminal_sum", old: "(> (+ s (* k delta)) 139586437119)", new: "(> (+ s (* k delta)) 139586437118)", queries: &[10] }] },
    Spec { key: "shift", model: "formal/CheckedSignedShiftDistance.smt2", hash: "4be17c5a3704bfd9ea4a2f4c5f998959fbbb334c", expected: &["guard_equivalence", "unsat", "negative_never_admitted", "unsat", "safe_count_is_in_range", "unsat", "admitted_count_preserved", "unsat", "arithmetic_shift_sign_complement", "unsat", "arithmetic_shift_sign_preserved", "unsat", "mutant_mask_invalid_count", "sat", "mutant_signed_upper_bound_only", "sat", "mutant_logical_instead_of_arithmetic", "sat", "mutant_inclusive_64", "sat"], first_only: false, mutations: &[] },
    Spec { key: "pool", model: "formal/MultiPoolConservation.smt2", hash: "2eec03f636f7a82736cc265b12da7601c0a1c9ff", expected: &["unsat", "unsat", "unsat", "unsat", "unsat", "unsat", "unsat", "unsat", "unsat", "unsat", "sat", "sat", "sat", "sat"], first_only: true, mutations: &[Mutation { name: "omit_second_capacity", old: "(<= y (- (select cap j) (select used j)))", new: "true", queries: &[7] },
        Mutation { name: "omit_second_release", old: "(<= y (select used j))", new: "true", queries: &[8] },
        Mutation { name: "allow_alias", old: "(distinct i j)", new: "true", queries: &[9] },
        Mutation { name: "drop_second_update", old: "(store (store used i (+ (select used i) delta1)) j (+ (select used j) delta2))", new: "(store used i (+ (select used i) delta1))", queries: &[5] },
        Mutation { name: "ignore_denial", old: "delta2)) used))", new: "delta2)) (store used i (+ (select used i) 1))))", queries: &[3] }] },
    Spec { key: "child", model: "formal/TransactionalChildOwnership.smt2", hash: "07bc3cfefe2e448ddb37e207273ff8e3ccb3fb69", expected: &["unsat", "unsat", "unsat", "unsat", "unsat", "unsat", "unsat", "unsat", "unsat", "unsat", "unsat", "unsat", "sat", "sat", "sat", "sat", "sat"], first_only: false, mutations: &[Mutation { name: "missing_rollback", old: "(ite committed stagedLife false)", new: "stagedLife", queries: &[2, 8] },
        Mutation { name: "detach_before_commit", old: "(and adopt (not committed))", new: "false", queries: &[2, 8, 9] },
        Mutation { name: "notify_before_commit", old: "(define-fun notice () Bool (and adopt committed observer (= oldOther 0)))", new: "(define-fun notice () Bool (and adopt observer (= oldOther 0)))", queries: &[2, 6] },
        Mutation { name: "publish_before_reason", old: "(and reasonReady (distinct failure 1))", new: "(distinct failure 1)", queries: &[5, 11] }] },
];
fn rows<'a>(out: &'a [u8], err: &[u8], ok: bool) -> Result<Vec<&'a str>, &'static str> {
    if !ok || !err.is_empty() { return Err("solver exit or diagnostics"); }
    Ok(std::str::from_utf8(out).map_err(|_| "invalid UTF-8")?.lines().collect())
}
fn validate<'a>(out: &'a [u8], err: &[u8], ok: bool, expected: &[&str], baseline: bool) -> Result<Vec<&'a str>, &'static str> {
    let v = rows(out, err, ok)?;
    if v.len() != expected.len() { return Err("transcript length"); }
    for (actual, want) in v.iter().zip(expected) {
        if baseline || !matches!(*want, "sat" | "unsat") {
            if actual != want { return Err("transcript mismatch"); }
        } else if !matches!(*actual, "sat" | "unsat") { return Err("unknown solver status"); }
    }
    Ok(v)
}
fn change(source: &str, old: &str, new: &str, first_only: bool) -> Result<String, &'static str> {
    if old.is_empty() || old == new { return Err("no-op mutation"); }
    let n = source.matches(old).count();
    if n == 0 || (!first_only && n != 1) { return Err("mutation site count"); }
    Ok(source.replacen(old, new, 1))
}
fn solve(source: &str, spec: &Spec, baseline: bool) -> Vec<String> {
    let mut child = Command::new("timeout").args(["--kill-after=5s", "60s", "z3", "-in", "-smt2"])
        .stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::piped()).spawn().expect("start Z3");
    let written = child.stdin.take().expect("stdin").write_all(source.as_bytes());
    let out = child.wait_with_output().expect("collect Z3");
    written.expect("write model");
    validate(&out.stdout, &out.stderr, out.status.success(), spec.expected, baseline)
        .expect("reject invalid solver transcript").into_iter().map(str::to_owned).collect()
}
fn replay(s: &Spec) {
    let hash = Command::new("git").args(["hash-object", s.model]).output().expect("git hash-object");
    assert!(hash.status.success() && hash.stderr.is_empty());
    assert_eq!(std::str::from_utf8(&hash.stdout).expect("hash UTF-8").trim_end(), s.hash);
    let source = fs::read_to_string(s.model).expect("read exact model");
    let base = solve(&source, s, true);
    for m in s.mutations {
        let changed = change(&source, m.old, m.new, s.first_only).expect("mutation target");
        let result = solve(&changed, s, false);
        assert!(!m.queries.is_empty());
        for &query in m.queries {
            assert!((1..=base.len()).contains(&query));
            assert_eq!(base[query-1], "unsat", "baseline {}", m.name);
            assert_eq!(result[query-1], "sat", "undetected {}", m.name);
        }
        println!("MUTANT_DETECTED {} {} {:?}", s.key, m.name, m.queries);
    }
    let u = s.expected.iter().filter(|&&x| x=="unsat").count();
    let sat = s.expected.iter().filter(|&&x| x=="sat").count();
    println!("PROOF_REPLAY_PASS {} UNSAT={} SAT={} MUTANTS={} ABSTRACT_ONLY",s.key,u,sat,s.mutations.len());
}
fn main() {
    let key = std::env::args().nth(1).expect("model key");
    assert_eq!(std::env::args().count(), 2, "one model key");
    replay(SPECS.iter().find(|s| s.key == key).expect("unknown model key"));
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test] fn baseline() { assert!(validate(b"label\nunsat\nsat\n",b"",true,&["label","unsat","sat"],true).is_ok()); }
    #[test] fn mutant() { assert!(validate(b"label\nsat\nunsat\n",b"",true,&["label","unsat","sat"],false).is_ok()); }
    #[test] fn invalid_transcripts() {
        let expected = ["label","unsat","sat"];
        for bad in [b"wrong\nunsat\nsat\n".as_slice(), b"label\nunknown\nsat\n",b"label\nunsat\n",b"label\nunsat\nsat\nsat\n", &[255]] {
            assert!(validate(bad,b"",true,&expected,false).is_err());
        }
        assert!(validate(b"label\nsat\nsat\n",b"",true,&expected,true).is_err());
        assert!(validate(b"label\nunsat\nsat\n",b"warning",true,&expected,true).is_err());
        assert!(validate(b"label\nunsat\nsat\n",b"",false,&expected,true).is_err());
    }
    #[test] fn sites() {
        assert_eq!(change("a a","a","b",true),Ok("b a".to_owned()));
        assert!(change("a a","a","b",false).is_err());
        assert!(change("a","z","b",false).is_err());
        assert!(change("a","a","a",false).is_err());
        assert!(change("a","","b",false).is_err());
    }
    #[test] fn census() {
        assert_eq!(SPECS.len(),5);
        assert_eq!(SPECS.iter().map(|s|s.mutations.len()).sum::<usize>(),21);
        for s in SPECS { for m in s.mutations { for &n in m.queries { assert_eq!(s.expected[n-1],"unsat"); } } }
    }
}
