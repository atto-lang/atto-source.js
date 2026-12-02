// Source-free regression for the intentionally disabled legacy dispatcher.
// No credentials, repository transfer, or network access is needed.
use std::{path::Path, process::Command};

const DENIAL: &str =
    "PRIVATE_CI_DESTINATION_REJECTED: no authorized private CI carrier; reviewed replacement required\n";

#[test]
fn policy_has_no_active_destination_or_carrier_contract() {
    let allowlist = include_str!("../.github/private-ci-approved-repositories.txt");
    assert!(allowlist.len() <= 65536);
    assert!(allowlist.lines().all(|line| {
        let line = line.trim_matches([' ', '\t']);
        line.is_empty() || line.starts_with('#')
    }));
    assert_eq!(
        include_str!("../scripts/private-ci-carrier-contracts.json"),
        "{\n  \"schema\": 1,\n  \"carriers\": {}\n}\n"
    );
}

#[test]
fn legacy_entrypoint_denies_every_invocation() {
    let path = Path::new("scripts/run-in-private-ci-destination.sh");
    let full_sha = "a".repeat(40);
    let large = "a".repeat(65536);
    let cases: &[&[&str]] = &[
        &[],
        &["--help"],
        &[
            "example/carrier", "--source-pr", "1", "--source-commit",
            &full_sha, "--test-plan", "ci/test-plans/test.json",
        ],
        &["example/carrier", "--source-pr", "0"],
        &["--", "; echo unexpected"],
        &["", "\n", &large],
    ];
    for args in cases {
        let output = Command::new("/bin/bash")
            .arg(path)
            .args(*args)
            .env_clear()
            .env("PATH", "/nonexistent")
            .output()
            .expect("execute disabled dispatcher");
        assert_eq!(output.status.code(), Some(1));
        assert!(output.stdout.is_empty());
        assert_eq!(output.stderr, DENIAL.as_bytes());
    }
}

#[test]
fn legacy_publisher_is_not_in_the_working_tree() {
    assert!(!Path::new("scripts/publish-private-ci-source-v3.py").exists());
    assert!(!Path::new("scripts/test-publish-private-ci-source-v3.py").exists());
}
