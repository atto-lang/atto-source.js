//! Host-only abstract checked initializer mutation replay.
use std::{env, fs, io::Write, path::Path, process::{Command, ExitCode, Stdio}};

const MUTANTS: &[(&str, &str, &str, usize)] = &[
    ("skip-trap", "(ite active (ite ssa-ok (- 1) k) first)", "(ite active (- 1) first)", 3),
    ("commit-overflow", "(ite ssa-ok (store b k w) b)", "(ite active (store b k w) b)", 8),
    ("wrong-destination", "(ite ssa-ok (store b k w) b)", "(ite ssa-ok (store b l w) b)", 4),
    ("replace-prior-trap", "(ite active (ite ssa-ok (- 1) k) first)", "(ite active (ite ssa-ok (- 1) k) k)", 7),
    ("wrong-right-operand", "(define-fun y () Int (raw sub (select b l) (select b r)))",
        "(define-fun y () Int (raw sub (select b l) (select b l)))", 4),
    ("no-wrap-correction", "(define-fun w () Int (wrap y))", "(define-fun w () Int y)", 1),
];

fn transcript(ok: bool, out: &[u8], err: &[u8]) -> Result<Vec<&'static str>, String> {
    if !ok || !err.is_empty() { return Err("solver failure or stderr".into()); }
    let text = std::str::from_utf8(out).map_err(|_| "invalid UTF-8")?;
    let rows: Vec<_> = text.lines().map(|row| match row {
        "sat" => Ok("sat"), "unsat" => Ok("unsat"),
        _ => Err("unexpected solver output".to_owned()),
    }).collect::<Result<_, _>>()?;
    if rows.len() != 16 { return Err("unexpected transcript length".into()); }
    Ok(rows)
}

fn mutation(source: &str, old: &str, new: &str) -> Result<String, String> {
    if old.is_empty() || old == new || source.matches(old).count() != 1 {
        return Err("ambiguous or ineffective mutation".into());
    }
    Ok(source.replacen(old, new, 1))
}

// Use a fresh bounded input file rather than piping input and output concurrently.
// The caller provides a fresh temporary directory; create_new prevents clobbering.
fn solve(model: &str, file: &Path) -> Result<Vec<&'static str>, String> {
    let mut f = fs::OpenOptions::new().write(true).create_new(true).open(file)
        .map_err(|e| format!("create solver input: {e}"))?;
    f.write_all(model.as_bytes()).map_err(|e| e.to_string())?;
    drop(f);
    let result = Command::new("timeout").args(["60s", "z3", "-smt2"]).arg(file)
        .stdin(Stdio::null()).output();
    fs::remove_file(file).map_err(|e| format!("remove solver input: {e}"))?;
    let out = result.map_err(|e| e.to_string())?;
    transcript(out.status.success(), &out.stdout, &out.stderr)
}

fn run() -> Result<(), String> {
    let args: Vec<_> = env::args_os().collect();
    if args.len() != 2 { return Err("usage: checked-scalar-replay FRESH_TEMP_DIR".into()); }
    let dir = Path::new(&args[1]);
    let file = dir.join("checked-scalar-input.smt2");
    let source = fs::read_to_string("formal/CheckedScalarInitializerSequence.smt2")
        .map_err(|e| e.to_string())?;
    let baseline = solve(&source, &file)?;
    let expected: Vec<_> = (0..16).map(|i| if i < 8 { "unsat" } else { "sat" }).collect();
    if baseline != expected { return Err("baseline mismatch".into()); }
    for &(name, old, new, query) in MUTANTS {
        let index = query.checked_sub(1).ok_or("invalid query")?;
        if baseline.get(index) != Some(&"unsat") { return Err("invalid query".into()); }
        let changed = mutation(&source, old, new)?;
        let result = solve(&changed, &file)?;
        if result.get(index) != Some(&"sat") { return Err(format!("undetected mutant: {name}")); }
        println!("CHECKED_SCALAR_MUTANT_DETECTED {name} {query}");
    }
    println!("CHECKED_SCALAR_SEQUENCE_MUTATION_PASS 8 UNSAT 8 SAT 6 MUTANTS");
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
    fn rejects_invalid_transcripts_and_mutations() {
        let good = "unsat\n".repeat(16);
        assert!(transcript(true, good.as_bytes(), b"").is_ok());
        assert!(transcript(false, good.as_bytes(), b"").is_err());
        assert!(transcript(true, good.as_bytes(), b"warning").is_err());
        assert!(transcript(true, b"\xff", b"").is_err());
        assert!(transcript(true, b"unknown\n", b"").is_err());
        assert!(transcript(true, b"", b"").is_err());
        assert!(transcript(true, format!("{good}sat\n").as_bytes(), b"").is_err());
        assert!(mutation("x x", "x", "y").is_err());
        assert!(mutation("x", "z", "y").is_err());
        assert!(mutation("x", "x", "x").is_err());
        assert!(mutation("x", "", "y").is_err());
        assert_eq!(mutation("x", "x", "y").unwrap(), "y");
    }
}
