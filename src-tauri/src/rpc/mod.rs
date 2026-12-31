use std::net::Ipv4Addr;
use std::net::SocketAddr;
use std::net::SocketAddrV4;
use std::str::FromStr;
use std::sync::Arc;

use anyhow::anyhow;
use anyhow::Result;
use axum::body::Body;
use axum::extract::ConnectInfo;
use axum::extract::MatchedPath;
use axum::extract::Path;
use axum::extract::Request;
use axum::http;
use axum::middleware::Next;
use axum::middleware::{self};
use axum::response::Response;
use axum::routing::get;
use axum::routing::post;
use axum::Json;
use axum_extra::response::ErasedJson;
use block::get_tip_height;
use dashmap::DashMap;
use error::RestError;
use http::StatusCode;
use neptune_consensus::type_scripts::native_currency_amount::NativeCurrencyAmount;
use neptune_mempool::transaction_kernel_id::Txid;
use neptune_primitives::timestamp::Timestamp;
use neptune_wallet::address::KeyType;
use neptune_wallet::address::ReceivingAddress;
use neptune_wallet::incoming_utxo::IncomingUtxoRecoveryData;
use neptune_wallet::utxo_notification::UtxoNotificationMedium;
use once_cell::sync::Lazy;
use serde::Deserialize;
use serde::Serialize;
use tokio::net::TcpListener;
use tokio::sync::oneshot::Sender;
use tokio::sync::Mutex;
use tokio::task::JoinHandle;
use tower_http::cors::CorsLayer;
use tracing::*;
use transaction_status::forget_tx;
use transaction_status::get_pending_transaction;
use transaction_status::remove_expired;

use crate::config::consts::RPC_PORT;
use crate::config::Config;
use crate::logger::LastFailure;
use crate::rpc_client::node_rpc_client;
use crate::service::get_state;
use crate::wallet::balance::WalletHistory;
use crate::wallet::incoming_payments::IncomingPayment;
use crate::wallet::keys::AddressRecord;
use crate::wallet::send_stop::StopOutcome;
use crate::wallet::sync::SyncState;
use crate::wallet::sync::SyncStatus;
use crate::wallet::watch_only::WatchOnlyAddressRecord;
use crate::wallet::AddressBalances;
use crate::wallet::CoinsNeeded;
use crate::wallet::InputSelectionRule;
// mod middleware;
mod block;
#[cfg(feature = "cli")]
pub(crate) mod client;
pub(crate) mod commands;
mod error;
pub(crate) mod tls;
mod transaction_status;

static RPC_CLOSER: Lazy<Mutex<Option<RpcHandler>>> = Lazy::new(|| Mutex::new(None));

/// The last failure of each GET request, by route. The interface repeats many of
/// them on a timer.
static GET_FAILURES: Lazy<DashMap<String, LastFailure>> = Lazy::new(DashMap::new);

pub(crate) async fn stop_rpc_server() -> Result<()> {
    debug!("Stopping the local API");
    let mut closer = RPC_CLOSER.lock().await;
    if let Some(handler) = closer.take() {
        handler.stop().await?;
    }
    Ok(())
}

#[derive(Debug)]
pub(crate) struct RpcHandler {
    pub(crate) closer: Sender<()>,
    pub(crate) handler: JoinHandle<()>,
}

impl RpcHandler {
    pub(crate) async fn stop(self) -> Result<()> {
        self.closer
            .send(())
            .map_err(|_| anyhow!("the receiver dropped"))?;
        let abort = self.handler.abort_handle();
        let timeout = tokio::time::timeout(std::time::Duration::from_secs(10), self.handler).await;
        if timeout.is_err() {
            warn!("The local API did not stop within 10 seconds, ending it");
            abort.abort();
        }
        Ok(())
    }

    pub(crate) fn is_finished(&self) -> bool {
        self.handler.is_finished()
    }
}

/// Balances returned by `GET /rpc/wallet/balance`.
///
/// All amounts are full-precision decimal strings, never JSON numbers, so
/// 34-decimal amounts survive the trip to the frontend.
///
/// The time-locked balance is not returned directly; it is derivable as:
/// `locked = total_balance - spendable_balance - held`.
#[derive(Debug, Serialize)]
pub(crate) struct WalletBalance {
    /// Balance right now excluding locked coins and coins tied up
    /// in outgoing pending transactions.
    pub(crate) spendable_balance: String,
    /// Change receivable from pending outgoing transactions, and the coins of
    /// those the node dropped.
    pub(crate) held: String,
    /// Total balance including locked coins, as it will stand once the outgoing
    /// pending transactions that the node has not dropped are confirmed.
    pub(crate) total_balance: String,
    /// The account these figures were read from. It can differ from the active
    /// one while an account switch is under way.
    pub(crate) wallet_id: i64,
}

/// Payments to the account that no block has taken and those of the last few
/// blocks, returned by `GET /rpc/wallet/incoming` and
/// `GET /rpc/mempool/incoming`.
#[derive(Debug, Serialize)]
pub(crate) struct IncomingPayments {
    pub(crate) payments: Vec<IncomingPayment>,
    /// The account they belong to, as in [`WalletBalance`].
    pub(crate) wallet_id: i64,
    /// Whether the node shows its mempool. None until that is known.
    pub(crate) mempool_shown: Option<bool>,
}

pub(crate) struct WalletRpcImpl;
impl WalletRpc for WalletRpcImpl {}

//TODO: move to crate::command
pub(crate) trait WalletRpc {
    async fn sync_state() -> SyncStatus {
        crate::service::get_state::<Arc<SyncState>>().status().await
    }

    async fn wallet_balance() -> Result<WalletBalance, RestError> {
        let wallet = &get_state::<Arc<SyncState>>().wallet;
        let (spendable_balance, held, total_balance) = wallet.get_all_balance().await?;
        Ok(WalletBalance {
            spendable_balance: spendable_balance.display_lossless(),
            held: held.display_lossless(),
            total_balance: total_balance.display_lossless(),
            wallet_id: wallet.id,
        })
    }
    async fn current_wallet_address(index: u64) -> Result<String, RestError> {
        let wallet = &get_state::<Arc<SyncState>>().wallet;
        let address = wallet.get_address(KeyType::Generation, index).await?;
        Ok(address)
    }
    async fn history() -> Result<Vec<WalletHistory>, RestError> {
        let wallet = &get_state::<Arc<SyncState>>().wallet;
        let history = wallet.get_balance_history().await?;
        Ok(history)
    }
    /// The incoming payments on record. Empty if the node does not show its
    /// mempool, since the wallet then cannot tell what becomes of them.
    async fn incoming_payments() -> Result<IncomingPayments, RestError> {
        let wallet = &get_state::<Arc<SyncState>>().wallet;
        let mempool_shown = wallet.mempool_shown();
        let payments = if mempool_shown == Some(false) {
            vec![]
        } else {
            wallet.incoming_payments().await?
        };
        Ok(IncomingPayments {
            payments,
            wallet_id: wallet.id,
            mempool_shown,
        })
    }

    /// The incoming payments after a look in the node's mempool.
    async fn look_for_payments() -> Result<IncomingPayments, RestError> {
        get_state::<Arc<SyncState>>().look_for_payments().await?;
        Self::incoming_payments().await
    }

    async fn avaliable_utxos() -> Result<Vec<Utxo>, RestError> {
        let wallet = &get_state::<Arc<SyncState>>().wallet;
        let mut utxos = {
            let mut tx = wallet.pool.begin().await.map_err(anyhow::Error::from)?;
            wallet.get_unspent_utxos(&mut tx).await?
        };

        utxos.sort_by_key(|v| v.recovery_data.utxo.get_native_currency_amount());

        let now = Timestamp::now();
        let utxos = utxos
            .into_iter()
            .map(|v| Utxo {
                id: v.id,
                hash: v.hash,
                confirm_timestamp: v.confirmed_in_block.timestamp,
                confirm_height: v.confirm_height,
                confirmed_txid: v.confirmed_txid,
                amount: v
                    .recovery_data
                    .utxo
                    .get_native_currency_amount()
                    .display_lossless(),
                locked: match v.recovery_data.utxo.release_date() {
                    Some(v) => v > now,
                    None => false,
                },
                release_date: v.recovery_data.utxo.release_date(),
            })
            .collect::<Vec<_>>();
        Ok(utxos)
    }

    async fn import_incoming_randomness(
        payload: Vec<IncomingUtxoRecoveryData>,
    ) -> Result<String, RestError> {
        let wallet = &get_state::<Arc<SyncState>>().wallet;

        let recovered = wallet
            .import_randomness(node_rpc_client(), payload)
            .await?
            .display_lossless();

        debug!("Recovered from the imported randomness: {recovered} NPT");

        Ok(recovered)
    }

    async fn known_addresses(key_type: KeyType) -> Result<Vec<AddressRecord>> {
        let wallet = &get_state::<Arc<SyncState>>().wallet;
        let addresses = wallet.known_addresses(key_type).await?;

        Ok(addresses)
    }

    async fn set_address_label(
        key_type: KeyType,
        key_index: u64,
        label: Option<String>,
    ) -> Result<()> {
        let wallet = &get_state::<Arc<SyncState>>().wallet;
        wallet.set_address_label(key_type, key_index, label).await
    }

    async fn address_balances() -> Result<AddressBalances> {
        let wallet = &get_state::<Arc<SyncState>>().wallet;
        wallet.address_balances().await
    }

    async fn generate_new_address(key_type: KeyType) -> Result<AddressRecord> {
        let wallet = &get_state::<Arc<SyncState>>().wallet;

        let address = wallet.generate_new_address(key_type).await?;

        Ok(address)
    }

    async fn add_watch_only_address(
        key_type: String,
        address: String,
        preimage: Option<String>,
        name: String,
    ) -> Result<WatchOnlyAddressRecord, RestError> {
        let wallet = &get_state::<Arc<SyncState>>().wallet;
        let record = wallet
            .add_watch_only(&key_type, &address, preimage, name)
            .await?;
        Ok(record)
    }

    async fn known_watch_only_addresses() -> Result<Vec<WatchOnlyAddressRecord>, RestError> {
        let wallet = &get_state::<Arc<SyncState>>().wallet;
        let records = wallet.known_watch_only().await?;
        Ok(records)
    }

    async fn remove_watch_only_address(id: i64) -> Result<(), RestError> {
        let wallet = &get_state::<Arc<SyncState>>().wallet;
        wallet.remove_watch_only(id).await?;
        Ok(())
    }

    async fn rename_watch_only_address(id: i64, name: String) -> Result<(), RestError> {
        let wallet = &get_state::<Arc<SyncState>>().wallet;
        wallet.rename_watch_only(id, name).await?;
        Ok(())
    }

    async fn send_to_address(params: SendToAddressParams) -> Result<SendResponse, RestError> {
        debug!(
            "Sending a payment, lustration accepted: {}",
            params.accept_lustrations
        );

        get_state::<Arc<Config>>()
            .check_send_password(params.password.as_deref())
            .await?;

        let mut outputs = Vec::with_capacity(params.outputs.len());

        let wallet = &get_state::<Arc<SyncState>>().wallet;
        for output in params.outputs {
            let address = ReceivingAddress::from_bech32m(&output.address, wallet.network)?;
            let amount = NativeCurrencyAmount::coins_from_str(&output.amount)?;
            outputs.push((address, amount));
        }

        let utxo_notification_media = (
            UtxoNotificationMedium::OnChain,
            UtxoNotificationMedium::OnChain,
        );

        let fee = NativeCurrencyAmount::coins_from_str(&params.fee)?;

        let rule = if let Some(input_rule) = params.input_rule {
            InputSelectionRule::from_str(&input_rule)
                .ok()
                .unwrap_or_default()
        } else {
            InputSelectionRule::default()
        };

        let (tx, outputs) = wallet
            .send_to_address(
                outputs,
                utxo_notification_media,
                fee,
                rule,
                params.inputs,
                params.accept_lustrations,
                params.replaces,
            )
            .await
            .map_err(anyhow::Error::from)?;

        info!("Sent a payment");
        debug!("Transaction id of the payment: {}", tx.txid());

        Ok(SendResponse {
            txid: tx.txid().to_string(),
            outputs,
        })
    }

    /// Stops the send under way, unless its transaction is already on its way.
    fn stop_send() -> StopOutcome {
        let outcome = crate::wallet::send_stop::SENDS.stop();
        if matches!(outcome, StopOutcome::Stopped) {
            info!("The user stopped the send");
        }
        outcome
    }

    async fn coins_needed(params: CoinsNeededParams) -> Result<CoinsNeeded, RestError> {
        let wallet = &get_state::<Arc<SyncState>>().wallet;
        let total = NativeCurrencyAmount::coins_from_str(&params.total)?;
        Ok(wallet.coins_needed(total).await?)
    }

    /// Cheap pre-check for the UI: would sending with these parameters require
    /// lustration, and which inputs would it spend? Runs the same input selection as
    /// [`Self::send_to_address`] but stops before proving, so the UI can prompt the
    /// user once, up front, instead of proving the transaction twice. The returned
    /// `input_ids` let the UI pin the selection for the actual send so a new block
    /// can't change it. `accept_lustrations` is ignored here.
    async fn requires_lustration(
        params: SendToAddressParams,
    ) -> Result<RequiresLustrationResponse, RestError> {
        let wallet = &get_state::<Arc<SyncState>>().wallet;

        let mut outputs = Vec::with_capacity(params.outputs.len());
        for output in params.outputs {
            let address = ReceivingAddress::from_bech32m(&output.address, wallet.network)?;
            let amount = NativeCurrencyAmount::coins_from_str(&output.amount)?;
            outputs.push((address, amount));
        }

        let fee = NativeCurrencyAmount::coins_from_str(&params.fee)?;

        let rule = if let Some(input_rule) = params.input_rule {
            InputSelectionRule::from_str(&input_rule)
                .ok()
                .unwrap_or_default()
        } else {
            InputSelectionRule::default()
        };

        let (requires_lustration, input_ids) = wallet
            .requires_lustration(outputs, fee, rule, params.inputs, params.replaces)
            .await?;

        Ok(RequiresLustrationResponse {
            requires_lustration,
            input_ids,
        })
    }
}

pub(crate) async fn start_rpc_server() -> Result<(), anyhow::Error> {
    let address: SocketAddr =
        SocketAddr::V4(SocketAddrV4::new(Ipv4Addr::new(127, 0, 0, 1), RPC_PORT));

    let cors = CorsLayer::new()
        .allow_origin(tower_http::cors::Any)
        .allow_methods([
            axum::http::Method::GET,
            axum::http::Method::POST,
            axum::http::Method::OPTIONS,
        ])
        .allow_headers([
            axum::http::header::CONTENT_TYPE,
            axum::http::header::AUTHORIZATION,
        ]);

    let router = {
        let routes = axum::Router::new()
            .route("/rpc/scan/{start}/{end}", get(scan_blocks))
            .route("/rpc/scan/state", get(sync_state))
            .route("/rpc/wallet/balance", get(wallet_balance))
            .route("/rpc/wallet/address/{index}", get(wallet_address))
            .route("/rpc/wallet/history", get(history))
            .route("/rpc/wallet/available_utxos", get(avaliable_utxos))
            .route("/rpc/wallet/incoming", get(incoming_payments))
            .route("/rpc/mempool/incoming", get(look_for_payments))
            .route("/rpc/mempool/pendingtx", get(get_pending_transaction))
            .route("/rpc/forget_tx/{id}", get(forget_tx))
            .route("/rpc/remove_expired/{id}", get(remove_expired))
            .route("/rpc/send", post(send_to_address))
            .route("/rpc/send/stop", post(stop_send))
            .route("/rpc/requires_lustration", post(requires_lustration))
            .route("/rpc/coins_needed", post(coins_needed))
            .route("/rpc/block/tip_height", get(get_tip_height));

        routes
            .layer(middleware::from_fn(auth_middleware))
            .layer(middleware::from_fn(log_middleware))
            // Enable CORS.
            .layer(cors)
    };

    let listener = TcpListener::bind(address).await?;

    let (tx, rx) = tokio::sync::oneshot::channel::<()>();

    let handler = tokio::spawn(async move {
        axum::serve(
            listener,
            router.into_make_service_with_connect_info::<SocketAddr>(),
        )
        .with_graceful_shutdown(async {
            let _ = rx.await;
        })
        .await
        .unwrap();
    });

    let mut rpc_handler = RPC_CLOSER.lock().await;
    rpc_handler.replace(RpcHandler {
        closer: tx,
        handler,
    });
    debug!("Started the local API at {address}");

    Ok(())
}

async fn log_middleware(
    ConnectInfo(addr): ConnectInfo<SocketAddr>,
    request: Request<Body>,
    next: Next,
) -> Result<Response, StatusCode> {
    // Failures are logged by route, as the path can hold a transaction id.
    let route = request.extensions().get::<MatchedPath>().map_or_else(
        || "unknown route".to_string(),
        |route| route.as_str().to_string(),
    );
    let method = request.method().clone();
    let is_get = method == http::Method::GET;
    match route.as_str() {
        "/rpc/scan/state"
        | "/rpc/block/tip_height"
        | "/rpc/mempool/incoming"
        | "/rpc/mempool/pendingtx" => {}
        _ => {
            debug!(
                "Received {} {} from {addr}",
                request.method(),
                request.uri()
            );
        }
    }

    let response = next.run(request).await;
    let (res_parts, res_body) = response.into_parts();

    let body_bytes = axum::body::to_bytes(res_body, usize::MAX).await.unwrap();
    let body = String::from_utf8_lossy(&body_bytes);
    let reason = body.strip_prefix(error::PREFIX).unwrap_or(&body);

    if res_parts.status == error::DECLINED {
        debug!("Declined {method} {route}: {reason}");
    } else if res_parts.status != StatusCode::OK {
        let line = format!(
            "Could not answer {method} {route}, status {}: {reason}",
            res_parts.status.as_u16()
        );
        if !is_get || GET_FAILURES.entry(route).or_default().is_new(&line) {
            error!("{line}");
        } else {
            debug!("{line}");
        }
    } else if let Some(failure) = GET_FAILURES.get(&route) {
        failure.is_over();
    }
    let res = Response::from_parts(res_parts, Body::from(body_bytes));

    Ok(res)
}

async fn auth_middleware(req: Request<Body>, next: Next) -> Result<Response, StatusCode> {
    let config = crate::service::get_state::<Arc<Config>>();
    let secret = config
        .get_secret_key()
        .await
        .map_err(|_| StatusCode::INTERNAL_SERVER_ERROR)?;

    let token = tls::get_p256_pubkey(&secret);
    let token = hex::encode(token);

    let auth_header = req
        .headers()
        .get(http::header::AUTHORIZATION)
        .and_then(|header| header.to_str().ok());
    let auth_header = if let Some(auth_header) = auth_header {
        auth_header
    } else {
        return Err(StatusCode::UNAUTHORIZED);
    };

    if auth_header != format!("Bearer {}", token) {
        return Err(StatusCode::UNAUTHORIZED);
    }

    Ok(next.run(req).await)
}

async fn scan_blocks(Path((_start, end)): Path<(u64, u64)>) -> Result<ErasedJson, RestError> {
    Ok(ErasedJson::pretty(end))
}

async fn sync_state() -> Result<ErasedJson, RestError> {
    Ok(ErasedJson::pretty(WalletRpcImpl::sync_state().await))
}

async fn wallet_balance() -> Result<ErasedJson, RestError> {
    Ok(ErasedJson::pretty(WalletRpcImpl::wallet_balance().await?))
}

async fn wallet_address(Path(index): Path<u64>) -> Result<ErasedJson, RestError> {
    Ok(ErasedJson::pretty(
        WalletRpcImpl::current_wallet_address(index).await?,
    ))
}

async fn history() -> Result<ErasedJson, RestError> {
    Ok(ErasedJson::pretty(WalletRpcImpl::history().await?))
}

async fn incoming_payments() -> Result<ErasedJson, RestError> {
    Ok(ErasedJson::pretty(
        WalletRpcImpl::incoming_payments().await?,
    ))
}

async fn look_for_payments() -> Result<ErasedJson, RestError> {
    Ok(ErasedJson::pretty(
        WalletRpcImpl::look_for_payments().await?,
    ))
}

#[derive(Serialize, Deserialize)]
pub(crate) struct SendToAddressParams {
    pub(crate) outputs: Vec<Output>,
    pub(crate) fee: String,
    pub(crate) input_rule: Option<String>,
    #[serde(default)]
    pub(crate) inputs: Vec<i64>,
    pub(crate) accept_lustrations: bool,
    /// The id of the dropped payment that this is another try of.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(crate) replaces: Option<String>,
    /// The wallet password; needed unless "Password to send" is off in Settings.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(crate) password: Option<String>,
}

#[derive(Serialize, Deserialize)]
pub(crate) struct Output {
    pub(crate) address: String,
    pub(crate) amount: String,
}

#[derive(Debug, Serialize, Deserialize)]
pub(crate) struct OutputInfo {
    // Canonical commitment (hex) — the output's on-chain identifier.
    pub(crate) commitment: String,
    pub(crate) amount: String,
    // True when this output returns funds to this wallet (change / self-send),
    // so the UI can distinguish it from the recipient output(s).
    pub(crate) is_change: bool,
    // Recipient address (bech32m) for non-change outputs, so the UI can group
    // outputs under the address they pay. None for change and for any output
    // whose address can't be resolved.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(crate) address: Option<String>,
}

#[derive(Debug, Serialize, Deserialize)]
pub(crate) struct SendResponse {
    txid: String,
    outputs: Vec<OutputInfo>,
}

#[derive(Debug, Serialize, Deserialize)]
pub(crate) struct RequiresLustrationResponse {
    requires_lustration: bool,
    // db ids of the inputs the pre-check selected, so the UI can pin them for the send.
    input_ids: Vec<i64>,
}

async fn send_to_address(Json(params): Json<SendToAddressParams>) -> Result<ErasedJson, RestError> {
    // Its own task, so the send outlives this request: closing the window
    // ends the request, not the send.
    let send = tokio::spawn(WalletRpcImpl::send_to_address(params));
    let response = send.await.map_err(anyhow::Error::from)??;
    Ok(ErasedJson::pretty(response))
}

async fn stop_send() -> ErasedJson {
    ErasedJson::pretty(WalletRpcImpl::stop_send())
}

async fn requires_lustration(
    Json(params): Json<SendToAddressParams>,
) -> Result<ErasedJson, RestError> {
    Ok(ErasedJson::pretty(
        WalletRpcImpl::requires_lustration(params).await?,
    ))
}

#[derive(Deserialize)]
pub(crate) struct CoinsNeededParams {
    /// Amounts plus fee, in NPT.
    pub(crate) total: String,
}

async fn coins_needed(Json(params): Json<CoinsNeededParams>) -> Result<ErasedJson, RestError> {
    Ok(ErasedJson::pretty(
        WalletRpcImpl::coins_needed(params).await?,
    ))
}

#[derive(Serialize)]
pub(crate) struct Utxo {
    pub(crate) id: i64,
    pub(crate) hash: String,
    pub(crate) confirm_timestamp: Timestamp,
    // this two values are used to rollback
    pub(crate) confirm_height: i64,
    pub(crate) confirmed_txid: Option<String>,
    pub(crate) amount: String,
    pub(crate) locked: bool,
    // Time-lock release date (ms since epoch), when the UTXO carries one. The
    // UI shows WHEN a locked coin unlocks, not just that it is locked. Note a
    // date can be present with locked == false once the lock has expired.
    pub(crate) release_date: Option<Timestamp>,
}

async fn avaliable_utxos() -> Result<ErasedJson, RestError> {
    Ok(ErasedJson::pretty(WalletRpcImpl::avaliable_utxos().await?))
}

#[cfg(test)]
mod tests {
    use axum::extract::connect_info::MockConnectInfo;
    use tower::ServiceExt;
    use tracing_test::traced_test;

    use super::*;
    use crate::wallet::send_stop::SendStopped;
    use crate::wallet::spend::SendError;

    async fn ask(method: http::Method, path: &str) {
        let failing = || async { Err::<(), _>(RestError::from(anyhow!("no answer"))) };
        let stopped = || async {
            let stopped = anyhow::Error::from(SendError::from(SendStopped));
            Err::<(), _>(RestError::from(stopped))
        };
        let request = Request::builder()
            .method(method)
            .uri(path)
            .body(Body::empty())
            .unwrap();
        axum::Router::new()
            .route("/rpc/test/{id}", get(failing).post(failing))
            .route("/rpc/test/send", post(stopped))
            .layer(middleware::from_fn(log_middleware))
            .layer(MockConnectInfo(SocketAddr::from(([127, 0, 0, 1], 1))))
            .oneshot(request)
            .await
            .unwrap();
    }

    fn errors(lines: &[&str], expected: usize) -> Result<(), String> {
        let errors: Vec<_> = lines.iter().filter(|line| line.contains("ERROR")).collect();
        if errors.len() == expected
            && errors
                .iter()
                .all(|line| line.contains(" /rpc/test/{id}, status 500: no answer"))
        {
            Ok(())
        } else {
            Err(format!("{errors:?}"))
        }
    }

    #[tokio::test]
    #[traced_test]
    async fn a_request_on_a_timer_logs_its_failure_once() {
        ask(http::Method::GET, "/rpc/test/secret1").await;
        ask(http::Method::GET, "/rpc/test/secret2").await;
        logs_assert(|lines| errors(lines, 1));

        ask(http::Method::POST, "/rpc/test/secret1").await;
        ask(http::Method::POST, "/rpc/test/secret1").await;
        logs_assert(|lines| errors(lines, 3));
    }

    #[tokio::test]
    #[traced_test]
    async fn a_stopped_send_is_no_error() {
        ask(http::Method::POST, "/rpc/test/send").await;
        logs_assert(|lines| errors(lines, 0));
        assert!(logs_contain("Declined POST /rpc/test/send"));
    }
}
