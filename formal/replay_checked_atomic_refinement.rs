//! Strict named transcript replay of the shared abstract SC model.
use std::process::{Command, Output};
const MODEL: &str = "formal/checked_atomic_refinement.smt2";
const MODEL_SHA: &str = "6bae04ccafadefbf58a038a30fbefcfb2f6cb0fe";
const UNSAT: &[&str] = &[
    "add_guard_equivalence", "sub_guard_equivalence", "add_thresholds_defined",
    "sub_thresholds_defined", "accepted_add_exact", "accepted_sub_exact",
    "successful_add_cas_refines", "successful_sub_cas_refines",
    "overflow_add_observation_sound", "overflow_sub_observation_sound",
];
const SAT: &[&str] = &[
    "add_omitted_negative_guard_mutation", "sub_omitted_negative_guard_mutation",
    "stale_add_store_mutation", "stale_sub_store_mutation",
    "overflow_observed_then_value_changes",
];
fn expected() -> Vec<&'static str> {
    UNSAT.iter().flat_map(|&name| [name, "unsat"])
        .chain(SAT.iter().flat_map(|&name| [name, "sat"])).collect()
}
fn validate(stdout: &[u8], stderr: &[u8], success: bool) -> Result<(), &'static str> {
    if !success { return Err("solver exited unsuccessfully"); }
    if !stderr.is_empty() { return Err("solver emitted diagnostics"); }
    let output = std::str::from_utf8(stdout).map_err(|_| "non-UTF-8 transcript")?;
    if !output.lines().eq(expected()) { return Err("unexpected named solver transcript"); }
    Ok(())
}
fn checked(command: &mut Command) -> Output {
    let output = command.output().expect("start external verifier");
    assert!(output.status.success() && output.stderr.is_empty(), "external verifier failed");
    output
}
fn main() {
    let hash = checked(Command::new("git").args(["hash-object", MODEL]));
    assert_eq!(std::str::from_utf8(&hash.stdout).expect("hash UTF-8").trim_end(), MODEL_SHA);
    let version = checked(Command::new("timeout").args(["10s", "z3", "--version"]));
    print!("{}", std::str::from_utf8(&version.stdout).expect("version UTF-8"));
    let output = Command::new("timeout").args(["--kill-after=5s", "90s", "z3", "-smt2", MODEL])
        .output().expect("start solver");
    validate(&output.stdout, &output.stderr, output.status.success()).expect("proof transcript rejected");
    print!("{}", std::str::from_utf8(&output.stdout).expect("transcript UTF-8"));
    println!("CHECKED_ATOMIC_REFINEMENT_PASS 10 UNSAT 5 SAT");
}
#[cfg(test)]
mod tests {
    use super::*;
    fn good() -> String { expected().join("\n") + "\n" }
    #[test] fn exact() { assert_eq!(validate(good().as_bytes(), b"", true), Ok(())); }
    #[test] fn census() { assert_eq!(UNSAT.len(), 10); assert_eq!(SAT.len(), 5); assert_eq!(expected().len(), 30); }
    #[test] fn status() { assert!(validate(good().as_bytes(), b"", false).is_err()); }
    #[test] fn diagnostics() { assert!(validate(good().as_bytes(), b"warning", true).is_err()); }
    #[test] fn unknown() { assert!(validate(good().replacen("unsat", "unknown", 1).as_bytes(), b"", true).is_err()); }
    #[test] fn reversed_result() { assert!(validate(good().replacen("unsat", "sat", 1).as_bytes(), b"", true).is_err()); }
    #[test] fn missing() { assert!(validate(good().trim_end_matches("sat\n").as_bytes(), b"", true).is_err()); }
    #[test] fn extra() { assert!(validate((good() + "sat\n").as_bytes(), b"", true).is_err()); }
    #[test] fn wrong_label() { assert!(validate(good().replacen(UNSAT[0], UNSAT[1], 1).as_bytes(), b"", true).is_err()); }
    #[test] fn invalid_utf8() { assert!(validate(&[255], b"", true).is_err()); }
}
