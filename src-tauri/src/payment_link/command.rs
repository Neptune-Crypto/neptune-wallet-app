use std::sync::Arc;

use neptune_primitives::network::Network;
use neptune_wallet::address::ReceivingAddress;

use super::*;
use crate::command::commands::key_type_name;
use crate::command::commands::TauriCommandResultExt;
use crate::config::Config;

/// A payment link as the wallet reads it, for the page.
#[derive(Debug, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "camelCase", tag = "kind")]
pub(crate) enum LinkReading {
    #[serde(rename_all = "camelCase")]
    Request {
        address: String,
        key_type: String,
        /// The network the address belongs to, which is the wallet's.
        network: String,
        /// In NPT, exact, never rounded.
        amount: Option<String>,
        label: Option<String>,
        message: Option<String>,
    },
    /// Why the link cannot be used, worded for the user. Never quotes the link.
    #[serde(rename_all = "camelCase")]
    Refused { secret: bool, reason: String },
}

fn network_name(c: char) -> &'static str {
    match c {
        'm' => "Mainnet",
        't' => "Testnet",
        'z' => "Testnet-Mock",
        'r' => "Regtest",
        _ => "another network",
    }
}

fn refusal(error: LinkError, network: Network) -> String {
    let wallet_network = network_char(network).map_or("another network", network_name);
    match (error.class, error.detail) {
        (ErrorClass::SymmetricKey, _) => "This link holds a secret key, not an address. Nothing from it was kept. If the key is yours, move its funds to a new address.".into(),
        (ErrorClass::NetworkMismatch, Detail::Network(c)) => format!(
            "This link is for {}. This wallet is on {wallet_network}.",
            network_name(c)
        ),
        (ErrorClass::Address, Detail::Checksum) => "This link's address is damaged, perhaps cut short when it was sent. Ask for the link again.".into(),
        (ErrorClass::Address, Detail::UnknownType) => "This link holds something other than an address, so it cannot be paid.".into(),
        (ErrorClass::Syntax, Detail::Whitespace) => "This link has a space or line break inside it, perhaps added when it was sent. Ask for the link again.".into(),
        (ErrorClass::Syntax, _) => "This is not a valid payment link.".into(),
        (ErrorClass::Parameter, _) => "This link has a part the wallet does not accept, so it was not used.".into(),
        (ErrorClass::RequiredExtension, _) => "This link needs a feature this wallet does not have.".into(),
        (ErrorClass::Amount, _) => "This link's amount is not valid.".into(),
        (ErrorClass::Encoding, _) | (ErrorClass::Metadata, Detail::None) => "The name or note in this link is not valid text.".into(),
        (ErrorClass::Metadata, _) => "The name or note in this link is too long.".into(),
        (ErrorClass::Address | ErrorClass::NetworkMismatch, _) => "This link's address is not valid.".into(),
    }
}

pub(crate) fn read(link: &str, network: Network) -> LinkReading {
    let refused = |error: LinkError| LinkReading::Refused {
        secret: error.class == ErrorClass::SymmetricKey,
        reason: refusal(error, network),
    };
    let request = match parse(link, network) {
        Ok(request) => request,
        Err(error) => return refused(error),
    };
    match ReceivingAddress::from_bech32m(&request.address, network) {
        Ok(ReceivingAddress::Symmetric(_)) => refused(refuse(4, ErrorClass::SymmetricKey)),
        Ok(address) => LinkReading::Request {
            key_type: key_type_name(&address).to_string(),
            network: network_char(network).map_or("", network_name).to_string(),
            address: request.address,
            amount: request.amount_nau.map(format_amount),
            label: request.label,
            message: request.message,
        },
        Err(_) => refused(refuse(5, ErrorClass::Address)),
    }
}

/// The link for a request to one of the wallet's own addresses.
pub(crate) fn make(
    address: &str,
    amount: Option<&str>,
    label: Option<&str>,
    message: Option<&str>,
    network: Network,
) -> Result<String, String> {
    let parsed = ReceivingAddress::from_bech32m(address.trim(), network)
        .map_err(|_| "Not a valid address for this network.".to_string())?;
    if matches!(parsed, ReceivingAddress::Symmetric(_)) {
        return Err("This kind of address cannot go in a link.".into());
    }
    let amount_nau = match amount.map(str::trim).filter(|a| !a.is_empty()) {
        Some(amount) => Some(
            parse_amount(&tidy_amount(amount))
                .ok_or("Enter an amount above 0 and at most 42,000,000 NPT.")?,
        ),
        None => None,
    };
    let text = |t: Option<&str>| t.map(str::trim).filter(|t| !t.is_empty()).map(String::from);
    let request = PaymentRequest {
        address: address.trim().to_ascii_lowercase(),
        amount_nau,
        label: text(label),
        message: text(message),
    };
    build(&request, network).map_err(|error| match (error.class, error.detail) {
        (ErrorClass::Metadata, Detail::TooLong) => {
            format!("The name and the note can each be at most {MAX_TEXT_BYTES} bytes.")
        }
        (ErrorClass::Metadata, _) => {
            "The name and the note cannot contain line breaks or text direction marks.".into()
        }
        _ => "Couldn't make a link for this address.".into(),
    })
}

/// Drops leading zeros and a trailing point, which number fields can hand over
/// (`007`, `25.`) and a link does not take.
fn tidy_amount(amount: &str) -> String {
    let amount = amount.strip_suffix('.').unwrap_or(amount);
    let (whole, fraction) = amount.split_once('.').unwrap_or((amount, ""));
    let whole = whole.trim_start_matches('0');
    let whole = if whole.is_empty() { "0" } else { whole };
    if fraction.is_empty() {
        whole.to_string()
    } else {
        format!("{whole}.{fraction}")
    }
}

async fn network() -> Result<Network, String> {
    let config = crate::service::get_state::<Arc<Config>>();
    config.get_network().await.into_tauri_result()
}

#[cfg_attr(feature = "gui", tauri::command)]
#[cfg_attr(not(feature = "gui"), allow(unused))]
pub(crate) async fn read_payment_link(link: String) -> Result<LinkReading, String> {
    Ok(read(&link, network().await?))
}

#[cfg_attr(feature = "gui", tauri::command)]
#[cfg_attr(not(feature = "gui"), allow(unused))]
pub(crate) async fn make_payment_link(
    address: String,
    amount: Option<String>,
    label: Option<String>,
    message: Option<String>,
) -> Result<String, String> {
    make(
        &address,
        amount.as_deref(),
        label.as_deref(),
        message.as_deref(),
        network().await?,
    )
}

/// The text of the QR code in a picture the page turned into grey levels:
/// one byte a pixel in the body, the size in the headers.
#[cfg(feature = "gui")]
#[tauri::command]
pub(crate) async fn read_qr_code(
    request: tauri::ipc::Request<'_>,
) -> Result<Option<String>, String> {
    let size = |name: &str| {
        request
            .headers()
            .get(name)
            .and_then(|value| value.to_str().ok())
            .and_then(|value| value.parse::<u32>().ok())
    };
    let (Some(width), Some(height)) = (size("qr-width"), size("qr-height")) else {
        return Err("The picture's size is missing.".into());
    };
    let tauri::ipc::InvokeBody::Raw(luma) = request.body() else {
        return Err("The picture's pixels are missing.".into());
    };
    let luma = luma.clone();
    tokio::task::spawn_blocking(move || super::qr::read(luma, width, height))
        .await
        .map_err(|e| e.to_string())
}

/// The link another app opened, handed over once and only while the wallet
/// is open, so a locked wallet keeps it until it is unlocked.
#[cfg_attr(feature = "gui", tauri::command)]
#[cfg_attr(not(feature = "gui"), allow(unused))]
pub(crate) async fn take_payment_link() -> Result<Option<LinkReading>, String> {
    let config = crate::service::get_state::<Arc<Config>>();
    if !config.is_open().await {
        return Ok(None);
    }
    let network = config.get_network().await.into_tauri_result()?;
    Ok(inbox::take().map(|link| read(&link, network)))
}

#[derive(Debug, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct HandlerState {
    holder: handler::Holder,
    choice: Option<handler::Choice>,
}

async fn handler_state(config: &Config) -> Result<HandlerState, String> {
    Ok(HandlerState {
        holder: tokio::task::spawn_blocking(handler::holder)
            .await
            .map_err(|e| e.to_string())?,
        choice: config.get_payment_link_choice().await.into_tauri_result()?,
    })
}

#[cfg_attr(feature = "gui", tauri::command)]
#[cfg_attr(not(feature = "gui"), allow(unused))]
pub(crate) async fn payment_link_handler() -> Result<HandlerState, String> {
    handler_state(&crate::service::get_state::<Arc<Config>>()).await
}

/// Opens links in this wallet, or stops doing so, as the user asked.
#[cfg_attr(feature = "gui", tauri::command)]
#[cfg_attr(not(feature = "gui"), allow(unused))]
pub(crate) async fn set_payment_link_handler(on: bool) -> Result<HandlerState, String> {
    let config = crate::service::get_state::<Arc<Config>>();
    tokio::task::spawn_blocking(move || {
        if on {
            handler::take()
        } else {
            handler::release()
        }
    })
    .await
    .map_err(|e| e.to_string())?
    .map_err(|e| e.to_string())?;
    let choice = if on {
        handler::Choice::On
    } else {
        handler::Choice::Off
    };
    config
        .set_payment_link_choice(choice)
        .await
        .into_tauri_result()?;
    handler_state(&config).await
}
