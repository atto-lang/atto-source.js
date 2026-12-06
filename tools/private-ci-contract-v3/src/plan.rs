//! Reviewed test-plan shape and exact-snapshot reference validation.
//! This is a pure classifier, not a command runner, hash verifier, or
//! authorization boundary. Transport must authenticate the original bytes.
use super::{admission, fields, object, pr_set, strict_metadata, string, Denial, Obj};
use serde_json::Value;
use std::collections::{BTreeMap, BTreeSet};

// Preserve the legacy publisher's pinned source identity. Changing this
// constant requires an independently reviewed migration of live authority.
const LEGACY_SOURCE: &str = "ores-truffle-oreslang/oreslang-source.js";
const SCHEMA: &str = "ores-private-ci-test-plan-v1";
const MAX_PLAN: usize = 64 * 1024;
const MAX_FILES: usize = 1024;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Command {
    argv: Vec<String>,
    cwd: String,
    timeout_seconds: u64,
    stdout_contains: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ReviewedPlan {
    commands: Vec<Command>,
    required_blobs: BTreeMap<String, String>,
    snapshot: Option<(String, String)>,
    maven_prefetch: Vec<String>,
}

fn sha(s: &str) -> Result<String, Denial> {
    admission::valid_sha(s).map_err(|_| Denial::Pin)?;
    Ok(s.to_owned())
}
fn optional_pin(o: &Obj, key: &str) -> Result<Option<String>, Denial> {
    match o.get(key) {
        None | Some(Value::Null) => Ok(None),
        Some(Value::String(s)) => Ok(Some(sha(s)?)),
        _ => Err(Denial::Pin),
    }
}

// Narrow canonical subset of legacy relative paths. No aliasing,
// absolute paths, control characters, Unicode or case-folded .git.
fn path_ok(s: &str, root_allowed: bool) -> bool {
    (root_allowed && s == ".")
        || (!s.is_empty()
            && s.len() <= 4096
            && s.bytes().all(|b| b.is_ascii_alphanumeric() || b"._/-".contains(&b))
            && s.split('/').all(|p| {
                !p.is_empty() && p != "." && p != ".." && !p.eq_ignore_ascii_case(".git")
            }))
}

fn bounded_text(s: &str) -> bool {
    !s.is_empty() && s.len() <= 4096 && !s.contains('\0')
}

fn executable(s: &str) -> bool {
    // Intentionally omit the legacy Python interpreter: this candidate
    // is for a Rust-only tooling migration. Not a sandbox or safety claim.
    matches!(s, "mvn" | "cmake" | "ctest" | "cargo" | "node" | "dotnet" | "g++" | "clang++")
        || s.strip_prefix("/tmp/ores-").is_some_and(|tail| {
            !tail.is_empty()
                && tail.bytes().all(|b| b.is_ascii_alphanumeric() || b"_.-".contains(&b))
        })
}

fn maven_argv(argv: &[String]) -> bool {
    argv.iter().any(|a| a == "-o" || a == "--offline")
        && argv.iter().any(|a| a == "-C" || a == "--strict-checksums")
        && argv[1..].iter().all(|arg| {
            !["-s", "-gs", "-f"].iter().any(|p| arg.starts_with(p))
                && !["--settings", "--global-settings", "--file"].iter()
                    .any(|p| arg == p || arg.strip_prefix(p).is_some_and(|s| s.starts_with('=')))
                && !["-Dmaven.repo.local", "-DskipTests", "-Dmaven.test.skip", "-DskipITs"].iter()
                    .any(|p| arg == p || arg.strip_prefix(p).is_some_and(|s| s.starts_with('=')))
        })
}

fn parse_command(v: &Value) -> Result<Command, Denial> {
    let o = object(v)?;
    fields(o, &["argv", "cwd", "timeout_seconds"], &["stdout_contains"])?;
    let argv = o["argv"].as_array().filter(|a| (1..=64).contains(&a.len())).ok_or(Denial::Shape)?;
    let argv: Vec<String> = argv.iter().map(|v| {
        v.as_str().filter(|s| bounded_text(s)).map(str::to_owned).ok_or(Denial::Shape)
    }).collect::<Result<_, _>>()?;
    if !executable(&argv[0]) || (argv[0] == "mvn" && !maven_argv(&argv)) {
        return Err(Denial::Unauthorized);
    }
    let cwd = string(o, "cwd")?;
    if !path_ok(cwd, true) {
        return Err(Denial::Pin);
    }
    let timeout_seconds = o["timeout_seconds"].as_u64()
        .filter(|n| (1..=1800).contains(n)).ok_or(Denial::Bounds)?;
    let stdout_contains = match o.get("stdout_contains") {
        None | Some(Value::Null) => None,
        Some(Value::String(s)) if bounded_text(s) => Some(s.clone()),
        _ => return Err(Denial::Shape),
    };
    Ok(Command { argv, cwd: cwd.to_owned(), timeout_seconds, stdout_contains })
}

fn artifact(s: &str) -> bool {
    let p: Vec<_> = s.split(':').collect();
    s.len() <= 256 && (3..=5).contains(&p.len()) && p.iter().all(|s| {
        !s.is_empty() && s.bytes().all(|b| b.is_ascii_alphanumeric() || b"_.-".contains(&b))
    })
}

pub fn reviewed_plan(raw: &[u8], source_pr: u64) -> Result<ReviewedPlan, Denial> {
    if raw.len() > MAX_PLAN {
        return Err(Denial::Bounds);
    }
    let doc = strict_metadata(raw)?;
    let o = object(&doc)?;
    fields(o, &["schema", "source_repo", "allowed_prs", "commands"], &[
        "required_source_blobs", "required_source_head_sha",
        "required_source_root_tree_sha", "maven_pom_blob_sha", "maven_prefetch_artifacts",
    ])?;
    if string(o, "schema")? != SCHEMA || string(o, "source_repo")? != LEGACY_SOURCE {
        return Err(Denial::Identity);
    }
    pr_set(&o["allowed_prs"], source_pr)?;
    let snapshot = match (
        optional_pin(o, "required_source_head_sha")?,
        optional_pin(o, "required_source_root_tree_sha")?,
    ) {
        (None, None) => None,
        (Some(h), Some(t)) => Some((h, t)),
        _ => return Err(Denial::Pin),
    };
    let mut required_blobs = BTreeMap::new();
    if let Some(v) = o.get("required_source_blobs") {
        let pins = object(v)?;
        if pins.len() > MAX_FILES {
            return Err(Denial::Bounds);
        }
        for (p, v) in pins {
            if !path_ok(p, false) {
                return Err(Denial::Pin);
            }
            required_blobs.insert(p.clone(), sha(v.as_str().ok_or(Denial::Pin)?)?);
        }
    }
    let commands = o["commands"].as_array()
        .filter(|v| (1..=16).contains(&v.len())).ok_or(Denial::Shape)?
        .iter().map(parse_command).collect::<Result<Vec<_>, _>>()?;
    let uses_maven = commands.iter().any(|c| c.argv[0] == "mvn");
    if let Some(pom) = optional_pin(o, "maven_pom_blob_sha")? {
        if !uses_maven || required_blobs.get("pom.xml").is_some_and(|old| old != &pom) {
            return Err(Denial::Pin);
        }
        required_blobs.insert("pom.xml".to_owned(), pom);
    }
    if required_blobs.len() > MAX_FILES {
        return Err(Denial::Bounds);
    }
    if uses_maven && !required_blobs.contains_key("pom.xml") {
        return Err(Denial::Pin);
    }
    let mut maven_prefetch = Vec::new();
    if let Some(v) = o.get("maven_prefetch_artifacts").filter(|v| !v.is_null()) {
        let list = v.as_array().filter(|a| a.len() <= 16).ok_or(Denial::Shape)?;
        let mut seen = BTreeSet::new();
        for v in list {
            let s = v.as_str().filter(|s| artifact(s)).ok_or(Denial::Shape)?;
            if !uses_maven || !seen.insert(s) {
                return Err(Denial::Unauthorized);
            }
            maven_prefetch.push(s.to_owned());
        }
    }
    Ok(ReviewedPlan { commands, required_blobs, snapshot, maven_prefetch })
}

/// Compare already authenticated Git metadata, never infer it from names.
/// Require the actual head AND tree even if the optional plan pins are absent.
/// Duplicate actual paths deny instead of last-entry-wins. No bytes are hashed
/// here; the caller must verify Git object identity and modes independently.
pub fn verify_snapshot(
    plan: &ReviewedPlan,
    actual_head: &str,
    actual_tree: &str,
    actual_blobs: &[(&str, &str)],
) -> Result<(), Denial> {
    admission::valid_sha(actual_head).map_err(|_| Denial::Pin)?;
    admission::valid_sha(actual_tree).map_err(|_| Denial::Pin)?;
    if plan.snapshot.as_ref().is_some_and(|(h, t)| h != actual_head || t != actual_tree) {
        return Err(Denial::Pin);
    }
    if actual_blobs.len() > MAX_FILES {
        return Err(Denial::Bounds);
    }
    let mut actual = BTreeMap::new();
    for &(path, digest) in actual_blobs {
        if !path_ok(path, false) || admission::valid_sha(digest).is_err()
            || actual.insert(path, digest).is_some() {
            return Err(Denial::Pin);
        }
    }
    for (p, digest) in &plan.required_blobs {
        if actual.get(p.as_str()).copied() != Some(digest.as_str()) {
            return Err(Denial::Pin);
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn sample() -> Value {
        json!({"schema":SCHEMA,"source_repo":LEGACY_SOURCE,"allowed_prs":[7,8],
            "commands":[{"argv":["cargo","test","--locked"],"cwd":".","timeout_seconds":120,
                "stdout_contains":"test result: ok"}],
            "required_source_blobs":{"src/lib.rs":"c".repeat(40)},
            "required_source_head_sha":"a".repeat(40),
            "required_source_root_tree_sha":"b".repeat(40)})
    }
    fn parse(v: &Value, pr: u64) -> Result<ReviewedPlan, Denial> {
        reviewed_plan(&serde_json::to_vec(v).unwrap(), pr)
    }

    #[test]
    fn exact_snapshot_conjunction_exhaustive() {
        let plan = parse(&sample(),7).unwrap();
        let a="a".repeat(40); let b="b".repeat(40); let c="c".repeat(40); let d="d".repeat(40);
        let mut cases=0;
        for head in [&a,&d] {
            for tree in [&b,&d] {
                for blobs in [
                    vec![("src/lib.rs",c.as_str())],
                    vec![("src/lib.rs",d.as_str())],
                    vec![],
                    vec![("src/lib.rs",c.as_str()),("src/lib.rs",c.as_str())],
                    vec![("src/lib.rs",c.as_str()),("src/lib.rs",d.as_str())],
                    vec![("src/lib.rs",c.as_str()),("other",d.as_str())],
                ] {
                    let valid = head==&a && tree==&b &&
                        (blobs==vec![("src/lib.rs",c.as_str())] ||
                         blobs==vec![("src/lib.rs",c.as_str()),("other",d.as_str())]);
                    assert_eq!(verify_snapshot(&plan,head,tree,&blobs).is_ok(),valid);
                    cases+=1;
                }
            }
        }
        assert_eq!(cases,24);
        let mut v=sample();v.as_object_mut().unwrap().remove("required_source_root_tree_sha");
        assert_eq!(parse(&v,7),Err(Denial::Pin));
        let mut v=sample();v["required_source_head_sha"]=Value::Null;
        assert_eq!(parse(&v,7),Err(Denial::Pin));
    }

    #[test]
    fn commands_and_timeouts_are_bounded() {
        let mut cases=0;
        for exe in ["cargo","node","mvn","sh","/tmp/ores-check","/tmp/ores-","../cargo"] {
            for cwd in [".","src","/src","src/../x","src//x",".GIT","src\\x"] {
                for timeout in [0,1,1800,1801] {
                    let mut v=sample();
                    v["commands"]=json!([{"argv":[exe,"test"],"cwd":cwd,"timeout_seconds":timeout}]);
                    let expected=matches!(exe,"cargo"|"node"|"/tmp/ores-check")
                        && matches!(cwd,"."|"src") && (1..=1800).contains(&timeout);
                    assert_eq!(parse(&v,7).is_ok(),expected,"{exe} {cwd} {timeout}");
                    cases+=1;
                }
            }
        }
        assert_eq!(cases,196);
        for argv in [json!([]),json!(["cargo",""]),json!(["cargo","a\u{0}b"]),json!(vec!["cargo";65]),json!(["cargo","x".repeat(4097)])] {
            let mut v=sample();v["commands"][0]["argv"]=argv;
            assert!(parse(&v,7).is_err());
        }
        let mut v=sample();v["commands"][0]["timeout_seconds"]=json!(true);
        assert!(parse(&v,7).is_err());
        let mut v=sample();v["commands"]=json!(vec![v["commands"][0].clone();17]);
        assert!(parse(&v,7).is_err());
    }

    #[test]
    fn maven_gate_conjunction_and_override_mutations() {
        let mut cases=0;
        for offline in [false,true] {
            for checksums in [false,true] {
                for pom in [false,true] {
                    for override_arg in [None,Some("-s"),Some("-sother"),Some("-gsconfig"),
                        Some("-f"),Some("--settings=x"),Some("--global-settings"),Some("--file=x"),
                        Some("-Dmaven.repo.local=x"),Some("-DskipTests"),Some("-Dmaven.test.skip=true"),
                        Some("-DskipITs=true")] {
                        let mut v=sample();
                        let mut args=vec!["mvn","test"];
                        if offline {args.push("-o");}
                        if checksums {args.push("-C");}
                        if let Some(arg)=override_arg {args.push(arg);}
                        v["commands"][0]["argv"]=json!(args);
                        if pom {v["maven_pom_blob_sha"]=json!("d".repeat(40));}
                        assert_eq!(parse(&v,7).is_ok(),offline&&checksums&&pom&&override_arg.is_none());
                        cases+=1;
                    }
                }
            }
        }
        assert_eq!(cases,96);
        let mut v=sample();v["commands"][0]["argv"]=json!(["mvn","--offline","--strict-checksums","test"]);
        v["maven_pom_blob_sha"]=json!("d".repeat(40));
        v["maven_prefetch_artifacts"]=json!(["org.example:thing:1.0"]);
        assert!(parse(&v,7).is_ok());
        for extras in [json!(["g:a:v","g:a:v"]),json!(["g::v"]),json!(["g:a"]),json!(["g:a:v:x:y:z"]),json!(vec!["g:a:v";17])] {
            v["maven_prefetch_artifacts"]=extras;
            assert!(parse(&v,7).is_err());
        }
        v["maven_prefetch_artifacts"]=Value::Null;
        v["required_source_blobs"]["pom.xml"]=json!("e".repeat(40));
        assert_eq!(parse(&v,7),Err(Denial::Pin));
    }

    #[test]
    fn identity_path_and_json_mutations_fail_closed() {
        for pr in [0,6,9] { assert!(parse(&sample(),pr).is_err()); }
        let mut v=sample();v["source_repo"]=json!("atto-lang/atto-source.js");
        assert_eq!(parse(&v,7),Err(Denial::Identity));
        for path in ["/a","a//b","a/../b","a/.git/b","a/.GIT/b","a\\b","./a","a\u{0}b"] {
            let mut v=sample();v["required_source_blobs"]=json!({(path):"c".repeat(40)});
            assert!(parse(&v,7).is_err());
        }
        let mut v=sample();v["maven_prefetch_artifacts"]=json!(["g:a:v"]);
        assert!(parse(&v,7).is_err());
        let mut v=sample();v["maven_pom_blob_sha"]=json!("c".repeat(40));
        assert!(parse(&v,7).is_err());
        let raw=serde_json::to_string(&sample()).unwrap();
        let duplicate=raw.replacen("\"allowed_prs\":","\"allowed_prs\":[7],\"allowed_prs\":",1);
        assert_eq!(reviewed_plan(duplicate.as_bytes(),7),Err(Denial::Json));
        assert_eq!(reviewed_plan(&vec![b' ';MAX_PLAN+1],7),Err(Denial::Bounds));
    }
}
