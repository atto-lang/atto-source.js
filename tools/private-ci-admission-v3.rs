//! Source-free, dependency-free first stage of private CI publisher migration.
//! These validators classify protected metadata; they do not grant authority,
//! perform network I/O, publish objects, run commands, or replace the publisher.
use std::collections::BTreeSet;

#[derive(Debug, PartialEq, Eq)]
pub enum Denial {
    Bytes,
    Bounds,
    Name,
    Entry,
    Duplicate,
    Absent,
    Path,
    Sha,
    Owners,
}

pub fn canonical_lines(raw: &[u8], limit: usize) -> Result<Vec<&str>, Denial> {
    if raw.len() > limit {
        return Err(Denial::Bounds);
    }
    if raw.iter().any(|&b| b != b'\n' && !(32..=126).contains(&b)) {
        return Err(Denial::Bytes);
    }
    Ok(std::str::from_utf8(raw).map_err(|_| Denial::Bytes)?.split('\n').collect())
}

fn component(s: &str) -> bool {
    let mut b = s.bytes();
    b.next().is_some_and(|c| c.is_ascii_alphanumeric())
        && b.all(|c| c.is_ascii_alphanumeric() || b"_.-".contains(&c))
}
pub fn repository_name(s: &str) -> bool {
    s.split_once('/').is_some_and(|(a, b)| component(a) && component(b))
}

pub fn valid_sha(s: &str) -> Result<&str, Denial> {
    if s.len() == 40 && s.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b)) {
        Ok(s)
    } else {
        Err(Denial::Sha)
    }
}

pub fn protected_allowlist(raw: &[u8], repository: &str) -> Result<u128, Denial> {
    // Legacy grammar: one space, 1..20 canonical positive decimal digits.
    // u128 avoids silently truncating the legacy Python integer domain.
    if !repository_name(repository) {
        return Err(Denial::Name);
    }
    let mut names = BTreeSet::new();
    let mut ids = BTreeSet::new();
    let mut selected = None;
    for line in canonical_lines(raw, 64 * 1024)? {
        if line.is_empty() || line.starts_with('#') {
            continue;
        }
        let (name, id) = line.split_once(' ').ok_or(Denial::Entry)?;
        if !repository_name(name)
            || id.is_empty()
            || id.len() > 20
            || id.starts_with('0')
            || !id.bytes().all(|b| b.is_ascii_digit())
        {
            return Err(Denial::Entry);
        }
        let id = id.parse::<u128>().map_err(|_| Denial::Entry)?;
        let folded = name.to_ascii_lowercase();
        if !names.insert(folded) || !ids.insert(id) {
            return Err(Denial::Duplicate);
        }
        if name.eq_ignore_ascii_case(repository) {
            selected = Some(id);
        }
    }
    // Do not return early: malformed or duplicated later entries deny selection.
    selected.ok_or(Denial::Absent)
}

pub fn safe_path<'a>(value: &'a str, prefix: &str, suffix: &str) -> Result<&'a str, Denial> {
    if value.is_empty()
        || !value.starts_with(prefix)
        || !value.ends_with(suffix)
        || !value.bytes().all(|b| b.is_ascii_alphanumeric() || b"._/-".contains(&b))
        || value.split('/').any(|part| {
            part.is_empty() || part == "." || part == ".." || part.eq_ignore_ascii_case(".git")
        })
    {
        Err(Denial::Path)
    } else {
        Ok(value)
    }
}

const SOURCE_OWNERS: [&str; 4] = [
    "/.github/workflows/ @ORESoftware",
    "/.github/CODEOWNERS @ORESoftware",
    "/.github/private-ci-approved-repositories.txt @ORESoftware",
    "/scripts/ @ORESoftware",
];
const CARRIER_OWNERS: [&str; 3] = [
    "* @ORESoftware",
    "/.github/ @ORESoftware",
    "/.github/CODEOWNERS @ORESoftware",
];

fn owner_rules(raw: &[u8]) -> Result<Vec<&str>, Denial> {
    Ok(canonical_lines(raw, 64 * 1024)?
        .into_iter()
        .map(str::trim)
        .filter(|line| !line.is_empty() && !line.starts_with('#'))
        .collect())
}
pub fn source_owners(raw: &[u8]) -> Result<(), Denial> {
    let rules: BTreeSet<_> = owner_rules(raw)?.into_iter().collect();
    if SOURCE_OWNERS.iter().all(|rule| rules.contains(rule)) {
        Ok(())
    } else {
        Err(Denial::Owners)
    }
}
pub fn carrier_owners(raw: &[u8]) -> Result<(), Denial> {
    if owner_rules(raw)? == CARRIER_OWNERS {
        Ok(())
    } else {
        Err(Denial::Owners)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn real_protected_policy_is_deny_all_and_source_owners_are_present() {
        let policy = include_bytes!("../.github/private-ci-approved-repositories.txt");
        assert_eq!(protected_allowlist(policy, "example/carrier"), Err(Denial::Absent));
        assert_eq!(source_owners(include_bytes!("../.github/CODEOWNERS")), Ok(()));
    }

    #[test]
    fn every_byte_class_is_checked_before_records() {
        for b in 0u8..=255 {
            assert_eq!(canonical_lines(&[b], 1).is_ok(), b == 10 || (32..=126).contains(&b));
        }
        assert_eq!(canonical_lines(b"xx", 1), Err(Denial::Bounds));
        assert_eq!(protected_allowlist(&vec![b'#'; 65537], "a/b"), Err(Denial::Bounds));
    }

    #[test]
    fn allowlist_is_exact_and_full_scan() {
        assert_eq!(protected_allowlist(b"# approved\nOrg/Repo 99999999999999999999\n", "org/repo"), Ok(99999999999999999999));
        assert_eq!(protected_allowlist(b"org/repo 1\nORG/REPO 2\n", "org/repo"), Err(Denial::Duplicate));
        assert_eq!(protected_allowlist(b"org/repo 1\nother/repo 1\n", "org/repo"), Err(Denial::Duplicate));
        for bad in [
            "other/repo 0", "other/repo 01", "other/repo +1", "other/repo  1",
            "other/repo 1 ", "other/repo 100000000000000000000", "other/repo 1 extra",
            "other//repo 2", " other/repo 2", "other/repo\t2", "other/repo 2\r",
        ] {
            let input = format!("org/repo 1\n{bad}\n");
            assert!(protected_allowlist(input.as_bytes(), "org/repo").is_err(), "{bad}");
        }
        assert_eq!(protected_allowlist(b"other/repo 1\n", "org/repo"), Err(Denial::Absent));
    }

    #[test]
    fn exhaustive_two_record_alias_and_duplicate_model() {
        let names = ["a/b", "A/b", "a/B", "c/d", "C/D"];
        let ids = ["1", "2", "3"];
        let mut cases = 0;
        for a in names {
            for b in names {
                for x in ids {
                    for y in ids {
                        for target in names {
                            let doc = format!("{a} {x}\n{b} {y}\n");
                            // Independent finite oracle: first three labels are
                            // identity 0, last two identity 1.
                            let identity = |n: &str| if n == "c/d" || n == "C/D" { 1 } else { 0 };
                            let expected = if identity(a) == identity(b) || x == y {
                                Err(Denial::Duplicate)
                            } else if identity(target) == identity(a) {
                                Ok(x.parse::<u128>().unwrap())
                            } else {
                                Ok(y.parse::<u128>().unwrap())
                            };
                            assert_eq!(protected_allowlist(doc.as_bytes(), target), expected);
                            cases += 1;
                        }
                    }
                }
            }
        }
        assert_eq!(cases, 1125);
    }

    #[test]
    fn workflow_and_plan_paths_reject_aliases() {
        for prefix in [".github/workflows/", "ci/test-plans/"] {
            let suffix = if prefix.starts_with('.') { ".yml" } else { ".json" };
            for good in ["ok", "nested/ok", "a-b_0.1"] {
                let path = format!("{prefix}{good}{suffix}");
                assert_eq!(safe_path(&path, prefix, suffix), Ok(path.as_str()));
            }
            for bad in ["../ok", "./ok", "x//ok", "x/../ok", ".git/ok", ".GIT/ok", "x\\ok", "x ok", "x%2fok", "/ok"] {
                let path = format!("{prefix}{bad}{suffix}");
                assert_eq!(safe_path(&path, prefix, suffix), Err(Denial::Path), "{path}");
            }
        }
    }

    #[test]
    fn sha_ascii_lower_hex_only() {
        assert!(valid_sha(&"a".repeat(40)).is_ok());
        for b in 0u8..=127 {
            let s = format!("{}{}", "0".repeat(39), char::from(b));
            assert_eq!(valid_sha(&s).is_ok(), b.is_ascii_digit() || (b'a'..=b'f').contains(&b));
        }
        for n in [0, 39, 41, 64] {
            assert_eq!(valid_sha(&"0".repeat(n)), Err(Denial::Sha));
        }
    }

    #[test]
    fn owner_rules_require_exact_carrier_order_and_all_source_boundaries() {
        let canonical = CARRIER_OWNERS.join("\n");
        assert_eq!(carrier_owners(canonical.as_bytes()), Ok(()));
        for (i, &rule) in CARRIER_OWNERS.iter().enumerate() {
            let mut missing = CARRIER_OWNERS.to_vec();
            missing.remove(i);
            assert_eq!(carrier_owners(missing.join("\n").as_bytes()), Err(Denial::Owners));
            let mut extra = CARRIER_OWNERS.to_vec();
            extra.insert(i, rule);
            assert_eq!(carrier_owners(extra.join("\n").as_bytes()), Err(Denial::Owners));
        }
        for i in 0..4 {
            let mut missing = SOURCE_OWNERS.to_vec();
            missing.remove(i);
            assert_eq!(source_owners(missing.join("\n").as_bytes()), Err(Denial::Owners));
        }
        let mut reordered = CARRIER_OWNERS;
        reordered.swap(0, 1);
        assert_eq!(carrier_owners(reordered.join("\n").as_bytes()), Err(Denial::Owners));
    }
}
