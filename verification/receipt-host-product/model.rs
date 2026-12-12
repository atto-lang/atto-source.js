//! Independent live-handle-map reference, not production token internals.
use std::{collections::BTreeMap, fs::{self,File}, io::ErrorKind, path::{Path,PathBuf}, process::{Command,Stdio}};
const CHARGES:[[u64;2];8]=[[1,0],[0,2],[3,0],[0,4],[2,1],[1,2],[4,1],[1,4]];
const OWNER:[usize;8]=[0,0,1,1,0,0,1,1];
type Op=(usize,usize,usize);
pub struct Scratch(pub PathBuf);
impl Scratch {
    pub fn new() -> Self {
        for n in 0..1024 {
            let path=std::env::temp_dir().join(format!("atto-receipt-{}-{n}",std::process::id()));
            match fs::create_dir(&path) {
                Ok(())=>return Self(path),
                Err(e) if e.kind()==ErrorKind::AlreadyExists=>continue,
                Err(e)=>panic!("scratch creation: {e}"),
            }
        }
        panic!("scratch namespace exhausted")
    }
}
impl Drop for Scratch { fn drop(&mut self){fs::remove_dir_all(&self.0).expect("scratch cleanup");} }
fn scenario(choices:[usize;4])->Vec<Op>{
    let mut ops=Vec::new();
    for (i,&owner) in OWNER.iter().enumerate().take(4){ops.push((0,owner,i));}
    for x in choices {ops.push((1,x/4,x%4));}
    for (i,&owner) in OWNER.iter().enumerate().skip(4){ops.push((0,owner,i));}
    for (i,&owner) in OWNER.iter().enumerate(){ops.push((1,1-owner,i));ops.push((1,owner,i));}
    for (i,&owner) in OWNER.iter().enumerate(){ops.push((1,owner,i));}
    assert_eq!(ops.len(),36);ops
}
fn snapshot(live:&[BTreeMap<usize,[u64;2]>;2])->[u64;4]{
    let mut total=[0;4];
    for (l,entries) in live.iter().enumerate(){for charge in entries.values(){for p in 0..2{total[2*l+p]+=charge[p];}}}
    total
}
fn reference(ops:&[Op],cap:u64)->Vec<String>{
    let mut live=[BTreeMap::new(),BTreeMap::new()];
    let mut rows=Vec::new();
    for &(kind,l,h) in ops {
        let before=snapshot(&live);
        let ok=if kind==0 {
            let charge=CHARGES[h];
            let allow=live[l].len()<2&&(0..2).all(|p|before[2*l+p]+charge[p]<=cap);
            if allow{live[l].insert(h,charge);}allow
        } else {live[l].remove(&h).is_some()};
        let after=snapshot(&live);
        assert_eq!(&before[2*(1-l)..2*(1-l)+2],&after[2*(1-l)..2*(1-l)+2],"peer frame");
        if !ok{assert_eq!(before,after,"denied transition changed state");}
        rows.push(format!("{} {} {} {} {}",u8::from(ok),after[0],after[1],after[2],after[3]));
    }
    assert_eq!(snapshot(&live),[0;4],"final conservation");rows
}
pub fn corpus(cap:u64)->(String,Vec<String>){
    assert!(matches!(cap,4|8));
    let mut input=String::new();let mut expected=Vec::new();
    for a in 0..8{for b in 0..8{for c in 0..8{for d in 0..8{
        let ops=scenario([a,b,c,d]);
        let row=ops.iter().map(|(k,l,h)|format!("{k} {l} {h}")).collect::<Vec<_>>().join(" ");
        input.push_str(&row);input.push('\n');expected.extend(reference(&ops,cap));
    }}}}
    assert_eq!(input.lines().count(),4096);assert_eq!(expected.len(),147456);
    (input,expected)
}
pub fn run(args:&[String],cwd:&Path,data:Option<&str>)->String{
    assert!(!args.is_empty(),"empty adapter command");
    let mut command=Command::new("timeout");
    command.args(["--kill-after=5s","120s"]).args(args).current_dir(cwd);
    let scratch=Scratch::new();
    if let Some(input)=data{
        let p=scratch.0.join("stdin");fs::write(&p,input).expect("write input");
        command.stdin(Stdio::from(File::open(p).expect("open input")));
    }else{command.stdin(Stdio::null());}
    let out=command.output().expect("execute adapter");
    assert!(out.status.success(),"adapter command failed: {args:?} {:?} {}",out.status,String::from_utf8_lossy(&out.stderr));
    if data.is_some(){assert!(out.stderr.is_empty(),"unexpected runtime diagnostics: {}",String::from_utf8_lossy(&out.stderr));}
    String::from_utf8(out.stdout).expect("adapter output UTF-8")
}
pub fn rows(args:&[String],cwd:&Path,data:&str,count:usize)->Vec<String>{
    let output=run(args,cwd,Some(data));
    let rows:Vec<String>=output.lines().map(str::to_owned).collect();
    assert_eq!(rows.len(),count,"wrong row count");
    for row in &rows{
        let v:Vec<_>=row.split(' ').collect();
        assert!(v.len()==5&&matches!(v[0],"0"|"1")&&v.iter().all(|s|!s.is_empty()&&s.bytes().all(|b|b.is_ascii_digit())),"malformed row: {row}");
    }rows
}
#[cfg(test)]
mod tests{
    use super::*;
    #[test]fn exact_census_and_capacity_difference(){
        let (a,x)=corpus(8);let (b,y)=corpus(4);assert_eq!(a,b);assert_ne!(x,y);
        assert_eq!(&x[..4],["1 1 0 0 0","1 1 2 0 0","1 1 2 3 0","1 1 2 3 4"]);
        assert_eq!(x[35],"0 0 0 0 0");
        assert_eq!(y[35],"0 0 0 0 0");
    }
    #[test]fn scratch_isolated(){let a=Scratch::new();let b=Scratch::new();assert_ne!(a.0,b.0);assert!(a.0.is_dir()&&b.0.is_dir());}
}
