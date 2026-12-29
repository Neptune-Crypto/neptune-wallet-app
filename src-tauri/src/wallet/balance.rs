use std::collections::HashMap;

use anyhow::Result;
use neptune_consensus::type_scripts::native_currency_amount::NativeCurrencyAmount;
use neptune_primitives::timestamp::Timestamp;
use neptune_wallet::address::KeyType;
use serde::Deserialize;
use serde::Serialize;

impl super::WalletState {
    pub(crate) async fn get_balance_history(&self) -> Result<Vec<WalletHistory>> {
        let utxos = self.get_utxos().await?;
        let owners = self.key_owners();
        let labels = self.address_labels().await?;
        let detected = self.detection_times().await?;
        let mut history = Vec::new();
        for utxo in utxos {
            let received_on = owners
                .get(&utxo.recovery_data.receiver_preimage)
                .and_then(|&(key_type, key_index)| ReceivedOn::new(key_type, key_index, &labels));
            history.push(WalletHistory {
                amount: utxo
                    .recovery_data
                    .utxo
                    .get_native_currency_amount()
                    .display_lossless(),
                timestamp: utxo.confirmed_in_block.timestamp,
                height: utxo.confirmed_in_block.block_height,
                index: utxo.recovery_data.aocl_index,
                release_date: utxo.recovery_data.utxo.release_date(),
                txid: utxo.confirmed_txid,
                received_on,
                detected_at: detected.get(&utxo.id).copied(),
            });
            if let Some(spent_in_block) = utxo.spent_in_block {
                history.push(WalletHistory {
                    amount: "-".to_string()
                        + &utxo
                            .recovery_data
                            .utxo
                            .get_native_currency_amount()
                            .display_lossless(),
                    timestamp: spent_in_block.timestamp,
                    height: spent_in_block.block_height,
                    index: utxo.recovery_data.aocl_index,
                    release_date: utxo.recovery_data.utxo.release_date(),
                    txid: utxo.spent_txid,
                    received_on: None,
                    detected_at: None,
                })
            }
        }

        Ok(history)
    }

    /// Sum of this wallet's own outputs (change and self-sends) across all
    /// pending transactions the node has not dropped: the amount that will be
    /// credited back once those transactions are mined.
    ///
    /// Deliberately NOT the pending transactions' input sum — most of an input's
    /// value leaves the wallet (recipient amount + fee); only these outputs
    /// return, so only they count as held.
    pub(crate) async fn get_expected_incoming(&self) -> Result<NativeCurrencyAmount> {
        let mut conn = self.pool.acquire().await?;
        let pending = self.updater.get_pending_transactions(&mut conn).await?;

        let mut incoming = 0i128;
        for payment in pending.iter().filter(|payment| !payment.dropped) {
            for txo in payment.details.tx_outputs.iter() {
                let utxo = txo.utxo();
                if self.find_spending_key_for_utxo(&utxo).is_some() {
                    incoming += utxo.get_native_currency_amount().to_nau();
                }
            }
        }

        Ok(NativeCurrencyAmount::from_nau(incoming))
    }

    /// Returns `(spendable_balance, held, total_balance)`.
    ///
    /// `spendable_balance` is what a new send can spend right now. Inputs of
    /// unconfirmed transactions are excluded, because spending them again would
    /// double-spend.
    ///
    /// `held` is what is tied up in payments and stays this account's: the
    /// amount receivable back from outgoing pending transactions (change, and
    /// any outputs to the wallet's own addresses), credited once they are
    /// mined, and the whole coins of the payments the node dropped. Always
    /// non-negative: never the net effect of the pending transactions.
    ///
    /// `total_balance` is `spendable_balance` + time-locked + `held`, i.e. the
    /// balance as it will stand once all outgoing pending transactions are
    /// confirmed. It therefore drops by the sent amount at broadcast, not at
    /// confirmation, and grows back if the node drops the payment. The
    /// time-locked sum is not returned separately; it is derivable as
    /// `total_balance - spendable_balance - held`.
    pub(crate) async fn get_all_balance(
        &self,
    ) -> Result<(
        NativeCurrencyAmount,
        NativeCurrencyAmount,
        NativeCurrencyAmount,
    )> {
        let utxos = self.get_utxos().await?;
        let pending_ids = self.updater.get_pending_spent_utxos().await?;
        let dropped_ids = self.updater.coins_of_dropped_payments().await?;
        let now = Timestamp::now();

        let mut balance = 0i128;
        let mut locked = 0i128;
        let mut held = self.get_expected_incoming().await?.to_nau();
        for utxo in utxos {
            if utxo.spent_in_block.is_some() {
                continue;
            }
            let value = utxo.recovery_data.utxo.get_native_currency_amount();
            if dropped_ids.contains(&utxo.id) {
                held += value.to_nau();
            } else if pending_ids.contains(&utxo.id) {
                // Its value is leaving the wallet, and get_expected_incoming
                // counted the part that returns.
            } else if utxo.recovery_data.utxo.can_spend_at(now) {
                balance += value.to_nau();
            } else {
                locked += value.to_nau();
            }
        }

        Ok((
            NativeCurrencyAmount::from_nau(balance),
            NativeCurrencyAmount::from_nau(held),
            NativeCurrencyAmount::from_nau(balance + locked + held),
        ))
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub(crate) struct WalletHistory {
    pub(crate) amount: String,
    pub(crate) timestamp: Timestamp,
    pub(crate) height: u64,
    pub(crate) index: u64,
    pub(crate) release_date: Option<Timestamp>,
    pub(crate) txid: Option<String>,
    /// For an incoming entry, the address it came in on. None for a spend, for
    /// a symmetric key (such as change), and for a UTXO that matches no known key.
    pub(crate) received_on: Option<ReceivedOn>,
    /// For an incoming entry, when the wallet saw it in the node's mempool.
    /// None if it did not.
    pub(crate) detected_at: Option<Timestamp>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub(crate) struct ReceivedOn {
    pub(crate) key_type: KeyType,
    pub(crate) key_index: u64,
    pub(crate) label: Option<String>,
}

impl ReceivedOn {
    /// None for a symmetric key, whose address is never shown.
    pub(super) fn new(
        key_type: KeyType,
        key_index: u64,
        labels: &HashMap<(KeyType, u64), String>,
    ) -> Option<Self> {
        (key_type != KeyType::Symmetric).then(|| Self {
            key_type,
            key_index,
            label: labels.get(&(key_type, key_index)).cloned(),
        })
    }
}
