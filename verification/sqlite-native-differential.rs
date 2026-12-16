//! Native SQLite differential oracle. Test-only FFI to the pinned C provider.
use std::ffi::{c_char, c_int, c_void, CString};
use std::fs;
use std::io::{self, BufWriter, Write};
use std::os::unix::ffi::OsStrExt;
use std::path::PathBuf;
use std::ptr;

#[repr(C)]
#[derive(Clone, Copy)]
struct Owner {
    tenant: u64,
    actor: u64,
    incarnation: u64,
    issuer: u64,
}

#[repr(C)]
struct Receipt {
    status: c_int,
    version: i64,
    sequence: i64,
}

extern "C" {
    fn atto_gate_open(owner: Owner, id: u64, path: *const c_char,
                      out: *mut *mut c_void) -> c_int;
    fn atto_gate_put(gate: *mut c_void, owner: Owner, id: *const c_char,
                     digest: *const u8, key: *const c_char, version: i64,
                     payload: *const c_void, len: usize, count: i64,
                     bytes: i64, out: *mut Receipt) -> c_int;
    fn atto_gate_retire(gate: *mut c_void, owner: Owner) -> c_int;
    fn atto_gate_destroy(gate: *mut *mut c_void, owner: Owner) -> c_int;
}

fn main() -> io::Result<()> {
    let directory = PathBuf::from(std::env::args_os().nth(1).expect("temporary directory"));
    assert!(directory.is_dir());
    let path = directory.join("native.db");
    let c_path = CString::new(path.as_os_str().as_bytes()).expect("NUL in path");
    let actions: [(&[u8], &[u8], i64, &[u8], u8); 6] = [
        (b"a\0", b"k\0", 0, &[1], 0),
        (b"a\0", b"k\0", 0, &[2], 0),
        (b"b\0", b"k\0", 1, &[1, 2], 0),
        (b"c\0", b"z\0", 0, &[], 0),
        (b"a\0", b"k\0", 0, &[1], 1),
        (b"d\0", b"k\0", 2, &[3], 0),
    ];
    let owner = Owner { tenant: 1, actor: 2, incarnation: 1, issuer: 3 };
    let mut stdout = BufWriter::new(io::stdout().lock());
    let mut traces = 0;
    write!(stdout, "[")?;
    for (count, bytes) in [(2, 4), (4, 2)] {
        for code in 0..6usize.pow(4) {
            if traces != 0 { write!(stdout, ",")?; }
            let mut gate = ptr::null_mut();
            // The path and owner remain live for each serialized FFI call.
            assert_eq!(unsafe { atto_gate_open(owner, 4, c_path.as_ptr(), &mut gate) }, 0);
            assert!(!gate.is_null());
            write!(stdout, "[")?;
            for depth in 0..4 {
                if depth != 0 { write!(stdout, ",")?; }
                let index = code / 6usize.pow(3 - depth) % 6;
                let (id, key, version, payload, d) = actions[index];
                let mut digest = [0u8; 32];
                digest[0] = d;
                let mut receipt = Receipt { status: -1, version: -1, sequence: -1 };
                // The byte strings are NUL terminated; the explicit payload length
                // and the stack receipt remain valid for the duration of this call.
                let rc = unsafe {
                    atto_gate_put(gate, owner, id.as_ptr().cast(), digest.as_ptr(),
                                  key.as_ptr().cast(), version, payload.as_ptr().cast(),
                                  payload.len(), count, bytes, &mut receipt)
                };
                assert_eq!(rc, 0, "trace {traces}, depth {depth}, status {}", receipt.status);
                assert!((0..=10).contains(&receipt.status));
                write!(stdout, "[{},\"{}\",\"{}\"]", receipt.status, receipt.version, receipt.sequence)?;
            }
            assert_eq!(unsafe { atto_gate_retire(gate, owner) }, 0);
            assert_eq!(unsafe { atto_gate_destroy(&mut gate, owner) }, 0);
            assert!(gate.is_null());
            for file in ["native.db", "native.db-wal", "native.db-shm"] {
                match fs::remove_file(directory.join(file)) {
                    Ok(()) => (),
                    Err(e) if e.kind() == io::ErrorKind::NotFound => (),
                    Err(e) => return Err(e),
                }
            }
            write!(stdout, "]")?;
            traces += 1;
        }
    }
    assert_eq!(traces, 2592);
    writeln!(stdout, "]")?;
    stdout.flush()
}
