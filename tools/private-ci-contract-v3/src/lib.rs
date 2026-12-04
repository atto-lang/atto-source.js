//! Source-free publisher metadata validation, stage 2.
//! No network, filesystem authority, command execution or export operation.
use serde::de::{self, MapAccess, SeqAccess, Visitor};
use serde::{Deserialize, Deserializer};
use serde_json::{Map, Value};
use std::{collections::BTreeSet, fmt};

#[path = "../../private-ci-admission-v3.rs"]
pub mod admission;
pub mod plan;

const LIMIT: usize = 1024 * 1024;

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Denial {
    Json,
    Bounds,
    Shape,
    Identity,
    Unauthorized,
    Pin,
}

struct Strict(Value);

impl<'de> Deserialize<'de> for Strict {
    fn deserialize<D: Deserializer<'de>>(d: D) -> Result<Self, D::Error> {
        struct V;
        impl<'de> Visitor<'de> for V {
            type Value = Strict;
            fn expecting(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
                f.write_str("unique-key JSON metadata")
            }
            fn visit_bool<E: de::Error>(self, v: bool) -> Result<Strict, E> {
                Ok(Strict(Value::Bool(v)))
            }
            fn visit_i64<E: de::Error>(self, v: i64) -> Result<Strict, E> {
                Ok(Strict(Value::from(v)))
            }
            fn visit_u64<E: de::Error>(self, v: u64) -> Result<Strict, E> {
                Ok(Strict(Value::from(v)))
            }
            fn visit_f64<E: de::Error>(self, _: f64) -> Result<Strict, E> {
                // Contract metadata requires integral identifiers and no floats.
                // Reject rather than round an oversized integer into an identity.
                Err(E::custom("floating or out-of-range number"))
            }
            fn visit_str<E: de::Error>(self, v: &str) -> Result<Strict, E> {
                Ok(Strict(Value::String(v.to_owned())))
            }
            fn visit_string<E: de::Error>(self, v: String) -> Result<Strict, E> {
                Ok(Strict(Value::String(v)))
            }
            fn visit_unit<E: de::Error>(self) -> Result<Strict, E> {
                Ok(Strict(Value::Null))
            }
            fn visit_none<E: de::Error>(self) -> Result<Strict, E> {
                Ok(Strict(Value::Null))
            }
            fn visit_seq<A: SeqAccess<'de>>(self, mut a: A) -> Result<Strict, A::Error> {
                let mut out = Vec::new();
                while let Some(Strict(v)) = a.next_element::<Strict>()? {
                    out.push(v);
                }
                Ok(Strict(Value::Array(out)))
            }
            fn visit_map<A: MapAccess<'de>>(self, mut a: A) -> Result<Strict, A::Error> {
                let mut out = Map::new();
                while let Some((key, Strict(v))) = a.next_entry::<String, Strict>()? {
                    if out.insert(key, v).is_some() {
                        return Err(de::Error::custom("duplicate decoded key"));
                    }
                }
                Ok(Strict(Value::Object(out)))
            }
        }
        d.deserialize_any(V)
    }
}

pub fn strict_metadata(raw: &[u8]) -> Result<Value, Denial> {
    if raw.is_empty() || raw.len() > LIMIT {
        return Err(Denial::Bounds);
    }
    let s = std::str::from_utf8(raw).map_err(|_| Denial::Json)?;
    if s.starts_with('\u{feff}') {
        return Err(Denial::Json);
    }
    let mut d = serde_json::Deserializer::from_str(s);
    // Keep serde_json's default recursion limit enabled.
    let Strict(v) = Strict::deserialize(&mut d).map_err(|_| Denial::Json)?;
    d.end().map_err(|_| Denial::Json)?;
    Ok(v)
}

type Obj = Map<String, Value>;
fn object(v: &Value) -> Result<&Obj, Denial> {
    v.as_object().ok_or(Denial::Shape)
}
fn fields(o: &Obj, required: &[&str], optional: &[&str]) -> Result<(), Denial> {
    if required.iter().all(|k| o.contains_key(*k))
        && o.keys().all(|k| required.contains(&k.as_str()) || optional.contains(&k.as_str()))
    {
        Ok(())
    } else {
        Err(Denial::Shape)
    }
}
fn string<'a>(o: &'a Obj, key: &str) -> Result<&'a str, Denial> {
    o.get(key).and_then(Value::as_str).ok_or(Denial::Shape)
}
fn positive(v: &Value) -> Result<u64, Denial> {
    v.as_u64().filter(|&n| n > 0).ok_or(Denial::Identity)
}
fn pin(o: &Obj, key: &str) -> Result<String, Denial> {
    let s = string(o, key)?;
    admission::valid_sha(s).map_err(|_| Denial::Pin)?;
    Ok(s.to_owned())
}
fn pr_set(v: &Value, pr: u64) -> Result<(), Denial> {
    let list = v.as_array().filter(|a| !a.is_empty()).ok_or(Denial::Shape)?;
    let mut seen = BTreeSet::new();
    for v in list {
        if !seen.insert(positive(v)?) {
            return Err(Denial::Identity);
        }
    }
    if pr == 0 || !seen.contains(&pr) {
        return Err(Denial::Unauthorized);
    }
    Ok(())
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Contract {
    pub repository_id: u64,
    pub base_sha: String,
    pub workflow_path: String,
    pub workflow_blob_sha: String,
    pub test_plan_path: String,
    pub test_plan_blob_sha: String,
    pub review_pr: Option<u64>,
}

/// Parse selected contract metadata and compare it with an independently
/// parsed allowlist ID. This is NOT protected review or live API admission.
pub fn selected_contract(
    raw: &[u8],
    repository: &str,
    allowlist_id: u128,
    source_pr: u64,
    test_plan: &str,
) -> Result<Contract, Denial> {
    if !admission::repository_name(repository) {
        return Err(Denial::Identity);
    }
    let doc = strict_metadata(raw)?;
    let root = object(&doc)?;
    fields(root, &["schema", "carriers"], &[])?;
    if root.get("schema").and_then(Value::as_u64) != Some(1) {
        return Err(Denial::Shape);
    }
    let carriers = object(&root["carriers"])?;
    let selected = object(carriers.get(repository).ok_or(Denial::Unauthorized)?)?;
    fields(selected, &["repository_id", "base_sha", "workflow_path", "workflow_blob_sha", "test_plans"], &["review_pr"])?;
    let repository_id = positive(&selected["repository_id"])?;
    if u128::from(repository_id) != allowlist_id {
        return Err(Denial::Identity);
    }
    let review_pr = match selected.get("review_pr") {
        None | Some(Value::Null) => None,
        Some(v) => Some(positive(v)?),
    };
    let workflow_path = string(selected, "workflow_path")?;
    admission::safe_path(workflow_path, ".github/workflows/", ".yml").map_err(|_| Denial::Pin)?;
    admission::safe_path(test_plan, "ci/test-plans/", ".json").map_err(|_| Denial::Pin)?;
    let plans = object(&selected["test_plans"])?;
    let plan = object(plans.get(test_plan).ok_or(Denial::Unauthorized)?)?;
    fields(plan, &["blob_sha", "allowed_prs"], &[])?;
    pr_set(&plan["allowed_prs"], source_pr)?;
    Ok(Contract {
        repository_id,
        base_sha: pin(selected, "base_sha")?,
        workflow_path: workflow_path.to_owned(),
        workflow_blob_sha: pin(selected, "workflow_blob_sha")?,
        test_plan_path: test_plan.to_owned(),
        test_plan_blob_sha: pin(plan, "blob_sha")?,
        review_pr,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    const REPO: &str = "example/carrier";
    const PLAN: &str = "ci/test-plans/check.json";
    fn sample() -> Value {
        json!({"schema":1,"carriers":{(REPO):{
            "repository_id":17,"base_sha":"a".repeat(40),
            "workflow_path":".github/workflows/check.yml",
            "workflow_blob_sha":"b".repeat(40),"review_pr":9,
            "test_plans":{(PLAN):{"blob_sha":"c".repeat(40),"allowed_prs":[7,8]}}
        }}})
    }
    fn check(v: &Value, id: u128, pr: u64) -> Result<Contract, Denial> {
        selected_contract(&serde_json::to_vec(v).unwrap(), REPO, id, pr, PLAN)
    }
    #[test]
    fn strict_decode_adversarial() {
        for raw in [
            r#"{"x":1,"x":2}"#,
            r#"{"x":1,"\u0078":2}"#,
            r#"{"a":[{"x":1,"x":2}]}"#,
            r#"{"a":NaN}"#,
            r#"{"a":Infinity}"#,
            r#"{"a":1e999}"#,
            r#"{"a":1.0}"#,
            r#"{"a":18446744073709551616}"#,
            r#"{} {}"#,
            "\u{feff}{}",
        ] {
            assert_eq!(strict_metadata(raw.as_bytes()), Err(Denial::Json), "{raw}");
        }
        assert_eq!(strict_metadata(&[0xff]), Err(Denial::Json));
        assert!(strict_metadata(format!("{}0{}", "[".repeat(140), "]".repeat(140)).as_bytes()).is_err());
        assert_eq!(strict_metadata(&vec![b' '; LIMIT + 1]), Err(Denial::Bounds));
        assert!(strict_metadata(br#"{"a":[null,true,0,-1],"b":"ok"}"#).is_ok());
    }
    #[test]
    fn actual_protected_contract_denies_all() {
        let raw = include_bytes!("../../../scripts/private-ci-carrier-contracts.json");
        assert_eq!(selected_contract(raw, REPO, 17, 7, PLAN), Err(Denial::Unauthorized));
    }
    #[test]
    fn identity_and_pin_matrix() {
        let mut cases = 0;
        for id in [0, 16, 17, 18, u64::MAX as u128 + 1] {
            for pr in [0, 6, 7, 8, 9] {
                for valid_base in [false, true] {
                    for valid_workflow in [false, true] {
                        for valid_plan in [false, true] {
                            let mut v = sample();
                            if !valid_base { v["carriers"][REPO]["base_sha"] = json!("A".repeat(40)); }
                            if !valid_workflow { v["carriers"][REPO]["workflow_path"] = json!(".github/workflows/../check.yml"); }
                            if !valid_plan { v["carriers"][REPO]["test_plans"][PLAN]["blob_sha"] = json!("c".repeat(39)); }
                            let expected = id == 17 && (pr == 7 || pr == 8) && valid_base && valid_workflow && valid_plan;
                            assert_eq!(check(&v, id, pr).is_ok(), expected);
                            cases += 1;
                        }
                    }
                }
            }
        }
        assert_eq!(cases, 200);
    }
    #[test]
    fn full_pr_list_must_be_canonical() {
        for bad in [json!([]),json!([7,7]),json!([7,true]),json!([7,0]),json!([7,-1]),json!([7,"8"]),json!([7,null])] {
            let mut v = sample();
            v["carriers"][REPO]["test_plans"][PLAN]["allowed_prs"] = bad;
            assert!(check(&v,17,7).is_err());
        }
        let c = check(&sample(),17,7).unwrap();
        assert_eq!(c.repository_id,17);
        assert_eq!(c.review_pr,Some(9));
        assert_eq!(c.test_plan_blob_sha,"c".repeat(40));
    }
    #[test]
    fn unknown_missing_and_wrong_typed_fields() {
        for key in ["repository_id","base_sha","workflow_path","workflow_blob_sha","test_plans"] {
            let mut v=sample();
            v["carriers"][REPO].as_object_mut().unwrap().remove(key);
            assert!(check(&v,17,7).is_err());
        }
        let mut v=sample();
        v["carriers"][REPO]["extra"]=json!(true);
        assert!(check(&v,17,7).is_err());
        for bad in [json!(true),json!(0),json!(-1),json!("17"),json!(null)] {
            let mut v=sample();
            v["carriers"][REPO]["repository_id"]=bad;
            assert!(check(&v,17,7).is_err());
        }
        let mut v=sample();v["schema"]=json!(true);
        assert!(check(&v,17,7).is_err());
        let mut v=sample();v["extra"]=json!(1);
        assert!(check(&v,17,7).is_err());
    }
}
