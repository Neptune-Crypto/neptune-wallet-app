//! Payments to this account that the node holds until a block takes them.
//!
//! The node hands out its whole mempool and the wallet looks for payments in it
//! itself, so the node does not learn which ones are the wallet's. A payment is
//! known by its addition record: nodes merge waiting transactions and give them
//! new ids, but their outputs stay the same.

use std::collections::HashMap;
use std::collections::HashSet;
use std::time::Duration;
use std::time::Instant;

use anyhow::Result;
use neptune_consensus::consensus_rule_set::TX_BACKDATING_LIMIT;
use neptune_consensus::transaction::transaction_kernel::TransactionKernel;
use neptune_consensus::type_scripts::native_currency_amount::NativeCurrencyAmount;
use neptune_mutator_set::addition_record::AdditionRecord;
use neptune_mutator_set::removal_record::absolute_index_set::AbsoluteIndexSet;
use neptune_primitives::timestamp::Timestamp;
use neptune_wallet::address::KeyType;
use neptune_wallet::incoming_utxo::IncomingUtxo;
use neptune_wallet::twenty_first::tip5::Digest;
use neptune_wallet::twenty_first::tip5::Tip5;
use num_traits::Zero;
use rayon::prelude::*;
use serde::Serialize;
use sqlx::Row;
use sqlx::SqliteConnection;

use super::balance::ReceivedOn;
use super::wallet_state_table::UtxoBlockInfo;
use super::UtxoRecoveryData;
use super::WalletState;
use crate::rpc_client::MempoolError;
use crate::rpc_client::NodeRpcClient;

/// Nodes drop a waiting transaction at this age, and refuse to take it back.
pub(super) const DROP_AGE: Timestamp = Timestamp::hours(10);

/// How long one look downloads transactions. The next look goes on from there.
const READ_TIME: Duration = Duration::from_secs(10);

/// A confirmed payment stays in the list for this many blocks, so that a view
/// of it can show the block that took it.
const CONFIRMED_BLOCKS: i64 = 10;

/// What the wallet asks of a node about payments that no block has taken.
pub(crate) trait Mempool {
    async fn transaction_ids(&self) -> Result<Vec<Digest>, MempoolError>;

    /// None if the transaction has left the mempool.
    async fn transaction(&self, id: Digest) -> Result<Option<TransactionKernel>, MempoolError>;

    /// The height and the timestamp of the newest block.
    async fn tip(&self) -> Result<(u64, Timestamp)>;

    /// Whether a block has spent any of these coins.
    async fn any_spent(&self, coins: Vec<AbsoluteIndexSet>) -> Result<bool>;
}

impl Mempool for NodeRpcClient {
    async fn transaction_ids(&self) -> Result<Vec<Digest>, MempoolError> {
        self.mempool_transaction_ids().await
    }

    async fn transaction(&self, id: Digest) -> Result<Option<TransactionKernel>, MempoolError> {
        self.mempool_transaction(id).await
    }

    async fn tip(&self) -> Result<(u64, Timestamp)> {
        let tip = self.get_tip_header().await?;
        Ok((tip.height.into(), tip.timestamp))
    }

    async fn any_spent(&self, coins: Vec<AbsoluteIndexSet>) -> Result<bool> {
        Ok(self.are_bloom_indices_set(coins).await?.contains(&true))
    }
}

/// The transactions of the node's mempool that were read.
pub(super) type ReadTransactions = HashMap<Digest, ReadTransaction>;

pub(super) struct ReadTransaction {
    pub(super) timestamp: Timestamp,
    pub(super) outputs: HashSet<AdditionRecord>,
}

/// A payment to this account found in a waiting transaction.
struct Found {
    key_type: KeyType,
    key_index: u64,
    utxo: IncomingUtxo,
}

impl Found {
    fn id(&self) -> String {
        payment_id(&self.utxo.addition_record())
    }
}

fn payment_id(addition_record: &AdditionRecord) -> String {
    addition_record.canonical_commitment.to_hex()
}

#[derive(Debug, Clone, Serialize)]
pub(crate) struct IncomingPayment {
    pub(crate) id: String,
    pub(crate) amount: String,
    /// The address it is paid to. None for a symmetric key.
    pub(crate) received_on: Option<ReceivedOn>,
    pub(crate) detected_at: Timestamp,
    /// No block took it, and the node no longer has it.
    pub(crate) dropped: bool,
    pub(crate) block: Option<PaymentBlock>,
}

#[derive(Debug, Clone, Serialize)]
pub(crate) struct PaymentBlock {
    pub(crate) height: u64,
    pub(crate) timestamp: Timestamp,
}

impl WalletState {
    /// Reads what is new in the node's mempool, records the payments to this
    /// account, and marks those to and from it that the node has dropped.
    /// Returns whether the account's total changed: a payment sent from it was
    /// dropped, or came back.
    ///
    /// Call this only when the account is at the tip: before that, the wallet
    /// cannot tell its own change from a payment.
    pub(crate) async fn look_in_mempool(
        &self,
        node: &impl Mempool,
        now: Timestamp,
    ) -> Result<bool, MempoolError> {
        let mut read = self.mempool_read.lock().await;
        let ids = node.transaction_ids().await;
        if matches!(ids, Err(MempoolError::NotOffered)) {
            *self.mempool_shown.lock().unwrap() = Some(false);
            return Ok(self.update_sent_payments(node, now, None, true).await?);
        }

        let waiting: HashSet<_> = ids?.into_iter().collect();
        read.retain(|id, _| waiting.contains(id));

        let started = Instant::now();
        for id in &waiting {
            if read.contains_key(id) {
                continue;
            }
            if started.elapsed() > READ_TIME {
                break;
            }
            let Some(transaction) = node.transaction(*id).await? else {
                continue;
            };
            let found = self.payments_in(&transaction).await?;
            self.record_payments(&found, now).await?;
            read.insert(
                *id,
                ReadTransaction {
                    timestamp: transaction.timestamp,
                    outputs: transaction.outputs.iter().copied().collect(),
                },
            );
        }

        // One that was not read could hold any of the payments.
        let read_all = read.len() == waiting.len();
        if read_all {
            *self.mempool_shown.lock().unwrap() = Some(true);
        }
        let outputs = read.values().flat_map(|transaction| &transaction.outputs);
        let held: HashSet<_> = outputs.map(payment_id).collect();
        self.mark_dropped(node, now, &held, read_all).await?;

        Ok(self
            .update_sent_payments(node, now, Some(&read), read_all)
            .await?)
    }

    /// Whether the node shows its mempool, where payments wait for a block.
    /// None until that is known.
    pub(crate) fn mempool_shown(&self) -> Option<bool> {
        *self.mempool_shown.lock().unwrap()
    }

    /// The timestamp of the node's newest block. None if this account has not
    /// scanned it, since that block can have taken a payment.
    pub(super) async fn scanned_tip_time(&self, node: &impl Mempool) -> Result<Option<Timestamp>> {
        let scanned = self.get_tip().await?.map_or(0, |(height, _)| height);
        let (height, timestamp) = node.tip().await?;

        Ok((height <= scanned).then_some(timestamp))
    }

    /// The payments from others to this account in `transaction`.
    async fn payments_in(&self, transaction: &TransactionKernel) -> Result<Vec<Found>> {
        let outputs: HashSet<_> = transaction.outputs.iter().copied().collect();
        let keys = self.known_and_future_keys();
        let mut found = HashMap::new();
        for (key_type, keys) in &keys {
            let announced: Vec<_> = keys
                .par_iter()
                .flat_map_iter(|(key_index, key)| {
                    key.scan_for_announced_utxos(transaction)
                        .into_iter()
                        .map(|utxo| (utxo.addition_record(), *key_index, utxo))
                })
                .filter(|(record, _, IncomingUtxo { utxo, .. })| {
                    outputs.contains(record)
                        && utxo.all_type_script_states_are_valid()
                        && utxo.get_native_currency_amount() > NativeCurrencyAmount::zero()
                })
                .collect();
            for (record, key_index, utxo) in announced {
                found.entry(record).or_insert(Found {
                    key_type: *key_type,
                    key_index,
                    utxo,
                });
            }
        }
        if found.is_empty() {
            return Ok(vec![]);
        }

        // What a send from this app pays to this account, such as change. A
        // merge can put the send in one transaction with someone else's payment.
        let mut conn = self.pool.acquire().await?;
        let mut sent_here = false;
        for payment in self.updater.get_pending_transactions(&mut conn).await? {
            for record in payment.addition_records() {
                sent_here |= outputs.contains(&record);
                found.remove(&record);
            }
        }
        // A transaction that spends coins of this account and is not recorded
        // here was sent from another device, or is about to be recorded. What
        // it pays to this account is change.
        if !found.is_empty() && !sent_here {
            let spent: HashSet<_> = transaction
                .inputs
                .iter()
                .map(|input| input.absolute_indices)
                .collect();
            let coins = self.get_unspent_utxos(&mut conn).await?;
            if coins
                .iter()
                .any(|coin| spent.contains(&coin.recovery_data.abs_i()))
            {
                found.clear();
            }
        }

        Ok(found.into_values().collect())
    }

    async fn record_payments(&self, found: &[Found], now: Timestamp) -> Result<()> {
        if found.is_empty() {
            return Ok(());
        }
        let mut tx = self.pool.begin().await?;
        for payment in found {
            let id = payment.id();
            let new = sqlx::query(
                "INSERT INTO incoming_payments (id, amount, key_type, key_index, detected_at) \
                 VALUES (?, ?, ?, ?, ?) ON CONFLICT(id) DO NOTHING",
            )
            .bind(&id)
            .bind(
                payment
                    .utxo
                    .utxo
                    .get_native_currency_amount()
                    .to_nau()
                    .to_string(),
            )
            .bind(payment.key_type.to_string())
            .bind(i64::try_from(payment.key_index)?)
            .bind(i64::try_from(now.to_millis())?)
            .execute(&mut *tx)
            .await?
            .rows_affected();
            if new == 0 {
                continue;
            }

            // Its block can have been scanned since the node was asked.
            let same_utxo =
                sqlx::query("SELECT id, recovery_data FROM wallet_state_utxos WHERE hash = ?")
                    .bind(Tip5::hash(&payment.utxo.utxo).to_hex())
                    .fetch_all(&mut *tx)
                    .await?;
            for row in same_utxo {
                let coin: UtxoRecoveryData = bincode::deserialize(row.get("recovery_data"))?;
                Self::confirm_payment(&mut tx, &coin, row.get("id")).await?;
            }
        }
        tx.commit().await?;

        Ok(())
    }

    /// Notes that `coin`, stored as `utxo_id`, is a payment that was awaited,
    /// if it is one.
    pub(super) async fn confirm_payment(
        tx: &mut SqliteConnection,
        coin: &UtxoRecoveryData,
        utxo_id: i64,
    ) -> Result<()> {
        sqlx::query("UPDATE incoming_payments SET utxo_id = ?, dropped = 0 WHERE id = ?")
            .bind(utxo_id)
            .bind(payment_id(&coin.addition_record()))
            .execute(&mut *tx)
            .await?;

        Ok(())
    }

    /// Makes the payments confirmed above `height` wait for a block again. Call
    /// this before their coins are deleted.
    pub(super) async fn await_payments_above(tx: &mut SqliteConnection, height: i64) -> Result<()> {
        sqlx::query(
            "UPDATE incoming_payments SET utxo_id = NULL \
             WHERE utxo_id IN (SELECT id FROM wallet_state_utxos WHERE confirm_height > ?)",
        )
        .bind(height)
        .execute(&mut *tx)
        .await?;

        Ok(())
    }

    async fn mark_dropped(
        &self,
        node: &impl Mempool,
        now: Timestamp,
        held: &HashSet<String>,
        read_all: bool,
    ) -> Result<()> {
        let rows: Vec<(String, i64, bool)> = sqlx::query_as(
            "SELECT id, detected_at, dropped FROM incoming_payments WHERE utxo_id IS NULL",
        )
        .fetch_all(&self.pool)
        .await?;
        let since = i64::try_from((now - DROP_AGE).to_millis())?;

        let back = rows
            .iter()
            .filter(|(id, _, dropped)| *dropped && held.contains(id));
        let mut changes: Vec<_> = back.map(|(id, ..)| (id, false)).collect();

        let gone: Vec<_> = rows
            .iter()
            .filter(|(id, detected_at, dropped)| {
                !dropped && *detected_at <= since && !held.contains(id)
            })
            .map(|(id, ..)| (id, true))
            .collect();
        if !gone.is_empty() && read_all && self.scanned_tip_time(node).await?.is_some() {
            changes.extend(gone);
        }

        for (id, dropped) in changes {
            // Not if it was confirmed meanwhile.
            sqlx::query(
                "UPDATE incoming_payments SET dropped = ? WHERE id = ? AND utxo_id IS NULL",
            )
            .bind(dropped)
            .bind(id)
            .execute(&self.pool)
            .await?;
        }

        Ok(())
    }

    /// The payments seen in the node's mempool that no block has taken, and
    /// those of the last few blocks. Newest first.
    pub(crate) async fn incoming_payments(&self) -> Result<Vec<IncomingPayment>> {
        let tip = self.get_tip().await?.map_or(0, |(height, _)| height);
        let rows = sqlx::query(
            "SELECT p.*, u.confirmed_in_block FROM incoming_payments p \
             LEFT JOIN wallet_state_utxos u ON u.id = p.utxo_id \
             WHERE p.utxo_id IS NULL OR u.confirm_height > ? \
             ORDER BY p.detected_at DESC, p.id",
        )
        .bind(i64::try_from(tip)? - CONFIRMED_BLOCKS)
        .fetch_all(&self.pool)
        .await?;
        let labels = self.address_labels().await?;

        rows.into_iter()
            .map(|row| {
                let amount: i128 = row.get::<String, _>("amount").parse()?;
                let key_type: KeyType = row
                    .get::<String, _>("key_type")
                    .parse()
                    .map_err(anyhow::Error::msg)?;
                let key_index = u64::try_from(row.get::<i64, _>("key_index"))?;
                let block = row
                    .get::<Option<String>, _>("confirmed_in_block")
                    .map(|block| serde_json::from_str::<UtxoBlockInfo>(&block))
                    .transpose()?;
                Ok(IncomingPayment {
                    id: row.get("id"),
                    amount: NativeCurrencyAmount::from_nau(amount).display_lossless(),
                    received_on: ReceivedOn::new(key_type, key_index, &labels),
                    detected_at: millis(row.get("detected_at"))?,
                    dropped: row.get("dropped"),
                    block: block.map(|block| PaymentBlock {
                        height: block.block_height,
                        timestamp: block.timestamp,
                    }),
                })
            })
            .collect()
    }

    /// Forgets a payment that the node dropped and that is too old for any
    /// block. False if there is none with this `id`.
    pub(super) async fn remove_expired_incoming(&self, id: &str, now: Timestamp) -> Result<bool> {
        let removed = sqlx::query(
            "DELETE FROM incoming_payments \
             WHERE id = ? AND utxo_id IS NULL AND dropped = 1 AND detected_at <= ?",
        )
        .bind(id)
        .bind(i64::try_from((now - TX_BACKDATING_LIMIT).to_millis())?)
        .execute(&self.pool)
        .await?
        .rows_affected();

        Ok(removed > 0)
    }

    /// When the wallet first saw each coin, by the coin's database id. Only
    /// for coins it saw before a block took them.
    pub(super) async fn detection_times(&self) -> Result<HashMap<i64, Timestamp>> {
        let rows: Vec<(i64, i64)> = sqlx::query_as(
            "SELECT utxo_id, detected_at FROM incoming_payments WHERE utxo_id IS NOT NULL",
        )
        .fetch_all(&self.pool)
        .await?;

        rows.into_iter()
            .map(|(utxo_id, detected_at)| Ok((utxo_id, millis(detected_at)?)))
            .collect()
    }
}

fn millis(value: i64) -> Result<Timestamp> {
    Ok(Timestamp::millis(value.try_into()?))
}

#[cfg(test)]
pub(super) mod tests {
    use std::slice::from_ref;

    use neptune_consensus::transaction::transaction_kernel::TransactionKernelProxy;
    use neptune_mutator_set::mutator_set_accumulator::MutatorSetAccumulator;
    use neptune_mutator_set::removal_record::chunk_dictionary::ChunkDictionary;
    use neptune_mutator_set::removal_record::RemovalRecord;
    use neptune_primitives::mast_hash::MastHash;
    use neptune_primitives::network::Network;
    use neptune_wallet::transaction_details::TransactionDetails;
    use neptune_wallet::transaction_output::TxOutput;
    use neptune_wallet::transaction_output::TxOutputList;
    use neptune_wallet::unlocked_utxo::UnlockedUtxo;
    use neptune_wallet::wallet_entropy::WalletEntropy;

    use super::*;
    use crate::tests::test_devnet_wallet;
    use crate::tests::wallet_block_from_test_data;
    use crate::wallet::wallet_block::WalletBlock;
    use crate::wallet::wallet_state_table::RollBack;

    pub(crate) const HEIGHT: u64 = 38260;

    /// A node with these transactions waiting.
    #[derive(Default)]
    pub(crate) struct Node {
        pub(crate) waiting: Vec<TransactionKernel>,
        /// Listed, but gone by the time they are asked for.
        pub(crate) listed_only: Vec<Digest>,
        pub(crate) hides_mempool: bool,
        pub(crate) height: u64,
        /// The hour of its newest block.
        pub(crate) tip_hour: usize,
        pub(crate) spent: Vec<AbsoluteIndexSet>,
    }

    impl Mempool for Node {
        async fn transaction_ids(&self) -> Result<Vec<Digest>, MempoolError> {
            if self.hides_mempool {
                return Err(MempoolError::NotOffered);
            }
            let ids = self.waiting.iter().map(TransactionKernel::mast_hash);
            Ok(ids.chain(self.listed_only.iter().copied()).collect())
        }

        async fn transaction(&self, id: Digest) -> Result<Option<TransactionKernel>, MempoolError> {
            let mut waiting = self.waiting.iter();
            Ok(waiting
                .find(|transaction| transaction.mast_hash() == id)
                .cloned())
        }

        async fn tip(&self) -> Result<(u64, Timestamp)> {
            Ok((self.height, at(self.tip_hour)))
        }

        async fn any_spent(&self, coins: Vec<AbsoluteIndexSet>) -> Result<bool> {
            Ok(coins.iter().any(|coin| self.spent.contains(coin)))
        }
    }

    pub(crate) fn output(key_type: KeyType, key_index: u64, coins: u32) -> TxOutput {
        let address = WalletEntropy::devnet_wallet()
            .nth_spending_key(key_type, key_index)
            .to_address();
        TxOutput::onchain_native_currency(
            NativeCurrencyAmount::coins(coins),
            rand::random(),
            address,
            false,
        )
    }

    pub(crate) fn transaction(
        outputs: &[TxOutput],
        spends: &[AbsoluteIndexSet],
    ) -> TransactionKernel {
        let block = wallet_block_from_test_data(HEIGHT).unwrap();
        let mut proxy =
            TransactionKernelProxy::from(block.kernel.body.transaction_kernel().clone());
        let outputs = TxOutputList::from(outputs.to_vec());
        proxy.inputs = spends
            .iter()
            .map(|&absolute_indices| RemovalRecord {
                absolute_indices,
                target_chunks: ChunkDictionary::empty(),
            })
            .collect();
        proxy.outputs = outputs.addition_records();
        proxy.announcements = outputs.announcements();
        proxy.into_kernel()
    }

    pub(crate) fn block(height: u64, outputs: &[TxOutput]) -> WalletBlock {
        block_with(height, transaction(outputs, &[]))
    }

    pub(crate) fn block_with(height: u64, transaction: TransactionKernel) -> WalletBlock {
        let mut block = wallet_block_from_test_data(HEIGHT).unwrap();
        block.kernel.header.height = height.into();
        block.hash = rand::random();
        block.kernel.body.transaction_kernel = transaction;
        block
    }

    pub(crate) async fn scan(wallet: &WalletState, block: &WalletBlock) {
        let tip = wallet.get_tip().await.unwrap();
        wallet.apply_block(block, tip).await.unwrap();
    }

    pub(crate) async fn roll_back(wallet: &WalletState, to: &WalletBlock, cause: RollBack) {
        let mut tx = wallet.pool.begin().await.unwrap();
        let height = to.kernel.header.height.into();
        wallet
            .roll_back(&mut tx, height, to.hash, cause)
            .await
            .unwrap();
        tx.commit().await.unwrap();
    }

    pub(crate) fn at(hours: usize) -> Timestamp {
        Timestamp::hours(1_000 + hours)
    }

    async fn look(wallet: &WalletState, node: &Node, hours: usize) -> Vec<IncomingPayment> {
        wallet.look_in_mempool(node, at(hours)).await.unwrap();
        wallet.incoming_payments().await.unwrap()
    }

    #[tokio::test]
    async fn a_waiting_payment_is_found_with_its_address() {
        let wallet = test_devnet_wallet().await;
        let label = Some("Shop checkout".to_string());
        wallet
            .set_address_label(KeyType::EcHybrid, 3, label.clone())
            .await
            .unwrap();
        // Beyond the keys this wallet looks for, so someone else's.
        let to_other = output(KeyType::Generation, 1_000, 9);
        let node = Node {
            waiting: vec![
                transaction(&[output(KeyType::EcHybrid, 3, 75), to_other.clone()], &[]),
                transaction(&[to_other], &[]),
                transaction(&[output(KeyType::Generation, 0, 0)], &[]),
            ],
            ..Default::default()
        };

        let payments = look(&wallet, &node, 0).await;
        assert_eq!(1, payments.len());
        let payment = &payments[0];
        assert_eq!(
            NativeCurrencyAmount::coins(75).display_lossless(),
            payment.amount
        );
        let received_on = payment.received_on.as_ref().unwrap();
        assert_eq!(KeyType::EcHybrid, received_on.key_type);
        assert_eq!(3, received_on.key_index);
        assert_eq!(label, received_on.label);
        assert_eq!(at(0), payment.detected_at);
        assert!(!payment.dropped && payment.block.is_none());

        // Neither the balance nor the addresses change before a block has it.
        assert!(wallet.get_all_balance().await.unwrap().2.is_zero());
        assert_eq!(1, wallet.ephemeral_key_index(KeyType::EcHybrid));
    }

    #[tokio::test]
    async fn the_wallet_knows_whether_the_node_shows_its_mempool() {
        let wallet = test_devnet_wallet().await;
        assert_eq!(None, wallet.mempool_shown());

        // The one that could not be read could be a payment.
        let mut node = Node {
            listed_only: vec![Digest::default()],
            ..Default::default()
        };
        look(&wallet, &node, 0).await;
        assert_eq!(None, wallet.mempool_shown());

        node.listed_only.clear();
        look(&wallet, &node, 0).await;
        assert_eq!(Some(true), wallet.mempool_shown());

        node.hides_mempool = true;
        look(&wallet, &node, 0).await;
        assert_eq!(Some(false), wallet.mempool_shown());
    }

    #[tokio::test]
    async fn an_announcement_without_its_output_is_no_payment() {
        let wallet = test_devnet_wallet().await;
        let mut proxy =
            TransactionKernelProxy::from(transaction(&[output(KeyType::Generation, 0, 75)], &[]));
        proxy.outputs.clear();
        let node = Node {
            waiting: vec![proxy.into_kernel()],
            ..Default::default()
        };
        assert!(look(&wallet, &node, 0).await.is_empty());
    }

    #[tokio::test]
    async fn a_merged_payment_is_the_same_payment() {
        let wallet = test_devnet_wallet().await;
        let (ours, more) = (
            output(KeyType::Generation, 0, 5),
            output(KeyType::Generation, 1, 2),
        );
        let mut node = Node {
            waiting: vec![transaction(from_ref(&ours), &[])],
            ..Default::default()
        };
        look(&wallet, &node, 0).await;

        node.waiting = vec![transaction(&[more, ours], &[])];
        let payments = look(&wallet, &node, 1).await;
        let detected: Vec<_> = payments.iter().map(|p| p.detected_at).collect();
        assert_eq!(vec![at(1), at(0)], detected);
    }

    #[tokio::test]
    async fn a_block_confirms_a_payment_and_a_fork_takes_that_back() {
        let wallet = test_devnet_wallet().await;
        let before = block(HEIGHT, &[]);
        scan(&wallet, &before).await;
        let payment = output(KeyType::Generation, 0, 5);
        let node = Node {
            waiting: vec![transaction(from_ref(&payment), &[])],
            ..Default::default()
        };
        look(&wallet, &node, 0).await;

        scan(&wallet, &block(HEIGHT + 1, from_ref(&payment))).await;
        let payments = look(&wallet, &Node::default(), 1).await;
        assert_eq!(HEIGHT + 1, payments[0].block.as_ref().unwrap().height);
        let history = wallet.get_balance_history().await.unwrap();
        assert_eq!(Some(at(0)), history[0].detected_at);

        roll_back(&wallet, &before, RollBack::Fork).await;
        let payments = look(&wallet, &node, 2).await;
        assert_eq!(1, payments.len());
        assert!(payments[0].block.is_none());
        assert_eq!(at(0), payments[0].detected_at);

        // Later blocks move it off the list, not out of the history.
        scan(&wallet, &block(HEIGHT + 1, &[payment])).await;
        for height in HEIGHT + 2..=HEIGHT + 11 {
            scan(&wallet, &block(height, &[])).await;
        }
        assert!(wallet.incoming_payments().await.unwrap().is_empty());
        let history = wallet.get_balance_history().await.unwrap();
        assert_eq!(Some(at(0)), history[0].detected_at);
    }

    #[tokio::test]
    async fn a_rescan_does_not_bring_confirmed_payments_back() {
        let wallet = test_devnet_wallet().await;
        let before = block(HEIGHT, &[]);
        scan(&wallet, &before).await;
        let payment = output(KeyType::Generation, 0, 5);
        let node = Node {
            waiting: vec![transaction(from_ref(&payment), &[])],
            ..Default::default()
        };
        look(&wallet, &node, 0).await;
        let with_payment = block(HEIGHT + 1, &[payment]);
        scan(&wallet, &with_payment).await;

        roll_back(&wallet, &before, RollBack::Rescan).await;
        assert!(look(&wallet, &Node::default(), 20).await.is_empty());

        scan(&wallet, &with_payment).await;
        let payments = wallet.incoming_payments().await.unwrap();
        assert!(payments[0].block.is_some());
        let history = wallet.get_balance_history().await.unwrap();
        assert_eq!(Some(at(0)), history[0].detected_at);
    }

    #[tokio::test]
    async fn a_block_scanned_during_the_look_still_confirms() {
        let wallet = test_devnet_wallet().await;
        let payment = output(KeyType::Generation, 0, 5);
        // Another coin of the same amount and address.
        let twin = output(KeyType::Generation, 0, 5);
        scan(&wallet, &block(HEIGHT, from_ref(&payment))).await;

        let node = Node {
            waiting: vec![transaction(&[payment], &[]), transaction(&[twin], &[])],
            ..Default::default()
        };
        let payments = look(&wallet, &node, 0).await;
        let confirmed = payments.iter().filter(|p| p.block.is_some()).count();
        assert_eq!((2, 1), (payments.len(), confirmed));
    }

    #[tokio::test]
    async fn a_payment_is_dropped_only_when_that_is_sure() {
        let wallet = test_devnet_wallet().await;
        scan(&wallet, &block(HEIGHT, &[])).await;
        let payment = output(KeyType::Generation, 0, 5);
        let full = || Node {
            waiting: vec![transaction(from_ref(&payment), &[])],
            height: HEIGHT,
            ..Default::default()
        };
        let empty = || Node {
            height: HEIGHT,
            ..Default::default()
        };
        look(&wallet, &full(), 0).await;

        // Another node can still have it.
        assert!(!look(&wallet, &empty(), 9).await[0].dropped);
        // A merge gave it more time.
        assert!(!look(&wallet, &full(), 11).await[0].dropped);
        // It can be in the transaction that could not be read.
        let unread = Node {
            listed_only: vec![rand::random()],
            ..empty()
        };
        assert!(!look(&wallet, &unread, 11).await[0].dropped);
        // It can be in the block that was not scanned yet.
        let ahead = Node {
            height: HEIGHT + 1,
            ..Default::default()
        };
        assert!(!look(&wallet, &ahead, 11).await[0].dropped);

        assert!(look(&wallet, &empty(), 11).await[0].dropped);
        assert!(!look(&wallet, &full(), 12).await[0].dropped);

        assert!(look(&wallet, &empty(), 13).await[0].dropped);
        scan(&wallet, &block(HEIGHT + 1, &[payment])).await;
        let payments = wallet.incoming_payments().await.unwrap();
        assert!(!payments[0].dropped && payments[0].block.is_some());
    }

    #[tokio::test]
    async fn only_an_expired_payment_can_be_removed() {
        let wallet = test_devnet_wallet().await;
        scan(&wallet, &block(HEIGHT, &[])).await;
        let payment = output(KeyType::Generation, 0, 5);
        let full = Node {
            waiting: vec![transaction(from_ref(&payment), &[])],
            height: HEIGHT,
            ..Default::default()
        };
        let empty = Node {
            height: HEIGHT,
            ..Default::default()
        };
        let id = look(&wallet, &full, 0).await.remove(0).id;
        let remove = async |hours| wallet.remove_expired(&id, at(hours)).await;

        // The node still has it.
        assert!(remove(80).await.is_err());
        // A block can still take it.
        look(&wallet, &empty, 11).await;
        assert!(remove(71).await.is_err());
        assert_eq!(1, wallet.incoming_payments().await.unwrap().len());

        remove(72).await.unwrap();
        assert!(look(&wallet, &empty, 73).await.is_empty());
        assert!(remove(73).await.is_err());

        // Should a block have it after all, it is received like any other.
        scan(&wallet, &block(HEIGHT + 1, from_ref(&payment))).await;
        let (.., total) = wallet.get_all_balance().await.unwrap();
        assert_eq!(NativeCurrencyAmount::coins(5), total);
        assert_eq!(1, wallet.get_balance_history().await.unwrap().len());
        assert!(remove(74).await.is_err());
    }

    #[tokio::test]
    async fn change_is_no_incoming_payment() {
        let wallet = test_devnet_wallet().await;
        let coin = output(KeyType::Generation, 0, 10);
        scan(&wallet, &block(HEIGHT, &[coin])).await;
        let spent = wallet.get_utxos().await.unwrap()[0].recovery_data.abs_i();
        let change = output(KeyType::Symmetric, 1, 4);
        let from_other = output(KeyType::Generation, 1, 7);

        // Sent from another device, or not recorded yet.
        let send = transaction(from_ref(&change), &[spent]);
        let node = Node {
            waiting: vec![send],
            ..Default::default()
        };
        assert!(look(&wallet, &node, 0).await.is_empty());

        // Recorded, and merged with a payment from someone else.
        let details = TransactionDetails::new_without_coinbase(
            Vec::<UnlockedUtxo>::new(),
            TxOutputList::from(vec![change.clone()]),
            NativeCurrencyAmount::coins(0),
            at(0),
            MutatorSetAccumulator::default(),
            Network::Main,
        );
        wallet
            .updater
            .add_transaction("sent".to_string(), details, vec![], None)
            .await
            .unwrap();
        let node = Node {
            waiting: vec![transaction(&[change, from_other], &[spent])],
            ..Default::default()
        };
        let payments = look(&wallet, &node, 1).await;
        assert_eq!(1, payments.len());
        assert_eq!(1, payments[0].received_on.as_ref().unwrap().key_index);
    }
}
