// Strict Rust replay of the existing deadline and exclusive lease proof contracts.
// Abstract reference models only; no runtime-refinement claim.
use std::{fs, io::Write, process::{Command, Stdio}};

fn rows(stdout: &[u8], stderr: &[u8], ok: bool) -> Vec<String> {
    assert!(ok && stderr.is_empty(), "solver failed or wrote stderr");
    std::str::from_utf8(stdout).expect("UTF-8 transcript").lines().map(str::to_owned).collect()
}
fn solve(data: &str) -> Vec<String> {
    let mut child = Command::new("timeout").args(["--kill-after=5s", "60s", "z3", "-in", "-smt2"])
        .stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::piped()).spawn().expect("start solver");
    let written = child.stdin.take().expect("stdin").write_all(data.as_bytes());
    let out = child.wait_with_output().expect("collect solver output");
    written.expect("write solver input");
    rows(&out.stdout, &out.stderr, out.status.success())
}
fn tokens(actual: &[String], count: usize) {
    assert_eq!(actual.len(), count, "transcript length");
    assert!(actual.iter().all(|x| matches!(x.as_str(), "sat" | "unsat")), "invalid solver token");
}
fn verify(actual: &[String], expected: &str) {
    let expected: Vec<_> = expected.split_whitespace().collect();
    assert_eq!(actual, expected, "ordered transcript mismatch");
}
fn mutate(data: &str, old: &str, new: &str) -> String {
    assert_eq!(data.matches(old).count(), 1, "missing or ambiguous mutation");
    data.replacen(old, new, 1)
}
fn capacity(data: &str) {
    verify(&solve(data), "unsat unsat unsat unsat unsat unsat unsat unsat unsat unsat sat sat sat sat sat");
    let mutations = [
        ("ignore_debt", "(not retired) (= debt 0)", "(not retired) (= other 0)", "unsat sat unsat sat unsat unsat unsat unsat unsat unsat sat sat sat sat sat"),
        ("late_reserve", "(= k 0) (not terminal)", "(= k 0) true", "unsat sat unsat unsat sat unsat unsat sat unsat sat sat sat sat sat sat"),
        // With r=0 and terminal=true the weakened settle guard fires, so query 6 must be SAT.
        ("double_settle", "(= k 2) terminal (> r 0)", "(= k 2) terminal (>= r 0)", "unsat sat unsat unsat unsat sat unsat unsat unsat sat sat sat sat sat sat"),
        ("block_drain", "(= k 3) (> other 0)", "(= k 3) (> other 0) (not terminal)", "unsat unsat unsat unsat unsat unsat unsat unsat sat unsat sat sat unsat sat sat"),
    ];
    for (name, old, new, expected) in mutations {
        let actual = solve(&mutate(data, old, new));
        verify(&actual, expected);
        println!("{name} {}", actual.join(" "));
    }
    println!("DEADLINE_CAPACITY_DRAIN_PASS obligations=10 controls=5 mutations=4 transcripts=75");
}
fn identity(data: &str) {
    let base = solve(data);
    verify(&base, "unsat unsat unsat unsat unsat unsat unsat unsat unsat unsat unsat unsat sat sat sat sat");
    let mutations = [
        ("slot_unbound", "(and (= ticketSlot i) (= ticketGen g)", "(and true (= ticketGen g)", 4),
        ("generation_unbound", "(and (= ticketSlot i) (= ticketGen g) (= ticketOwner o)))", "(and (= ticketSlot i) true (= ticketOwner o)))", 5),
        ("owner_unbound", "(and (= ticketSlot i) (= ticketGen g) (= ticketOwner o)))", "(and (= ticketSlot i) (= ticketGen g) true))", 6),
        ("peer_write", "(store phase i p2)", "(store phase k p2)", 8),
        ("duplicate_settlement", "(and (= op 2) (inrange i) (= p 2) authenticated))", "(and (= op 2) (inrange i) (or (= p 2) (= p 0)) authenticated))", 9),
        ("early_refund", "(- (ite settle 1 0))))", "(- (ite (or settle retire) 1 0))))", 11),
    ];
    for (name, old, new, query) in mutations {
        let actual = solve(&mutate(data, old, new));
        tokens(&actual, 16);
        assert_eq!(base[query-1], "unsat");
        assert_eq!(actual[query-1], "sat", "undetected {name}");
        println!("{name} {}", actual.join(" "));
    }
    println!("DEADLINE_RECEIPT_IDENTITY_PASS obligations=12 controls=4 mutations=6 query_results=112");
}
fn lease(actual: &[String]) {
    let labels = [
        "init UNSAT", "preservation UNSAT", "epoch monotonic UNSAT",
        "acquire increments UNSAT", "release before physical exit UNSAT",
        "stale token release UNSAT", "foreign release UNSAT",
        "done without settlement UNSAT", "arbitrary scale acquire SAT",
        "authenticated release SAT", "settled done SAT",
        "mutant early release SAT", "mutant missing receipt SAT",
        "mutant stale ticket SAT", "mutant epoch reuse SAT", "mutant done with lease SAT",
    ];
    let expected: Vec<_> = labels.iter().flat_map(|label| [label.to_string(), label.split_whitespace().last().unwrap().to_ascii_lowercase()]).collect();
    assert_eq!(actual, expected, "exclusive lease ordered transcript mismatch");
    println!("EXCLUSIVE_LEASE_INDUCTION_PASS 8 UNSAT 8 SAT");
}
fn main() {
    let args: Vec<_> = std::env::args().collect();
    match args.as_slice() {
        [_, mode] if mode == "capacity" => capacity(&fs::read_to_string("formal/DeadlineCapacityDrain.smt2").expect("model")),
        [_, mode] if mode == "identity" => identity(&fs::read_to_string("formal/DeadlineReceiptIdentity.smt2").expect("model")),
        [_, mode, file] if mode == "lease" => lease(&fs::read_to_string(file).expect("transcript").lines().map(str::to_owned).collect::<Vec<_>>()),
        _ => panic!("invalid proof selector"),
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test] fn exact() { verify(&rows(b"unsat\nsat\n", b"", true), "unsat sat"); }
    #[test] #[should_panic] fn rejects_stderr() { rows(b"sat\n", b"warning", true); }
    #[test] #[should_panic] fn rejects_status() { rows(b"sat\n", b"", false); }
    #[test] #[should_panic] fn rejects_unknown() { tokens(&["unknown".into()], 1); }
    #[test] #[should_panic] fn rejects_missing() { tokens(&["sat".into()], 2); }
    #[test] #[should_panic] fn rejects_extra() { verify(&["sat".into(), "sat".into()], "sat"); }
    #[test] #[should_panic] fn rejects_order() { verify(&["sat".into(), "unsat".into()], "unsat sat"); }
    #[test] #[should_panic] fn rejects_duplicate() { mutate("a a", "a", "b"); }
    #[test] #[should_panic] fn rejects_absent() { mutate("a", "b", "c"); }
    #[test] fn replacement() { assert_eq!(mutate("a b", "a", "c"), "c b"); }
}
