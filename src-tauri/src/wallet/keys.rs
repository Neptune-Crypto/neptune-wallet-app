use core::sync;
use std::collections::HashMap;
use std::collections::HashSet;
use std::ops::Deref;
use std::range::Range;
use std::sync::atomic::Ordering;
use std::sync::Arc;

use anyhow::bail;
use anyhow::ensure;
use anyhow::Result;
use neptune_primitives::network::Network;
use neptune_wallet::address::symmetric_key::SymmetricKey;
use neptune_wallet::address::KeyType;
use neptune_wallet::address::ReceivingAddress;
use neptune_wallet::address::SpendingKey;
use rayon::prelude::*;
use serde::Serialize;
use strum::IntoEnumIterator;
use tracing::warn;

const MARK_CHANGE_KEY_USED: &str = "INSERT INTO change_keys (key_index, used) VALUES (?, 1) \
     ON CONFLICT(key_index) DO UPDATE SET used = 1";

/// Display information about an address
#[derive(Clone, Debug, Serialize, PartialEq, Eq)]
pub(crate) struct AddressRecord {
    pub key_index: i32,
    pub address: String,
    pub address_short_form: String,
    pub label: Option<String>,
}

impl AddressRecord {
    fn new(
        receiving_address: ReceivingAddress,
        key_index: i32,
        network: Network,
        label: Option<String>,
    ) -> Self {
        let address_short_form = receiving_address.to_bech32m_abbreviated(network).unwrap();
        Self {
            key_index,
            address: receiving_address.to_bech32m(network).unwrap(),
            address_short_form,
            label,
        }
    }
}

impl super::WalletState {
    pub(crate) async fn get_address(&self, key_type: KeyType, index: u64) -> Result<String> {
        let address = self.key.nth_receiving_address(index, key_type);

        address.to_bech32m(self.network)
    }

    /// Return all addresses of the specified type, except for symmetric
    /// addresses. Change keys are left out.
    ///
    /// Returns an error if called with the key type of symmetric addresses
    /// since these cannot be presented in a secure manner, at the time of
    /// writing.
    pub(crate) async fn known_addresses(&self, key_type: KeyType) -> Result<Vec<AddressRecord>> {
        ensure!(
            key_type != KeyType::Symmetric,
            "Symmetric keys cannot be shown in a secure manner"
        );

        // Key index represents the *next* address to be derived.
        let key_index = self.ephemeral_key_index(key_type);
        ensure!(
            key_index <= i32::MAX as u64,
            "Key index cannot exceed i32::MAX"
        );
        let range = Range {
            start: 0,
            end: key_index,
        };
        let change_keys = match key_type {
            KeyType::ViewingAddress => self.change_key_indices().await?,
            _ => HashSet::new(),
        };
        let keys = self.keys(range, key_type);
        let addresses = keys
            .into_iter()
            .filter(|(idx, _)| !change_keys.contains(idx))
            .map(|(idx, x)| (idx, x.to_address()));

        let labels: HashMap<i64, String> =
            sqlx::query_as("SELECT key_index, label FROM address_labels WHERE key_type = ?")
                .bind(key_type.to_string())
                .fetch_all(&self.pool)
                .await?
                .into_iter()
                .collect();

        // Above cap on key index guarantees that this unwrap can never panic.
        let addresses = addresses
            .map(|(idx, addr)| {
                let label = labels.get(&(idx as i64)).cloned();
                AddressRecord::new(addr, idx.try_into().unwrap(), self.network, label)
            })
            .collect();

        Ok(addresses)
    }

    /// Set the label of an address, or clear it if `label` is `None` or blank.
    ///
    /// Labels are stored in this wallet's own database. Symmetric keys are
    /// rejected since their addresses are never shown.
    pub(crate) async fn set_address_label(
        &self,
        key_type: KeyType,
        key_index: u64,
        label: Option<String>,
    ) -> Result<()> {
        ensure!(
            key_type != KeyType::Symmetric,
            "Symmetric keys cannot be labelled"
        );
        let key_index = i64::try_from(key_index)?;
        let label = label.as_deref().map(str::trim).unwrap_or_default();
        let key_type = key_type.to_string();

        if label.is_empty() {
            sqlx::query("DELETE FROM address_labels WHERE key_type = ? AND key_index = ?")
                .bind(key_type)
                .bind(key_index)
                .execute(&self.pool)
                .await?;
            return Ok(());
        }

        // Counted in characters, not bytes, so non-ASCII labels get the same
        // length as ASCII ones.
        if label.chars().count() > 64 {
            bail!("Label must be at most 64 characters");
        }
        sqlx::query(
            "INSERT INTO address_labels (key_type, key_index, label) VALUES (?, ?, ?) \
             ON CONFLICT(key_type, key_index) DO UPDATE SET label = excluded.label",
        )
        .bind(key_type)
        .bind(key_index)
        .bind(label)
        .execute(&self.pool)
        .await?;
        Ok(())
    }

    /// Add a new address of the specified type to the wallet, and return the
    /// newly added address.
    ///
    /// All incoming UTXOs to the newly added address will be tracked by the
    /// wallet. Returns an error if called with the key type of symmetric
    /// addresses since these cannot be presented in a secure manner and they
    /// really shouldn't be used at all. This wallet does not condone, or
    /// support the generation of new symmetric addresses.
    pub(crate) async fn generate_new_address(&self, key_type: KeyType) -> Result<AddressRecord> {
        ensure!(
            key_type != KeyType::Symmetric,
            "Symmetric keys should not be used"
        );

        let _spend_guard = self.spend_lock.lock().await;

        // Key index represents the *next* address to be derived.
        let mut key_index = self.ephemeral_key_index(key_type);
        if key_type == KeyType::ViewingAddress {
            // The next key may be reserved for the change of a send.
            key_index = self.skip_change_keys(key_index).await?;
        }
        ensure!(
            key_index <= i32::MAX as u64,
            "Key index cannot exceed i32::MAX"
        );

        let new_address = self.key.nth_receiving_address(key_index, key_type);
        self.set_key_index(key_type, key_index.saturating_add(1))
            .await?;

        Ok(AddressRecord::new(
            new_address,
            key_index.try_into().unwrap(),
            self.network,
            None,
        ))
    }

    /// Return the indices of the viewing-address keys set aside for change.
    pub(crate) async fn change_key_indices(&self) -> Result<HashSet<u64>> {
        let indices: Vec<i64> = sqlx::query_scalar("SELECT key_index FROM change_keys")
            .fetch_all(&self.pool)
            .await?;

        Ok(indices.into_iter().map(|idx| idx as u64).collect())
    }

    async fn skip_change_keys(&self, mut index: u64) -> Result<u64> {
        let change_keys = self.change_key_indices().await?;
        while change_keys.contains(&index) {
            index += 1;
        }

        Ok(index)
    }

    /// Return the index of the viewing-address key that the next send pays
    /// its change to.
    ///
    /// The key only counts as used once [`Self::use_change_key`] is called, so
    /// a send that fails before then leaves it to the next send.
    pub(crate) async fn reserve_change_key(&self) -> Result<u64> {
        let _spend_guard = self.spend_lock.lock().await;

        let reserved: Option<i64> =
            sqlx::query_scalar("SELECT MIN(key_index) FROM change_keys WHERE used = 0")
                .fetch_one(&self.pool)
                .await?;
        if let Some(index) = reserved {
            return Ok(index as u64);
        }

        let next = self.ephemeral_key_index(KeyType::ViewingAddress);
        let index = self.skip_change_keys(next).await?;
        sqlx::query("INSERT INTO change_keys (key_index, used) VALUES (?, 0)")
            .bind(i64::try_from(index)?)
            .execute(&self.pool)
            .await?;

        Ok(index)
    }

    /// Count a reserved change key as used.
    ///
    /// To be called before the transaction leaves the wallet: from then on a
    /// coin can arrive on the key.
    pub(crate) async fn use_change_key(&self, index: u64) -> Result<()> {
        let _spend_guard = self.spend_lock.lock().await;

        sqlx::query(MARK_CHANGE_KEY_USED)
            .bind(i64::try_from(index)?)
            .execute(&self.pool)
            .await?;
        let next = self.ephemeral_key_index(KeyType::ViewingAddress);
        self.set_key_index(KeyType::ViewingAddress, next.max(index + 1))
            .await
    }

    /// Take back [`Self::use_change_key`]: the node refused the transaction,
    /// so no coin will arrive on the key and the next send can have it.
    pub(crate) async fn return_change_key(&self, index: u64) {
        let returned = sqlx::query("UPDATE change_keys SET used = 0 WHERE key_index = ?")
            .bind(index as i64)
            .execute(&self.pool)
            .await;
        if let Err(e) = returned {
            warn!("Could not return change key {index}: {e}");
        }
    }

    /// Take note of a coin that arrived on a viewing-address key.
    ///
    /// Change makes the key a used change key, unless the key is an address
    /// already. Any other coin ends a reservation: someone else knows the key
    /// as an address.
    pub(crate) async fn note_coin_on_viewing_key(
        &self,
        index: u64,
        is_new_key: bool,
        is_change: bool,
    ) -> Result<()> {
        let query = match (is_change, is_new_key) {
            (true, true) => MARK_CHANGE_KEY_USED,
            (true, false) => "UPDATE change_keys SET used = 1 WHERE key_index = ?",
            (false, _) => "DELETE FROM change_keys WHERE key_index = ? AND used = 0",
        };
        sqlx::query(query)
            .bind(i64::try_from(index)?)
            .execute(&self.pool)
            .await?;

        Ok(())
    }

    /// Return all known spending keys.
    ///
    /// Will always return at least one key per type.
    pub(crate) fn all_known_keys(&self) -> Vec<SpendingKey> {
        let mut all_keys = vec![];
        for key_type in KeyType::iter() {
            all_keys.extend(self.known_keys(key_type));
        }

        all_keys.iter().map(|v| v.1.deref().clone()).collect()
    }

    /// Return all known keys of that type.
    ///
    /// Will always return at least one key.
    fn known_keys(&self, key_type: KeyType) -> Vec<(u64, Arc<SpendingKey>)> {
        let end = self.ephemeral_key_index(key_type);
        let range = Range { start: 0, end };
        self.keys(range, key_type)
    }

    /// Return all tracked keys, and all future keys up the specified
    /// look-ahead index.
    pub(crate) fn known_and_future_keys(&self) -> HashMap<KeyType, HashMap<u64, Arc<SpendingKey>>> {
        let num_future_keys = self.num_future_keys();
        let mut all_keys = HashMap::new();
        for key_type in KeyType::iter() {
            let start = 0;
            let end = match key_type {
                KeyType::Generation => self.generation_key_index(),
                KeyType::Symmetric => self.symmetric_key_index(),
                KeyType::EcHybrid => self.ec_hybrid_key_index(),
                KeyType::ViewingAddress => self.viewing_address_key_index(),
                _ => todo!(),
            };
            let end = end + num_future_keys;
            let range = Range { start, end };
            let keys: HashMap<u64, Arc<SpendingKey>> =
                self.keys(range, key_type).into_iter().collect();

            all_keys.insert(key_type, keys);
        }

        all_keys
    }

    pub(crate) fn set_ephemeral_key_index(
        &self,
        key_type: KeyType,
        val: u64,
        order: sync::atomic::Ordering,
    ) {
        match key_type {
            KeyType::Generation => self.generation_key_index.store(val, order),
            KeyType::Symmetric => self.symmetric_key_index.store(val, order),
            KeyType::EcHybrid => self.ec_hybrid_key_index.store(val, order),
            KeyType::ViewingAddress => self.viewing_address_key_index.store(val, order),
            _ => todo!(),
        }
    }

    pub(crate) fn ephemeral_key_index(&self, key_type: KeyType) -> u64 {
        match key_type {
            KeyType::Generation => self.generation_key_index(),
            KeyType::Symmetric => self.symmetric_key_index(),
            KeyType::EcHybrid => self.ec_hybrid_key_index(),
            KeyType::ViewingAddress => self.viewing_address_key_index(),
            _ => todo!(),
        }
    }

    fn symmetric_key_index(&self) -> u64 {
        self.symmetric_key_index.load(Ordering::Relaxed)
    }

    fn generation_key_index(&self) -> u64 {
        self.generation_key_index.load(Ordering::Relaxed)
    }

    fn ec_hybrid_key_index(&self) -> u64 {
        self.ec_hybrid_key_index.load(Ordering::Relaxed)
    }

    fn viewing_address_key_index(&self) -> u64 {
        self.viewing_address_key_index.load(Ordering::Relaxed)
    }

    pub(crate) fn num_future_keys(&self) -> u64 {
        self.num_future_keys.load(Ordering::Relaxed)
    }

    /// Return a list of (key index, key) for the requested key type, in the
    /// specified range.
    pub(crate) fn keys(
        &self,
        range: Range<u64>,
        key_type: KeyType,
    ) -> Vec<(u64, Arc<SpendingKey>)> {
        let entropy = &self.key;

        let mut keys: Vec<_> = (range.start..range.end)
            .into_par_iter()
            .map(|i| {
                if let Some(key) = self.key_cache.get_key(key_type, i) {
                    return (i, key);
                }
                let new_key = Arc::new(self.key.nth_spending_key(key_type, i));
                self.key_cache.add_key(i, new_key.clone());
                (i, new_key)
            })
            .collect();

        if key_type == KeyType::Symmetric && self.scan_config.recover_from_sym_digest_keys {
            let malformed: Vec<_> = (range.start..range.end)
                .into_par_iter()
                .map(|i| {
                    let key = Arc::new(SpendingKey::from(entropy.nth_symmetric_key(i)));
                    let key = SymmetricKey::from_seed(key.privacy_preimage());
                    let key: SpendingKey = key.into();
                    (i, Arc::new(key))
                })
                .collect();
            keys.extend(malformed);
        };

        keys
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::tests::test_devnet_wallet;

    #[tokio::test]
    async fn looks_ahead_right_number_of_addresses() {
        let wallet_state = test_devnet_wallet().await;
        let num_known_keys = wallet_state.all_known_keys().len();
        let num_known_and_future: usize = wallet_state
            .known_and_future_keys()
            .values()
            .map(|x| x.len())
            .sum();

        // Looks ahead for *each* key type. So must multiply by number of key
        // types to get total number of future keys.
        let total_num_future = KeyType::iter().count() * wallet_state.num_future_keys() as usize;

        assert_eq!(num_known_keys + total_num_future, num_known_and_future);
    }

    #[tokio::test]
    async fn knows_one_key_per_key_type_at_init() {
        let wallet_state = test_devnet_wallet().await;
        assert_eq!(KeyType::iter().count(), wallet_state.all_known_keys().len());
    }

    #[tokio::test]
    async fn generate_new_address_consistency() {
        let wallet_state = test_devnet_wallet().await;

        for key_type in KeyType::iter() {
            if key_type == KeyType::Symmetric {
                continue;
            }

            let addresses_before = wallet_state.known_addresses(key_type).await.unwrap();

            let mut generated_addresses = vec![];
            for _ in 0..6 {
                generated_addresses
                    .push(wallet_state.generate_new_address(key_type).await.unwrap());
            }

            let addresses_after = wallet_state.known_addresses(key_type).await.unwrap();

            assert_eq!(
                addresses_after,
                [addresses_before, generated_addresses].concat()
            )
        }
    }

    async fn shown_viewing_indices(wallet_state: &crate::wallet::WalletState) -> Vec<i32> {
        wallet_state
            .known_addresses(KeyType::ViewingAddress)
            .await
            .unwrap()
            .into_iter()
            .map(|a| a.key_index)
            .collect()
    }

    #[tokio::test]
    async fn change_key_is_used_up_only_by_use() {
        let wallet_state = test_devnet_wallet().await;

        // Key 0 is an address from the start.
        let first = wallet_state.reserve_change_key().await.unwrap();
        assert_eq!(1, first);

        // A send that failed: the next one gets the same key.
        assert_eq!(first, wallet_state.reserve_change_key().await.unwrap());
        assert_eq!(1, wallet_state.ephemeral_key_index(KeyType::ViewingAddress));

        wallet_state.use_change_key(first).await.unwrap();
        assert_eq!(
            2,
            wallet_state
                .persisted_key_index(KeyType::ViewingAddress)
                .await
                .unwrap()
        );
        assert_eq!(2, wallet_state.reserve_change_key().await.unwrap());

        // A rebuilt send uses its key a second time.
        wallet_state.use_change_key(first).await.unwrap();
        assert_eq!(2, wallet_state.reserve_change_key().await.unwrap());

        assert_eq!(vec![0], shown_viewing_indices(&wallet_state).await);
    }

    #[tokio::test]
    async fn refused_send_returns_its_key() {
        let wallet_state = test_devnet_wallet().await;
        let index = wallet_state.reserve_change_key().await.unwrap();
        wallet_state.use_change_key(index).await.unwrap();
        wallet_state.return_change_key(index).await;

        assert_eq!(index, wallet_state.reserve_change_key().await.unwrap());
        assert_eq!(vec![0], shown_viewing_indices(&wallet_state).await);
    }

    #[tokio::test]
    async fn new_address_skips_change_keys() {
        let wallet_state = test_devnet_wallet().await;

        // An address asked for while a send is being proven.
        let reserved = wallet_state.reserve_change_key().await.unwrap();
        let address = wallet_state
            .generate_new_address(KeyType::ViewingAddress)
            .await
            .unwrap();
        assert_eq!(reserved + 1, address.key_index as u64);
        assert_eq!(
            vec![0, address.key_index],
            shown_viewing_indices(&wallet_state).await
        );

        // The skipped key stays reserved.
        assert_eq!(reserved, wallet_state.reserve_change_key().await.unwrap());
        wallet_state.use_change_key(reserved).await.unwrap();
        assert_eq!(
            vec![0, address.key_index],
            shown_viewing_indices(&wallet_state).await
        );
        assert_eq!(
            reserved + 2,
            wallet_state.reserve_change_key().await.unwrap()
        );

        // Other key types are not affected.
        let generation = wallet_state
            .generate_new_address(KeyType::Generation)
            .await
            .unwrap();
        assert_eq!(1, generation.key_index);
    }

    #[tokio::test]
    async fn label_roundtrip() {
        let wallet_state = test_devnet_wallet().await;
        wallet_state
            .set_address_label(KeyType::Generation, 0, Some(" pool A ".into()))
            .await
            .unwrap();
        let addresses = wallet_state
            .known_addresses(KeyType::Generation)
            .await
            .unwrap();
        assert_eq!(addresses[0].label, Some("pool A".to_string()));

        wallet_state
            .set_address_label(KeyType::Generation, 0, Some("pool B".into()))
            .await
            .unwrap();
        let addresses = wallet_state
            .known_addresses(KeyType::Generation)
            .await
            .unwrap();
        assert_eq!(addresses[0].label, Some("pool B".to_string()));
    }

    #[tokio::test]
    async fn label_stored_under_key_type_name() {
        let wallet_state = test_devnet_wallet().await;
        wallet_state
            .set_address_label(KeyType::EcHybrid, 2, Some("pool C".into()))
            .await
            .unwrap();
        let stored: (String, i64) =
            sqlx::query_as("SELECT key_type, key_index FROM address_labels")
                .fetch_one(&wallet_state.pool)
                .await
                .unwrap();
        assert_eq!(stored, ("ec_hybrid".to_string(), 2));
        let generation = wallet_state
            .known_addresses(KeyType::Generation)
            .await
            .unwrap();
        assert!(generation.iter().all(|a| a.label.is_none()));
    }

    #[tokio::test]
    async fn empty_label_clears() {
        let wallet_state = test_devnet_wallet().await;
        wallet_state
            .set_address_label(KeyType::Generation, 0, Some("pool A".into()))
            .await
            .unwrap();
        wallet_state
            .set_address_label(KeyType::Generation, 0, Some("  ".into()))
            .await
            .unwrap();
        let addresses = wallet_state
            .known_addresses(KeyType::Generation)
            .await
            .unwrap();
        assert_eq!(addresses[0].label, None);
    }

    #[tokio::test]
    async fn long_label_rejected() {
        let wallet_state = test_devnet_wallet().await;
        let ok = "가".repeat(64);
        wallet_state
            .set_address_label(KeyType::Generation, 0, Some(ok.clone()))
            .await
            .unwrap();
        let err = wallet_state
            .set_address_label(KeyType::Generation, 0, Some("a".repeat(65)))
            .await;
        assert!(err.is_err());
        let addresses = wallet_state
            .known_addresses(KeyType::Generation)
            .await
            .unwrap();
        assert_eq!(addresses[0].label, Some(ok));
    }

    #[tokio::test]
    async fn symmetric_label_rejected() {
        let wallet_state = test_devnet_wallet().await;
        let res = wallet_state
            .set_address_label(KeyType::Symmetric, 0, Some("x".into()))
            .await;
        assert!(res.is_err());
    }
}
