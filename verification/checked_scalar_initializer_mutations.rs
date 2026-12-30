//! Replays the checked scalar initializer induction and six source mutants.
//! Standalone Rust tool; only external dependencies are Z3 and GNU timeout.
use std::fs;
use std::io::Write;
use std::process::{Command, Stdio};

fn solve(model: &str) -> Vec<String> {
    let mut child = Command::new("timeout")
        .args(["--kill-after=5s", "60s", "z3", "-in", "-smt2"])
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .expect("start bounded Z3 process");
    let input = child.stdin.take().expect("solver stdin").write_all(model.as_bytes());
    let result = child.wait_with_output().expect("wait for bounded solver");
    input.expect("write complete solver input");
    assert!(result.status.success(), "solver failed: {:?}", result.status);
    assert!(result.stderr.is_empty(), "solver stderr: {}", String::from_utf8_lossy(&result.stderr));
    let transcript = String::from_utf8(result.stdout).expect("UTF-8 solver transcript");
    let outcomes: Vec<String> = transcript.lines().map(str::to_owned).collect();
    assert_eq!(outcomes.len(), 16, "unexpected transcript: {transcript}");
    assert!(outcomes.iter().all(|x| x == "sat" || x == "unsat"), "unexpected transcript: {transcript}");
    outcomes
}

fn main() {
    let source = fs::read_to_string("formal/CheckedScalarInitializerSequence.smt2")
        .expect("read reference model");
    let baseline = solve(&source);
    let expected: Vec<String> = (0..16).map(|i| if i < 8 { "unsat" } else { "sat" }.to_owned()).collect();
    assert_eq!(baseline, expected, "baseline transcript mismatch");
    let mutants = [
        ("skip-trap", "(ite active (ite ssa-ok (- 1) k) first)", "(ite active (- 1) first)", 3usize),
        ("commit-overflow", "(ite ssa-ok (store b k w) b)", "(ite active (store b k w) b)", 8),
        ("wrong-destination", "(ite ssa-ok (store b k w) b)", "(ite ssa-ok (store b l w) b)", 4),
        ("replace-prior-trap", "(ite active (ite ssa-ok (- 1) k) first)", "(ite active (ite ssa-ok (- 1) k) k)", 7),
        ("wrong-right-operand", "(define-fun y () Int (raw sub (select b l) (select b r)))", "(define-fun y () Int (raw sub (select b l) (select b l)))", 4),
        ("no-wrap-correction", "(define-fun w () Int (wrap y))", "(define-fun w () Int y)", 1),
    ];
    for (name, old, new, query) in mutants {
        assert_eq!(source.matches(old).count(), 1, "invalid mutation: {name}");
        assert_ne!(old, new, "no-op mutation: {name}");
        assert_eq!(baseline[query - 1], "unsat", "invalid baseline: {name}");
        let result = solve(&source.replacen(old, new, 1));
        assert_eq!(result[query - 1], "sat", "undetected mutation: {name}");
        println!("CHECKED_SCALAR_MUTANT_DETECTED {name} {query}");
    }
    println!("CHECKED_SCALAR_SEQUENCE_MUTATION_PASS 8 UNSAT 8 SAT 6 MUTANTS");
}
