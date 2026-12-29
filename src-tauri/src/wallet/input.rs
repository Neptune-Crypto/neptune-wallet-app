use std::str::FromStr;

use anyhow::bail;
use anyhow::ensure;
use anyhow::Context;
use neptune_consensus::block::block_header::BlockHeader;
use neptune_consensus::transaction::utxo::Utxo;
use neptune_consensus::type_scripts::native_currency_amount::NativeCurrencyAmount;
use neptune_mutator_set::mutator_set_accumulator::MutatorSetAccumulator;
use neptune_mutator_set::removal_record::absolute_index_set::AbsoluteIndexSet;
use neptune_primitives::block_height::BlockHeight;
use neptune_primitives::timestamp::Timestamp;
use neptune_wallet::address::ReceivingAddress;
use neptune_wallet::address::SpendingKey;
use neptune_wallet::twenty_first::tip5::Tip5;
use neptune_wallet::unlocked_utxo::UnlockedUtxo;
use rand::seq::SliceRandom;
use serde::Deserialize;
use serde::Serialize;
use tracing::info;
use tracing::trace;

use super::spend::NotEnoughFunds;
use super::wallet_state_table::UtxoDbData;
use super::UtxoRecoveryData;
use crate::rpc_client;

/// The most coins one send should spend.
///
/// A transaction has four fixed proofs, one per input and up to two for type
/// scripts. By default, nodes upgrade transactions of at most 16 proofs; one
/// that no node upgrades is never mined.
pub(crate) const MAX_ADVISED_INPUTS: usize = 10;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub(crate) struct CoinsNeeded {
    pub(crate) coins: usize,
    pub(crate) limit: usize,
    /// The highest total, fee included, that `limit` coins cover.
    pub(crate) limit_total: String,
}

/// The tip a send is built against.
///
/// Both fields must describe the same block: the membership proofs are only
/// valid against the mutator set they were synced to.
pub(crate) struct TipSnapshot {
    pub(crate) msa: MutatorSetAccumulator,
    pub(crate) header: BlockHeader,
}

#[derive(Clone, Copy, Default)]
pub(crate) enum InputSelectionRule {
    Minimum,
    Maximum,
    #[default]
    Oldest,
    Newest,
    Random,
}

impl FromStr for InputSelectionRule {
    type Err = ();

    fn from_str(s: &str) -> std::result::Result<Self, Self::Err> {
        match s {
            "minimum" => Ok(InputSelectionRule::Minimum),
            "maximum" => Ok(InputSelectionRule::Maximum),
            "oldest" => Ok(InputSelectionRule::Oldest),
            "newest" => Ok(InputSelectionRule::Newest),
            "random" => Ok(InputSelectionRule::Random),
            _ => Err(()),
        }
    }
}

impl InputSelectionRule {
    pub(crate) fn apply(&self, mut utxos: Vec<UtxoDbData>) -> Vec<UtxoDbData> {
        match self {
            InputSelectionRule::Minimum => utxos.sort_by(|a, b| {
                a.recovery_data
                    .utxo
                    .get_native_currency_amount()
                    .cmp(&b.recovery_data.utxo.get_native_currency_amount())
            }),
            InputSelectionRule::Maximum => utxos.sort_by(|a, b| {
                b.recovery_data
                    .utxo
                    .get_native_currency_amount()
                    .cmp(&a.recovery_data.utxo.get_native_currency_amount())
            }),
            InputSelectionRule::Oldest => utxos.sort_by_key(|a| a.confirm_height),
            InputSelectionRule::Newest => {
                utxos.sort_by_key(|x| std::cmp::Reverse(x.confirm_height))
            }
            InputSelectionRule::Random => utxos.shuffle(&mut rand::rng()),
        };
        utxos
    }
}

impl super::WalletState {
    /// The coins a new send can draw from: unspent, not held by a pending send
    /// and not time-locked.
    async fn spendable_utxos(&self) -> anyhow::Result<Vec<UtxoDbData>> {
        let utxos = {
            let mut tx = self.pool.begin().await?;
            self.get_unspent_utxos(&mut tx).await?
        };
        trace!("Num unspent utxos (not mined): {}", utxos.len());

        let pending_ids = self.updater.get_pending_spent_utxos().await?;
        let now = Timestamp::now();
        let utxos: Vec<_> = utxos
            .into_iter()
            .filter(|utxo| !pending_ids.contains(&utxo.id))
            .filter(|utxo| {
                utxo.recovery_data
                    .utxo
                    .release_date()
                    .is_none_or(|release| release <= now)
            })
            .collect();
        trace!(
            "Num spendable utxos (not mined, not in mempool, not locked): {}",
            utxos.len()
        );

        Ok(utxos)
    }

    /// How many coins a send of `total` (amounts plus fee) takes when it spends
    /// the largest first. Counts every spendable coin if they fall short.
    pub(crate) async fn coins_needed(
        &self,
        total: NativeCurrencyAmount,
    ) -> anyhow::Result<CoinsNeeded> {
        let amounts: Vec<i128> = InputSelectionRule::Maximum
            .apply(self.spendable_utxos().await?)
            .iter()
            .map(|utxo| {
                utxo.recovery_data
                    .utxo
                    .get_native_currency_amount()
                    .to_nau()
            })
            .collect();

        let mut coins = 0;
        let mut covered = 0;
        while covered < total.to_nau() && coins < amounts.len() {
            covered += amounts[coins];
            coins += 1;
        }

        let limit_total = amounts.iter().take(MAX_ADVISED_INPUTS).sum();
        Ok(CoinsNeeded {
            coins,
            limit: MAX_ADVISED_INPUTS,
            limit_total: NativeCurrencyAmount::from_nau(limit_total).display_lossless(),
        })
    }

    pub(crate) async fn create_input(
        &self,
        outputs: &[(ReceivingAddress, NativeCurrencyAmount)],
        fee: NativeCurrencyAmount,
        rule: InputSelectionRule,
        must_include_inputs: Vec<i64>,
    ) -> anyhow::Result<(Vec<UnlockedUtxo>, Vec<i64>, TipSnapshot)> {
        let utxos = rule.apply(self.spendable_utxos().await?);
        let unspent: Vec<_> = utxos
            .into_iter()
            .filter(|utxo| !must_include_inputs.contains(&utxo.id))
            .collect();
        trace!("Choosing inputs from {} UTXOs", unspent.len());

        let total_amount = outputs
            .iter()
            .map(|(_, amount)| amount.to_nau())
            .sum::<i128>()
            + fee.to_nau();
        trace!(
            "Total amount required: {}",
            NativeCurrencyAmount::from_nau(total_amount)
        );

        let inputs = self
            .get_unspent_inputs_with_ids(&must_include_inputs)
            .await?;
        trace!("Number of preselected inputs: {}", inputs.len());

        let mut inputs = inputs
            .into_iter()
            .map(|input| input.recovery_data)
            .collect::<Vec<_>>();

        let mut total_input_amount = inputs
            .iter()
            .map(|input| input.utxo.get_native_currency_amount().to_nau())
            .sum::<i128>();

        let mut db_idxs = must_include_inputs.clone();
        for utxo in unspent {
            let recovery_data = utxo.recovery_data;
            if total_input_amount >= total_amount {
                break;
            }

            total_input_amount += recovery_data.utxo.get_native_currency_amount().to_nau();
            inputs.push(recovery_data);
            db_idxs.push(utxo.id);
        }

        // Fail fast when the spendable UTXOs cannot cover amount + fee. Without
        // this check, selection returns an underfunded (worst case 0-input) set
        // and the transaction proves for many seconds only to fail the VM's
        // balance assertion with a cryptic error. Distinguish "covered once the
        // pending change confirms" from "balance is too low" — using the
        // expected incoming amount, not the pending inputs' full value, so the
        // wait-and-retry advice is only given when retrying can actually work.
        if total_input_amount < total_amount {
            let pending_incoming = self.get_expected_incoming().await?.to_nau();
            if pending_incoming > 0 && total_input_amount + pending_incoming >= total_amount {
                info!("The coins for this send still await confirmation");
                bail!(NotEnoughFunds(format!(
                    "Funds are awaiting confirmation. This transaction needs {} NPT; {} NPT \
                     returns to your balance once your pending transaction is confirmed. \
                     Try again after that.",
                    NativeCurrencyAmount::from_nau(total_amount),
                    NativeCurrencyAmount::from_nau(pending_incoming),
                )));
            }
            info!("Not enough funds for this send");
            bail!(NotEnoughFunds(format!(
                "Insufficient funds. This transaction needs {} NPT (amounts plus fee), but the \
                 available balance is {} NPT.",
                NativeCurrencyAmount::from_nau(total_amount),
                NativeCurrencyAmount::from_nau(total_input_amount),
            )));
        }

        trace!("Selected a total of {} inputs", inputs.len());
        let (inputs, tip) = self.unlock_utxos(inputs).await?;
        trace!("Managed to unlock {} inputs", inputs.len());

        trace!("Inputs length is: {}", inputs.len());
        trace!("db_idxs.len() = {}", db_idxs.len());
        ensure!(
            inputs.len() == db_idxs.len(),
            "Inputs and db_idxs must have the same length"
        );

        Ok((inputs, db_idxs, tip))
    }

    pub(crate) async fn unlock_utxos(
        &self,
        utxos: Vec<UtxoRecoveryData>,
    ) -> anyhow::Result<(Vec<UnlockedUtxo>, TipSnapshot)> {
        let mut index_sets = Vec::with_capacity(utxos.len());

        for utxo in &utxos {
            let item = Tip5::hash(&utxo.utxo);
            let index_set = AbsoluteIndexSet::compute(
                item,
                utxo.sender_randomness,
                utxo.receiver_preimage,
                utxo.aocl_index,
            );

            index_sets.push(index_set);
        }

        let (msmps_recovery_data, tip_header) = loop {
            trace!("Requesting {} ms membership proofs", index_sets.len());
            let msmps_recovery_data = rpc_client::node_rpc_client()
                .restore_msmps(index_sets.clone())
                .await?;
            trace!(
                "Received {} ms membership proofs",
                msmps_recovery_data.membership_proofs.len()
            );

            let tip_header = rpc_client::node_rpc_client().get_tip_header().await?;

            let msmp_height: BlockHeight = msmps_recovery_data.synced_height.into();
            if tip_header.height == msmp_height {
                break (msmps_recovery_data, tip_header);
            }
        };

        let mut unlocked = Vec::with_capacity(utxos.len());
        for (recovery_data, utxo) in msmps_recovery_data.membership_proofs.into_iter().zip(utxos) {
            let spending_key = self
                .find_spending_key_for_utxo(&utxo.utxo)
                .context("No spending key found for utxo")?;

            let membership_proof = match recovery_data.extract_ms_membership_proof(
                utxo.aocl_index,
                utxo.sender_randomness,
                utxo.receiver_preimage,
            ) {
                Some(msmp) => msmp,
                None => bail!("Server returned bad mutator set membership proof recovery data",),
            };

            unlocked.push(UnlockedUtxo::unlock(
                utxo.utxo,
                spending_key.lock_script_and_witness(),
                membership_proof,
            ));
        }

        Ok((
            unlocked,
            TipSnapshot {
                msa: MutatorSetAccumulator::from(msmps_recovery_data.synced_mutator_set),
                header: tip_header,
            },
        ))
    }

    // returns Some(SpendingKey) if the utxo can be unlocked by one of the known
    // wallet keys.
    pub(crate) fn find_spending_key_for_utxo(&self, utxo: &Utxo) -> Option<SpendingKey> {
        self.all_known_keys()
            .into_iter()
            .find(|k| k.lock_script_hash() == utxo.lock_script_hash())
    }
}

#[cfg(test)]
mod tests {
    use neptune_wallet::twenty_first::tip5::Digest;

    use super::*;
    use crate::tests::test_devnet_wallet;
    use crate::wallet::wallet_state_table::UtxoBlockInfo;
    use crate::wallet::WalletState;

    fn npt(amount: &str) -> NativeCurrencyAmount {
        NativeCurrencyAmount::coins_from_str(amount).unwrap()
    }

    async fn add_coin(wallet: &WalletState, utxo: Utxo) {
        let row = UtxoDbData {
            id: 0,
            hash: Tip5::hash(&utxo).to_hex(),
            recovery_data: UtxoRecoveryData {
                utxo,
                sender_randomness: Digest::default(),
                receiver_preimage: Digest::default(),
                aocl_index: 0,
            },
            spent_in_block: None,
            confirmed_in_block: UtxoBlockInfo {
                block_height: 1,
                block_digest: Digest::default(),
                timestamp: Timestamp::now(),
            },
            confirm_height: 1,
            spent_height: None,
            confirmed_txid: None,
            spent_txid: None,
        };
        let mut conn = wallet.pool.acquire().await.unwrap();
        row.create(&mut *conn).await.unwrap();
    }

    fn coin(amount: &str) -> Utxo {
        Utxo::new_native_currency(Digest::default(), npt(amount))
    }

    async fn coins_for(wallet: &WalletState, total: &str) -> usize {
        wallet.coins_needed(npt(total)).await.unwrap().coins
    }

    #[tokio::test]
    async fn coins_needed_counts_the_largest_coins_first() {
        let wallet = test_devnet_wallet().await;
        // Added smallest first, so counting in that order gives other results.
        for amount in 1..=12 {
            add_coin(&wallet, coin(&amount.to_string())).await;
        }

        assert_eq!(0, coins_for(&wallet, "0").await);
        assert_eq!(1, coins_for(&wallet, "12").await);
        assert_eq!(2, coins_for(&wallet, "12.0001").await);

        // The ten largest are 3 to 12, together 75.
        let at_limit = wallet.coins_needed(npt("75")).await.unwrap();
        assert_eq!(MAX_ADVISED_INPUTS, at_limit.coins);
        assert_eq!(MAX_ADVISED_INPUTS, at_limit.limit);
        assert_eq!(npt("75"), npt(&at_limit.limit_total));
        assert_eq!(11, coins_for(&wallet, "75.0001").await);

        // More than the account holds.
        assert_eq!(12, coins_for(&wallet, "1000").await);
    }

    #[tokio::test]
    async fn coins_needed_skips_locked_and_pending_coins() {
        let wallet = test_devnet_wallet().await;
        let now = Timestamp::now();
        add_coin(&wallet, coin("1")).await;
        add_coin(&wallet, coin("2").with_time_lock(now - Timestamp::hours(1))).await;
        add_coin(
            &wallet,
            coin("50").with_time_lock(now + Timestamp::hours(1)),
        )
        .await;
        add_coin(&wallet, coin("100")).await;

        let pending_id = wallet
            .get_utxos()
            .await
            .unwrap()
            .into_iter()
            .find(|c| c.recovery_data.utxo.get_native_currency_amount() == npt("100"))
            .unwrap()
            .id;
        sqlx::query("INSERT INTO wallet_state_pending_ids (txid, utxo_id) VALUES ('tx', ?)")
            .bind(pending_id)
            .execute(&wallet.pool)
            .await
            .unwrap();

        let needed = wallet.coins_needed(npt("2.5")).await.unwrap();
        assert_eq!(2, needed.coins);
        assert_eq!(npt("3"), npt(&needed.limit_total));
    }
}
