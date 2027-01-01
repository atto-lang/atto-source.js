//! Replays abstract proof models with Z3 and checks that deliberate mistakes are caught.
//!
//! Usage, from the repository root: `replay_proof_models <model key>`.
//! Needs `git`, GNU `timeout` and `z3`. This checks the models, not any compiler or runtime.
use std::{
    env, fs,
    io::Write,
    process::{Command, ExitCode, Stdio},
};

/// A deliberate mistake. Each query (counted from 1) must change from `unsat` to `sat`.
struct Mutation {
    name: &'static str,
    old: &'static str,
    new: &'static str,
    queries: &'static [usize],
}

struct Model {
    key: &'static str,
    path: &'static str,
    /// Git blob ID of the reviewed model.
    blob: &'static str,
    /// Names printed before each result, or empty when the model prints results only.
    names: &'static [&'static str],
    unsat: usize,
    sat: usize,
    mutations: &'static [Mutation],
}

const fn mutation(
    name: &'static str,
    old: &'static str,
    new: &'static str,
    queries: &'static [usize],
) -> Mutation {
    Mutation {
        name,
        old,
        new,
        queries,
    }
}

const IDENTITY_GUARD: &str = "(and a (= l tl) (= s ts) (= g tg))";
const IDENTITY_ADVANCE: &str = "(ite ok (bvadd g one) g)";
const RECEIPT_CREDIT: &str = "(bad s) true (ite (= (owner s) 0) (err s) (credit s))";
const STARTUP_PUBLISH: &str = "(and (= (stage s) 1) (= (u s) 0) (= (r s) 0) (= t (publish s)))";
const STARTUP_ADMIT: &str = "(and (= (mode s) 0) (gate s)))";

const MODELS: &[Model] = &[
    Model {
        key: "cas-rank",
        path: "formal/CheckedAtomicCasRetryRank.smt2",
        blob: "f9e89e68e880e733286223dc9cef0bdce5be5107",
        names: &[
            "rank_positive",
            "preserves_nonnegative_budgets",
            "all_admitted_steps_decrease_rank",
            "strong_retry_requires_interference",
            "zero_budgets_deny_retry",
            "terminal_does_not_consume_budget",
            "strong_has_no_spurious_budget_after_retry",
            "retry_budget_bound_induction",
            "interference_retry_feasible",
            "weak_spurious_retry_feasible",
            "mutation_free_retry_breaks_ranking",
            "mutation_budget_underflow",
            "unbounded_interference_not_ruled_out",
        ],
        unsat: 8,
        sat: 5,
        mutations: &[],
    },
    Model {
        key: "atomic-refinement",
        path: "formal/checked_atomic_refinement.smt2",
        blob: "6bae04ccafadefbf58a038a30fbefcfb2f6cb0fe",
        names: &[
            "add_guard_equivalence",
            "sub_guard_equivalence",
            "add_thresholds_defined",
            "sub_thresholds_defined",
            "accepted_add_exact",
            "accepted_sub_exact",
            "successful_add_cas_refines",
            "successful_sub_cas_refines",
            "overflow_add_observation_sound",
            "overflow_sub_observation_sound",
            "add_omitted_negative_guard_mutation",
            "sub_omitted_negative_guard_mutation",
            "stale_add_store_mutation",
            "stale_sub_store_mutation",
            "overflow_observed_then_value_changes",
        ],
        unsat: 10,
        sat: 5,
        mutations: &[],
    },
    Model {
        key: "receipt-identity",
        path: "formal/MultiPoolReceiptIdentityProduct.smt2",
        blob: "bcb10c1c55e2162cd76803ebf2e4b8cb8a40fa6f",
        names: &[],
        unsat: 12,
        sat: 6,
        mutations: &[
            mutation(
                "ignore_ledger",
                IDENTITY_GUARD,
                "(and a (= s ts) (= g tg))",
                &[1, 2, 9],
            ),
            mutation(
                "ignore_slot",
                IDENTITY_GUARD,
                "(and a (= l tl) (= g tg))",
                &[1, 3, 9],
            ),
            mutation(
                "ignore_generation",
                IDENTITY_GUARD,
                "(and a (= l tl) (= s ts))",
                &[4, 10],
            ),
            mutation(
                "ignore_active",
                IDENTITY_GUARD,
                "(and (= l tl) (= s ts) (= g tg))",
                &[5],
            ),
            mutation("no_generation_advance", IDENTITY_ADVANCE, "g", &[7, 10]),
            mutation(
                "update_on_denial",
                IDENTITY_ADVANCE,
                "(bvadd g one)",
                &[8, 9],
            ),
            mutation(
                "reserve_exhausted",
                "(and (not a) (distinct g maxgen))",
                "(not a)",
                &[11],
            ),
            mutation("retain_active", "(and a (not ok))", "a", &[12]),
        ],
    },
    Model {
        key: "receipt-accounting",
        path: "formal/PhysicalReceiptAccountingInduction.smt2",
        blob: "01344bb3338c21d6270051920912a97db76a0e2d",
        names: &[],
        unsat: 8,
        sat: 5,
        mutations: &[
            mutation(
                "complete_without_finishing",
                "(owner s) true failure (delivered s)",
                "(owner s) false failure (delivered s)",
                &[2],
            ),
            mutation(
                "drop_callback_credit",
                RECEIPT_CREDIT,
                "(bad s) true (ite (= (owner s) 0) 0 (credit s))",
                &[3],
            ),
            mutation(
                "duplicate_snapshot_credit",
                RECEIPT_CREDIT,
                "(bad s) true (+ (credit s) (err s))",
                &[3],
            ),
            mutation(
                "retire_leaves_active",
                "(mk true (published s) (ite (= (owner s) 0) 2 (owner s))",
                "(mk true (published s) (owner s)",
                &[4],
            ),
            mutation(
                "publish_loses_snapshot_credit",
                "(ite (= (owner s) 2) (err s) (credit s))))",
                "(credit s)))",
                &[5],
            ),
            mutation(
                "publish_before_completion",
                "(and (retired s) (not (published s)) (=> (= (owner s) 2) (finished s))))",
                "(and (retired s) (not (published s))))",
                &[5],
            ),
            mutation(
                "callback_before_completion",
                "(and (finished s) (not (delivered s))))",
                "(not (delivered s)))",
                &[3],
            ),
        ],
    },
    Model {
        key: "carrier-startup",
        path: "formal/CarrierStartupRollbackInduction.smt2",
        blob: "b4df6c743ec40af2c4eb038db8aef5c854adec4f",
        names: &[],
        unsat: 8,
        sat: 8,
        mutations: &[
            mutation(
                "reserve_without_physical",
                "(debt s) (+ (physical s) 1)))",
                "(debt s) (physical s)))",
                &[2],
            ),
            mutation(
                "launch_keeps_reservation",
                "(u s) 0 (+ (l s) 1)",
                "(u s) 1 (+ (l s) 1)",
                &[2],
            ),
            mutation(
                "exit_keeps_latch",
                "(- (debt s) 1) (- (physical s) 1)",
                "(debt s) (- (physical s) 1)",
                &[2],
            ),
            mutation(
                "rollback_keeps_physical",
                "(- (physical s) (r s))))",
                "(physical s)))",
                &[2, 7],
            ),
            mutation(
                "rollback_keeps_latch",
                "(- (debt s) (+ (u s) (r s)))",
                "(debt s)",
                &[2, 7],
            ),
            mutation(
                "publish_before_ready",
                STARTUP_PUBLISH,
                "(and (= (stage s) 1) (= t (publish s)))",
                &[2],
            ),
            mutation("admit_after_stop", STARTUP_ADMIT, "(gate s))", &[4]),
            mutation("admit_before_ready", STARTUP_ADMIT, "(= (mode s) 0))", &[3]),
            mutation(
                "publish_with_unattempted",
                STARTUP_PUBLISH,
                "(and (= (stage s) 1) (= (r s) 0) (= t (publish s)))",
                &[2],
            ),
            mutation(
                "publish_with_reserved",
                STARTUP_PUBLISH,
                "(and (= (stage s) 1) (= (u s) 0) (= t (publish s)))",
                &[2],
            ),
        ],
    },
    Model {
        key: "deadline-reservation",
        path: "formal/DeadlineLosingReservationInduction.smt2",
        blob: "3bf17b8ba18aff09ca518368d52bd490688a2fbb",
        names: &[],
        unsat: 6,
        sat: 4,
        mutations: &[
            mutation(
                "ignore_timer_debt",
                "(and terminal (not retired) (= debt 0)",
                "(and terminal (not retired) (= other 0)",
                &[2, 4],
            ),
            mutation(
                "allow_stale_reserve",
                "(and (not terminal) (= timer 0)",
                "(and (= timer 0)",
                &[2, 5],
            ),
            mutation(
                "allow_double_settlement",
                "(and terminal (= timer 1)",
                "(and terminal (or (= timer 1) (= timer 2))",
                &[2, 6],
            ),
        ],
    },
    Model {
        key: "pool-conservation",
        path: "formal/MultiPoolConservation.smt2",
        blob: "2eec03f636f7a82736cc265b12da7601c0a1c9ff",
        names: &[],
        unsat: 10,
        sat: 4,
        mutations: &[
            mutation(
                "omit_second_capacity",
                "(<= y (- (select cap j) (select used j)))",
                "true",
                &[7],
            ),
            mutation(
                "omit_second_release",
                "(<= y (select used j))",
                "true",
                &[8],
            ),
            mutation("allow_alias", "(distinct i j)", "true", &[9]),
            mutation(
                "drop_second_update",
                "(store (store used i (+ (select used i) delta1)) j (+ (select used j) delta2))",
                "(store used i (+ (select used i) delta1))",
                &[5],
            ),
            mutation(
                "ignore_denial",
                "delta2)) used))",
                "delta2)) (store used i (+ (select used i) 1))))",
                &[3],
            ),
        ],
    },
    Model {
        key: "child-ownership",
        path: "formal/TransactionalChildOwnership.smt2",
        blob: "07bc3cfefe2e448ddb37e207273ff8e3ccb3fb69",
        names: &[],
        unsat: 12,
        sat: 5,
        mutations: &[
            mutation(
                "missing_rollback",
                "(ite committed stagedLife false)",
                "stagedLife",
                &[2, 8],
            ),
            mutation(
                "detach_before_commit",
                "(and adopt (not committed))",
                "false",
                &[2, 8, 9],
            ),
            mutation(
                "notify_before_commit",
                "(define-fun notice () Bool (and adopt committed observer (= oldOther 0)))",
                "(define-fun notice () Bool (and adopt observer (= oldOther 0)))",
                &[2, 6],
            ),
            mutation(
                "publish_before_reason",
                "(and reasonReady (distinct failure 1))",
                "(distinct failure 1)",
                &[5, 11],
            ),
        ],
    },
];

impl Model {
    fn proved(&self, index: usize) -> bool {
        index < self.unsat
    }
}

/// Parses a transcript into one entry per query: true for `unsat`.
fn parse(model: &Model, ok: bool, stdout: &[u8], stderr: &[u8]) -> Result<Vec<bool>, String> {
    if !ok {
        return Err("solver failed or timed out".into());
    }
    if !stderr.is_empty() {
        return Err(format!(
            "solver stderr: {}",
            String::from_utf8_lossy(stderr)
        ));
    }
    let text = std::str::from_utf8(stdout).map_err(|_| "transcript is not UTF-8")?;
    let mut lines = text.lines();
    let mut results = Vec::new();
    for index in 0..model.unsat + model.sat {
        if let Some(name) = model.names.get(index) {
            if lines.next() != Some(name) {
                return Err(format!("expected query name {name}"));
            }
        }
        results.push(match lines.next() {
            Some("unsat") => true,
            Some("sat") => false,
            other => return Err(format!("query {}: unexpected result {other:?}", index + 1)),
        });
    }
    match lines.next() {
        None => Ok(results),
        Some(extra) => Err(format!("unexpected extra output {extra:?}")),
    }
}

fn mutate(source: &str, mutation: &Mutation) -> Result<String, String> {
    let Mutation { name, old, new, .. } = mutation;
    if old.is_empty() || old == new || source.matches(old).count() != 1 {
        return Err(format!("{name}: must change exactly one place"));
    }
    Ok(source.replacen(old, new, 1))
}

fn solve(model: &Model, source: &str) -> Result<Vec<bool>, String> {
    let mut child = Command::new("timeout")
        .args(["--kill-after=5s", "90s", "z3", "-in", "-smt2"])
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|error| format!("solver start: {error}"))?;
    let mut stdin = child.stdin.take().ok_or("missing solver stdin")?;
    let written = stdin.write_all(source.as_bytes());
    drop(stdin);
    let output = child
        .wait_with_output()
        .map_err(|error| format!("solver wait: {error}"))?;
    let results = parse(
        model,
        output.status.success(),
        &output.stdout,
        &output.stderr,
    )?;
    written.map_err(|error| format!("solver input: {error}"))?;
    Ok(results)
}

fn check_blob(model: &Model) -> Result<(), String> {
    let output = Command::new("git")
        .args(["hash-object", "--no-filters", model.path])
        .output()
        .map_err(|error| format!("git: {error}"))?;
    let actual = String::from_utf8_lossy(&output.stdout);
    if !output.status.success() || actual.trim_end() != model.blob {
        return Err(format!(
            "{}: expected blob {}, got {actual:?}",
            model.path, model.blob
        ));
    }
    Ok(())
}

fn replay(model: &Model) -> Result<(), String> {
    check_blob(model)?;
    let source = fs::read_to_string(model.path).map_err(|error| error.to_string())?;
    let baseline = solve(model, &source)?;
    for (index, proved) in baseline.iter().enumerate() {
        if *proved != model.proved(index) {
            return Err(format!("baseline query {} changed", index + 1));
        }
    }
    for mutation in model.mutations {
        let results = solve(model, &mutate(&source, mutation)?)?;
        for query in mutation.queries {
            if results[query - 1] {
                return Err(format!("{}: query {query} did not catch it", mutation.name));
            }
        }
        println!("MUTANT_DETECTED {} {:?}", mutation.name, mutation.queries);
    }
    println!(
        "PROOF_REPLAY_PASS {} UNSAT={} SAT={} MUTANTS={} ABSTRACT_ONLY",
        model.key,
        model.unsat,
        model.sat,
        model.mutations.len()
    );
    Ok(())
}

fn main() -> ExitCode {
    let args: Vec<String> = env::args().skip(1).collect();
    let model = match args.as_slice() {
        [key] => MODELS.iter().find(|model| model.key == key),
        _ => None,
    };
    let Some(model) = model else {
        let keys: Vec<_> = MODELS.iter().map(|model| model.key).collect();
        eprintln!("usage: replay_proof_models {}", keys.join("|"));
        return ExitCode::from(2);
    };
    match replay(model) {
        Ok(()) => ExitCode::SUCCESS,
        Err(problem) => {
            eprintln!("PROOF_REPLAY_FAIL {}: {problem}", model.key);
            ExitCode::FAILURE
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn transcript(model: &Model) -> Vec<String> {
        let mut lines = Vec::new();
        for index in 0..model.unsat + model.sat {
            lines.extend(model.names.get(index).map(|name| name.to_string()));
            lines.push(if model.proved(index) { "unsat" } else { "sat" }.to_string());
        }
        lines
    }

    #[test]
    fn exact_transcripts_are_accepted() {
        for model in MODELS {
            let text = transcript(model).join("\n") + "\n";
            let results = parse(model, true, text.as_bytes(), b"").unwrap();
            assert_eq!(
                results.iter().filter(|proved| **proved).count(),
                model.unsat
            );
        }
    }

    #[test]
    fn broken_transcripts_are_rejected() {
        for model in MODELS {
            let good = transcript(model);
            let text = good.join("\n") + "\n";
            assert!(parse(model, false, text.as_bytes(), b"").is_err());
            assert!(parse(model, true, text.as_bytes(), b"warning").is_err());
            assert!(parse(model, true, b"\xff", b"").is_err());
            assert!(parse(model, true, b"", b"").is_err());
            assert!(parse(model, true, format!("{text}sat\n").as_bytes(), b"").is_err());
            assert!(parse(
                model,
                true,
                good[..good.len() - 1].join("\n").as_bytes(),
                b""
            )
            .is_err());
            let mut unknown = good.clone();
            *unknown.last_mut().unwrap() = "unknown".into();
            assert!(parse(model, true, unknown.join("\n").as_bytes(), b"").is_err());
            if !model.names.is_empty() {
                let mut reordered = good.clone();
                reordered.swap(0, 2);
                assert!(parse(model, true, reordered.join("\n").as_bytes(), b"").is_err());
            }
        }
    }

    #[test]
    fn mutations_change_exactly_one_place() {
        let change = |source: &str, old: &'static str, new: &'static str| {
            mutate(source, &mutation("test", old, new, &[1]))
        };
        assert_eq!(change("a x", "x", "y"), Ok("a y".into()));
        for (source, old, new) in [
            ("x x", "x", "y"),
            ("x", "z", "y"),
            ("x", "x", "x"),
            ("x", "", "y"),
        ] {
            assert!(change(source, old, new).is_err());
        }
    }

    #[test]
    fn tables_are_consistent() {
        assert_eq!(MODELS.len(), 8);
        assert_eq!(
            MODELS
                .iter()
                .map(|model| model.mutations.len())
                .sum::<usize>(),
            37
        );
        for model in MODELS {
            assert!(model.names.is_empty() || model.names.len() == model.unsat + model.sat);
            for mutation in model.mutations {
                assert!(!mutation.queries.is_empty());
                assert!(mutation
                    .queries
                    .iter()
                    .all(|query| *query >= 1 && *query <= model.unsat));
            }
        }
    }
}
