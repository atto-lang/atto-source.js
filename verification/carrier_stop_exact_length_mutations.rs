use std::{
    fs,
    io::Write,
    process::{Command, Stdio},
};

const MODEL: &str = "formal/CarrierStopExactLength.smt2";
const EXPECTED_MODEL_BLOB: &str = "02084952b8f2c4ab2fb78623ccaa054f929b5147";
const EXPECTED: [&str; 8] = ["unsat", "unsat", "unsat", "unsat", "unsat", "unsat", "sat", "sat"];

struct Mutation {
    name: &'static str,
    old: &'static str,
    replacement: &'static str,
    query: usize,
}

fn fail(message: impl AsRef<str>) -> ! {
    eprintln!("{}", message.as_ref());
    std::process::exit(1);
}

fn git_blob_sha(path: &str) -> String {
    let output = Command::new("git")
        .args(["hash-object", path])
        .output()
        .unwrap_or_else(|_| fail("git hash-object could not execute"));
    if !output.status.success() {
        fail("git hash-object failed");
    }
    String::from_utf8(output.stdout)
        .unwrap_or_else(|_| fail("git hash-object returned non-UTF-8"))
        .trim()
        .to_owned()
}

fn solve(input: &str) -> Vec<String> {
    let mut child = Command::new("z3")
        .args(["-in", "-smt2"])
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .unwrap_or_else(|_| fail("z3 could not execute"));
    child.stdin.take().unwrap_or_else(|| fail("z3 stdin unavailable"))
        .write_all(input.as_bytes()).unwrap_or_else(|_| fail("could not write SMT input"));
    let output = child.wait_with_output().unwrap_or_else(|_| fail("could not collect z3 output"));
    if !output.status.success() || !output.stderr.is_empty() {
        fail(format!("z3 failed: status={} stderr={}", output.status, String::from_utf8_lossy(&output.stderr)));
    }
    let stdout = String::from_utf8(output.stdout).unwrap_or_else(|_| fail("z3 output is not UTF-8"));
    let rows: Vec<String> = stdout.lines().map(|line| line.trim().to_owned()).collect();
    if rows.iter().any(|row| row != "sat" && row != "unsat") {
        fail(format!("unexpected z3 transcript: {stdout}"));
    }
    rows
}

fn main() {
    let actual = git_blob_sha(MODEL);
    if actual != EXPECTED_MODEL_BLOB {
        fail(format!("STOP model blob mismatch: {actual}"));
    }
    let source = fs::read_to_string(MODEL).unwrap_or_else(|_| fail("cannot read STOP model"));
    let baseline = solve(&source);
    let expected: Vec<String> = EXPECTED.iter().map(|x| (*x).to_owned()).collect();
    if baseline != expected {
        fail(format!("STOP baseline mismatch: {baseline:?}"));
    }
    println!("STOP_LENGTH_BASELINE_PASS 6 UNSAT 2 SAT");

    let mutations = [
        Mutation { name: "bound_minus_one", old: "(+ A m (* 2 C) 1)", replacement: "(+ A m (* 2 C) 0)", query: 0 },
        Mutation { name: "bound_plus_one", old: "(+ A m (* 2 C) 1)", replacement: "(+ A m (* 2 C) 2)", query: 2 },
        Mutation { name: "drop_precheck_weight", old: "(+ (* 2 q) r d o w p u)", replacement: "(+ (* 2 q) r d o w u)", query: 4 },
        Mutation { name: "stuck_precheck", old: "(- p 1) p))", replacement: "p p))", query: 4 },
        Mutation { name: "incorrect_claim_rank", old: "(- R 2)", replacement: "(- R 1)", query: 5 },
        Mutation { name: "drop_pending_return", old: "(+ (* 2 q) r d o w p u)", replacement: "(+ (* 2 q) r d o w p)", query: 2 },
    ];
    for mutation in &mutations {
        if source.matches(mutation.old).count() != 1 || mutation.query >= EXPECTED.len() {
            fail(format!("non-unique/invalid STOP mutation target: {}", mutation.name));
        }
        let mutant = source.replacen(mutation.old, mutation.replacement, 1);
        let result = solve(&mutant);
        if result.get(mutation.query).map(String::as_str) != Some("sat") {
            fail(format!("STOP mutation not detected: {} => {:?}", mutation.name, result));
        }
        println!("STOP_LENGTH_MUTANT_DETECTED {}", mutation.name);
    }
    println!("STOP_LENGTH_MUTATION_PASS 6 UNSAT 2 SAT 6 MUTANTS ABSTRACT_ONLY");
}
