//! Exact abstract physical receipt accounting replay; not runtime refinement.
use std::{env, fs, io::Write, path::Path, process::{Command, ExitCode, Stdio}};
const MUTANTS: &[(&str,&str,&str,usize)] = &[
    ("complete_without_finishing", "(owner s) true failure (delivered s)", "(owner s) false failure (delivered s)", 2),
    ("drop_callback_credit", "(bad s) true (ite (= (owner s) 0) (err s) (credit s))", "(bad s) true (ite (= (owner s) 0) 0 (credit s))", 3),
    ("duplicate_snapshot_credit", "(bad s) true (ite (= (owner s) 0) (err s) (credit s))", "(bad s) true (+ (credit s) (err s))", 3),
    ("retire_leaves_active", "(mk true (published s) (ite (= (owner s) 0) 2 (owner s))", "(mk true (published s) (owner s)", 4),
    ("publish_loses_snapshot_credit", "(ite (= (owner s) 2) (err s) (credit s))))", "(credit s)))", 5),
    ("publish_before_completion", "(and (retired s) (not (published s)) (=> (= (owner s) 2) (finished s))))", "(and (retired s) (not (published s))))", 5),
    ("callback_before_completion", "(and (finished s) (not (delivered s))))", "(not (delivered s)))", 3),
];
fn transcript(ok:bool,out:&[u8],err:&[u8])->Result<Vec<bool>,String>{
    if !ok||!err.is_empty(){return Err("solver failure or stderr".into());}
    let rows=std::str::from_utf8(out).map_err(|_|"invalid UTF-8")?.lines()
        .map(|r|match r{"sat"=>Ok(true),"unsat"=>Ok(false),_=>Err("unexpected transcript".to_owned())})
        .collect::<Result<Vec<_>,_>>()?;
    if rows.len()!=13{return Err("wrong transcript length".into());}
    Ok(rows)
}
fn mutate(source:&str,old:&str,new:&str)->Result<String,String>{
    if old.is_empty()||old==new||source.matches(old).count()!=1{return Err("ambiguous mutation".into());}
    Ok(source.replacen(old,new,1))
}
fn solve(source:&str,input:&Path)->Result<Vec<bool>,String>{
    let mut f=fs::OpenOptions::new().write(true).create_new(true).open(input).map_err(|e|e.to_string())?;
    f.write_all(source.as_bytes()).map_err(|e|e.to_string())?;drop(f);
    let output=Command::new("timeout").args(["30s","z3","-smt2"]).arg(input).stdin(Stdio::null()).output();
    fs::remove_file(input).map_err(|e|e.to_string())?;
    let o=output.map_err(|e|e.to_string())?;
    transcript(o.status.success(),&o.stdout,&o.stderr)
}
fn run()->Result<(),String>{
    let args:Vec<_>=env::args_os().collect();
    if args.len()!=2{return Err("usage: physical-receipt-replay FRESH_TEMP_DIR".into());}
    let input=Path::new(&args[1]).join("physical-receipt.smt2");
    let model="formal/PhysicalReceiptAccountingInduction.smt2";
    let digest=Command::new("git").args(["hash-object",model]).output().map_err(|e|e.to_string())?;
    if !digest.status.success()||!digest.stderr.is_empty()||digest.stdout!=b"01344bb3338c21d6270051920912a97db76a0e2d\n" {
        return Err("unexpected model blob".into());
    }
    let src=fs::read_to_string(model).map_err(|e|e.to_string())?;
    let baseline=solve(&src,&input)?;
    if baseline!=(0..13).map(|i|i>=8).collect::<Vec<_>>(){return Err("baseline mismatch".into());}
    for &(name,old,new,q) in MUTANTS{
        let i=q.checked_sub(1).ok_or("invalid query")?;
        if baseline.get(i)!=Some(&false)||solve(&mutate(&src,old,new)?,&input)?.get(i)!=Some(&true){
            return Err(format!("mutation not detected: {name}"));
        }
        println!("MUTANT_DETECTED {name} obligation {q}");
    }
    println!("PASS 7 actual weakened definitions; abstract only");
    Ok(())
}
fn main()->ExitCode{match run(){Ok(())=>ExitCode::SUCCESS,Err(e)=>{eprintln!("{e}");ExitCode::FAILURE}}}
#[cfg(test)]
mod tests{
    use super::*;
    #[test] fn controls(){
        let good="unsat\n".repeat(13);
        assert!(transcript(true,good.as_bytes(),b"").is_ok());
        assert!(transcript(false,good.as_bytes(),b"").is_err());
        assert!(transcript(true,good.as_bytes(),b"warning").is_err());
        assert!(transcript(true,b"unknown\n",b"").is_err());
        assert!(transcript(true,b"\xff",b"").is_err());
        assert!(transcript(true,b"",b"").is_err());
        assert!(mutate("x x","x","y").is_err());
        assert!(mutate("x","z","y").is_err());
        assert!(mutate("x","x","x").is_err());
    }
}
