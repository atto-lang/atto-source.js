mod model;
fn main(){
    let args:Vec<String>=std::env::args().skip(1).collect();
    assert!(!args.is_empty(),"supply actual host adapter command");
    let root=std::env::current_dir().expect("repo root");
    let (input,expected)=model::corpus(8);
    let actual=model::rows(&args,&root,&input,expected.len());
    for (i,(a,b)) in actual.iter().zip(&expected).enumerate(){assert_eq!(a,b,"trace {} operation {}",i/36,i%36);}
    println!("RECEIPT_HOST_PRODUCT_PASS traces=4096 transitions=147456 two_live_ledgers two_slots HOST_ONLY");
}
