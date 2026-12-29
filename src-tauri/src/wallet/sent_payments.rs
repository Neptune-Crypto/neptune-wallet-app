//! Payments from this account that no block has taken.
//!
//! Nodes drop a waiting payment after some hours, and after some days no block
//! takes it any more. The wallet holds its coins until then, unless the user
//! frees them. It finds the payment in the node's mempool by its outputs, as in
//! [`super::incoming_payments`].

use anyhow::bail;
use anyhow::ensure;
use anyhow::Result;
use neptune_consensus::consensus_rule_set::ConsensusRuleSet;
use neptune_consensus::consensus_rule_set::TX_BACKDATING_LIMIT;
use neptune_consensus::type_scripts::native_currency_amount::NativeCurrencyAmount;
use neptune_primitives::block_height::BlockHeight;
use neptune_primitives::timestamp::Timestamp;
use num_traits::Zero;
use serde::Serialize;
use tracing::debug;
use tracing::info;
use tracing::warn;

use super::incoming_payments::Mempool;
use super::incoming_payments::ReadTransactions;
use super::incoming_payments::DROP_AGE;
use super::pending::Ended;
use super::pending::PendingPayment;
use super::sync::MEMPOOL_WAIT;
use super::WalletState;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
pub(crate) enum SentStatus {
    /// The node has it, as far as the wallet knows.
    Pending,
    /// The node dropped it. A block can still take it from another node.
    Dropped,
    /// Too old for any block. Its coins are free again.
    Expired,
}

#[derive(Debug, Clone, Serialize)]
pub(crate) struct SentPayment {
    pub(crate) tx_id: String,
    pub(crate) status: SentStatus,
    /// When nodes drop it, or did.
    pub(crate) drops_at: Timestamp,
    /// When it gets too old for any block, or did.
    pub(crate) expires_at: Timestamp,
    /// How many coins it spends, and what they are worth.
    pub(crate) coins: usize,
    pub(crate) coins_amount: String,
    /// Whether it is another try of an earlier payment.
    pub(crate) sent_again: bool,
    /// Whether the user can have its coins back before it expires.
    pub(crate) can_free: bool,
}

impl WalletState {
    /// The payments that wait for a block and those that expired, newest first.
    pub(crate) async fn sent_payments(&self, now: Timestamp) -> Result<Vec<SentPayment>> {
        let hidden = self.mempool_shown() == Some(false);
        let payments = self.updater.listed_payments().await?;

        Ok(payments
            .into_iter()
            .map(|(payment, expired)| {
                let drops_at = payment.timestamp + DROP_AGE;
                let coins = &payment.details.tx_inputs;
                let coins_amount = coins
                    .iter()
                    .map(|coin| coin.utxo.get_native_currency_amount())
                    .fold(NativeCurrencyAmount::zero(), |sum, amount| sum + amount);
                SentPayment {
                    status: match (expired, payment.dropped) {
                        (true, _) => SentStatus::Expired,
                        (false, true) => SentStatus::Dropped,
                        (false, false) => SentStatus::Pending,
                    },
                    drops_at,
                    expires_at: payment.timestamp + TX_BACKDATING_LIMIT,
                    coins: coins.len(),
                    coins_amount: coins_amount.display_lossless(),
                    sent_again: payment.sent_again,
                    // A node that hides its mempool never says that it dropped one.
                    can_free: !expired && (payment.dropped || (hidden && drops_at <= now)),
                    tx_id: payment.txid,
                }
            })
            .collect())
    }

    /// Removes a payment, sent or incoming, that no block can take any more
    /// from [`Self::sent_payments`] or [`Self::incoming_payments`].
    pub(crate) async fn remove_expired(&self, id: &str, now: Timestamp) -> Result<()> {
        let removed =
            self.updater.remove_expired(id).await? || self.remove_expired_incoming(id, now).await?;
        ensure!(
            removed,
            "This payment has not expired, or it has been removed already."
        );

        Ok(())
    }

    /// Notes which sent payments the node has dropped, or has again, and
    /// which have expired. Returns whether the account's total changed.
    ///
    /// `read` is None if the node does not show its mempool. A payment can
    /// then only expire.
    pub(super) async fn update_sent_payments(
        &self,
        node: &impl Mempool,
        now: Timestamp,
        read: Option<&ReadTransactions>,
        read_all: bool,
    ) -> Result<bool> {
        let payments = {
            let mut conn = self.pool.acquire().await?;
            self.updater.get_pending_transactions(&mut conn).await?
        };

        let mut total_changed = false;
        let mut gone = vec![];
        for payment in payments {
            if let Some(timestamp) = held_since(&payment, read) {
                let timestamp = timestamp.max(payment.timestamp);
                if payment.dropped || timestamp > payment.timestamp {
                    self.updater
                        .set_dropped(&payment.txid, false, timestamp)
                        .await?;
                }
                total_changed |= payment.dropped;
            } else if payment.timestamp + DROP_AGE <= now {
                gone.push(payment);
            }
        }
        // It can be in a transaction that was not read.
        if gone.is_empty() || !read_all {
            return Ok(total_changed);
        }
        let Some(tip_time) = self.scanned_tip_time(node).await? else {
            return Ok(total_changed);
        };

        let next_height = self.get_tip().await?.map_or(0, |(height, _)| height) + 1;
        let age_limit = ConsensusRuleSet::infer_from(self.network, BlockHeight::from(next_height))
            .transaction_backdating_threshold();
        for payment in gone {
            if age_limit.is_some_and(|limit| payment.timestamp + limit <= tip_time) {
                info!("A sent payment expired");
                debug!("Transaction id of the expired payment: {}", payment.txid);
                self.updater.end(&payment.txid, Ended::Expired).await?;
                total_changed |= !payment.dropped;
            } else if !payment.dropped && read.is_some() {
                info!("The node dropped a sent payment");
                debug!("Transaction id of the dropped payment: {}", payment.txid);
                self.updater
                    .set_dropped(&payment.txid, true, payment.timestamp)
                    .await?;
                total_changed = true;
            }
        }

        Ok(total_changed)
    }

    /// The coins of a payment that the node dropped, for another try. Spending
    /// the same ones makes sure that at most one of the two goes through.
    ///
    /// Fails with a reason for the user if it must not be sent again.
    pub(super) async fn coins_to_send_again(
        &self,
        node: &impl Mempool,
        now: Timestamp,
        txid: &str,
    ) -> Result<Vec<i64>> {
        // The node can have it again since the last look.
        match tokio::time::timeout(MEMPOOL_WAIT, self.look_in_mempool(node, now)).await {
            Ok(Ok(_)) => {}
            Ok(Err(e)) => warn!("could not look in the node's mempool: {e:#}"),
            Err(_) => warn!("the node took too long to show its mempool"),
        }

        let payment: Option<(bool, bool, Option<String>)> = sqlx::query_as(
            "SELECT finished, dropped, ended FROM wallet_state_pending WHERE id = ?",
        )
        .bind(txid)
        .fetch_optional(&self.pool)
        .await?;
        let Some((finished, dropped, ended)) = payment else {
            bail!("The wallet no longer has the first payment on record. Nothing was sent.");
        };
        if ended.as_deref() == Some(Ended::Replaced.as_str()) {
            bail!("You have already sent this payment again. Nothing was sent this time.");
        }
        ensure!(
            !finished || ended.is_some(),
            "Your first payment went through after all. Nothing was sent this time."
        );
        ensure!(
            finished || dropped,
            "Your first payment is waiting for a block again. Nothing was sent this time."
        );

        let ids: Vec<i64> =
            sqlx::query_scalar("SELECT utxo_id FROM wallet_state_pending_ids WHERE txid = ?")
                .bind(txid)
                .fetch_all(&self.pool)
                .await?;
        let coins = self.get_utxos().await?;
        let coins: Vec<_> = coins.iter().filter(|coin| ids.contains(&coin.id)).collect();
        ensure!(
            !coins.is_empty() && coins.len() == ids.len(),
            "The wallet has not found the coins of this payment again yet. \
             Please try again once it has synced."
        );
        // This account can be a block behind the node.
        let spent = coins.iter().any(|coin| coin.spent_in_block.is_some())
            || node
                .any_spent(
                    coins
                        .iter()
                        .map(|coin| coin.recovery_data.abs_i())
                        .collect(),
                )
                .await?;
        ensure!(
            !spent,
            "A block has just taken the coins of this payment, so your first try most likely \
             went through. Nothing was sent this time."
        );

        Ok(ids)
    }
}

/// The timestamp of the transaction that the node has the payment in. The
/// newest, if it has several.
fn held_since(payment: &PendingPayment, read: Option<&ReadTransactions>) -> Option<Timestamp> {
    let outputs = payment.addition_records();
    read?
        .values()
        .filter(|transaction| outputs.iter().all(|o| transaction.outputs.contains(o)))
        .map(|transaction| transaction.timestamp)
        .max()
}

#[cfg(test)]
mod tests {
    use neptune_consensus::transaction::transaction_kernel::TransactionKernel;
    use neptune_consensus::transaction::transaction_kernel::TransactionKernelProxy;
    use neptune_mutator_set::ms_membership_proof::MsMembershipProof;
    use neptune_mutator_set::mutator_set_accumulator::MutatorSetAccumulator;
    use neptune_mutator_set::removal_record::chunk_dictionary::ChunkDictionary;
    use neptune_primitives::network::Network;
    use neptune_wallet::address::KeyType;
    use neptune_wallet::transaction_details::TransactionDetails;
    use neptune_wallet::transaction_output::TxOutput;
    use neptune_wallet::transaction_output::TxOutputList;
    use neptune_wallet::twenty_first::util_types::mmr::mmr_membership_proof::MmrMembershipProof;
    use neptune_wallet::unlocked_utxo::UnlockedUtxo;

    use super::super::incoming_payments::tests::*;
    use super::*;
    use crate::tests::test_devnet_wallet;
    use crate::wallet::wallet_state_table::UtxoDbData;

    /// A block that takes no payment older than three days.
    const HEIGHT: u64 = 63_000;

    /// A payment of 4 coins to someone else, from a coin worth 10.
    #[derive(Clone)]
    struct Payment {
        coin: UtxoDbData,
        outputs: Vec<TxOutput>,
        hour: usize,
    }

    impl Payment {
        fn new(coin: &UtxoDbData, change: u32, hour: usize) -> Self {
            Self {
                coin: coin.clone(),
                outputs: vec![
                    // Beyond the keys the wallet looks for, so someone else's.
                    output(KeyType::Generation, 1_000, 4),
                    output(KeyType::Symmetric, 0, change),
                ],
                hour,
            }
        }

        fn kernel(&self) -> TransactionKernel {
            self.merged_at(self.hour)
        }

        fn merged_at(&self, hour: usize) -> TransactionKernel {
            let mut outputs = self.outputs.clone();
            if hour != self.hour {
                outputs.push(output(KeyType::Generation, 1_001, 7));
            }
            let kernel = transaction(&outputs, &[self.coin.recovery_data.abs_i()]);
            let mut proxy = TransactionKernelProxy::from(kernel);
            proxy.timestamp = at(hour);
            proxy.into_kernel()
        }

        async fn record(&self, wallet: &WalletState, txid: &str, replaces: Option<&str>) {
            let coin = &self.coin.recovery_data;
            let key = wallet.find_spending_key_for_utxo(&coin.utxo).unwrap();
            let input = UnlockedUtxo::unlock(
                coin.utxo.clone(),
                key.lock_script_and_witness(),
                MsMembershipProof {
                    sender_randomness: coin.sender_randomness,
                    receiver_preimage: coin.receiver_preimage,
                    auth_path_aocl: MmrMembershipProof::new(vec![]),
                    aocl_leaf_index: coin.aocl_index,
                    target_chunks: ChunkDictionary::empty(),
                },
            );
            let details = TransactionDetails::new_without_coinbase(
                vec![input],
                TxOutputList::from(self.outputs.clone()),
                NativeCurrencyAmount::coins(0),
                at(self.hour),
                MutatorSetAccumulator::default(),
                Network::Main,
            );
            wallet
                .updater
                .add_transaction(txid.to_string(), details, vec![self.coin.id], replaces)
                .await
                .unwrap();
        }
    }

    /// A wallet with one coin worth 10, scanned to the tip.
    async fn wallet_with_a_coin() -> (WalletState, UtxoDbData) {
        let wallet = test_devnet_wallet().await;
        scan(
            &wallet,
            &block(HEIGHT, &[output(KeyType::Generation, 0, 10)]),
        )
        .await;
        let coin = wallet.get_utxos().await.unwrap().remove(0);
        (wallet, coin)
    }

    fn node(waiting: Vec<TransactionKernel>, tip_hour: usize) -> Node {
        Node {
            waiting,
            height: HEIGHT,
            tip_hour,
            ..Default::default()
        }
    }

    async fn look(wallet: &WalletState, node: &Node, hour: usize) -> bool {
        wallet.look_in_mempool(node, at(hour)).await.unwrap()
    }

    async fn status(wallet: &WalletState) -> SentStatus {
        let payments = wallet.sent_payments(at(0)).await.unwrap();
        assert_eq!(1, payments.len());
        payments[0].status
    }

    /// What is available and what payments hold, in whole coins.
    async fn balance(wallet: &WalletState) -> (u32, u32) {
        let (available, held, total) = wallet.get_all_balance().await.unwrap();
        assert_eq!(total, available + held);
        let whole = |amount: NativeCurrencyAmount| {
            (0..100)
                .find(|&n| NativeCurrencyAmount::coins(n) == amount)
                .unwrap()
        };
        (whole(available), whole(held))
    }

    async fn names_as_spender(wallet: &WalletState) -> Option<String> {
        wallet.get_utxos().await.unwrap()[0].spent_txid.clone()
    }

    #[tokio::test]
    async fn a_payment_is_dropped_only_when_that_is_sure() {
        let (wallet, coin) = wallet_with_a_coin().await;
        let payment = Payment::new(&coin, 5, 0);
        payment.record(&wallet, "first", None).await;
        assert_eq!((0, 5), balance(&wallet).await);

        // Other nodes can still have it.
        assert!(!look(&wallet, &node(vec![], 9), 9).await);
        // It can be in the transaction that could not be read.
        let unread = Node {
            listed_only: vec![rand::random()],
            ..node(vec![], 11)
        };
        assert!(!look(&wallet, &unread, 11).await);
        // It can be in the block that was not scanned yet.
        let ahead = Node {
            height: HEIGHT + 1,
            ..node(vec![], 11)
        };
        assert!(!look(&wallet, &ahead, 11).await);
        // The node has it.
        assert!(!look(&wallet, &node(vec![payment.kernel()], 11), 11).await);
        assert_eq!(SentStatus::Pending, status(&wallet).await);
        assert_eq!((0, 5), balance(&wallet).await);

        assert!(look(&wallet, &node(vec![], 11), 11).await);
        assert_eq!(SentStatus::Dropped, status(&wallet).await);
        assert_eq!((0, 10), balance(&wallet).await);
        assert!(!look(&wallet, &node(vec![], 11), 11).await);

        // Only the change is in this one.
        let change = transaction(&payment.outputs[1..], &[]);
        assert!(!look(&wallet, &node(vec![change], 11), 11).await);

        assert!(look(&wallet, &node(vec![payment.kernel()], 12), 12).await);
        assert_eq!(SentStatus::Pending, status(&wallet).await);
        assert_eq!((0, 5), balance(&wallet).await);
    }

    #[tokio::test]
    async fn a_merge_gives_a_payment_more_time() {
        let (wallet, coin) = wallet_with_a_coin().await;
        let payment = Payment::new(&coin, 5, 0);
        payment.record(&wallet, "first", None).await;
        look(&wallet, &node(vec![payment.merged_at(8)], 9), 9).await;

        look(&wallet, &node(vec![], 17), 17).await;
        assert_eq!(SentStatus::Pending, status(&wallet).await);
        look(&wallet, &node(vec![], 18), 18).await;
        assert_eq!(SentStatus::Dropped, status(&wallet).await);
        look(&wallet, &node(vec![], 79), 79).await;
        assert_eq!(SentStatus::Dropped, status(&wallet).await);
        look(&wallet, &node(vec![], 80), 80).await;
        assert_eq!(SentStatus::Expired, status(&wallet).await);
    }

    #[tokio::test]
    async fn an_expired_payment_frees_its_coins_and_stays_listed() {
        let (wallet, coin) = wallet_with_a_coin().await;
        Payment::new(&coin, 5, 0)
            .record(&wallet, "first", None)
            .await;

        // The next block can still be young enough for it.
        look(&wallet, &node(vec![], 71), 73).await;
        assert_eq!(SentStatus::Dropped, status(&wallet).await);
        look(&wallet, &node(vec![], 72), 73).await;
        assert_eq!(SentStatus::Expired, status(&wallet).await);
        assert_eq!((10, 0), balance(&wallet).await);

        // Its coin pays for something else.
        let next = Payment::new(&coin, 5, 73);
        next.record(&wallet, "next", None).await;
        let payments = wallet.sent_payments(at(73)).await.unwrap();
        let listed: Vec<_> = payments.iter().map(|p| (&*p.tx_id, p.status)).collect();
        assert_eq!(
            vec![
                ("next", SentStatus::Pending),
                ("first", SentStatus::Expired)
            ],
            listed
        );
        assert_eq!((0, 5), balance(&wallet).await);
    }

    #[tokio::test]
    async fn only_an_expired_payment_can_be_removed() {
        let (wallet, coin) = wallet_with_a_coin().await;
        Payment::new(&coin, 5, 0)
            .record(&wallet, "first", None)
            .await;
        let remove = async || wallet.remove_expired("first", at(100)).await;

        assert!(remove().await.is_err());
        look(&wallet, &node(vec![], 11), 11).await;
        assert_eq!(SentStatus::Dropped, status(&wallet).await);
        assert!(remove().await.is_err());
        assert_eq!((0, 10), balance(&wallet).await);

        look(&wallet, &node(vec![], 72), 73).await;
        assert_eq!(SentStatus::Expired, status(&wallet).await);
        remove().await.unwrap();
        assert!(wallet.sent_payments(at(73)).await.unwrap().is_empty());
        assert_eq!((10, 0), balance(&wallet).await);
        assert!(remove().await.is_err());

        // A later look does not bring it back.
        look(&wallet, &node(vec![], 74), 74).await;
        assert!(wallet.sent_payments(at(74)).await.unwrap().is_empty());
    }

    #[tokio::test]
    async fn a_node_that_hides_its_mempool_drops_nothing() {
        let (wallet, coin) = wallet_with_a_coin().await;
        Payment::new(&coin, 5, 0)
            .record(&wallet, "first", None)
            .await;
        let node = |tip_hour| Node {
            hides_mempool: true,
            ..node(vec![], tip_hour)
        };

        look(&wallet, &node(11), 11).await;
        assert_eq!(SentStatus::Pending, status(&wallet).await);
        let can_free = async |hour| wallet.sent_payments(at(hour)).await.unwrap()[0].can_free;
        assert!(!can_free(9).await);
        assert!(can_free(11).await);

        look(&wallet, &node(72), 72).await;
        assert_eq!(SentStatus::Expired, status(&wallet).await);
        assert!(!can_free(72).await);
    }

    #[tokio::test]
    async fn another_try_takes_the_place_of_the_first() {
        // Whichever of the two a block takes, that one is the spender.
        for first_wins in [false, true] {
            let (wallet, coin) = wallet_with_a_coin().await;
            let first = Payment::new(&coin, 5, 0);
            first.record(&wallet, "first", None).await;
            let empty = node(vec![], 11);
            let ids = wallet.coins_to_send_again(&empty, at(11), "first").await;
            assert_eq!(vec![coin.id], ids.unwrap());

            let second = Payment::new(&coin, 3, 11);
            second.record(&wallet, "second", Some("first")).await;
            let payments = wallet.sent_payments(at(11)).await.unwrap();
            assert_eq!(1, payments.len());
            assert_eq!("second", payments[0].tx_id);
            assert!(payments[0].sent_again);
            assert_eq!((0, 3), balance(&wallet).await);
            let again = wallet.coins_to_send_again(&empty, at(11), "first").await;
            assert!(again.unwrap_err().to_string().contains("already sent"));

            let (taken, change, name) = if first_wins {
                (first, 5, "first")
            } else {
                (second, 3, "second")
            };
            scan(&wallet, &block_with(HEIGHT + 1, taken.kernel())).await;
            assert_eq!(Some(name), names_as_spender(&wallet).await.as_deref());
            assert!(wallet.sent_payments(at(12)).await.unwrap().is_empty());
            assert_eq!((change, 0), balance(&wallet).await);
        }
    }

    #[tokio::test]
    async fn a_payment_that_got_through_is_not_sent_again() {
        let (wallet, coin) = wallet_with_a_coin().await;
        let payment = Payment::new(&coin, 5, 0);
        payment.record(&wallet, "first", None).await;
        let refusal = async |node: &Node| {
            let coins = wallet.coins_to_send_again(node, at(11), "first").await;
            coins.unwrap_err().to_string()
        };

        let back = node(vec![payment.kernel()], 11);
        assert!(refusal(&back).await.contains("waiting for a block again"));

        // The node drops it, and then a block takes it.
        assert!(look(&wallet, &node(vec![], 11), 11).await);
        let a_block_ahead = Node {
            height: HEIGHT + 1,
            spent: vec![coin.recovery_data.abs_i()],
            ..node(vec![], 11)
        };
        assert!(refusal(&a_block_ahead).await.contains("most likely went"));

        scan(&wallet, &block_with(HEIGHT + 1, payment.kernel())).await;
        assert!(refusal(&a_block_ahead)
            .await
            .contains("went through after all"));
        assert_eq!((5, 0), balance(&wallet).await);
    }

    #[tokio::test]
    async fn a_payment_whose_coins_were_freed_is_still_named() {
        let (wallet, coin) = wallet_with_a_coin().await;
        let payment = Payment::new(&coin, 5, 0);
        payment.record(&wallet, "first", None).await;
        look(&wallet, &node(vec![], 11), 11).await;

        assert!(wallet.updater.end("first", Ended::Freed).await.unwrap());
        assert!(!wallet.updater.end("first", Ended::Freed).await.unwrap());
        assert!(wallet.sent_payments(at(11)).await.unwrap().is_empty());
        assert_eq!((10, 0), balance(&wallet).await);

        scan(&wallet, &block_with(HEIGHT + 1, payment.kernel())).await;
        assert_eq!(Some("first"), names_as_spender(&wallet).await.as_deref());
    }

    #[tokio::test]
    async fn a_payment_made_elsewhere_names_no_payment_from_here() {
        let (wallet, coin) = wallet_with_a_coin().await;
        Payment::new(&coin, 5, 0)
            .record(&wallet, "first", None)
            .await;
        let elsewhere = Payment::new(&coin, 2, 1);
        scan(&wallet, &block_with(HEIGHT + 1, elsewhere.kernel())).await;
        assert_eq!(None, names_as_spender(&wallet).await);
        assert!(wallet.sent_payments(at(1)).await.unwrap().is_empty());
    }

    #[tokio::test]
    async fn a_payment_recorded_after_its_coin_was_spent_is_over() {
        let (wallet, coin) = wallet_with_a_coin().await;
        let first = Payment::new(&coin, 5, 0);
        first.record(&wallet, "first", None).await;
        look(&wallet, &node(vec![], 11), 11).await;
        scan(&wallet, &block_with(HEIGHT + 1, first.kernel())).await;

        let second = Payment::new(&coin, 3, 11);
        second.record(&wallet, "second", Some("first")).await;
        assert!(wallet.sent_payments(at(11)).await.unwrap().is_empty());
        assert_eq!((5, 0), balance(&wallet).await);
        assert_eq!(Some("first"), names_as_spender(&wallet).await.as_deref());
    }

    #[tokio::test]
    async fn a_new_payment_ends_a_dropped_one_with_the_same_coin() {
        let (wallet, coin) = wallet_with_a_coin().await;
        Payment::new(&coin, 5, 0)
            .record(&wallet, "first", None)
            .await;
        look(&wallet, &node(vec![], 11), 11).await;

        // The user picked the coin on the UTXOs tab.
        Payment::new(&coin, 6, 11)
            .record(&wallet, "other", None)
            .await;
        let payments = wallet.sent_payments(at(11)).await.unwrap();
        assert_eq!(1, payments.len());
        assert_eq!("other", payments[0].tx_id);
        assert!(!payments[0].sent_again);
        assert_eq!((0, 6), balance(&wallet).await);
    }
}
