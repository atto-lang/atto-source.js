#[path="../receipt-host-product/model.rs"] mod model;
use std::{fs,path::Path};
const D:&str="verification/receipt-host-product";
struct Profile{prod:&'static str,adapter:&'static str,oldcap:&'static str,newcap:&'static str,mutations:[(&'static str,&'static str);3]}
fn profile(backend:&str)->Profile{
    let cpp=[("used_[i] += e.charges[i];","used_[i] += e.charges[i] - e.charges[i];"),("used_[i] -= e.charges[i];","used_[i] -= e.charges[i] - e.charges[i];"),("cap_[i] - used_[i]","cap_[i]")];
    let rust=[("state.used[p] += amount;","state.used[p] += amount - amount;"),("state.used[p] -= charge;","state.used[p] -= charge - charge;"),("self.caps[p] - state.used[p]","self.caps[p]")];
    let js=[("used[p]+=debit[p]","used[p]+=debit[p]-debit[p]"),("used[p]-=charges[i]","used[p]-=charges[i]-charges[i]"),("caps[p]-used[p]","caps[p]")];
    let java=[("used[p] += scratch[p];","used[p] += scratch[p] - scratch[p];"),("used[p] -= charges[s][p];","used[p] -= charges[s][p] - charges[s][p];"),("caps[p] - used[p]","caps[p]")];
    let net=[("used[p]+=scratch[p]","used[p]+=scratch[p]-scratch[p]"),("used[p]-=charges[i]","used[p]-=charges[i]-charges[i]"),("caps[p]-used[p]","caps[p]")];
    match backend{
        "forge"=>Profile{prod:"runtime/MultiPoolReservationLedgerV1.hpp",adapter:"adapter.cpp",oldcap:"{8,8}",newcap:"{4,4}",mutations:cpp},
        "llvm"=>Profile{prod:"src/main/cpp/oreslang/runtime/MultiPoolReservationLedgerV1.hpp",adapter:"adapter.cpp",oldcap:"{8,8}",newcap:"{4,4}",mutations:cpp},
        "rs"|"cranelift"=>Profile{prod:"src/multi_pool_reservation_ledger_v1.rs",adapter:"adapter.rs",oldcap:"[8,8]",newcap:"[4,4]",mutations:rust},
        "js"|"wasm"=>Profile{prod:"src/multi-pool-reservation-ledger-v1.mjs",adapter:"adapter.mjs",oldcap:"[8n,8n]",newcap:"[4n,4n]",mutations:js},
        "java"=>Profile{prod:"src/main/java/dev/atto/runtime/memory/MultiPoolReservationLedgerV1.java",adapter:"ReceiptProductAdapter.java",oldcap:"{8,8}",newcap:"{4,4}",mutations:java},
        "net"=>Profile{prod:"runtime/Ores.Net.Runtime/MultiPoolReservationLedgerV1.cs",adapter:"Program.cs",oldcap:"[8UL,8UL]",newcap:"[4UL,4UL]",mutations:net},
        _=>panic!("unknown backend"),
    }
}
fn strings(args:&[&str])->Vec<String>{args.iter().map(|s|s.to_string()).collect()}
fn build(work:&Path,p:&Profile)->Vec<String>{
    let src=format!("{D}/{}",p.adapter);
    let exe=work.join("receipt");let exe=exe.to_str().expect("exe path");
    match p.adapter{
        "adapter.cpp"=>{let include=format!("-I{}",Path::new(p.prod).parent().unwrap().display());
            model::run(&strings(&["g++","-std=c++20","-Wall","-Wextra","-Werror","-O2","-pthread",&include,&src,"-o",exe]),work,None);strings(&[exe])},
        "adapter.rs"=>{model::run(&strings(&["rustc","--edition=2021","-D","warnings","-C","opt-level=3","-C","overflow-checks=yes",&src,"-o",exe]),work,None);strings(&[exe])},
        "adapter.mjs"=>strings(&["node",&src]),
        "ReceiptProductAdapter.java"=>{let classes=work.join("classes");fs::create_dir_all(&classes).unwrap();let classes=classes.to_str().unwrap();
            model::run(&strings(&["javac","-Xlint:all","-Werror","-d",classes,p.prod,&src]),work,None);strings(&["java","-cp",classes,"ReceiptProductAdapter"])},
        "Program.cs"=>{let out=work.join("net-out");let outstr=out.to_str().unwrap();let project=format!("{D}/ReceiptProduct.csproj");
            model::run(&strings(&["dotnet","build",&project,"--no-incremental","-c","Release","-o",outstr,"--nologo"]),work,None);strings(&["dotnet",out.join("ReceiptProduct.dll").to_str().unwrap()])},
        _=>panic!("unknown adapter"),
    }
}
const WITNESSES:[(&str,&str,&[&str]);3]=[
    ("missing_debit","0 0 0\n",&["1 1 0 0 0"]),
    ("missing_refund","0 0 0 1 0 0\n",&["1 1 0 0 0","1 0 0 0 0"]),
    ("capacity_ignores_existing_charge","0 1 2 0 1 6\n",&["1 0 0 3 0","0 0 0 3 0"]),
];
fn main(){
    let args:Vec<String>=std::env::args().skip(1).collect();assert_eq!(args.len(),1,"backend argument");
    let p=profile(&args[0]);let root=std::env::current_dir().expect("repo root");
    let original=fs::read_to_string(root.join(p.prod)).expect("production source");
    let adapter=format!("{D}/{}",p.adapter);let adapter_source=fs::read_to_string(root.join(&adapter)).expect("adapter");
    assert_eq!(adapter_source.matches(p.oldcap).count(),2,"capacity fixture drift");
    let scratch=model::Scratch::new();let work=&scratch.0;
    let mut paths=vec![p.prod,adapter.as_str()];if args[0]=="net"{paths.push("verification/receipt-host-product/ReceiptProduct.csproj");}
    for rel in paths{let dest=work.join(rel);fs::create_dir_all(dest.parent().unwrap()).unwrap();fs::copy(root.join(rel),dest).unwrap();}
    let mut cmd=Vec::new();
    for cap in [8,4]{
        fs::write(work.join(&adapter),if cap==8{adapter_source.clone()}else{adapter_source.replace(p.oldcap,p.newcap)}).unwrap();
        let (input,expected)=model::corpus(cap);cmd=build(work,&p);
        let actual=model::rows(&cmd,work,&input,expected.len());
        for (i,(a,b)) in actual.iter().zip(&expected).enumerate(){assert_eq!(a,b,"capacity {cap} row {i}");}
        println!("ACCOUNTING_BASELINE_PASS capacity={cap} traces=4096 transitions=147456");
    }
    for (name,data,expected) in WITNESSES{assert_eq!(model::rows(&cmd,work,data,expected.len()),expected,"bad baseline witness {name}");}
    for ((old,new),(name,data,expected)) in p.mutations.into_iter().zip(WITNESSES){
        assert_ne!(old,new);assert_eq!(original.matches(old).count(),1,"mutation site drift {name}");
        fs::write(work.join(p.prod),original.replacen(old,new,1)).unwrap();
        let mutant=build(work,&p);assert_ne!(model::rows(&mutant,work,data,expected.len()),expected,"undetected mutation {name}");
        println!("ACCOUNTING_MUTANT_DETECTED {name}");
    }
    assert_eq!(fs::read_to_string(root.join(p.prod)).unwrap(),original,"source checkout modified");
    println!("RECEIPT_ACCOUNTING_MUTATIONS_PASS baselines=2 traces=8192 transitions=294912 witnesses=3 mutants=3 HOST_ONLY");
}
#[cfg(test)]
mod tests{
    use super::*;
    #[test]fn profiles_preserved(){for b in ["forge","llvm","rs","cranelift","js","wasm","java","net"]{let p=profile(b);assert_ne!(p.oldcap,p.newcap);for (a,b) in p.mutations{assert_ne!(a,b);assert!(!a.is_empty());}}}
}
