use std::sync::Arc;

use axum::extract::Path;
use axum_extra::response::ErasedJson;
use neptune_primitives::timestamp::Timestamp;
use serde::Serialize;

use super::error::RestError;
use crate::rpc::WalletRpcImpl;
use crate::service::get_state;
use crate::wallet::sent_payments::SentPayment;
use crate::wallet::sync::SyncState;

/// Payments from the account that no block has taken, returned by
/// `GET /rpc/mempool/pendingtx`.
#[derive(Debug, Serialize)]
pub(crate) struct SentPayments {
    pub(crate) payments: Vec<SentPayment>,
    /// The account they belong to, as in [`crate::rpc::WalletBalance`].
    pub(crate) wallet_id: i64,
}

pub(crate) async fn get_pending_transaction() -> Result<ErasedJson, RestError> {
    Ok(ErasedJson::pretty(
        WalletRpcImpl::pending_transactions().await?,
    ))
}

pub(crate) async fn forget_tx(Path(id): Path<String>) -> Result<ErasedJson, RestError> {
    WalletRpcImpl::forget_tx(id).await?;
    Ok(ErasedJson::pretty(true))
}

pub(crate) async fn remove_expired(Path(id): Path<String>) -> Result<ErasedJson, RestError> {
    WalletRpcImpl::remove_expired(id).await?;
    Ok(ErasedJson::pretty(true))
}

pub(crate) trait TransactionStatusRpc {
    async fn pending_transactions() -> Result<SentPayments, RestError> {
        let wallet = &get_state::<Arc<SyncState>>().wallet;
        Ok(SentPayments {
            payments: wallet.sent_payments(Timestamp::now()).await?,
            wallet_id: wallet.id,
        })
    }
    async fn forget_tx(txid: String) -> Result<(), RestError> {
        let wallet = &get_state::<Arc<SyncState>>().wallet;
        wallet.forget_tx(&txid).await?;
        Ok(())
    }
    /// Removes an expired payment, sent or incoming, from the list it is on.
    async fn remove_expired(id: String) -> Result<(), RestError> {
        let wallet = &get_state::<Arc<SyncState>>().wallet;
        wallet.remove_expired(&id, Timestamp::now()).await?;
        Ok(())
    }
}

impl TransactionStatusRpc for WalletRpcImpl {}
