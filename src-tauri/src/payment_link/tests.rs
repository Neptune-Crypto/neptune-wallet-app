use neptune_wallet::address::KeyType;
use neptune_wallet::wallet_entropy::WalletEntropy;

use super::command::make;
use super::command::read;
use super::command::LinkReading;
use super::*;

/// The NIP's vector table, its placeholders left in; see `expand`.
#[derive(serde::Deserialize)]
struct Fixture {
    addr: String,
    addr_ech: String,
    addr_view: String,
    nsymk: String,
    xnt: String,
    vectors: Vec<Vector>,
}

#[derive(serde::Deserialize)]
struct Vector {
    template: String,
    network: char,
    accept: bool,
    step: Option<u8>,
    class: Option<String>,
    amount_nau: Option<String>,
    label: Option<String>,
    message: Option<String>,
}

fn fixture() -> Fixture {
    serde_json::from_str(include_str!("nip2-vectors.json")).unwrap()
}

fn reencode(address: &str, hrp: &str, keep: usize) -> String {
    let (_, data, _) = bech32::decode(address).unwrap();
    bech32::encode(hrp, &data[..keep.min(data.len())], Variant::Bech32m).unwrap()
}

fn pct(text: &str) -> String {
    text.bytes().map(|b| format!("%{b:02X}")).collect()
}

/// Fills in the placeholders as the NIP defines them.
fn expand(template: &str, f: &Fixture) -> String {
    let data_len = bech32::decode(&f.addr).unwrap().1.len();
    let mut mixed = f.addr.clone();
    mixed.replace_range(..1, "N");
    let bad_sum = format!("{}q", &f.addr[..f.addr.len() - 1]);
    let replacements = [
        ("<ADDR-UPPER>", f.addr.to_uppercase()),
        ("<ADDR-BADSUM>", bad_sum),
        ("<ADDR-MIXED>", mixed),
        ("<ADDR-TESTNET>", reencode(&f.addr, "nolgat", data_len)),
        ("<ADDR-TAIL>", f.addr[1..].to_string()),
        ("<ADDR-ECH>", f.addr_ech.clone()),
        ("<ADDR-VIEW>", f.addr_view.clone()),
        ("<NSYMK-ADDR>", f.nsymk.clone()),
        ("<XNT-ADDR>", f.xnt.clone()),
        ("<NOLGAVK-KEY>", reencode(&f.addr, "nolgavkm", 60)),
        ("<255-BYTE>", pct(&format!("{}a", "é".repeat(127)))),
        ("<256-BYTE>", pct(&"é".repeat(128))),
        ("<ADDR>", f.addr.clone()),
    ];
    let mut out = template.to_string();
    for (placeholder, value) in replacements {
        out = out.replace(placeholder, &value);
    }
    assert!(!out.contains("<ADDR"), "unexpanded: {template}");
    out
}

fn class_name(class: ErrorClass) -> &'static str {
    match class {
        ErrorClass::Syntax => "Syntax",
        ErrorClass::Address => "Address",
        ErrorClass::SymmetricKey => "Symmetric-key address",
        ErrorClass::NetworkMismatch => "Network mismatch",
        ErrorClass::Parameter => "Parameter",
        ErrorClass::RequiredExtension => "Required extension",
        ErrorClass::Encoding => "Encoding",
        ErrorClass::Amount => "Amount",
        ErrorClass::Metadata => "Metadata",
    }
}

fn network(c: char) -> Network {
    match c {
        'm' => Network::Main,
        't' => Network::Testnet(0),
        other => panic!("no network for {other}"),
    }
}

#[test]
fn passes_every_nip2_vector() {
    let f = fixture();
    assert!(f.vectors.len() > 100);
    for v in &f.vectors {
        let input = expand(&v.template, &f);
        let result = parse(&input, network(v.network));
        if v.accept {
            let request = result.unwrap_or_else(|e| panic!("{}: refused {e:?}", v.template));
            let nau = v.amount_nau.as_ref().map(|n| n.parse::<u128>().unwrap());
            assert_eq!(request.amount_nau, nau, "{}", v.template);
            assert_eq!(request.label, v.label, "{}", v.template);
            assert_eq!(request.message, v.message, "{}", v.template);
            assert!(!request.address.bytes().any(|b| b.is_ascii_uppercase()));
        } else {
            let error = result.expect_err(&v.template);
            assert_eq!(Some(error.step), v.step, "{}", v.template);
            assert_eq!(
                Some(class_name(error.class)),
                v.class.as_deref(),
                "{}",
                v.template
            );
        }
    }
}

#[test]
fn network_chars_match_the_wallet_library() {
    let key = WalletEntropy::devnet_wallet().nth_generation_spending_key(0);
    for network in [
        Network::Main,
        Network::Testnet(0),
        Network::Testnet(7),
        Network::TestnetMock,
        Network::RegTest,
    ] {
        let address = key.to_address().to_bech32m(network).unwrap();
        let c = network_char(network).unwrap();
        assert!(address.starts_with(&format!("nolga{c}1")), "{network}");
    }
}

#[test]
fn amounts_are_exact() {
    let one = NAU_PER_COIN;
    assert_eq!(parse_amount("1"), Some(one));
    assert_eq!(parse_amount("10.00"), Some(10 * one));
    assert_eq!(parse_amount("0.00000000000000000000000000000025"), Some(1));
    assert_eq!(parse_amount("42000000"), Some(MAX_NAU));
    assert_eq!(parse_amount("42000000.1"), None);
    assert_eq!(
        parse_amount("100000000000000000000000000000000000000000"),
        None
    );
    assert_eq!(parse_amount("0"), None);
    assert_eq!(parse_amount(""), None);

    for text in [
        "1",
        "1.25",
        "0.0001",
        "41999999.99999999999999999999999999999975",
        "0.00000000000000000000000000000075",
    ] {
        assert_eq!(format_amount(parse_amount(text).unwrap()), text);
    }
    assert_eq!(format_amount(parse_amount("10.500").unwrap()), "10.5");
}

#[test]
fn built_links_read_back_unchanged() {
    let f = fixture();
    let request = PaymentRequest {
        address: f.addr_ech.clone(),
        amount_nau: parse_amount("25"),
        label: Some("Alice's shop".into()),
        message: Some("Invoice 12 + tax/fees 50%".into()),
    };
    let link = build(&request, Network::Main).unwrap();
    assert_eq!(
        link,
        format!(
            "neptunecash:{}?amount=25&label=Alice%27s%20shop&message=Invoice%2012%20%2B%20tax%2Ffees%2050%25",
            f.addr_ech
        )
    );
    assert_eq!(parse(&link, Network::Main).unwrap(), request);

    let bare = PaymentRequest {
        address: f.addr.clone(),
        amount_nau: None,
        label: None,
        message: None,
    };
    assert_eq!(
        build(&bare, Network::Main).unwrap(),
        format!("neptunecash:{}", f.addr)
    );
}

#[test]
fn build_refuses_what_a_payer_would_refuse() {
    let f = fixture();
    let request = |address: &str, label: &str| PaymentRequest {
        address: address.to_string(),
        amount_nau: None,
        label: Some(label.to_string()),
        message: None,
    };
    let error = build(&request(&f.nsymk, "x"), Network::Main).unwrap_err();
    assert_eq!(error.class, ErrorClass::SymmetricKey);

    let error = build(&request(&f.addr, &"a".repeat(256)), Network::Main).unwrap_err();
    assert_eq!(
        (error.class, error.detail),
        (ErrorClass::Metadata, Detail::TooLong)
    );
    let error = build(&request(&f.addr, "a\u{202e}b"), Network::Main).unwrap_err();
    assert_eq!(error.class, ErrorClass::Metadata);

    let error = build(&request(&f.addr, "x"), Network::TestnetMock).unwrap_err();
    assert_eq!(error.class, ErrorClass::NetworkMismatch);
}

#[test]
fn reading_names_the_key_type() {
    let f = fixture();
    for (address, key_type) in [
        (&f.addr, "Generation"),
        (&f.addr_ech, "EC hybrid"),
        (&f.addr_view, "Viewing"),
    ] {
        let reading = read(&format!("neptunecash:{address}?amount=1.5"), Network::Main);
        assert_eq!(
            reading,
            LinkReading::Request {
                address: address.clone(),
                key_type: key_type.into(),
                network: "Mainnet".into(),
                amount: Some("1.5".into()),
                label: None,
                message: None,
            }
        );
    }
}

#[test]
fn a_refusal_never_quotes_the_link() {
    let f = fixture();
    let symmetric = WalletEntropy::devnet_wallet()
        .nth_symmetric_key(0)
        .to_bech32m(Network::Main)
        .unwrap();
    for link in [
        format!("neptunecash:{symmetric}"),
        format!("neptunecash:{}", f.nsymk),
    ] {
        let LinkReading::Refused { secret, reason } = read(&link, Network::Main) else {
            panic!("accepted a symmetric key");
        };
        assert!(secret);
        let payload = &link[link.rfind('1').unwrap() + 1..];
        assert!(!reason.contains(payload) && !reason.contains("nsymk"));
    }

    let testnet = reencode(&f.addr, "nolgat", usize::MAX);
    let LinkReading::Refused { secret, reason } =
        read(&format!("neptunecash:{testnet}"), Network::Main)
    else {
        panic!("accepted another network");
    };
    assert!(!secret);
    assert_eq!(
        reason,
        "This link is for Testnet. This wallet is on Mainnet."
    );
}

#[test]
fn make_takes_what_the_form_gives() {
    let entropy = WalletEntropy::devnet_wallet();
    let address = entropy
        .nth_receiving_address(0, KeyType::Generation)
        .to_bech32m(Network::Main)
        .unwrap();
    let link = |amount: &str| make(&address, Some(amount), None, None, Network::Main);
    assert_eq!(
        link("25.").unwrap(),
        format!("neptunecash:{address}?amount=25")
    );
    assert_eq!(
        link("007.50").unwrap(),
        format!("neptunecash:{address}?amount=7.5")
    );
    assert_eq!(
        link("0.0001").unwrap(),
        format!("neptunecash:{address}?amount=0.0001")
    );
    assert!(link("0").is_err());
    assert!(link("42000001").is_err());

    let link = make(
        &address,
        Some(" "),
        Some("  Shop "),
        Some(""),
        Network::Main,
    )
    .unwrap();
    assert_eq!(link, format!("neptunecash:{address}?label=Shop"));

    let symmetric = entropy
        .nth_symmetric_key(0)
        .to_bech32m(Network::Main)
        .unwrap();
    let error = make(&symmetric, None, None, None, Network::Main).unwrap_err();
    assert!(!error.contains(&symmetric[6..]));

    let ech = entropy
        .nth_receiving_address(0, KeyType::EcHybrid)
        .to_bech32m(Network::Main)
        .unwrap();
    assert!(make(&ech, None, None, None, Network::Main).is_ok());
}

#[test]
fn percent_encoding_keeps_only_unreserved_characters() {
    assert_eq!(percent_encode("a-b._~"), "a-b._~");
    assert_eq!(percent_encode("Café +&="), "Caf%C3%A9%20%2B%26%3D");
}
