//! NIP-2 payment links, such as `neptunecash:<address>?amount=1.25&label=Caf%C3%A9`.
//!
//! [`parse`] runs the NIP's parsing steps in order and stops at the first
//! failing check, so every refusal names the step and error class the NIP
//! gives it. The address is checked as bech32m only; callers finish decoding
//! it with `ReceivingAddress::from_bech32m`.
//!
//! A link to a symmetric key carries the key itself, so its refusal holds no
//! part of the link. Nothing here logs a link.

pub(crate) mod command;
pub(crate) mod handler;
pub(crate) mod inbox;
pub(crate) mod qr;
#[cfg(test)]
mod tests;

use std::collections::HashSet;

use bech32::Variant;
use neptune_primitives::network::Network;

const SCHEME: &str = "neptunecash";

/// Whether text is meant as a payment link, valid or not.
pub(crate) fn is_link(text: &str) -> bool {
    let text = text.trim_start_matches(|c: char| c.is_ascii_whitespace());
    text.get(..=SCHEME.len()).is_some_and(|head| {
        head[..SCHEME.len()].eq_ignore_ascii_case(SCHEME) && head.ends_with(':')
    })
}
/// The longest link read. NIP-2 requires accepting links up to this length and
/// allows refusing longer ones.
const MAX_LINK_BYTES: usize = 8192;
const MAX_TEXT_BYTES: usize = 255;
const MAX_WHOLE_COINS: u128 = 42_000_000;
/// 1 NPT is 4 x 10^30 nau.
const NAU_PER_COIN: u128 = 4 * 10u128.pow(30);
const MAX_NAU: u128 = MAX_WHOLE_COINS * NAU_PER_COIN;
/// The fraction is read in units of 10^-32 NPT, 25 of which make a nau.
const FRACTION_DIGITS: usize = 32;
const UNITS_PER_NAU: u128 = 25;

const ADDRESS_BASES: [&str; 3] = ["nolga", "nech", "nview"];
const SYMMETRIC_BASE: &str = "nsymk";

#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct PaymentRequest {
    /// Lowercase, a valid bech32m address for the active network.
    pub(crate) address: String,
    pub(crate) amount_nau: Option<u128>,
    pub(crate) label: Option<String>,
    pub(crate) message: Option<String>,
}

/// The error classes NIP-2 names.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum ErrorClass {
    Syntax,
    Address,
    SymmetricKey,
    NetworkMismatch,
    Parameter,
    RequiredExtension,
    Encoding,
    Amount,
    Metadata,
}

/// What a refusal can tell the user beyond its class.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Detail {
    None,
    /// Whitespace inside the link, usually added on its way to the user.
    Whitespace,
    /// A failed checksum, often from a link cut short.
    Checksum,
    UnknownType,
    /// The network character of the link's address.
    Network(char),
    TooLong,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) struct LinkError {
    pub(crate) step: u8,
    pub(crate) class: ErrorClass,
    pub(crate) detail: Detail,
}

fn refuse(step: u8, class: ErrorClass) -> LinkError {
    refuse_with(step, class, Detail::None)
}

fn refuse_with(step: u8, class: ErrorClass, detail: Detail) -> LinkError {
    LinkError {
        step,
        class,
        detail,
    }
}

fn is_ascii_whitespace(byte: u8) -> bool {
    matches!(byte, b' ' | b'\t' | b'\n' | b'\r' | 0x0b | 0x0c)
}

/// The character after the type in an address's prefix, as NIP-2 lists them.
pub(crate) fn network_char(network: Network) -> Option<char> {
    match network {
        Network::Main => Some('m'),
        Network::Testnet(_) => Some('t'),
        Network::TestnetMock => Some('z'),
        Network::RegTest => Some('r'),
        _ => None,
    }
}

pub(crate) fn parse(link: &str, network: Network) -> Result<PaymentRequest, LinkError> {
    use ErrorClass::*;

    // Step 1.
    let link = link.trim_matches(|c: char| c.is_ascii() && is_ascii_whitespace(c as u8));
    if link.len() > MAX_LINK_BYTES {
        return Err(refuse_with(1, Syntax, Detail::TooLong));
    }

    // Step 2.
    if let Some(&byte) = link.as_bytes().iter().find(|b| !(0x21..=0x7e).contains(*b)) {
        let detail = if is_ascii_whitespace(byte) {
            Detail::Whitespace
        } else {
            Detail::None
        };
        return Err(refuse_with(2, Syntax, detail));
    }
    let Some((scheme, rest)) = link.split_once(':') else {
        return Err(refuse(2, Syntax));
    };
    if !scheme.eq_ignore_ascii_case(SCHEME) {
        return Err(refuse(2, Syntax));
    }

    // Step 3.
    if rest.contains('#') {
        return Err(refuse(3, Syntax));
    }
    let (address, query) = match rest.split_once('?') {
        Some((address, query)) => (address, Some(query)),
        None => (rest, None),
    };
    if address.is_empty() || !address.bytes().all(|b| b.is_ascii_alphanumeric()) {
        return Err(refuse(3, Syntax));
    }
    if address.bytes().any(|b| b.is_ascii_uppercase())
        && address.bytes().any(|b| b.is_ascii_lowercase())
    {
        return Err(refuse(3, Address));
    }
    let address = address.to_ascii_lowercase();

    // Step 4.
    if let Some(separator) = address.rfind('1') {
        let hrp = &address[..separator];
        if hrp.len() >= 2 && hrp[..hrp.len() - 1] == *SYMMETRIC_BASE {
            return Err(refuse(4, SymmetricKey));
        }
    }

    // Step 5.
    let (hrp, _, variant) = bech32::decode(&address).map_err(|e| match e {
        bech32::Error::InvalidChecksum => refuse_with(5, Address, Detail::Checksum),
        _ => refuse(5, Address),
    })?;
    if variant != Variant::Bech32m {
        return Err(refuse(5, Address));
    }
    let (base, network_suffix) = hrp.split_at(hrp.len().saturating_sub(1));
    if !ADDRESS_BASES.contains(&base) {
        return Err(refuse_with(5, Address, Detail::UnknownType));
    }
    let link_network = network_suffix.chars().next().unwrap_or_default();
    if Some(link_network) != network_char(network) {
        return Err(refuse_with(
            5,
            NetworkMismatch,
            Detail::Network(link_network),
        ));
    }

    let mut request = PaymentRequest {
        address,
        amount_nau: None,
        label: None,
        message: None,
    };

    // Step 6.
    let query = match query {
        None | Some("") => return Ok(request),
        Some(query) => query,
    };
    let mut params = Vec::new();
    for component in query.split('&') {
        let Some((name, value)) = component.split_once('=') else {
            return Err(refuse(6, Syntax));
        };
        if name.is_empty() || !is_value(value) {
            return Err(refuse(6, Syntax));
        }
        params.push((name, value));
    }

    // Step 7.
    if !params.iter().all(|(name, _)| is_name(name)) {
        return Err(refuse(7, Parameter));
    }

    // Step 8.
    let mut seen = HashSet::new();
    if !params.iter().all(|(name, _)| seen.insert(*name)) {
        return Err(refuse(8, Parameter));
    }

    // Step 9. No `req-` extension is supported.
    if params.iter().any(|(name, _)| is_reserved(name)) {
        return Err(refuse(9, Parameter));
    }
    if params.iter().any(|(name, _)| name.starts_with("req-")) {
        return Err(refuse(9, RequiredExtension));
    }
    let value_of = |wanted: &str| {
        params
            .iter()
            .find(|(name, _)| *name == wanted)
            .map(|(_, value)| *value)
    };

    // Step 10.
    let label = value_of("label").map(decode_text).transpose()?;
    let message = value_of("message").map(decode_text).transpose()?;

    // Step 11.
    if let Some(amount) = value_of("amount") {
        request.amount_nau = Some(parse_amount(amount).ok_or(refuse(11, Amount))?);
    }
    request.label = check_text(label)?;
    request.message = check_text(message)?;

    Ok(request)
}

fn is_name(name: &str) -> bool {
    name.bytes()
        .all(|b| matches!(b, b'a'..=b'z' | b'0'..=b'9' | b'-' | b'.' | b'_' | b'~'))
}

fn is_value(value: &str) -> bool {
    let bytes = value.as_bytes();
    let mut i = 0;
    while i < bytes.len() {
        match bytes[i] {
            b'%' => {
                let hex = bytes.get(i + 1..i + 3);
                if !hex.is_some_and(|h| h.iter().all(u8::is_ascii_hexdigit)) {
                    return false;
                }
                i += 3;
            }
            b if b.is_ascii_alphanumeric() || b"-._~!$'()*+,;:@=/?".contains(&b) => i += 1,
            _ => return false,
        }
    }
    true
}

fn is_reserved(name: &str) -> bool {
    if matches!(name, "address" | "reference" | "memo") {
        return true;
    }
    match name.split_once('.') {
        Some(("address" | "amount", index)) => {
            !index.is_empty() && index.bytes().all(|b| b.is_ascii_digit())
        }
        _ => false,
    }
}

/// Percent-decodes once, `+` staying a plus sign. Step 6 has checked that every
/// `%` starts a valid escape.
fn decode_text(value: &str) -> Result<String, LinkError> {
    let bytes = value.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' {
            let hex = std::str::from_utf8(&bytes[i + 1..i + 3]).unwrap_or_default();
            out.push(u8::from_str_radix(hex, 16).unwrap_or_default());
            i += 3;
        } else {
            out.push(bytes[i]);
            i += 1;
        }
    }
    String::from_utf8(out).map_err(|_| refuse(10, ErrorClass::Encoding))
}

fn check_text(text: Option<String>) -> Result<Option<String>, LinkError> {
    let Some(text) = text.filter(|t| !t.is_empty()) else {
        return Ok(None);
    };
    if text.len() > MAX_TEXT_BYTES {
        return Err(refuse_with(11, ErrorClass::Metadata, Detail::TooLong));
    }
    if text.chars().any(is_forbidden) {
        return Err(refuse(11, ErrorClass::Metadata));
    }
    Ok(Some(text))
}

/// Controls, line separators and bidirectional formatting characters.
fn is_forbidden(c: char) -> bool {
    matches!(c as u32,
        0x00..=0x1f | 0x7f..=0x9f | 0x2028 | 0x2029 | 0x202a..=0x202e | 0x2066..=0x2069)
}

/// An amount as NIP-2 writes it, in nau; `None` if it breaks the grammar or the bounds.
pub(crate) fn parse_amount(amount: &str) -> Option<u128> {
    let (whole, fraction) = match amount.split_once('.') {
        Some((whole, fraction)) => (whole, Some(fraction)),
        None => (amount, None),
    };
    let digits = |s: &str| !s.is_empty() && s.bytes().all(|b| b.is_ascii_digit());
    if !digits(whole) || (whole.len() > 1 && whole.starts_with('0')) {
        return None;
    }
    if fraction.is_some_and(|f| !digits(f) || f.len() > FRACTION_DIGITS) {
        return None;
    }
    // Bounded before the multiplication below.
    if whole.len() > MAX_WHOLE_COINS.to_string().len() {
        return None;
    }
    let whole: u128 = whole.parse().ok()?;
    if whole > MAX_WHOLE_COINS {
        return None;
    }
    let units: u128 = format!("{:0<FRACTION_DIGITS$}", fraction.unwrap_or_default())
        .parse()
        .ok()?;
    if !units.is_multiple_of(UNITS_PER_NAU) {
        return None;
    }
    let nau = whole * NAU_PER_COIN + units / UNITS_PER_NAU;
    (nau != 0 && nau <= MAX_NAU).then_some(nau)
}

/// The shortest decimal form of an amount in nau, exact for every value.
pub(crate) fn format_amount(nau: u128) -> String {
    let whole = nau / NAU_PER_COIN;
    let units = nau % NAU_PER_COIN * UNITS_PER_NAU;
    if units == 0 {
        return whole.to_string();
    }
    let fraction = format!("{units:0FRACTION_DIGITS$}");
    format!("{whole}.{}", fraction.trim_end_matches('0'))
}

/// Writes a request as a link, then parses it back: a link the payer's
/// wallet would refuse is never returned.
pub(crate) fn build(request: &PaymentRequest, network: Network) -> Result<String, LinkError> {
    let mut params = Vec::new();
    if let Some(nau) = request.amount_nau {
        params.push(format!("amount={}", format_amount(nau)));
    }
    for (name, text) in [("label", &request.label), ("message", &request.message)] {
        if let Some(text) = text.as_deref().filter(|t| !t.is_empty()) {
            params.push(format!("{name}={}", percent_encode(text)));
        }
    }
    let mut link = format!("{SCHEME}:{}", request.address);
    if !params.is_empty() {
        link.push('?');
        link.push_str(&params.join("&"));
    }
    let parsed = parse(&link, network)?;
    if parsed != *request {
        return Err(refuse(5, ErrorClass::Address));
    }
    Ok(link)
}

/// Encodes every byte except letters, digits and `-._~`.
fn percent_encode(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    for byte in text.bytes() {
        if byte.is_ascii_alphanumeric() || b"-._~".contains(&byte) {
            out.push(byte as char);
        } else {
            out.push_str(&format!("%{byte:02X}"));
        }
    }
    out
}
