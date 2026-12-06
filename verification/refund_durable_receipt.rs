//! Real process/SQLite reference. No production allocator or remote exactly-once claim.
//! Each worker owns a separate sqlite3 process. Crash tests kill that actual DB
//! process after a checked statement barrier, before or after its durable COMMIT.
use std::{fs::{self,OpenOptions},io::{BufRead,BufReader,Write},os::unix::{fs::OpenOptionsExt,process::ExitStatusExt},path::{Path,PathBuf},process::{Child,ChildStdin,ChildStdout,Command,Stdio}};
const END:&str="ATTO_REFUND_QUERY_DONE";
struct Db { child:Child, input:Option<ChildStdin>, output:BufReader<ChildStdout> }
impl Db {
    fn open(path:&Path)->Self {
        assert!(path.is_file(),"authority must already exist");
        let name=path.to_str().expect("UTF-8 path");
        assert!(name.starts_with('/')&&!name.contains(['?','#','%']),"controlled absolute fixture path");
        let uri=format!("file:{name}?mode=rw");
        let mut child=Command::new("stdbuf").args(["-oL","sqlite3","-batch","-bail","-noheader","-separator","|",&uri])
            .stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::inherit()).spawn().expect("sqlite3 process");
        let input=child.stdin.take().expect("sqlite stdin"); let output=BufReader::new(child.stdout.take().expect("sqlite stdout"));
        let mut db=Self{child,input:Some(input),output};
        assert!(db.query(".timeout 15000\nPRAGMA synchronous=FULL;").is_empty());
        assert_eq!(db.query("PRAGMA synchronous;"),["2"]);
        assert_eq!(db.query("PRAGMA journal_mode;"),["delete"]);
        db
    }
    fn query(&mut self,sql:&str)->Vec<String> {
        let input=self.input.as_mut().expect("open sqlite stdin");
        writeln!(input,"{sql}\n.print {END}").expect("write SQL");
        input.flush().expect("flush SQL");
        let mut rows=Vec::new();
        loop {
            let mut line=String::new();
            assert!(self.output.read_line(&mut line).expect("read SQL")>0,"sqlite exited before query barrier");
            let line=line.trim_end_matches(['\r','\n']);
            if line==END {return rows}
            rows.push(line.to_owned());
            assert!(rows.len()<=16,"unexpected result census");
        }
    }
    fn no_rows(&mut self,sql:&str){assert!(self.query(sql).is_empty(),"unexpected SQL rows");}
    fn finish(mut self){self.input.take();assert!(self.child.wait().expect("sqlite wait").success());}
    fn crash(mut self){self.child.kill().expect("kill database process");assert_eq!(self.child.wait().expect("crash wait").signal(),Some(9));}
}
impl Drop for Db {fn drop(&mut self){if self.child.try_wait().ok().flatten().is_none(){let _=self.child.kill();let _=self.child.wait();}}}
struct Scratch(PathBuf);
impl Scratch {
    fn new()->Self {let p=std::env::temp_dir().join(format!("atto-refund-rust-{}",std::process::id()));fs::create_dir(&p).expect("unique scratch");Self(p)}
}
impl Drop for Scratch {fn drop(&mut self){let _=fs::remove_dir_all(&self.0);}}
fn provision(path:&Path){
    OpenOptions::new().create_new(true).write(true).mode(0o600).open(path).expect("exclusive authority");
    let mut c=Db::open(path);
    c.no_rows("BEGIN IMMEDIATE;\nCREATE TABLE ledger (singleton INTEGER PRIMARY KEY CHECK(singleton=1), charge INTEGER NOT NULL CHECK(charge>=0));\nINSERT INTO ledger VALUES(1,30);\nCREATE TABLE ticket (id INTEGER PRIMARY KEY, owner INTEGER NOT NULL, amount INTEGER NOT NULL CHECK(amount>0), refunded INTEGER NOT NULL DEFAULT 0 CHECK(refunded IN (0,1)));\nINSERT INTO ticket(id,owner,amount) VALUES(1,7,10),(2,8,20);\nCOMMIT;");
    c.finish();
}
#[derive(Clone,Copy,Debug,PartialEq,Eq)] enum Mode{Normal,Before,After}
#[derive(Debug,PartialEq,Eq)] enum Outcome{Denied,Receipt,BeforeCommitCrash,AfterCommitCrash}
fn refund(path:&Path,ticket:u64,owner:u64,amount:u64,mode:Mode)->Outcome{
    let mut c=Db::open(path);
    c.no_rows("BEGIN IMMEDIATE;");
    let rows=c.query(&format!("SELECT owner,amount,refunded FROM ticket WHERE id={ticket};"));
    let fresh=format!("{owner}|{amount}|0");let prior=format!("{owner}|{amount}|1");
    if rows==[prior]{c.no_rows("COMMIT;");c.finish();return Outcome::Receipt}
    if rows!=[fresh]{c.no_rows("ROLLBACK;");c.finish();return Outcome::Denied}
    assert_eq!(c.query(&format!("UPDATE ledger SET charge=charge-{amount} WHERE singleton=1 AND charge>={amount};\nSELECT changes();")),["1"],"underflow");
    assert_eq!(c.query(&format!("UPDATE ticket SET refunded=1 WHERE id={ticket} AND refunded=0;\nSELECT changes();")),["1"],"receipt race");
    if mode==Mode::Before {c.crash();return Outcome::BeforeCommitCrash}
    c.no_rows("COMMIT;");
    if mode==Mode::After {c.crash();return Outcome::AfterCommitCrash}
    c.finish(); Outcome::Receipt
}
fn state(path:&Path)->(String,Vec<String>){
    let mut c=Db::open(path);c.no_rows("BEGIN;");
    let charge=c.query("SELECT charge FROM ledger;");assert_eq!(charge.len(),1);
    let tickets=c.query("SELECT id,refunded FROM ticket ORDER BY id;");
    c.no_rows("COMMIT;");c.finish();(charge[0].clone(),tickets)
}
fn require_state(p:&Path,charge:&str,a:&str,b:&str){assert_eq!(state(p),(charge.to_owned(),vec![a.to_owned(),b.to_owned()]));}
fn concurrent(p:&Path,ticket:u64,owner:u64,amount:u64){
    // Two waves of eight independently opened database processes.
    for _ in 0..2 {std::thread::scope(|scope|{
        let jobs:Vec<_>=(0..8).map(|_|scope.spawn(||refund(p,ticket,owner,amount,Mode::Normal))).collect();
        for job in jobs{assert_eq!(job.join().expect("refund worker"),Outcome::Receipt);}
    });}
}
fn run(){
    let root=Scratch::new();let p=root.0.join("ledger.db");provision(&p);
    assert_eq!(refund(&p,1,7,10,Mode::Before),Outcome::BeforeCommitCrash);
    require_state(&p,"30","1|0","2|0");
    assert_eq!(refund(&p,1,7,10,Mode::After),Outcome::AfterCommitCrash);
    require_state(&p,"20","1|1","2|0");
    for (t,o,a) in [(1,8,10),(1,7,20),(9,7,10)]{assert_eq!(refund(&p,t,o,a,Mode::Normal),Outcome::Denied);}
    require_state(&p,"20","1|1","2|0");
    concurrent(&p,1,7,10);require_state(&p,"20","1|1","2|0");
    concurrent(&p,2,8,20);require_state(&p,"0","1|1","2|1");
    let q=root.0.join("mutant.db");provision(&q);
    let mut c=Db::open(&q);c.no_rows("BEGIN IMMEDIATE;\nUPDATE ledger SET charge=charge-10;\nCOMMIT;");c.finish();
    assert_eq!(refund(&q,1,7,10,Mode::Normal),Outcome::Receipt);
    require_state(&q,"10","1|1","2|0");
    println!("REFUND_SQLITE_PROCESS_PASS pre_post_commit_SIGKILL=2 concurrent_retries=32 wrong_identity=3 split_commit_mutant=1 REFERENCE_ONLY");
}
fn main(){run();}
#[cfg(test)] mod tests{
    use super::*;
    #[test] fn exact_process_reference(){run();}
}
