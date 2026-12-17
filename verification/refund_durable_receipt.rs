//! Standalone process-crash reference, not production allocator or power-loss evidence.
//! The debit and receipt are committed in one SQLite transaction.
use std::{ffi::{c_char,c_int,c_void,CStr,CString},fs,os::unix::{ffi::OsStrExt,fs::{DirBuilderExt,OpenOptionsExt}},path::{Path,PathBuf},process::{Command,Output},ptr,time::{SystemTime,UNIX_EPOCH}};
type Raw = c_void;
#[link(name="sqlite3")]
unsafe extern "C" {
    fn sqlite3_open_v2(name:*const c_char,db:*mut *mut Raw,flags:c_int,vfs:*const c_char)->c_int;
    fn sqlite3_close(db:*mut Raw)->c_int;
    fn sqlite3_busy_timeout(db:*mut Raw,ms:c_int)->c_int;
    fn sqlite3_errmsg(db:*mut Raw)->*const c_char;
    fn sqlite3_exec(db:*mut Raw,sql:*const c_char,cb:Option<unsafe extern "C" fn(*mut Raw,c_int,*mut *mut c_char,*mut *mut c_char)->c_int>,arg:*mut Raw,err:*mut *mut c_char)->c_int;
    fn sqlite3_changes(db:*mut Raw)->c_int;
    fn sqlite3_prepare_v2(db:*mut Raw,sql:*const c_char,n:c_int,stmt:*mut *mut Raw,tail:*mut *const c_char)->c_int;
    fn sqlite3_step(stmt:*mut Raw)->c_int;
    fn sqlite3_finalize(stmt:*mut Raw)->c_int;
    fn sqlite3_column_count(stmt:*mut Raw)->c_int;
    fn sqlite3_column_type(stmt:*mut Raw,col:c_int)->c_int;
    fn sqlite3_column_int64(stmt:*mut Raw,col:c_int)->i64;
    fn sqlite3_column_text(stmt:*mut Raw,col:c_int)->*const u8;
}
struct Db(*mut Raw);
struct Stmt(*mut Raw);
impl Drop for Db { fn drop(&mut self){ /* SAFETY: owned handle, statements are dropped before connection. */ unsafe {sqlite3_close(self.0);}} }
impl Drop for Stmt { fn drop(&mut self){ /* SAFETY: owned prepared statement finalized once. */ unsafe {sqlite3_finalize(self.0);}} }
impl Db {
    fn checked(&self,rc:c_int){if rc!=0 { /* SAFETY: valid open handle; copy diagnostic before unwinding. */ let e=unsafe{CStr::from_ptr(sqlite3_errmsg(self.0))}.to_string_lossy();panic!("SQLite {rc}: {e}");}}
    fn open(path:&Path)->Self {
        let path=CString::new(path.as_os_str().as_bytes()).expect("path NUL");
        let mut handle=ptr::null_mut();
        // SAFETY: NUL-terminated path, valid out pointer, READWRITE only (never CREATE).
        let rc=unsafe{sqlite3_open_v2(path.as_ptr(),&mut handle,2,ptr::null())};
        assert!(!handle.is_null(),"SQLite did not allocate handle");
        let db=Self(handle);db.checked(rc);
        // SAFETY: live connection owned by db.
        db.checked(unsafe{sqlite3_busy_timeout(db.0,15000)});
        db.exec("PRAGMA synchronous=FULL");
        assert_eq!(db.ints("PRAGMA synchronous"),vec![vec![2]]);
        assert_eq!(db.text("PRAGMA journal_mode"),"delete");
        db
    }
    fn exec(&self,sql:&str) {
        let sql=CString::new(sql).unwrap();
        // SAFETY: live handle and NUL-terminated SQL, no callback or error allocation.
        self.checked(unsafe{sqlite3_exec(self.0,sql.as_ptr(),None,ptr::null_mut(),ptr::null_mut())});
    }
    fn update(&self,sql:&str){self.exec(sql); /* SAFETY: live connection. */ assert_eq!(unsafe{sqlite3_changes(self.0)},1);}
    fn prepare(&self,sql:&str)->Stmt {
        let sql=CString::new(sql).unwrap();let mut stmt=ptr::null_mut();
        // SAFETY: SQLite copies SQL into its own prepared statement; out pointer valid.
        self.checked(unsafe{sqlite3_prepare_v2(self.0,sql.as_ptr(),-1,&mut stmt,ptr::null_mut())});
        assert!(!stmt.is_null());Stmt(stmt)
    }
    fn ints(&self,sql:&str)->Vec<Vec<i64>> {
        let stmt=self.prepare(sql);let mut rows=Vec::new();
        // SAFETY: statement is live, indices are bounded by column_count, values copied before stepping.
        unsafe {loop { match sqlite3_step(stmt.0) {
            100=>{let mut row=Vec::new();for i in 0..sqlite3_column_count(stmt.0){assert_eq!(sqlite3_column_type(stmt.0,i),1);row.push(sqlite3_column_int64(stmt.0,i));}rows.push(row);},
            101=>break,rc=>self.checked(rc),
        }}}
        rows
    }
    fn text(&self,sql:&str)->String {
        let stmt=self.prepare(sql);
        // SAFETY: one text cell, copied before next step/finalize.
        unsafe {assert_eq!(sqlite3_step(stmt.0),100);assert_eq!(sqlite3_column_count(stmt.0),1);assert_eq!(sqlite3_column_type(stmt.0,0),3);let p=sqlite3_column_text(stmt.0,0);assert!(!p.is_null());let v=CStr::from_ptr(p.cast()).to_str().unwrap().to_owned();assert_eq!(sqlite3_step(stmt.0),101);v}
    }
}
struct Temp(PathBuf);
impl Temp {
    fn new()->Self {let p=std::env::temp_dir().join(format!("atto-refund-{}-{}",std::process::id(),SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_nanos()));fs::DirBuilder::new().mode(0o700).create(&p).unwrap();Self(p)}
}
impl Drop for Temp {fn drop(&mut self){let _=fs::remove_dir_all(&self.0);}}
fn provision(p:&Path) {
    fs::OpenOptions::new().write(true).create_new(true).mode(0o600).open(p).unwrap();
    let db=Db::open(p);
    db.exec("BEGIN IMMEDIATE; CREATE TABLE ledger (singleton INTEGER PRIMARY KEY CHECK(singleton=1), charge INTEGER NOT NULL CHECK(charge>=0)); INSERT INTO ledger VALUES(1,30); CREATE TABLE ticket (id INTEGER PRIMARY KEY, owner INTEGER NOT NULL, amount INTEGER NOT NULL CHECK(amount>0), refunded INTEGER NOT NULL DEFAULT 0 CHECK(refunded IN (0,1))); INSERT INTO ticket(id,owner,amount) VALUES(1,7,10),(2,8,20); COMMIT;");
}
fn refund(p:&Path,t:i64,owner:i64,amount:i64,mode:&str)->&'static str {
    assert!(matches!(mode,"normal"|"before"|"after"));
    let db=Db::open(p);db.exec("BEGIN IMMEDIATE");
    // Inputs are parsed i64 values, never arbitrary SQL strings.
    let rows=db.ints(&format!("SELECT owner,amount,refunded FROM ticket WHERE id={t}"));
    if rows.len()!=1||rows[0].len()!=3||rows[0][0]!=owner||rows[0][1]!=amount {db.exec("ROLLBACK");return "DENIED"}
    assert!(matches!(rows[0][2],0|1));
    if rows[0][2]==1 {db.exec("COMMIT");return "RECEIPT"}
    db.update(&format!("UPDATE ledger SET charge=charge-{amount} WHERE singleton=1 AND charge>={amount}"));
    db.update(&format!("UPDATE ticket SET refunded=1 WHERE id={t} AND refunded=0"));
    if mode=="before" {std::process::exit(71)}
    db.exec("COMMIT");
    if mode=="after" {std::process::exit(72)}
    "RECEIPT"
}
fn state(p:&Path)->(i64,Vec<Vec<i64>>) {let db=Db::open(p);db.exec("BEGIN");let c=db.ints("SELECT charge FROM ledger");assert_eq!(c.len(),1);assert_eq!(c[0].len(),1);let r=db.ints("SELECT id,refunded FROM ticket ORDER BY id");db.exec("ROLLBACK");(c[0][0],r)}
fn launch(p:&Path,t:i64,o:i64,a:i64,mode:&str)->Output {
    Command::new(std::env::current_exe().unwrap()).arg("--child").arg(p).args([t.to_string(),o.to_string(),a.to_string()]).arg(mode).output().unwrap()
}
fn check_output(out:Output,code:i32,expected:&str){assert_eq!(out.status.code(),Some(code),"{out:?}");assert!(out.stderr.is_empty(),"{out:?}");assert_eq!(std::str::from_utf8(&out.stdout).unwrap().trim_end(),expected);}
fn check(p:&Path,t:i64,o:i64,a:i64,mode:&str,code:i32,expected:&str){check_output(launch(p,t,o,a,mode),code,expected);}
fn concurrent(p:&Path,t:i64,o:i64,a:i64){for _ in 0..2 {std::thread::scope(|scope|{let jobs:Vec<_>=(0..8).map(|_|scope.spawn(move||launch(p,t,o,a,"normal"))).collect();for job in jobs{check_output(job.join().unwrap(),0,"RECEIPT")}});}}
fn main(){
    let args:Vec<_>=std::env::args_os().collect();
    if args.get(1).is_some_and(|x|x=="--child"){
        assert_eq!(args.len(),7);let n=|i:usize|args[i].to_str().unwrap().parse::<i64>().unwrap();
        println!("{}",refund(Path::new(&args[2]),n(3),n(4),n(5),args[6].to_str().unwrap()));return
    }
    assert_eq!(args.len(),1);
    let temp=Temp::new();let p=temp.0.join("ledger.db");
    provision(&p);check(&p,1,7,10,"before",71,"");assert_eq!(state(&p),(30,vec![vec![1,0],vec![2,0]]));
    check(&p,1,7,10,"after",72,"");assert_eq!(state(&p),(20,vec![vec![1,1],vec![2,0]]));
    for (t,o,a) in [(1,8,10),(1,7,20),(9,7,10)]{check(&p,t,o,a,"normal",0,"DENIED");}
    concurrent(&p,1,7,10);assert_eq!(state(&p),(20,vec![vec![1,1],vec![2,0]]));
    concurrent(&p,2,8,20);assert_eq!(state(&p),(0,vec![vec![1,1],vec![2,1]]));
    let q=temp.0.join("mutant.db");provision(&q);
    {let db=Db::open(&q);db.exec("BEGIN IMMEDIATE");db.update("UPDATE ledger SET charge=charge-10");db.exec("COMMIT");}
    check(&q,1,7,10,"normal",0,"RECEIPT");assert_eq!(state(&q),(10,vec![vec![1,1],vec![2,0]]));
    let missing=temp.0.join("missing.db");let out=launch(&missing,1,7,10,"normal");assert!(!out.status.success()&&!missing.exists());
    println!("REFUND_PROCESS_PASS pre_post_commit=2 concurrent=32 wrong_identity=3 split_commit_control=1 missing_store=1 HOST_REFERENCE_ONLY");
}
