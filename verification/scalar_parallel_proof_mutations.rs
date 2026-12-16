// Exact transcript and mutation replay for three scalar lowering reference models.
// No production compiler or cache-admission authority is inferred from these proofs.
use std::{fs, io::Write, process::{Command, Stdio}};

type Mutation = (&'static str, &'static str, &'static str, usize);
type Spec = (&'static str, &'static str, usize, &'static str, &'static [Mutation]);

fn spec(name: &str) -> Spec {
    match name {
        "ScalarParallelCopyCycle" => ("formal/ScalarParallelCopyCycle.smt2", "fee973b995ac1627adddb96480acb41a60ae874d", 14, "SCALAR_PARALLEL_COPY_CYCLE_PASS", &[
            ("lost_temporary", "(ite (= k (- n 1)) temp (select live (+ k 1)))", "(ite (= k (- n 1)) (select live 0) (select live (+ k 1)))", 4),
            ("wrong_source", "(ite (= k (- n 1)) temp (select live (+ k 1)))", "(ite (= k (- n 1)) temp (select live k))", 4),
            ("wrong_destination", "(store live k operand)", "(store live (+ k 1) operand)", 6),
            ("skip_write", "(ite enabled (store live k operand) live)", "live", 5),
            ("overrun", "(define-fun enabled () Bool (< k n))", "(define-fun enabled () Bool (<= k n))", 2),
        ]),
        "ScalarParallelCopyProgress" => ("formal/ScalarParallelCopyProgress.smt2", "ccbe166e032def4d2f697530c30c8d8b6c4e8dbf", 13, "PARALLEL_COPY_PROGRESS_PASS", &[
            ("omit_distinct_bound", "(<= b (- a x y))", "(<= b a)", 3),
            ("omit_cycle_redirect", "(- c (ite save 1 0) (ite move drop 0))", "(- c (ite move drop 0))", 5),
            ("omit_temp_charge", "(+ t (ite save 1 0) (- (ite (and move (= kind 2)) 1 0)))", "(- t (ite (and move (= kind 2)) 1 0))", 6),
            ("underweight_rank", "(* 2 a)", "a", 6),
            ("allow_missing_source", "(=> (= c (- p e t)) (= drop 1))", "true", 2),
        ]),
        "ScalarBlockEdgeBindingInduction" => ("formal/ScalarBlockEdgeBindingInduction.smt2", "17c24d0a901e5421f766680f50236d5c70e148c8", 13, "EDGE_BINDING_INDUCTION_PASS", &[
            ("early_publish", "(and (= op 1) (= phase 0) (= c m))", "(and (= op 1) (= phase 0))", 3),
            ("unstaged_read", "(store live w (select scratch w))", "(store live w (select live (select refs w)))", 4),
            ("peer_write", "(store live w (select scratch w))", "(store live (+ w 1) (select scratch w))", 8),
            ("wrong_capture", "(store scratch c (select live (select refs c)))", "(store scratch c (select live c))", 4),
            ("premature_finish", "(and (= op 3) (= phase 1) (= w m))", "(and (= op 3) (= phase 1))", 3),
        ]),
        _ => panic!("unknown proof model"),
    }
}

fn transcript<'a>(stdout: &'a [u8], stderr: &[u8], success: bool, count: usize) -> Vec<&'a str> {
    assert!(success && stderr.is_empty(), "solver failed or wrote stderr");
    let text = std::str::from_utf8(stdout).expect("solver stdout must be UTF-8");
    let rows: Vec<_> = text.lines().collect();
    assert_eq!(rows.len(), count, "incomplete or extra solver output");
    assert!(rows.iter().all(|x| matches!(*x, "sat" | "unsat")), "unexpected solver token");
    rows
}

fn mutate(data: &str, old: &str, new: &str) -> String {
    assert_eq!(data.matches(old).count(), 1, "missing or ambiguous mutation target");
    data.replacen(old, new, 1)
}

fn solve(data: &str, count: usize) -> Vec<String> {
    let mut child = Command::new("timeout").args(["--kill-after=5s", "60s", "z3", "-in", "-smt2"])
        .stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::piped())
        .spawn().expect("start bounded solver");
    let write_result = child.stdin.take().expect("solver stdin").write_all(data.as_bytes());
    let output = child.wait_with_output().expect("collect solver result");
    write_result.expect("write exact solver input");
    transcript(&output.stdout, &output.stderr, output.status.success(), count)
        .into_iter().map(str::to_owned).collect()
}

fn main() {
    let args: Vec<_> = std::env::args().collect();
    assert_eq!(args.len(), 2, "one model name required");
    let (path, blob, count, marker, mutations) = spec(&args[1]);
    let bytes = fs::read(path).expect("read exact model");
    let mut git = Command::new("git").args(["hash-object", "--stdin"])
        .stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::piped())
        .spawn().expect("git hash-object");
    git.stdin.take().expect("git stdin").write_all(&bytes).expect("hash exact bytes");
    let actual = git.wait_with_output().expect("git output");
    assert!(actual.status.success() && actual.stderr.is_empty());
    assert_eq!(std::str::from_utf8(&actual.stdout).expect("git UTF-8").trim_end(), blob);
    let data = std::str::from_utf8(&bytes).expect("model UTF-8");
    let baseline = solve(data, count);
    let expected: Vec<_> = (0..count).map(|i| if i < 10 { "unsat" } else { "sat" }).collect();
    assert_eq!(baseline, expected, "baseline mismatch");
    println!("baseline {}", baseline.join(" "));
    for &(name, old, new, query) in mutations {
        assert_eq!(baseline[query - 1], "unsat");
        let result = solve(&mutate(data, old, new), count);
        assert_eq!(result[query - 1], "sat", "undetected mutation {name}");
        println!("{name} {}", result.join(" "));
    }
    println!("{marker} obligations=10 controls={} mutations={} queries={}", count - 10, mutations.len(), count * (mutations.len() + 1));
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test] fn exact_tokens() { assert_eq!(transcript(b"unsat\nsat\n", b"", true, 2), ["unsat","sat"]); }
    #[test] #[should_panic] fn rejects_unknown() { transcript(b"unknown\n", b"", true, 1); }
    #[test] #[should_panic] fn rejects_missing() { transcript(b"unsat\n", b"", true, 2); }
    #[test] #[should_panic] fn rejects_extra() { transcript(b"unsat\nsat\n", b"", true, 1); }
    #[test] #[should_panic] fn rejects_stderr() { transcript(b"sat\n", b"warning", true, 1); }
    #[test] #[should_panic] fn rejects_status() { transcript(b"sat\n", b"", false, 1); }
    #[test] #[should_panic] fn rejects_duplicate() { mutate("x x", "x", "y"); }
    #[test] #[should_panic] fn rejects_absent() { mutate("x", "z", "y"); }
    #[test] fn unique_replacement() { assert_eq!(mutate("x z", "x", "y"), "y z"); }
}
