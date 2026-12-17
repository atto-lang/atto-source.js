//! Trusted local SQLite process reference, not power-loss or production allocator proof.
//! Direct SQLite C API keeps the transaction in the actual process being killed.
use std::{ffi::{c_char,c_int,c_void,CStr,CString},fs::{self,OpenOptions},io::{BufRead,BufReader,Read,Write},os::unix::{ffi::OsStrExt,fs::{DirBuilderExt,OpenOptionsExt},process::ExitStatusExt},path::{Path,PathBuf},process::{Command,Output,Stdio},ptr,sync::mpsc,thread,time::Duration};
const SCHEMA:&str="CREATE TABLE issuer (\n    singleton INTEGER PRIMARY KEY CHECK(singleton=1),\n    frontier INTEGER NOT NULL CHECK(typeof(frontier)='integer' AND frontier>=0),\n    cap INTEGER NOT NULL CHECK(typeof(cap)='integer' AND cap>0),\n    CHECK(frontier<=cap)\n)";
const MAX:i64=i64::MAX;
#[link(name="sqlite3")]
extern "C" {
    fn sqlite3_open_v2(name:*const c_char,db:*mut *mut c_void,flags:c_int,vfs:*const c_char)->c_int;
    fn sqlite3_close(db:*mut c_void)->c_int;
    fn sqlite3_busy_timeout(db:*mut c_void,ms:c_int)->c_int;
    fn sqlite3_exec(db:*mut c_void,sql:*const c_char,callback:Option<unsafe extern "C" fn(*mut c_void,c_int,*mut *mut c_char,*mut *mut c_char)->c_int>,arg:*mut c_void,err:*mut *mut c_char)->c_int;
    fn sqlite3_errmsg(db:*mut c_void)->*const c_char;
    fn sqlite3_changes(db:*mut c_void)->c_int;
}
type Rows=Vec<Vec<String>>;
unsafe extern "C" fn collect(arg:*mut c_void,n:c_int,values:*mut *mut c_char,_names:*mut *mut c_char)->c_int {
    if arg.is_null()||n<0||values.is_null(){return 1}
    let mut row=Vec::new();
    for i in 0..n as usize {
        let p=*values.add(i);
        if p.is_null(){return 1}
        let Ok(s)=CStr::from_ptr(p).to_str() else{return 1};
        row.push(s.to_owned());
    }
    let rows=&mut *arg.cast::<Rows>();
    if rows.len()>=16{return 1}
    rows.push(row);0
}
struct Db(*mut c_void);
impl Drop for Db {fn drop(&mut self){if !self.0.is_null(){unsafe{sqlite3_close(self.0);}}}}
impl Db {
    fn open(path:&Path)->Self{
        // SQLITE_OPEN_READWRITE only: never create a missing store.
        let name=CString::new(path.as_os_str().as_bytes()).expect("path NUL");
        let mut db=Self(ptr::null_mut());
        let rc=unsafe{sqlite3_open_v2(name.as_ptr(),&mut db.0,2,ptr::null())};
        assert_eq!(rc,0,"open existing SQLite: {}",db.error());
        assert_eq!(unsafe{sqlite3_busy_timeout(db.0,15000)},0);
        db.exec("PRAGMA synchronous=FULL");
        assert_eq!(db.rows("PRAGMA synchronous"),[vec!["2"]]);
        assert_eq!(db.rows("PRAGMA journal_mode"),[vec!["delete"]]);
        db
    }
    fn error(&self)->String{
        if self.0.is_null(){return "no database handle".into()}
        unsafe{CStr::from_ptr(sqlite3_errmsg(self.0)).to_string_lossy().into_owned()}
    }
    fn rows(&mut self,sql:&str)->Rows{
        let sql=CString::new(sql).expect("SQL NUL");
        let mut rows=Rows::new();
        let rc=unsafe{sqlite3_exec(self.0,sql.as_ptr(),Some(collect),(&mut rows as *mut Rows).cast(),ptr::null_mut())};
        assert_eq!(rc,0,"SQLite operation: {}",self.error());rows
    }
    fn exec(&mut self,sql:&str){assert!(self.rows(sql).is_empty(),"unexpected rows");}
    fn existing(path:&Path)->Self{
        let mut db=Self::open(path);
        assert_eq!(db.rows("SELECT sql FROM sqlite_master WHERE type='table' AND name='issuer'"),[vec![SCHEMA]],"schema mismatch");
        db
    }
    fn inventory(&mut self)->(i64,i64){
        let r=self.rows("SELECT singleton,frontier,cap,typeof(singleton),typeof(frontier),typeof(cap) FROM issuer");
        assert_eq!(r.len(),1,"invalid inventory");assert_eq!(r[0].len(),6);
        assert_eq!(r[0][0],"1");assert_eq!(&r[0][3..],["integer","integer","integer"]);
        let old:i64=r[0][1].parse().expect("frontier");let cap:i64=r[0][2].parse().expect("cap");
        assert!(0<=old&&old<=cap&&cap>0,"invalid state");(old,cap)
    }
}
struct Scratch(PathBuf);
impl Scratch{
    fn new()->Self{
        for i in 0..1024{
            let p=std::env::temp_dir().join(format!("atto-issuer-{}-{i}",std::process::id()));
            match fs::DirBuilder::new().mode(0o700).create(&p){Ok(())=>return Self(p),Err(e) if e.kind()==std::io::ErrorKind::AlreadyExists=>continue,Err(e)=>panic!("scratch: {e}")}
        }panic!("scratch exhausted")
    }
}
impl Drop for Scratch{fn drop(&mut self){let _=fs::remove_dir_all(&self.0);}}
fn provision(path:&Path,cap:i64)->std::io::Result<()>{
    assert!(cap>0);
    OpenOptions::new().create_new(true).write(true).mode(0o600).open(path)?;
    let mut db=Db::open(path);db.exec("BEGIN IMMEDIATE");
    db.exec(SCHEMA);db.exec(&format!("INSERT INTO issuer VALUES(1,0,{cap})"));db.exec("COMMIT");Ok(())
}
#[derive(Clone,Copy,Debug,PartialEq,Eq)]
enum Mode{Normal,Before,After,PauseBefore,PauseAfter,Premature}
impl Mode{
    fn parse(s:&str)->Self{match s{"normal"=>Self::Normal,"before"=>Self::Before,"after"=>Self::After,"pause-before"=>Self::PauseBefore,"pause-after"=>Self::PauseAfter,"premature"=>Self::Premature,_=>panic!("unknown mode")}}
    fn name(self)->&'static str{match self{Self::Normal=>"normal",Self::Before=>"before",Self::After=>"after",Self::PauseBefore=>"pause-before",Self::PauseAfter=>"pause-after",Self::Premature=>"premature"}}
}
fn publish(s:&str){println!("{s}");std::io::stdout().flush().unwrap();}
fn pause()->!{publish("READY");loop{thread::park();}}
fn reserve(path:&Path,mode:Mode)->Option<i64>{
    let mut db=Db::existing(path);db.exec("BEGIN IMMEDIATE");
    let (old,cap)=db.inventory();
    if old==cap{db.exec("ROLLBACK");return None}
    let next=old.checked_add(1).expect("bounded frontier");
    db.exec(&format!("UPDATE issuer SET frontier={next} WHERE singleton=1 AND frontier={old}"));
    assert_eq!(unsafe{sqlite3_changes(db.0)},1,"lost update");
    match mode{Mode::Before=>std::process::exit(71),Mode::PauseBefore=>pause(),Mode::Premature=>{publish(&next.to_string());std::process::exit(73)},_=>{}}
    db.exec("COMMIT");
    match mode{Mode::After=>std::process::exit(72),Mode::PauseAfter=>pause(),_=>{}}
    Some(next)
}
fn frontier(path:&Path)->i64{Db::existing(path).inventory().0}
fn set_frontier(path:&Path,n:i64){let mut d=Db::existing(path);d.exec(&format!("UPDATE issuer SET frontier={n}"));}
fn command(path:&Path,mode:Mode)->Command{
    let mut c=Command::new(std::env::current_exe().unwrap());c.arg("--child").arg(path).arg(mode.name());c
}
fn launch(path:&Path,mode:Mode)->Output{
    Command::new("timeout").args(["--kill-after=5s","30s"]).arg(std::env::current_exe().unwrap()).arg("--child").arg(path).arg(mode.name()).output().expect("child process")
}
fn check(path:&Path,mode:Mode,status:i32,output:&str){
    let r=launch(path,mode);
    assert_eq!(r.status.code(),Some(status),"child status: {}",String::from_utf8_lossy(&r.stderr));
    assert_eq!(String::from_utf8(r.stdout).unwrap().trim_end(),output);assert!(r.stderr.is_empty());
}
fn kill_at(path:&Path,mode:Mode){
    let mut p=command(path,mode).stdout(Stdio::piped()).stderr(Stdio::piped()).spawn().unwrap();
    let out=p.stdout.take().unwrap();let (tx,rx)=mpsc::channel();
    let reader=thread::spawn(move||{
        let mut b=BufReader::new(out);let mut line=String::new();let result=b.read_line(&mut line);
        let _=tx.send((result,line));let mut tail=Vec::new();b.read_to_end(&mut tail).unwrap();tail
    });
    let ready=rx.recv_timeout(Duration::from_secs(15));
    let kill=p.kill();let result=p.wait_with_output().unwrap();let tail=reader.join().unwrap();
    let (read,line)=ready.expect("barrier timeout");assert!(read.unwrap()>0);assert_eq!(line,"READY\n");
    kill.expect("SIGKILL child");assert_eq!(result.status.signal(),Some(9));assert!(tail.is_empty()&&result.stderr.is_empty());
}
fn concurrent(path:&Path,count:usize)->Vec<String>{
    let mut outputs=Vec::new();
    for start in (0..count).step_by(8){
        thread::scope(|s|{
            let jobs:Vec<_>=(start..(start+8).min(count)).map(|_|s.spawn(||launch(path,Mode::Normal))).collect();
            for job in jobs{let r=job.join().unwrap();assert!(r.status.success()&&r.stderr.is_empty(),"concurrent child failure");outputs.push(String::from_utf8(r.stdout).unwrap().trim_end().to_owned());}
        });
    }outputs
}
fn run(){
    let root=Scratch::new();let p=root.0.join("issuer.db");provision(&p,45).unwrap();
    check(&p,Mode::Before,71,"");assert_eq!(frontier(&p),0);
    check(&p,Mode::Normal,0,"1");check(&p,Mode::After,72,"");assert_eq!(frontier(&p),2);
    check(&p,Mode::Normal,0,"3");
    let mut ids:Vec<i64>=concurrent(&p,40).iter().map(|s|s.parse().unwrap()).collect();ids.sort_unstable();assert_eq!(ids,(4..44).collect::<Vec<_>>());
    check(&p,Mode::After,72,"");assert_eq!(frontier(&p),44);check(&p,Mode::Normal,0,"45");
    for _ in 0..3{check(&p,Mode::Normal,0,"EXHAUSTED");}
    assert_eq!(frontier(&p),45);assert_eq!(provision(&p,45).unwrap_err().kind(),std::io::ErrorKind::AlreadyExists);assert_eq!(frontier(&p),45);
    let missing=root.0.join("missing.db");assert!(!launch(&missing,Mode::Normal).status.success()&&!missing.exists());
    let bad=root.0.join("bad.db");fs::write(&bad,b"corrupt").unwrap();assert!(!launch(&bad,Mode::Normal).status.success());assert_eq!(fs::read(&bad).unwrap(),b"corrupt");
    let wide=root.0.join("wide.db");provision(&wide,MAX).unwrap();set_frontier(&wide,MAX-1);check(&wide,Mode::Normal,0,&MAX.to_string());check(&wide,Mode::Normal,0,"EXHAUSTED");assert_eq!(frontier(&wide),MAX);
    let killed=root.0.join("killed.db");provision(&killed,4).unwrap();kill_at(&killed,Mode::PauseBefore);assert_eq!(frontier(&killed),0);check(&killed,Mode::Normal,0,"1");kill_at(&killed,Mode::PauseAfter);assert_eq!(frontier(&killed),2);check(&killed,Mode::Normal,0,"3");
    let race=root.0.join("race.db");provision(&race,MAX).unwrap();set_frontier(&race,MAX-1);let last=concurrent(&race,16);assert_eq!(last.iter().filter(|s|**s==MAX.to_string()).count(),1);assert_eq!(last.iter().filter(|s|*s=="EXHAUSTED").count(),15);assert_eq!(frontier(&race),MAX);
    let restored=root.0.join("restored.db");let backup=root.0.join("backup.db");provision(&restored,5).unwrap();check(&restored,Mode::Normal,0,"1");fs::copy(&restored,&backup).unwrap();check(&restored,Mode::Normal,0,"2");fs::copy(&backup,&restored).unwrap();check(&restored,Mode::Normal,0,"2");
    let mutant=root.0.join("mutant.db");provision(&mutant,3).unwrap();check(&mutant,Mode::Premature,73,"1");check(&mutant,Mode::Normal,0,"1");
    println!("ISSUER_SQLITE_PROCESS_PASS concurrent=40 final_id_contenders=16 sigkill=2 rollback_snapshot_negative=1 premature_publish_mutant=1 REFERENCE_ONLY");
}
fn main(){
    let args:Vec<_>=std::env::args_os().skip(1).collect();
    if args.is_empty(){run();return}
    assert_eq!(args.len(),3);assert_eq!(args[0],"--child");
    let result=reserve(Path::new(&args[1]),Mode::parse(args[2].to_str().unwrap()));
    publish(&result.map(|n|n.to_string()).unwrap_or_else(||"EXHAUSTED".into()));
}
