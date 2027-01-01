use std::{
    collections::BTreeMap,
    env, fs,
    path::Path,
    process::{self, Command},
};

/// Existing Python debt, one `path<TAB>fingerprint` per line. It may only shrink.
/// Without this file every violation fails the check.
const BASELINE: &str = "tools/python-debt-baseline.tsv";

fn forbidden_path(path: &str) -> bool {
    let p = path.to_ascii_lowercase();
    let file = p.rsplit('/').next().unwrap_or(&p);
    p.ends_with(".py")
        || p.ends_with(".pyi")
        || p.ends_with(".pyw")
        || p.ends_with(".ipynb")
        || file == "pipfile"
        || file == "pipfile.lock"
        || file == "poetry.lock"
        || file == "pyproject.toml"
        || file == "uv.lock"
        || file == "setup.py"
        || file == "tox.ini"
        || file == ".python-version"
        || file == "pdm.lock"
        || (file.starts_with("requirements") && file.ends_with(".txt"))
}

fn is_execution_surface(path: &str) -> bool {
    let p = path.to_ascii_lowercase();
    let file = p.rsplit('/').next().unwrap_or(&p);
    (p.starts_with(".github/workflows/") && (p.ends_with(".yaml") || p.ends_with(".yml")))
        || (p.starts_with(".github/actions/") && (p.ends_with(".yaml") || p.ends_with(".yml")))
        || file == "makefile"
        || file == "justfile"
        || p.ends_with(".sh")
        || p.ends_with(".bash")
        || p.ends_with(".zsh")
}

fn forbidden_execution_line(line: &str) -> bool {
    let l = line.trim().to_ascii_lowercase();
    if l.starts_with('#') {
        return false;
    }
    [
        "actions/setup-python@",
        "python -m ",
        "python3 -m ",
        "python -c ",
        "python3 -c ",
        "python ",
        "python3 ",
        "pypy ",
        "pypy3 ",
        "pip install",
        "pip3 install",
        "uv run ",
        "pytest ",
        "poetry run ",
        "pdm run ",
    ]
    .iter()
    .any(|needle| l.contains(needle))
}

fn python_shebang(body: &str) -> bool {
    let first = body
        .lines()
        .next()
        .unwrap_or("")
        .trim()
        .to_ascii_lowercase();
    first.starts_with("#!")
        && (first.contains("/python")
            || first.contains("env python")
            || first.contains("env -s python")
            || first.contains("/pypy")
            || first.contains("env pypy"))
}

struct Violation {
    message: String,
    /// The offending line, or the Git blob ID when the whole file is the problem.
    /// Line numbers are left out so that unrelated edits do not change it.
    fingerprint: String,
}

fn violations(path: &str, blob: &str, body: &str) -> Vec<Violation> {
    let mut found = Vec::new();
    let whole_file = |message: &str| Violation {
        message: message.to_string(),
        fingerprint: format!("blob {blob}"),
    };
    if forbidden_path(path) {
        found.push(whole_file(
            "Python source, notebook, dependency manifest, or environment file",
        ));
    }
    if python_shebang(body) {
        found.push(whole_file("Python/PyPy shebang"));
    }
    if is_execution_surface(path) {
        for (index, line) in body.lines().enumerate() {
            if forbidden_execution_line(line) {
                found.push(Violation {
                    message: format!("Python tooling invocation at line {}", index + 1),
                    fingerprint: format!("line {}", line.trim().replace('\t', " ")),
                });
            }
        }
    }
    found
}

/// Counts each entry, because one file may repeat the same line.
fn parse_baseline(text: &str) -> Result<BTreeMap<String, usize>, String> {
    let mut entries = BTreeMap::new();
    for (index, line) in text.lines().enumerate() {
        if line.is_empty() || line.starts_with('#') {
            continue;
        }
        let valid = line.split_once('\t').is_some_and(|(path, fingerprint)| {
            !path.is_empty()
                && (fingerprint.starts_with("blob ") || fingerprint.starts_with("line "))
        });
        if !valid {
            return Err(format!("{BASELINE}:{}: malformed entry", index + 1));
        }
        *entries.entry(line.to_string()).or_insert(0) += 1;
    }
    Ok(entries)
}

/// Uses up one matching baseline entry. Returns false when the violation is new.
fn take_known(baseline: &mut BTreeMap<String, usize>, entry: &str) -> bool {
    match baseline.get_mut(entry) {
        Some(count) if *count > 0 => {
            *count -= 1;
            true
        }
        _ => false,
    }
}

/// Entries that `current` has and `base` does not, so nobody can list new debt as old.
fn added_entries(base: &BTreeMap<String, usize>, current: &BTreeMap<String, usize>) -> Vec<String> {
    current
        .iter()
        .filter(|(entry, count)| **count > base.get(*entry).copied().unwrap_or(0))
        .map(|(entry, _)| entry.clone())
        .collect()
}

/// Reads the baseline at `revision`. Returns None when that revision has no baseline yet.
fn baseline_at(root: &str, revision: &str) -> Result<Option<BTreeMap<String, usize>>, String> {
    let git = |args: &[&str]| {
        Command::new("git")
            .args(["-C", root])
            .args(args)
            .output()
            .map_err(|error| format!("git: {error}"))
    };
    let listed = git(&[
        "ls-tree",
        "--name-only",
        "--full-tree",
        revision,
        "--",
        BASELINE,
    ])?;
    if !listed.status.success() {
        return Err(format!("cannot read base revision {revision}"));
    }
    if listed.stdout.is_empty() {
        return Ok(None);
    }
    let shown = git(&["show", &format!("{revision}:{BASELINE}")])?;
    if !shown.status.success() {
        return Err(format!("cannot read {BASELINE} at {revision}"));
    }
    parse_baseline(&String::from_utf8_lossy(&shown.stdout)).map(Some)
}

fn main() {
    let root = env::args().nth(1).unwrap_or_else(|| ".".to_string());
    let options: Vec<String> = env::args().skip(2).collect();
    let (print_baseline, base) = match options
        .iter()
        .map(String::as_str)
        .collect::<Vec<_>>()
        .as_slice()
    {
        [] => (false, None),
        ["--print-baseline"] => (true, None),
        ["--base", revision] => (false, Some(revision.to_string())),
        _ => {
            eprintln!("usage: no-python-check [root] [--print-baseline | --base <revision>]");
            process::exit(2);
        }
    };
    let output = Command::new("git")
        .args(["-C", &root, "ls-files", "--stage", "-z"])
        .output()
        .expect("git must be installed");
    if !output.status.success() {
        eprintln!("git ls-files failed");
        process::exit(2);
    }

    let mut baseline = match fs::read_to_string(Path::new(&root).join(BASELINE)) {
        Ok(text) => parse_baseline(&text).unwrap_or_else(|problem| {
            eprintln!("{problem}");
            process::exit(2);
        }),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => BTreeMap::new(),
        Err(error) => {
            eprintln!("{BASELINE}: {error}");
            process::exit(2);
        }
    };

    let mut added = 0usize;
    if let Some(revision) = base {
        match baseline_at(&root, &revision) {
            Ok(Some(previous)) => {
                for entry in added_entries(&previous, &baseline) {
                    eprintln!(
                        "{BASELINE}: entries may only be removed, but this was added: {entry}"
                    );
                    added += 1;
                }
            }
            Ok(None) => println!("{revision} has no {BASELINE}; accepting it as the first one"),
            Err(problem) => {
                eprintln!("{problem}");
                process::exit(2);
            }
        }
    }

    let (mut new, mut known) = (0usize, 0usize);
    for raw in output
        .stdout
        .split(|byte| *byte == 0)
        .filter(|v| !v.is_empty())
    {
        // Each record is `<mode> <blob> <stage><TAB><path>`.
        let record = String::from_utf8_lossy(raw);
        let Some((meta, name)) = record.split_once('\t') else {
            eprintln!("unexpected git ls-files record: {record}");
            process::exit(2);
        };
        let blob = meta.split(' ').nth(1).unwrap_or_default();
        let file = Path::new(&root).join(name);

        // Path-only checks still apply even when the content is binary or unreadable.
        let body = fs::read_to_string(&file).unwrap_or_default();
        for problem in violations(name, blob, &body) {
            let entry = format!("{name}\t{}", problem.fingerprint);
            if print_baseline {
                println!("{entry}");
            } else if take_known(&mut baseline, &entry) {
                known += 1;
            } else {
                eprintln!("{name}: {}", problem.message);
                new += 1;
            }
        }
    }
    if print_baseline {
        return;
    }

    let mut stale = 0usize;
    for (entry, count) in baseline.iter().filter(|(_, count)| **count > 0) {
        eprintln!("{BASELINE}: remove {count} stale entry: {entry}");
        stale += count;
    }
    if new > 0 || stale > 0 || added > 0 {
        eprintln!(
            "{new} new Python policy violation(s), {stale} stale and {added} added baseline entries"
        );
        process::exit(1);
    }
    println!("No new Python tooling. Existing violations still to port to Rust: {known}");
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn blocks_python_assets_and_manifests() {
        for path in [
            "tool/doit.py",
            "tool/doit.pyw",
            "types/x.pyi",
            "tests/a.ipynb",
            "pyproject.toml",
            "requirements-dev.txt",
            "Pipfile.lock",
            ".python-version",
            "tox.ini",
        ] {
            assert!(forbidden_path(path), "must reject {path}");
        }
        assert!(!forbidden_path("README.md"));
        assert!(!forbidden_path("src/main.rs"));
    }

    #[test]
    fn recognizes_execution_surfaces() {
        assert!(is_execution_surface(".github/workflows/ci.yml"));
        assert!(is_execution_surface(".github/actions/check/action.yaml"));
        assert!(is_execution_surface("scripts/check.sh"));
        assert!(is_execution_surface("Makefile"));
        assert!(is_execution_surface("justfile"));
        assert!(!is_execution_surface("docs/policy.md"));
    }

    #[test]
    fn blocks_python_ci_invocations() {
        assert!(forbidden_execution_line("- uses: actions/setup-python@v5"));
        assert!(forbidden_execution_line("- run: python3 -m pytest"));
        assert!(forbidden_execution_line("pip install -r requirements.txt"));
        assert!(forbidden_execution_line("uv run tool.py"));
        assert!(!forbidden_execution_line("- run: cargo test"));
    }

    #[test]
    fn blocks_extensionless_python_scripts() {
        assert!(python_shebang("#!/usr/bin/env python3\nprint('x')"));
        assert!(python_shebang("#!/usr/bin/python\nprint('x')"));
        assert!(python_shebang("#!/usr/bin/env pypy3\nprint('x')"));
        assert!(!python_shebang("#!/usr/bin/env bash\necho ok"));
    }

    #[test]
    fn prose_is_not_treated_as_execution() {
        let body = "Python is prohibited; replace Python tooling with Rust.";
        assert!(violations("README.md", "b1", body).is_empty());
    }

    fn entry(path: &str, blob: &str, body: &str) -> String {
        let found = violations(path, blob, body);
        format!("{path}\t{}", found[0].fingerprint)
    }

    #[test]
    fn known_violation_survives_unrelated_edits() {
        let before = entry(".github/workflows/a.yml", "b1", "  run: python3 x.py");
        let after = entry(
            ".github/workflows/a.yml",
            "b2",
            "name: a\n\n  run: python3 x.py",
        );
        assert_eq!(before, after);
        let mut baseline = parse_baseline(&before).unwrap();
        assert!(take_known(&mut baseline, &after));
    }

    #[test]
    fn new_changed_and_repeated_violations_are_not_known() {
        let text = format!(
            "# comment\n{}\n{}\n",
            entry("a.py", "b1", ""),
            entry("x.sh", "b1", "python3 old.py")
        );
        let mut baseline = parse_baseline(&text).unwrap();
        assert!(!take_known(&mut baseline, &entry("a.py", "b2", "")));
        assert!(!take_known(&mut baseline, &entry("b.py", "b1", "")));
        assert!(!take_known(
            &mut baseline,
            &entry("x.sh", "b1", "python3 new.py")
        ));
        assert!(take_known(&mut baseline, &entry("a.py", "b1", "")));
        assert!(!take_known(&mut baseline, &entry("a.py", "b1", "")));
    }

    #[test]
    fn baseline_entries_may_only_be_removed() {
        let base = parse_baseline("a.py\tblob b1\nx.sh\tline python3 a.py\n").unwrap();
        let smaller = parse_baseline("a.py\tblob b1\n").unwrap();
        assert!(added_entries(&base, &base).is_empty());
        assert!(added_entries(&base, &smaller).is_empty());
        for extra in [
            "b.py\tblob b2",
            "a.py\tblob b2",
            "x.sh\tline python3 a.py\nx.sh\tline python3 a.py",
        ] {
            let grown = parse_baseline(extra).unwrap();
            assert_eq!(
                added_entries(&base, &grown).len(),
                1,
                "must reject {extra:?}"
            );
        }
    }

    #[test]
    fn malformed_baseline_is_rejected() {
        for text in ["a.py", "a.py\t", "\tblob b1", "a.py\tanything"] {
            assert!(parse_baseline(text).is_err(), "must reject {text:?}");
        }
    }
}
