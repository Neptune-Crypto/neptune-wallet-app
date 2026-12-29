use std::ops::Shr;
use std::sync::atomic::AtomicPtr;
use std::sync::atomic::Ordering;

use anyhow::ensure;
use anyhow::Result;
use neptune_consensus::block::block_header::BlockHeader;
use neptune_consensus::transaction::transaction_kernel::TransactionKernel;
use neptune_consensus::transaction::Transaction;
use neptune_mempool::transaction_kernel_id::Txid;
use neptune_mutator_set::addition_record::AdditionRecord;
use neptune_mutator_set::removal_record::absolute_index_set::AbsoluteIndexSet;
use neptune_primitives::announcement_flag::AnnouncementFlag;
use neptune_primitives::block_height::BlockHeight;
use neptune_primitives::block_selector::BlockSelector;
use neptune_rpc_api::api::rpc::RpcApi;
use neptune_rpc_api::api::rpc::RpcError;
use neptune_rpc_api::api::rpc::SubmitTransactionError;
use neptune_rpc_api::model::block::transaction_kernel::RpcTransactionKernelId;
use neptune_rpc_api::model::json::JsonError;
use neptune_rpc_api::model::wallet::mutator_set::RpcMsMembershipSnapshot;
use neptune_rpc_api::model::wallet::transaction::RpcTransaction;
use neptune_rpc_client::http::HttpClient;
use neptune_wallet::twenty_first::tip5::Digest;
use once_cell::sync::Lazy;
use thiserror::Error;
use tracing::debug;
use tracing::error;

use crate::config::DEFAULT_NODE;
use crate::wallet::wallet_block::WalletBlock;

static NODE_RPC_CLIENT: Lazy<NodeRpcClient> = Lazy::new(|| NodeRpcClient::new(""));

pub(crate) fn node_rpc_client() -> &'static NodeRpcClient {
    &NODE_RPC_CLIENT
}

/// What the log calls the node at `url`, whose address it does not show.
pub(crate) fn node_name(url: &str) -> &'static str {
    if url.trim_end_matches('/') == DEFAULT_NODE {
        "the default node"
    } else {
        "a custom node"
    }
}

pub(crate) struct NodeRpcClient {
    rest_server: AtomicPtr<HttpClient>,
}

impl NodeRpcClient {
    pub(crate) fn new(rest_server: &str) -> Self {
        let client = HttpClient::new(rest_server);
        Self {
            rest_server: AtomicPtr::new(Box::into_raw(Box::new(client))),
        }
    }

    fn rest_server(&self) -> &HttpClient {
        (unsafe { &*self.rest_server.load(Ordering::Relaxed) }) as _
    }

    pub(crate) fn set_rest_server(&self, rest: String) {
        if rest != DEFAULT_NODE {
            crate::logger::hide_node(&rest);
        }
        let client = HttpClient::new(rest);
        self.rest_server.store(
            Box::into_raw(Box::new(client)),
            std::sync::atomic::Ordering::Relaxed,
        );
    }

    pub(crate) async fn request_block(&self, height: u64) -> Result<Option<WalletBlock>> {
        debug!("Asking the node: request_block, height: {height}");
        let client = self.rest_server();

        let height = height.into();
        let block = client.get_blocks(height, height).await?;
        let block: Option<WalletBlock> = block.blocks.first().map(|x| x.clone().into());

        // Sanity check: block hash must be less than threshold dictated by
        // parent difficulty. But since we don't have parent, we just compare
        // to half of own difficulty. Never accept any blocks where this is not
        // satisfied, since difficulty cannot adjust more than ~25 % per block.
        // If needed, this can be ignored on the RegTest network. Feel free to
        // do that.
        if let Some(block) = &block {
            let meets_threshold = block.hash < block.kernel.header.difficulty.shr(1).target();
            ensure!(meets_threshold);
        }

        Ok(block)
    }

    pub(crate) async fn get_tip_header(&self) -> Result<BlockHeader> {
        debug!("Asking the node: get_tip_header");
        let client = self.rest_server();

        let header = client.tip_header().await?;
        let header = header.header.into();

        Ok(header)
    }

    pub(crate) async fn get_block_header(
        &self,
        block_selector: BlockSelector,
    ) -> Result<Option<BlockHeader>> {
        debug!(
            "Asking the node: get_block_header, block: {}",
            match block_selector {
                BlockSelector::Digest(digest) => digest.to_hex(),
                other => other.to_string(),
            }
        );
        let client = self.rest_server();

        let header = client.get_block_header(block_selector).await?;
        let header = header.header.map(|x| x.into());

        Ok(header)
    }

    pub(crate) async fn is_block_canonical(&self, digest: Digest) -> Result<bool> {
        debug!("Asking the node: is_block_canonical, block: {digest:x}");
        let client = self.rest_server();

        let is_canonical = client.is_block_canonical(digest).await?;
        let is_canonical = is_canonical.canonical;

        Ok(is_canonical)
    }

    pub(crate) async fn find_utxo_origin(
        &self,
        addition_records: AdditionRecord,
    ) -> Result<Option<(Digest, BlockHeader)>> {
        debug!(
            "Asking the node: find_utxo_origin, commitment: {}",
            addition_records.canonical_commitment.to_hex()
        );
        let client = self.rest_server();

        // Assume server manages a UTXO index, such that all block heights can be found
        let block_digest = client
            .find_utxo_origin(addition_records.into(), None)
            .await?
            .block;

        let Some(block_digest) = block_digest else {
            return Ok(None);
        };

        let block_header = client
            .get_block_header(BlockSelector::Digest(block_digest))
            .await?
            .header;

        let Some(block_header) = block_header else {
            return Ok(None);
        };

        Ok(Some((block_digest, block_header.into())))
    }

    /// Get a batch of blocks, up to the specified batch size, where the first
    /// returned block is the canonical block of the specified height.
    pub(crate) async fn request_block_by_height_range(
        &self,
        from_height: u64,
        batch_size: u64,
    ) -> Result<Vec<WalletBlock>> {
        ensure!(
            from_height != 0,
            "Cannot request genesis block from server. It must be produced locally."
        );
        debug!(
            "Asking the node: request_block_by_height_range, from height: {from_height}, blocks: {batch_size}"
        );
        let client = self.rest_server();
        let from_height: BlockHeight = from_height.into();
        let to_height: BlockHeight = (from_height + batch_size.try_into().unwrap())
            .previous()
            .expect("Cannot request genesis block from server");

        let blocks = client.get_blocks(from_height, to_height).await?;
        let blocks = blocks.blocks.into_iter().map(|x| x.into()).collect();

        Ok(blocks)
    }

    pub(crate) async fn broadcast_transaction(
        &self,
        tx: Transaction,
    ) -> Result<String, BroadcastError> {
        debug!(
            "Asking the node: broadcast_transaction, transaction id: {}",
            tx.txid()
        );

        let client = self.rest_server();

        let txid = tx.txid();
        let transaction: RpcTransaction = tx
            .try_into()
            .expect("Transaction must be transferable, i.e. not leak secrets.");

        let resp = client.submit_transaction(transaction).await;

        let resp = match resp {
            Ok(resp) => resp,
            Err(e) => {
                error!("Could not hand the transaction to the node: {e}");

                return Err(e.into());
            }
        };

        if !resp.success {
            return Err(BroadcastError::UnspecifiedServerError);
        }

        Ok(txid.to_string())
    }

    /// Get mutator set witness data required to restore the wallet's mutator
    /// set membership proofs, without leaking more privacy than what the
    /// publication of a transaction would.
    pub(crate) async fn restore_msmps(
        &self,
        request: Vec<AbsoluteIndexSet>,
    ) -> Result<RpcMsMembershipSnapshot> {
        debug!(
            "Asking the node: restore_msmps, membership proofs: {}",
            request.len()
        );
        let client = self.rest_server();

        let resp = client.restore_membership_proof(request).await?;

        Ok(resp.snapshot)
    }

    pub(crate) async fn are_bloom_indices_set(
        &self,
        index_sets: Vec<AbsoluteIndexSet>,
    ) -> Result<Vec<bool>> {
        debug!(
            "Asking the node: are_bloom_indices_set, index sets: {}",
            index_sets.len()
        );
        let client = self.rest_server();

        // TODO: Use batch-version of endpoint instead!
        let mut are_set = vec![];
        for index_set in index_sets {
            let resp = client.are_bloom_indices_set(index_set).await?;

            are_set.push(resp.are_set);
        }

        Ok(are_set)
    }

    /// Whether all Bloom filter bits of each index set are set in the node's
    /// mutator set, which is so once its coin is spent. The node takes at
    /// most 1,000 in one call.
    pub(crate) async fn batch_are_bloom_indices_set(
        &self,
        index_sets: Vec<AbsoluteIndexSet>,
    ) -> Result<Vec<bool>> {
        debug!(
            "Asking the node: batch_are_bloom_indices_set, index sets: {}",
            index_sets.len()
        );
        let resp = self
            .rest_server()
            .batch_are_bloom_indices_set(index_sets)
            .await?;

        Ok(resp.are_set)
    }

    /// Heights of the blocks that hold an announcement with one of the flags.
    /// Orphaned blocks are included, and the node lists only the first 10,000
    /// blocks of each flag.
    pub(crate) async fn block_heights_by_flags(
        &self,
        flags: Vec<AnnouncementFlag>,
    ) -> Result<Vec<u64>, IndexError> {
        debug!(
            "Asking the node: block_heights_by_flags, flags: {}",
            flags.len()
        );
        let resp = self.rest_server().block_heights_by_flags(flags).await?;

        Ok(resp.block_heights.into_iter().map(u64::from).collect())
    }

    /// Heights of the canonical blocks that spend one of the index sets.
    pub(crate) async fn block_heights_by_absolute_index_sets(
        &self,
        index_sets: Vec<AbsoluteIndexSet>,
    ) -> Result<Vec<u64>, IndexError> {
        debug!(
            "Asking the node: block_heights_by_absolute_index_sets, index sets: {}",
            index_sets.len()
        );
        let resp = self
            .rest_server()
            .block_heights_by_absolute_index_sets(index_sets)
            .await?;

        Ok(resp.block_heights.into_iter().map(u64::from).collect())
    }

    /// Heights of the canonical blocks that hold one of the addition records.
    pub(crate) async fn block_heights_by_addition_records(
        &self,
        addition_records: Vec<AdditionRecord>,
    ) -> Result<Vec<u64>, IndexError> {
        debug!(
            "Asking the node: block_heights_by_addition_records, addition records: {}",
            addition_records.len()
        );
        let addition_records = addition_records.into_iter().map(Into::into).collect();
        let resp = self
            .rest_server()
            .block_heights_by_addition_records(addition_records)
            .await?;

        Ok(resp.block_heights.into_iter().map(u64::from).collect())
    }

    /// Ids of the transactions that wait in the node's mempool.
    pub(crate) async fn mempool_transaction_ids(&self) -> Result<Vec<Digest>, MempoolError> {
        debug!("Asking the node: mempool_transaction_ids");
        let resp = self.rest_server().transactions().await?;

        Ok(resp.transactions.into_iter().map(|id| id.0).collect())
    }

    /// A transaction of the node's mempool, without its proof.
    pub(crate) async fn mempool_transaction(
        &self,
        id: Digest,
    ) -> Result<Option<TransactionKernel>, MempoolError> {
        debug!("Asking the node: mempool_transaction, kernel id: {id:x}");
        let resp = self
            .rest_server()
            .get_transaction_kernel(RpcTransactionKernelId(id))
            .await?;

        Ok(resp.kernel.map(Into::into))
    }
}

/// Why the node's mempool could not be read.
#[derive(Error, Debug)]
pub(crate) enum MempoolError {
    /// The node does not offer the mempool calls.
    #[error("The node does not show its mempool.")]
    NotOffered,
    #[error(transparent)]
    Other(#[from] anyhow::Error),
}

impl From<RpcError> for MempoolError {
    fn from(value: RpcError) -> Self {
        match value {
            RpcError::Server(JsonError::MethodNotFound) => Self::NotOffered,
            other => Self::Other(anyhow::Error::msg(other.to_string())),
        }
    }
}

/// Why the node's coin index gave no answer.
#[derive(Error, Debug)]
pub(crate) enum IndexError {
    /// The node keeps no coin index, so it does not offer the index calls.
    #[error("The node has no coin index.")]
    NotPresent,
    #[error("{0}")]
    Other(anyhow::Error),
}

impl From<RpcError> for IndexError {
    fn from(value: RpcError) -> Self {
        match value {
            RpcError::UtxoIndexNotPresent | RpcError::Server(JsonError::MethodNotFound) => {
                Self::NotPresent
            }
            other => Self::Other(anyhow::Error::msg(other.to_string())),
        }
    }
}

#[derive(Error, Debug)]
pub(crate) enum BroadcastError {
    #[error("Connection timeout")]
    Timeout,
    #[error("Connection error: {0}")]
    Connection(reqwest::Error),
    #[error("Server error: {0}")]
    Server(anyhow::Error),
    #[error("Internal error: {0}")]
    Internal(anyhow::Error),
    /// Built on a block too far behind the node's tip.
    #[error("Transaction is not confirmable relative to the node's mutator set.")]
    NotConfirmable,
    #[error("Transaction rejected by server.")]
    UnspecifiedServerError,
}

impl From<RpcError> for BroadcastError {
    fn from(value: RpcError) -> Self {
        match value {
            RpcError::SubmitTransaction(SubmitTransactionError::NotConfirmable) => {
                Self::NotConfirmable
            }
            other => Self::Server(anyhow::Error::msg(other.to_string())),
        }
    }
}

impl From<reqwest::Error> for BroadcastError {
    fn from(e: reqwest::Error) -> Self {
        if e.is_timeout() {
            BroadcastError::Timeout
        } else if e.is_connect() {
            BroadcastError::Connection(e)
        } else {
            BroadcastError::Server(e.into())
        }
    }
}

impl From<anyhow::Error> for BroadcastError {
    fn from(e: anyhow::Error) -> Self {
        BroadcastError::Internal(e)
    }
}

#[cfg(test)]
mod tests {
    use axum::http::header::ACCEPT_ENCODING;
    use axum::http::header::CONTENT_ENCODING;
    use axum::http::HeaderMap;
    use serde_json::json;

    use super::*;

    /// The send path keys its retry on this variant, so the mapping has to stay
    /// exact: anything that flattens it into Server turns a recoverable race into
    /// a failed send.
    #[test]
    fn not_confirmable_survives_as_its_own_variant() {
        let err: BroadcastError =
            RpcError::SubmitTransaction(SubmitTransactionError::NotConfirmable).into();
        assert!(matches!(err, BroadcastError::NotConfirmable));
    }

    #[test]
    fn other_submission_failures_are_server_errors() {
        let err: BroadcastError =
            RpcError::SubmitTransaction(SubmitTransactionError::FeeNegative).into();
        assert!(matches!(err, BroadcastError::Server(_)));
    }

    #[test]
    fn a_node_without_the_index_is_told_apart() {
        let missing_call: IndexError = RpcError::Server(JsonError::MethodNotFound).into();
        assert!(matches!(missing_call, IndexError::NotPresent));
        let no_index: IndexError = RpcError::UtxoIndexNotPresent.into();
        assert!(matches!(no_index, IndexError::NotPresent));

        let other: IndexError = RpcError::Server(JsonError::InternalError).into();
        assert!(matches!(other, IndexError::Other(_)));
    }

    #[test]
    fn a_node_that_hides_its_mempool_is_told_apart() {
        let missing_call: MempoolError = RpcError::Server(JsonError::MethodNotFound).into();
        assert!(matches!(missing_call, MempoolError::NotOffered));

        let other: MempoolError = RpcError::Server(JsonError::InternalError).into();
        assert!(matches!(other, MempoolError::Other(_)));
    }

    #[test]
    fn unrelated_rpc_errors_are_server_errors() {
        let err: BroadcastError = RpcError::InvalidAddress.into();
        assert!(matches!(err, BroadcastError::Server(_)));
    }

    #[tokio::test]
    async fn compressed_answers_are_asked_for_and_read() {
        let answer = |headers: HeaderMap| async move {
            let accepted = headers[ACCEPT_ENCODING].to_str().unwrap();
            assert!(accepted.contains("zstd") && accepted.contains("gzip"));
            let answer = json!({ "jsonrpc": "2.0", "id": 0, "result": { "canonical": true } });
            let answer = zstd::encode_all(answer.to_string().as_bytes(), 3).unwrap();
            ([(CONTENT_ENCODING, "zstd")], answer)
        };
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let url = format!("http://{}", listener.local_addr().unwrap());
        let node = axum::Router::new().fallback(answer);
        tokio::spawn(async move { axum::serve(listener, node).await });

        let client = NodeRpcClient::new(&url);
        assert!(client.is_block_canonical(Digest::default()).await.unwrap());
    }
}
