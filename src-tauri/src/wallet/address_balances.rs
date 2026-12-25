use std::collections::HashMap;
use std::range::Range;

use anyhow::Result;
use neptune_consensus::type_scripts::native_currency_amount::NativeCurrencyAmount;
use neptune_primitives::timestamp::Timestamp;
use neptune_wallet::address::KeyType;
use neptune_wallet::twenty_first::tip5::Digest;
use serde::Serialize;
use strum::IntoEnumIterator;

use super::wallet_state_table::UtxoDbData;

/// Amounts received by a set of keys, as lossless display strings.
#[derive(Clone, Debug, Default, Serialize, PartialEq, Eq)]
pub(crate) struct AddressTotals {
    pub received: String,
    pub unspent: String,
    /// Unspent, but not spendable now because of a time lock.
    pub locked: String,
    pub utxo_count: u32,
    /// Height of the latest block that confirmed one of these UTXOs.
    pub last_received_height: Option<u64>,
    /// Timestamp of that block.
    pub last_received_timestamp: Option<Timestamp>,
}

#[derive(Clone, Debug, Serialize, PartialEq, Eq)]
pub(crate) struct AddressBalance {
    pub key_type: KeyType,
    pub key_index: u64,
    #[serde(flatten)]
    pub totals: AddressTotals,
}

/// Per-key UTXO totals of the wallet.
///
/// While a send is pending, the summed `unspent` exceeds the displayed
/// balance: the pending inputs are still unspent here, and the pending change
/// is not attributed to any key until it is confirmed.
#[derive(Clone, Debug, Serialize)]
pub(crate) struct AddressBalances {
    /// Non-symmetric keys with at least one UTXO, ordered by key type and
    /// index.
    pub by_key: Vec<AddressBalance>,
    /// All symmetric keys: change, and anything else paid to one.
    pub internal: AddressTotals,
    /// UTXOs that match no known or future key.
    pub unattributed: AddressTotals,
}

/// A lifetime sum of amounts, kept as whole coins plus a fraction because it
/// can exceed the largest `NativeCurrencyAmount`: coins that return to a key
/// are counted again.
#[derive(Default)]
struct LifetimeSum {
    coins: i128,
    /// Less than one coin.
    nau: i128,
}

impl LifetimeSum {
    fn add(&mut self, nau: i128) {
        // Consensus rules out negative amounts; the clamp keeps the fraction valid.
        let nau = nau.max(0);
        let one_coin = NativeCurrencyAmount::coin_as_nau();
        self.coins += nau / one_coin;
        self.nau += nau % one_coin;
        if self.nau >= one_coin {
            self.nau -= one_coin;
            self.coins += 1;
        }
    }

    fn display_lossless(&self) -> String {
        // The fraction reads "0.<digits>": the whole coins replace its zero.
        let fraction = NativeCurrencyAmount::from_nau(self.nau).display_lossless();
        format!("{}{}", self.coins, fraction.trim_start_matches('0'))
    }
}

#[derive(Default)]
struct Sums {
    received: LifetimeSum,
    unspent: i128,
    locked: i128,
    utxo_count: u32,
    last_received: Option<(u64, Timestamp)>,
}

impl Sums {
    fn add(&mut self, utxo: &UtxoDbData, now: Timestamp) {
        let coin = &utxo.recovery_data.utxo;
        let amount = coin.get_native_currency_amount().to_nau();
        self.received.add(amount);
        if utxo.spent_in_block.is_none() {
            self.unspent += amount;
            if !coin.can_spend_at(now) {
                self.locked += amount;
            }
        }
        self.utxo_count += 1;
        let block = &utxo.confirmed_in_block;
        if self
            .last_received
            .is_none_or(|(height, _)| block.block_height > height)
        {
            self.last_received = Some((block.block_height, block.timestamp));
        }
    }

    fn totals(&self) -> AddressTotals {
        let display = |nau| NativeCurrencyAmount::from_nau(nau).display_lossless();
        AddressTotals {
            received: self.received.display_lossless(),
            unspent: display(self.unspent),
            locked: display(self.locked),
            utxo_count: self.utxo_count,
            last_received_height: self.last_received.map(|(height, _)| height),
            last_received_timestamp: self.last_received.map(|(_, timestamp)| timestamp),
        }
    }
}

impl super::WalletState {
    /// Each key's type and index by its receiver preimage, look-ahead keys included.
    pub(super) fn key_owners(&self) -> HashMap<Digest, (KeyType, u64)> {
        let mut owner = HashMap::new();
        for key_type in KeyType::iter() {
            let end = self.ephemeral_key_index(key_type) + self.num_future_keys();
            for (idx, key) in self.keys(Range { start: 0, end }, key_type) {
                owner
                    .entry(key.privacy_preimage())
                    .or_insert((key_type, idx));
            }
        }
        owner
    }

    /// Return the wallet's UTXO totals per receiving key.
    pub(crate) async fn address_balances(&self) -> Result<AddressBalances> {
        let owner = self.key_owners();
        let now = Timestamp::now();
        let mut by_key: HashMap<(KeyType, u64), Sums> = HashMap::new();
        let mut internal = Sums::default();
        let mut unattributed = Sums::default();
        for utxo in self.get_utxos().await? {
            let sums = match owner.get(&utxo.recovery_data.receiver_preimage) {
                Some((KeyType::Symmetric, _)) => &mut internal,
                Some(&key) => by_key.entry(key).or_default(),
                None => &mut unattributed,
            };
            sums.add(&utxo, now);
        }

        let type_order = |t: KeyType| KeyType::iter().position(|x| x == t);
        let mut by_key: Vec<_> = by_key
            .into_iter()
            .map(|((key_type, key_index), sums)| AddressBalance {
                key_type,
                key_index,
                totals: sums.totals(),
            })
            .collect();
        by_key.sort_by_key(|b| (type_order(b.key_type), b.key_index));

        Ok(AddressBalances {
            by_key,
            internal: internal.totals(),
            unattributed: unattributed.totals(),
        })
    }
}

#[cfg(test)]
mod tests {
    use neptune_consensus::transaction::utxo::Utxo;
    use neptune_primitives::network::Network;
    use neptune_wallet::address::symmetric_key::SymmetricKey;
    use neptune_wallet::address::SpendingKey;
    use neptune_wallet::twenty_first::tip5::Digest;
    use neptune_wallet::wallet_entropy::WalletEntropy;
    use tracing_test::traced_test;

    use super::*;
    use crate::config::wallet::ScanConfig;
    use crate::config::wallet::WalletConfig;
    use crate::tests::test_devnet_wallet;
    use crate::tests::test_wallet_db;
    use crate::tests::wallet_block_from_test_data;
    use crate::wallet::balance::ReceivedOn;
    use crate::wallet::tests::block_guessed_by;
    use crate::wallet::tests::template_with_guesser_fee;
    use crate::wallet::wallet_state_table::UtxoBlockInfo;
    use crate::wallet::UtxoRecoveryData;
    use crate::wallet::WalletState;

    fn coins(nau: i128) -> String {
        NativeCurrencyAmount::from_nau(nau).display_lossless()
    }

    fn nau(amount: &str) -> i128 {
        NativeCurrencyAmount::coins_from_str(amount)
            .unwrap()
            .to_nau()
    }

    fn balance_of(balances: &AddressBalances, key_type: KeyType, idx: u64) -> &AddressTotals {
        &balances
            .by_key
            .iter()
            .find(|b| b.key_type == key_type && b.key_index == idx)
            .unwrap_or_else(|| panic!("no balance for {key_type} {idx}"))
            .totals
    }

    /// Devnet wallet after blocks 38260..38290: gen key 1 received 0.75 that
    /// was later spent, and gen key 2 received 0.5.
    async fn wallet_after_spend_and_change() -> WalletState {
        let config = WalletConfig {
            id: 0,
            key: WalletEntropy::devnet_wallet(),
            scan_config: ScanConfig {
                num_keys: 100,
                start_height: 0,
                ..Default::default()
            },
            network: Network::Main,
        };
        let db_path = test_wallet_db().await;
        let wallet_state = WalletState::new(config, &db_path).await.unwrap();
        for height in 38260..38290 {
            let block = wallet_block_from_test_data(height).unwrap();
            wallet_state.update_new_tip(&block).await.unwrap();
        }
        wallet_state
    }

    #[traced_test]
    #[tokio::test]
    async fn balances_follow_spend_and_change() {
        let wallet_state = wallet_after_spend_and_change().await;
        let balances = wallet_state.address_balances().await.unwrap();

        let gen1 = balance_of(&balances, KeyType::Generation, 1);
        assert_eq!(coins(nau("0.75")), gen1.received);
        assert_eq!(coins(0), gen1.unspent);
        assert_eq!(1, gen1.utxo_count);

        // gen1's only UTXO was spent later: last received stays at its confirming block.
        let utxos = wallet_state.get_utxos().await.unwrap();
        let spent: Vec<_> = utxos
            .iter()
            .filter(|u| u.spent_in_block.is_some())
            .collect();
        assert_eq!(1, spent.len());
        let received_in = &spent[0].confirmed_in_block;
        let spent_in = spent[0].spent_in_block.as_ref().unwrap();
        assert!(spent_in.block_height > received_in.block_height);
        assert_eq!(Some(received_in.block_height), gen1.last_received_height);
        assert_eq!(Some(received_in.timestamp), gen1.last_received_timestamp);

        let gen2 = balance_of(&balances, KeyType::Generation, 2);
        assert_eq!(coins(nau("0.5")), gen2.received);
        assert_eq!(coins(nau("0.5")), gen2.unspent);
        assert_eq!(1, gen2.utxo_count);

        let total_unspent: i128 = wallet_state
            .get_utxos()
            .await
            .unwrap()
            .iter()
            .filter(|u| u.spent_in_block.is_none())
            .map(|u| u.recovery_data.utxo.get_native_currency_amount().to_nau())
            .sum();
        let summed_unspent: i128 = balances
            .by_key
            .iter()
            .map(|b| &b.totals)
            .chain([&balances.internal, &balances.unattributed])
            .map(|t| nau(&t.unspent))
            .sum();
        assert_eq!(total_unspent, summed_unspent);

        let (_, _, account_balance) = wallet_state.get_all_balance().await.unwrap();
        assert_eq!(account_balance.to_nau(), summed_unspent);
    }

    #[traced_test]
    #[tokio::test]
    async fn guesser_reward_shows_under_its_key() {
        let wallet_state = test_devnet_wallet().await;
        let key = WalletEntropy::devnet_wallet().nth_spending_key(KeyType::Generation, 3);
        let block = block_guessed_by(&template_with_guesser_fee(), &key);
        wallet_state.update_new_tip(&block).await.unwrap();

        let num_rewards = block.kernel.guesser_fee_utxos().unwrap().len();
        let balances = wallet_state.address_balances().await.unwrap();
        let gen3 = balance_of(&balances, KeyType::Generation, 3);
        assert_eq!(num_rewards, gen3.utxo_count as usize);

        let now = Timestamp::now();
        let locked: i128 = wallet_state
            .get_utxos()
            .await
            .unwrap()
            .iter()
            .filter(|u| !u.recovery_data.utxo.can_spend_at(now))
            .map(|u| u.recovery_data.utxo.get_native_currency_amount().to_nau())
            .sum();
        assert_eq!(coins(locked), gen3.locked);

        // A symmetric key's reward is internal, not listed per key.
        let wallet_state = test_devnet_wallet().await;
        let key = WalletEntropy::devnet_wallet().nth_spending_key(KeyType::Symmetric, 1);
        let block = block_guessed_by(&template_with_guesser_fee(), &key);
        wallet_state.update_new_tip(&block).await.unwrap();

        let balances = wallet_state.address_balances().await.unwrap();
        assert!(balances.by_key.is_empty());
        assert_eq!(num_rewards, balances.internal.utxo_count as usize);
    }

    #[traced_test]
    #[tokio::test]
    async fn history_names_the_receiving_key() {
        let wallet_state = wallet_after_spend_and_change().await;
        wallet_state
            .set_address_label(KeyType::Generation, 2, Some("pool B".into()))
            .await
            .unwrap();
        let history = wallet_state.get_balance_history().await.unwrap();
        let received_on = |amount: String| {
            let entries: Vec<_> = history.iter().filter(|h| h.amount == amount).collect();
            assert_eq!(1, entries.len(), "one entry of {amount}");
            entries[0].received_on.clone()
        };
        let generation = |key_index, label: Option<&str>| {
            Some(ReceivedOn {
                key_type: KeyType::Generation,
                key_index,
                label: label.map(String::from),
            })
        };

        assert_eq!(generation(1, None), received_on(coins(nau("0.75"))));
        assert_eq!(
            generation(2, Some("pool B")),
            received_on(coins(nau("0.5")))
        );
        assert_eq!(None, received_on(format!("-{}", coins(nau("0.75")))));

        // A symmetric key's reward names no address.
        let wallet_state = test_devnet_wallet().await;
        let key = WalletEntropy::devnet_wallet().nth_spending_key(KeyType::Symmetric, 1);
        let block = block_guessed_by(&template_with_guesser_fee(), &key);
        wallet_state.update_new_tip(&block).await.unwrap();
        let history = wallet_state.get_balance_history().await.unwrap();
        assert!(!history.is_empty());
        assert!(history.iter().all(|h| h.received_on.is_none()));
    }

    #[traced_test]
    #[tokio::test]
    async fn spent_coins_are_never_locked() {
        let wallet_state = wallet_after_spend_and_change().await;
        let balances = wallet_state.address_balances().await.unwrap();

        let gen1 = balance_of(&balances, KeyType::Generation, 1);
        assert_eq!(coins(0), gen1.locked);
    }

    #[traced_test]
    #[tokio::test]
    async fn malformed_symmetric_reward_is_internal() {
        let config = |recover_from_sym_digest_keys| WalletConfig {
            id: 0,
            key: WalletEntropy::devnet_wallet(),
            scan_config: ScanConfig {
                num_keys: 100,
                start_height: 0,
                recover_from_sym_digest_keys,
                ..Default::default()
            },
            network: Network::Main,
        };
        let db_path = test_wallet_db().await;
        let wallet_state = WalletState::new(config(true), &db_path).await.unwrap();

        // The malformed key's seed is the privacy preimage of the real one.
        let sym1 = WalletEntropy::devnet_wallet().nth_spending_key(KeyType::Symmetric, 1);
        let malformed: SpendingKey = SymmetricKey::from_seed(sym1.privacy_preimage()).into();
        let block = block_guessed_by(&template_with_guesser_fee(), &malformed);
        wallet_state.update_new_tip(&block).await.unwrap();

        let num_rewards = block.kernel.guesser_fee_utxos().unwrap().len();
        let balances = wallet_state.address_balances().await.unwrap();
        assert!(balances.by_key.is_empty());
        assert_eq!(num_rewards, balances.internal.utxo_count as usize);
        assert_eq!(0, balances.unattributed.utxo_count);

        // Without recovery of malformed keys, the same UTXOs match no key.
        let wallet_state = WalletState::new(config(false), &db_path).await.unwrap();
        let balances = wallet_state.address_balances().await.unwrap();
        assert!(balances.by_key.is_empty());
        assert_eq!(0, balances.internal.utxo_count);
        assert_eq!(num_rewards, balances.unattributed.utxo_count as usize);
    }

    #[test]
    fn received_can_exceed_the_largest_amount() {
        let amount = NativeCurrencyAmount::coins_from_str("30000000.75").unwrap();
        let block = UtxoBlockInfo {
            block_height: 1,
            block_digest: Digest::default(),
            timestamp: Timestamp::now(),
        };
        // Already spent, so only `received` grows.
        let utxo = UtxoDbData {
            id: 0,
            hash: String::new(),
            recovery_data: UtxoRecoveryData {
                utxo: Utxo::new_native_currency(Digest::default(), amount),
                sender_randomness: Digest::default(),
                receiver_preimage: Digest::default(),
                aocl_index: 0,
            },
            spent_in_block: Some(block.clone()),
            confirmed_in_block: block,
            confirm_height: 1,
            spent_height: Some(1),
            confirmed_txid: None,
            spent_txid: None,
        };

        let mut sums = Sums::default();
        for _ in 0..3 {
            sums.add(&utxo, Timestamp::now());
        }

        let expected = format!("90000002.25{}", "0".repeat(32));
        assert_eq!(sums.totals().received, expected);
    }
}
