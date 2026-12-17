//! Exact solver-transcript gate for two host-only checked atomic models.
//! Requires GNU timeout and Z3. No compiler or hardware progress claim.
use std::{env, process::{Command, ExitCode}};

const RANK: &[&str] = &[
    "rank_positive", "preserves_nonnegative_budgets",
    "all_admitted_steps_decrease_rank", "strong_retry_requires_interference",
    "zero_budgets_deny_retry", "terminal_does_not_consume_budget",
    "strong_has_no_spurious_budget_after_retry", "retry_budget_bound_induction",
    "interference_retry_feasible", "weak_spurious_retry_feasible",
    "mutation_free_retry_breaks_ranking", "mutation_budget_underflow",
    "unbounded_interference_not_ruled_out",
];
const REFINEMENT: &[&str] = &[
    "add_guard_equivalence", "sub_guard_equivalence", "add_thresholds_defined",
    "sub_thresholds_defined", "accepted_add_exact", "accepted_sub_exact",
    "successful_add_cas_refines", "successful_sub_cas_refines",
    "overflow_add_observation_sound", "overflow_sub_observation_sound",
    "add_omitted_negative_guard_mutation", "sub_omitted_negative_guard_mutation",
    "stale_add_store_mutation", "stale_sub_store_mutation",
    "overflow_observed_then_value_changes",
];

fn expected(names: &[&str], unsat: usize) -> Vec<String> {
    names.iter().enumerate().flat_map(|(i, name)|
        [name.to_string(), if i < unsat { "unsat" } else { "sat" }.to_owned()]
    ).collect()
}

fn verify(ok: bool, stdout: &[u8], stderr: &[u8], want: &[String]) -> Result<(), String> {
    if !ok { return Err("solver failed or timed out".into()); }
    if !stderr.is_empty() { return Err("unexpected solver stderr".into()); }
    let actual = std::str::from_utf8(stdout).map_err(|_| "invalid UTF-8 transcript")?;
    if !actual.lines().eq(want.iter().map(String::as_str)) {
        return Err("unexpected solver transcript".into());
    }
    Ok(())
}

fn run() -> Result<(), String> {
    let args: Vec<_> = env::args().collect();
    let (names, unsat, path, seconds, marker) = match args.get(1).map(String::as_str) {
        Some("rank") if args.len() == 2 => (RANK, 8, "formal/CheckedAtomicCasRetryRank.smt2",
            "60s", "CHECKED_ATOMIC_CAS_RANK_PASS 8 UNSAT 5 SAT CONDITIONAL_ONLY"),
        Some("refinement") if args.len() == 2 => (REFINEMENT, 10, "formal/checked_atomic_refinement.smt2",
            "90s", "CHECKED_ATOMIC_REFINEMENT_PASS 10 UNSAT 5 SAT"),
        _ => return Err("usage: replay_checked_atomic_transcripts rank|refinement (from repo root)".into()),
    };
    let output = Command::new("timeout").args([seconds, "z3", "-smt2", path])
        .output().map_err(|e| format!("solver launch: {e}"))?;
    verify(output.status.success(), &output.stdout, &output.stderr, &expected(names, unsat))?;
    print!("{}", std::str::from_utf8(&output.stdout).map_err(|_| "invalid UTF-8")?);
    println!("{marker}");
    Ok(())
}

fn main() -> ExitCode {
    match run() {
        Ok(()) => ExitCode::SUCCESS,
        Err(e) => { eprintln!("{e}"); ExitCode::FAILURE }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn exact_transcripts_and_negative_controls() {
        for (names, n) in [(RANK, 8), (REFINEMENT, 10)] {
            let want = expected(names, n);
            let good = want.join("\n") + "\n";
            assert!(verify(true, good.as_bytes(), b"", &want).is_ok());
            assert!(verify(false, good.as_bytes(), b"", &want).is_err());
            assert!(verify(true, good.as_bytes(), b"warning", &want).is_err());
            assert!(verify(true, b"\xff", b"", &want).is_err());
            assert!(verify(true, b"", b"", &want).is_err());
            assert!(verify(true, format!("{good}sat\n").as_bytes(), b"", &want).is_err());
            let mut wrong = want.clone();
            wrong[1] = "sat".into();
            assert!(verify(true, wrong.join("\n").as_bytes(), b"", &want).is_err());
            wrong[1] = "unknown".into();
            assert!(verify(true, wrong.join("\n").as_bytes(), b"", &want).is_err());
            let mut reordered = want.clone();
            reordered.swap(0, 2);
            assert!(verify(true, reordered.join("\n").as_bytes(), b"", &want).is_err());
            assert!(verify(true, want[..want.len()-1].join("\n").as_bytes(), b"", &want).is_err());
        }
    }
}
