//! Abstract receipt identity replay, not runtime refinement.
use std::{env, fs, io::Write, path::Path, process::{Command, ExitCode, Stdio}};
const GUARD: &str = "(and a (= l tl) (= s ts) (= g tg))";
const MUTANTS: &[(&str, &str, &str, &[usize])] = &[
    ("ignore_ledger", GUARD, "(and a (= s ts) (= g tg))", &[1, 2, 9]),
    ("ignore_slot", GUARD, "(and a (= l tl) (= g tg))", &[1, 3, 9]),
    ("ignore_generation", GUARD, "(and a (= l tl) (= s ts))", &[4, 10]),
    ("ignore_active", GUARD, "(and (= l tl) (= s ts) (= g tg))", &[5]),
    ("no_generation_advance", "(ite ok (bvadd g one) g)", "g", &[7, 10]),
    ("update_on_denial", "(ite ok (bvadd g one) g)", "(bvadd g one)", &[8, 9]),
    ("reserve_exhausted", "(and (not a) (distinct g maxgen))", "(not a)", &[11]),
    ("retain_active", "(and a (not ok))", "a", &[12]),
];
fn transcript(ok: bool, out: &[u8], err: &[u8]) -> Result<Vec<bool>, String> {
    if !ok || !err.is_empty() { return Err("solver failure or stderr".into()); }
    let rows = std::str::from_utf8(out).map_err(|_| "invalid UTF-8")?
        .lines().map(|row| match row {
            "sat" => Ok(true), "unsat" => Ok(false),
            _ => Err("unexpected solver result".to_owned()),
        }).collect::<Result<Vec<_>, _>>()?;
    if rows.len() != 18 { return Err("unexpected transcript length".into()); }
    Ok(rows)
}
fn mutate(source: &str, old: &str, new: &str) -> Result<String, String> {
    if old.is_empty() || old == new || source.matches(old).count() != 1 {
        return Err("ambiguous or ineffective mutation".into());
    }
    Ok(source.replacen(old, new, 1))
}
fn solve(source: &str, input: &Path) -> Result<Vec<bool>, String> {
    let mut f = fs::OpenOptions::new().write(true).create_new(true).open(input)
        .map_err(|e| e.to_string())?;
    f.write_all(source.as_bytes()).map_err(|e| e.to_string())?;
    drop(f);
    let output = Command::new("timeout").args(["60s", "z3", "-smt2"]).arg(input)
        .stdin(Stdio::null()).output();
    fs::remove_file(input).map_err(|e| e.to_string())?;
    let output = output.map_err(|e| e.to_string())?;
    transcript(output.status.success(), &output.stdout, &output.stderr)
}
fn run() -> Result<(), String> {
    let args: Vec<_> = env::args_os().collect();
    if args.len() != 2 { return Err("usage: receipt-replay FRESH_TEMP_DIR".into()); }
    let input = Path::new(&args[1]).join("receipt-identity-input.smt2");
    let source = fs::read_to_string("formal/MultiPoolReceiptIdentityProduct.smt2")
        .map_err(|e| e.to_string())?;
    let baseline = solve(&source, &input)?;
    let expected: Vec<_> = (0..18).map(|i| i >= 12).collect();
    if baseline != expected { return Err("baseline mismatch".into()); }
    for &(name, old, new, obligations) in MUTANTS {
        let result = solve(&mutate(&source, old, new)?, &input)?;
        for &query in obligations {
            let i = query.checked_sub(1).ok_or("invalid query")?;
            if baseline.get(i) != Some(&false) || result.get(i) != Some(&true) {
                return Err(format!("mutation not detected: {name} obligation {query}"));
            }
        }
        let indices = obligations.iter().map(usize::to_string).collect::<Vec<_>>().join(",");
        println!("RECEIPT_IDENTITY_MUTANT {name} {indices}");
    }
    println!("RECEIPT_IDENTITY_PRODUCT_PASS 12 UNSAT 6 SAT 8 MUTANTS ABSTRACT_ONLY");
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
    fn transcript_and_mutation_controls() {
        let good = "unsat\n".repeat(18);
        assert_eq!(transcript(true, good.as_bytes(), b"").unwrap(), vec![false;18]);
        assert!(transcript(false, good.as_bytes(), b"").is_err());
        assert!(transcript(true, good.as_bytes(), b"warning").is_err());
        assert!(transcript(true, b"\xff", b"").is_err());
        assert!(transcript(true, b"unknown\n", b"").is_err());
        assert!(transcript(true, b"", b"").is_err());
        assert!(transcript(true, format!("{good}sat\n").as_bytes(), b"").is_err());
        assert!(mutate("x x", "x", "y").is_err());
        assert!(mutate("x", "z", "y").is_err());
        assert!(mutate("x", "x", "x").is_err());
        assert!(mutate("x", "", "y").is_err());
        assert_eq!(mutate("x", "x", "y").unwrap(), "y");
    }
}
