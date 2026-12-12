//! Exact abstract STOP ranking mutation replay.
use std::{env, fs, io::Write, path::Path, process::{Command, ExitCode, Stdio}};
const MUTANTS: &[(&str,&str,&str,usize)] = &[
    ("claim_without_precheck", "(and (> (q s) 0) (> (p s) 0) (= t (claim s)))", "(and (> (q s) 0) (= t (claim s)))", 1),
    ("remove_empty_queue", "(and (> (q s) 0) (= t (remove-other s)))", "(= t (remove-other s))", 1),
    ("settle_without_receipt", "(and (> (d s) 0) (= t (settle-own s)))", "(= t (settle-own s))", 1),
    ("exit_busy_worker", "(and (> (w s) (+ (r s) (p s))) (= t (exit s)))", "(and (> (w s) 0) (= t (exit s)))", 1),
    ("return_with_debt", "(and (not (returned s)) (= (q s) 0) (= (d s) 0) (= t (return-own s)))", "(and (not (returned s)) (= (q s) 0) (= t (return-own s)))", 1),
    ("return_with_queue", "(and (not (returned s)) (= (q s) 0) (= (d s) 0) (= t (return-own s)))", "(and (not (returned s)) (= (d s) 0) (= t (return-own s)))", 1),
    ("underweight_queue_rank", "(* 2 (q s))", "(q s)", 3),
    ("disabled_progress_choice", "(ite (> (q s) 0) (remove-own s)", "(ite (> (q s) 0) (settle-own s)", 8),
    ("double_settle_at_zero", "(and (> (d s) 0) (= t (settle-own s)))", "(and (>= (d s) 0) (= t (settle-own s)))", 1),
    ("exit_with_precheck", "(and (> (w s) (+ (r s) (p s))) (= t (exit s)))", "(and (> (w s) (r s)) (= t (exit s)))", 1),
    ("rank_ignores_return", "(p s) (ite (returned s) 0 1)))", "(p s)))", 3),
    ("physical_ignores_peer", "(define-fun physical ((s S)) Bool (= (+ (q s) (r s) (d s) (o s) (w s) (p s)) 0))", "(define-fun physical ((s S)) Bool (= (+ (q s) (r s) (d s) (w s) (p s)) 0))", 4),
    ("choose_exit_before_abandon", "(ite (> (p s) 0) (abandon s)", "(ite (> (p s) 0) (exit s)", 8),
];
fn transcript(ok:bool,out:&[u8],err:&[u8])->Result<Vec<bool>,String>{
    if !ok||!err.is_empty(){return Err("solver failure or stderr".into());}
    let rows=std::str::from_utf8(out).map_err(|_|"invalid UTF-8")?.lines()
        .map(|r|match r{"sat"=>Ok(true),"unsat"=>Ok(false),_=>Err("unexpected transcript".to_owned())})
        .collect::<Result<Vec<_>,_>>()?;
    if rows.len()!=17{return Err("wrong transcript length".into());}
    Ok(rows)
}
fn mutate(source:&str,old:&str,new:&str)->Result<String,String>{
    if old.is_empty()||old==new||source.matches(old).count()!=1{return Err("ambiguous mutation".into());}
    Ok(source.replacen(old,new,1))
}
fn solve(source:&str,input:&Path)->Result<Vec<bool>,String>{
    let mut f=fs::OpenOptions::new().write(true).create_new(true).open(input).map_err(|e|e.to_string())?;
    f.write_all(source.as_bytes()).map_err(|e|e.to_string())?;drop(f);
    let output=Command::new("timeout").args(["60s","z3","-smt2"]).arg(input).stdin(Stdio::null()).output();
    fs::remove_file(input).map_err(|e|e.to_string())?;
    let o=output.map_err(|e|e.to_string())?;
    transcript(o.status.success(),&o.stdout,&o.stderr)
}
fn run()->Result<(),String>{
    let args:Vec<_>=env::args_os().collect();
    if args.len()!=2{return Err("usage: stop-rank FRESH_TEMP_DIR".into());}
    let input=Path::new(&args[1]).join("stop-rank.smt2");
    let src=fs::read_to_string("formal/CarrierStopQuiescenceRank.smt2").map_err(|e|e.to_string())?;
    let baseline=solve(&src,&input)?;
    if baseline!=(0..17).map(|i|i>=10).collect::<Vec<_>>(){return Err("baseline mismatch".into());}
    for &(name,old,new,q) in MUTANTS{
        let i=q.checked_sub(1).ok_or("invalid query")?;
        if baseline.get(i)!=Some(&false)||solve(&mutate(&src,old,new)?,&input)?.get(i)!=Some(&true){
            return Err(format!("mutation not detected: {name}"));
        }
        println!("STOP_RANK_MUTANT_DETECTED {name} {q}");
    }
    println!("STOP_RANK_MUTATION_PASS 10 UNSAT 7 SAT 13 MUTANTS");
    Ok(())
}
fn main()->ExitCode{match run(){Ok(())=>ExitCode::SUCCESS,Err(e)=>{eprintln!("{e}");ExitCode::FAILURE}}}
#[cfg(test)]
mod tests{
    use super::*;
    #[test] fn controls(){
        let good="unsat\n".repeat(17);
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
