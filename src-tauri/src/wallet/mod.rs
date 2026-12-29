use std::collections::HashMap;
use std::collections::HashSet;
use std::path::Path;
use std::path::PathBuf;
use std::sync::atomic::AtomicU64;
use std::sync::atomic::Ordering;
use std::sync::Arc;

use anyhow::bail;
use anyhow::ensure;
use anyhow::Context;
use anyhow::Result;
use itertools::Itertools;
use neptune_consensus::block::block_header::BlockHeader;
use neptune_consensus::transaction::utxo::Utxo;
use neptune_consensus::type_scripts::native_currency_amount::NativeCurrencyAmount;
use neptune_mutator_set::addition_record::AdditionRecord;
use neptune_mutator_set::commit;
use neptune_mutator_set::mutator_set_accumulator::MutatorSetAccumulator;
use neptune_mutator_set::removal_record::absolute_index_set::AbsoluteIndexSet;
use neptune_primitives::data_directory::DataDirectory;
use neptune_primitives::network::Network;
use neptune_primitives::timestamp::Timestamp;
use neptune_wallet::address::KeyType;
use neptune_wallet::address::SpendingKey;
use neptune_wallet::incoming_utxo::IncomingUtxo;
use neptune_wallet::incoming_utxo::IncomingUtxoRecoveryData;
use neptune_wallet::twenty_first::tip5::Digest;
use neptune_wallet::twenty_first::tip5::Tip5;
use neptune_wallet::wallet_entropy::WalletEntropy;
use num_traits::Zero;
use pending::TransactionUpdater;
use rayon::prelude::*;
use serde::Deserialize;
use serde::Serialize;
use sqlx::Pool;
use sqlx::Sqlite;
use sqlx::SqliteConnection;
use strum::IntoEnumIterator;
use tracing::*;
use wallet_file::wallet_dir_by_id;
use wallet_state_table::RollBack;
use wallet_state_table::UtxoBlockInfo;
use wallet_state_table::UtxoDbData;

use crate::config::wallet::ScanConfig;
use crate::config::wallet::WalletConfig;
use crate::config::Config;
use crate::rpc_client;
use crate::wallet::wallet_block::WalletBlock;

mod address_balances;
pub(crate) use address_balances::AddressBalances;
pub(crate) mod balance;
pub(crate) mod fake_archival_state;
pub(crate) mod fast_restore;
pub(crate) mod fork;
pub(crate) mod incoming_payments;
pub(crate) mod incoming_randomness;
mod input;
pub(crate) mod wallet_block;
pub(crate) use input::CoinsNeeded;
pub(crate) use input::InputSelectionRule;
pub(crate) mod block_cache;
mod key_cache;
pub(crate) mod keys;
mod pending;
pub(crate) mod send_stop;
pub(crate) mod sent_payments;
pub(crate) mod spend;
pub(crate) mod sync;
pub(crate) mod wallet_file;
mod wallet_state_table;
pub(crate) mod watch_only;

pub(crate) struct WalletState {
    key: WalletEntropy,
    scan_config: ScanConfig,
    pub(crate) network: Network,

    /// The index of the *next* derived address. Equivalently the number of
    /// derived addresses of this type.
    symmetric_key_index: AtomicU64,

    /// The index of the *next* derived address. Equivalently the number of
    /// derived addresses of this type.
    generation_key_index: AtomicU64,

    /// The index of the *next* derived address. Equivalently the number of
    /// derived addresses of this type.
    ec_hybrid_key_index: AtomicU64,

    /// The index of the *next* derived address. Equivalently the number of
    /// derived addresses of this type.
    viewing_address_key_index: AtomicU64,

    /// The number of keys that will be looked ahead when scanning for UTXOs
    num_future_keys: AtomicU64,
    pub(crate) pool: Pool<Sqlite>,
    updater: TransactionUpdater,
    key_cache: key_cache::KeyCache,
    pub(crate) id: i64,

    /// Guards wallet state against concurrent mutation. Held while a block is
    /// applied, and while a send reads or writes the tables a block touches. Not
    /// held across proving, which touches no wallet state.
    spend_lock: tokio::sync::Mutex<()>,

    /// Serializes sends against each other, including across proving, when a
    /// send's chosen inputs are not yet recorded anywhere. Separate from
    /// [`Self::spend_lock`] so block application is not blocked for that long.
    send_lock: tokio::sync::Mutex<()>,

    /// What the last look in the node's mempool read. Locked for a whole look,
    /// so that there is one at a time.
    mempool_read: tokio::sync::Mutex<incoming_payments::ReadTransactions>,

    /// Whether the node shows its mempool. None until the wallet has read all
    /// of it or was refused.
    mempool_shown: std::sync::Mutex<Option<bool>>,
}

impl WalletState {
    /// Whether a send is under way, proving included.
    pub(crate) fn is_sending(&self) -> bool {
        self.send_lock.try_lock().is_err()
    }

    pub(crate) async fn new_from_config(config: &Config) -> Result<Self> {
        let wallet_config = config.get_current_wallet().await?;
        let database = Self::wallet_database_path(config, wallet_config.id).await?;
        Self::new(wallet_config, &database).await
    }

    pub(crate) async fn wallet_database_path(config: &Config, id: i64) -> Result<PathBuf> {
        let wallet_dir = Self::wallet_path(config, id).await?;
        DataDirectory::create_dir_if_not_exists(&wallet_dir).await?;
        Ok(wallet_dir.join("wallet_state.db"))
    }

    async fn wallet_database_internal(database: &Path) -> Result<Pool<Sqlite>> {
        let options = sqlx::sqlite::SqliteConnectOptions::new()
            .filename(database)
            .create_if_missing(true);

        sqlx::SqlitePool::connect_with(options)
            .await
            .map_err(|err| {
                anyhow::anyhow!(
                    "could not open the account's database: {err}, path: {}",
                    database.to_string_lossy()
                )
            })
    }

    pub(crate) async fn wallet_database_connection(
        config: &Config,
        id: i64,
    ) -> Result<Pool<Sqlite>> {
        let database = Self::wallet_database_path(config, id).await?;
        Self::wallet_database_internal(&database).await
    }

    pub(crate) async fn wallet_path(config: &Config, id: i64) -> Result<PathBuf> {
        let data_dir = config.get_data_dir().await?;
        let network = config.get_network().await?;
        let wallet_dir = wallet_dir_by_id(&data_dir, network, id);
        Ok(wallet_dir)
    }

    pub(crate) async fn new(wallet_config: WalletConfig, database: &Path) -> Result<Self> {
        let pool = Self::wallet_database_internal(database).await?;

        let num_future_keys = wallet_config.scan_config.num_keys;

        let updater = TransactionUpdater::new(pool.clone()).await?;

        let state = Self {
            key: wallet_config.key,
            scan_config: wallet_config.scan_config,
            network: wallet_config.network,
            symmetric_key_index: AtomicU64::new(1),
            generation_key_index: AtomicU64::new(1),
            ec_hybrid_key_index: AtomicU64::new(1),
            viewing_address_key_index: AtomicU64::new(1),
            num_future_keys: AtomicU64::new(num_future_keys),
            pool: pool.clone(),
            updater,
            key_cache: key_cache::KeyCache::new(),
            id: wallet_config.id,
            spend_lock: tokio::sync::Mutex::new(()),
            send_lock: tokio::sync::Mutex::new(()),
            mempool_read: tokio::sync::Mutex::default(),
            mempool_shown: std::sync::Mutex::default(),
        };

        state
            .migrate_tables()
            .await
            .context("could not update the account's database")?;
        for key_type in KeyType::iter() {
            let val = state.persisted_key_index(key_type).await?;
            state.set_ephemeral_key_index(key_type, val, Ordering::Relaxed);
        }

        Ok(state)
    }

    pub(crate) async fn start_height(&self) -> Result<u64> {
        if let Some(tip) = self.get_tip().await? {
            return Ok(tip.0 + 1);
        }
        info!(
            "Nothing is scanned yet, starting at block {}",
            self.scan_config.start_height
        );
        Ok(self.scan_config.start_height)
    }

    async fn store_all_key_indices(&self) -> Result<()> {
        for key_type in KeyType::iter() {
            let value = self.ephemeral_key_index(key_type);
            self.set_key_index(key_type, value).await?;
        }

        Ok(())
    }

    pub(crate) async fn import_randomness(
        &self,
        incoming_utxos: Vec<IncomingUtxoRecoveryData>,
    ) -> Result<NativeCurrencyAmount> {
        // Deduplicate recovery data, such that repeated entries don't lead to
        // wrong balances.
        let num_listed = incoming_utxos.len();
        let incoming_utxos = Self::deduplicate_recovery_data(incoming_utxos);
        debug!(
            "Different coins in the imported randomness: {}",
            incoming_utxos.len()
        );

        // Bump key indices to ensure wallet tracks enough keys
        let key_indices = self.max_key_index_used(&incoming_utxos);
        self.bump_key_indices(key_indices);

        // Bump key indices immediately, to match key count with imported
        // randomness.
        self.store_all_key_indices().await?;

        // Only consider not-yet-claimed UTXOs
        let incoming_utxos = self.not_yet_claimed(incoming_utxos).await?;
        debug!(
            "Imported coins that are not on record yet: {}",
            incoming_utxos.len()
        );

        // Only import UTXOs that this wallet has keys for
        let num_utxos_unclaimed = incoming_utxos.len();
        let incoming_utxos = self.have_matching_keys(incoming_utxos);
        debug!(
            "Imported coins that this account has a key for: {}",
            incoming_utxos.len()
        );
        if incoming_utxos.len() != num_utxos_unclaimed {
            warn!(
                "Skipped coins of the imported randomness that this account has no key for: {}",
                num_utxos_unclaimed - incoming_utxos.len()
            );
        }

        // Only import not-yet-spent UTXOs
        let incoming_utxos = Self::filter_unspent_utxos(incoming_utxos, |absis| async move {
            rpc_client::node_rpc_client()
                .are_bloom_indices_set(absis)
                .await
        })
        .await?;
        let value = incoming_utxos
            .iter()
            .map(|x| x.utxo.get_native_currency_amount())
            .fold(NativeCurrencyAmount::zero(), |acc, x| acc + x);
        debug!(
            "Imported coins that are not spent yet: {}, worth {value} NPT",
            incoming_utxos.len()
        );

        // Only import UTXOs that were actually added to the AOCL
        let mut confirmed_valid = vec![];
        for incoming in incoming_utxos {
            let index_set = incoming.abs_i();

            let aocl_index = incoming.aocl_index;
            let msmps_recovery_data = match rpc_client::node_rpc_client()
                .restore_msmps(vec![index_set])
                .await
            {
                Ok(msmp) => msmp,
                Err(e) => {
                    warn!("Skipped a coin of the imported randomness, as it could not be checked: {e:#}");
                    debug!("AOCL leaf index of the skipped coin: {aocl_index}");
                    continue;
                }
            };
            ensure!(
                1 == msmps_recovery_data.membership_proofs.len(),
                "Expected only 1 MSMP to be returned by the server."
            );

            let membership_proof = match msmps_recovery_data.membership_proofs[0]
                .clone()
                .extract_ms_membership_proof(
                    incoming.aocl_index,
                    incoming.sender_randomness,
                    incoming.receiver_preimage,
                ) {
                Some(msmp) => msmp,
                None => bail!("Server returned bad mutator set membership proof recovery data"),
            };

            let item = Tip5::hash(&incoming.utxo);
            let msa: MutatorSetAccumulator = msmps_recovery_data.synced_mutator_set.into();
            let valid = msa.verify(item, &membership_proof);

            // If valid keep it
            if valid {
                confirmed_valid.push(incoming);
            } else {
                warn!("Skipped a coin of the imported randomness: it cannot be claimed");
                debug!(
                    "AOCL leaf index of the skipped coin: {}",
                    incoming.aocl_index
                );
            }
        }

        debug!(
            "Imported coins that can be claimed: {}",
            confirmed_valid.len()
        );

        let mut new_utxos = vec![];
        let mut total_recovered = NativeCurrencyAmount::zero();
        for recovery_data in confirmed_valid {
            let resp = rpc_client::node_rpc_client()
                .find_utxo_origin(recovery_data.addition_record())
                .await?;

            let Some((block_digest, block_header)) = resp else {
                warn!(
                    "Skipped a coin of the imported randomness: the node does not know its block"
                );
                continue;
            };

            total_recovered += recovery_data.utxo.get_native_currency_amount();
            let new_utxo = UtxoDbData {
                id: 0,
                hash: Tip5::hash(&recovery_data.utxo).to_hex(),
                recovery_data,
                spent_in_block: None,
                confirmed_in_block: UtxoBlockInfo {
                    block_height: block_header.height.into(),
                    block_digest,
                    timestamp: block_header.timestamp,
                },
                confirm_height: block_header.height.value().try_into()?,
                spent_height: None,
                confirmed_txid: None,
                spent_txid: None,
            };

            new_utxos.push(new_utxo);
        }

        let num_added = new_utxos.len();
        let mut tx = self.pool.begin().await?;
        self.append_utxos(&mut tx, new_utxos).await?;

        tx.commit().await?;
        info!("Added {num_added} of the {num_listed} coins in the imported randomness");

        Ok(total_recovered)
    }

    pub(crate) async fn update_new_tip(&self, block: &WalletBlock) -> Result<Option<u64>> {
        let height: u64 = block.kernel.header.height.into();

        let mut tx = self.pool.begin().await?;

        let _spend_guard = self.spend_lock.lock().await;

        let tip = self
            .get_tip()
            .await
            .context("could not read the last scanned block")?;
        if let Some((luca_height, luca_digest)) = self
            .find_rollback_luca(block, tip)
            .await
            .context("could not check for a fork")?
        {
            self.roll_back(&mut tx, luca_height, luca_digest, RollBack::Fork)
                .await
                .context("could not roll the account back")?;
            tx.commit().await.context("could not save the rollback")?;
            return Ok(Some(luca_height));
        }

        self.scan_block(&mut tx, block, tip).await?;

        tx.commit().await?;

        self.clean_old_expected_utxos().await?;

        if height.is_multiple_of(1_000) {
            info!("Scanned up to block {height}");
        } else {
            debug!("Scanned block {height}");
        }

        Ok(None)
    }

    /// Scans `block` whether or not it follows the stored tip, for a restore
    /// that skips blocks. The caller answers for the block being canonical.
    /// Fails if the stored tip is no longer `after`, the one the caller saw.
    pub(crate) async fn apply_block(
        &self,
        block: &WalletBlock,
        after: Option<(u64, Digest)>,
    ) -> Result<()> {
        let mut tx = self.pool.begin().await?;

        let _spend_guard = self.spend_lock.lock().await;

        self.scan_block(&mut tx, block, after).await?;

        tx.commit().await?;

        self.clean_old_expected_utxos().await
    }

    /// Records the coins this wallet receives and spends in `block`, and makes
    /// the block the stored tip. Fails if the stored tip is no longer `after`,
    /// the one the caller decided on.
    async fn scan_block(
        &self,
        tx: &mut SqliteConnection,
        block: &WalletBlock,
        after: Option<(u64, Digest)>,
    ) -> Result<()> {
        let height: u64 = block.kernel.header.height.into();

        let addition_records = block.all_addition_records();

        trace!("Looking for received coins in block {height}");
        let incommings = self.par_scan_for_incoming_utxo(block).await?;
        let mut recovery_datas = Vec::with_capacity(incommings.len());

        let incoming = incommings
            .into_iter()
            .map(|v| (v.addition_record(), v))
            .collect::<std::collections::HashMap<_, _>>();

        let num_aocl_leafs_prior_to_this_block = block.num_aocl_leafs_prior();
        for (aocl_leaf_index, addition_record) in
            (num_aocl_leafs_prior_to_this_block..).zip(addition_records.iter())
        {
            if let Some(incoming_utxo) = incoming.get(addition_record) {
                let r = incoming_utxo_recovery_data_from_incomming_utxo(
                    incoming_utxo.clone(),
                    aocl_leaf_index,
                );
                assert_eq!(
                    *addition_record,
                    r.addition_record(),
                    "Addition record of wallet's UTXO must match that from block"
                );

                if !r.utxo.all_type_script_states_are_valid() {
                    warn!("Skipped a received coin: its type script is unknown or invalid");
                    continue;
                }

                let timelock_info = if let Some(timelock) = incoming_utxo.utxo.release_date() {
                    if timelock > Timestamp::now() {
                        timelock.standard_format()
                    } else {
                        "released".to_owned()
                    }
                } else {
                    "none".to_owned()
                };
                debug!(
                    "Received a coin in block {height}, amount: {} NPT, time-lock: {timelock_info}",
                    incoming_utxo.utxo.get_native_currency_amount(),
                );

                recovery_datas.push(r);
            }
        }

        // A coin from an imported randomness file can be on record before the
        // scan reaches its block.
        if !recovery_datas.is_empty() {
            let held = self.index_sets_confirmed_at(&mut *tx, height).await?;
            recovery_datas.retain(|coin| !held.contains(&coin.abs_i()));
        }

        let mut db_datas = vec![];
        for recovery_data in recovery_datas {
            let digest = Tip5::hash(&recovery_data.utxo);
            let db_data = UtxoDbData {
                id: 0,
                hash: digest.to_hex(),
                recovery_data,
                spent_in_block: None,
                confirmed_in_block: UtxoBlockInfo {
                    block_height: height,
                    block_digest: block.hash,
                    timestamp: block.kernel.header.timestamp,
                },
                spent_height: None,
                confirm_height: height.try_into()?,
                confirmed_txid: None,
                spent_txid: None,
            };
            db_datas.push(db_data);
        }

        self.append_utxos(&mut *tx, db_datas).await?;

        trace!("Looking for spent coins in block {height}");
        let spents = self.scan_for_spent_utxos(&mut *tx, block).await?;
        trace!("Spent coins found: {}", spents.len());

        let block_info = UtxoBlockInfo {
            block_height: block.kernel.header.height.into(),
            block_digest: block.hash,
            timestamp: block.kernel.header.timestamp,
        };

        let spent_updates = spents
            .iter()
            .map(|v| (v.2, block_info.clone()))
            .collect_vec();

        let outputs = addition_records.into_iter().collect();
        self.update_spent_utxos(&mut *tx, spent_updates, &outputs)
            .await?;

        trace!("Looking for expected coins in block {height}");
        // update expected utxo with txid
        let expected = self
            .scan_for_expected_utxos(block)
            .await?
            .into_iter()
            .map(|(recovery, txid)| {
                let digest = Tip5::hash(&recovery.utxo);
                (digest, txid)
            })
            .collect_vec();

        self.update_utxos_with_expected_utxos(&mut *tx, expected, height.try_into()?)
            .await?;

        trace!("Looking for coins of watch-only addresses in block {height}");
        self.scan_watch_only(&mut *tx, block).await?;

        // Read last: from here to the commit no rollback can land. One that
        // landed earlier would leave the blocks below this one unscanned.
        ensure!(
            Self::tip_on(&mut *tx).await? == after,
            "the stored tip moved, block {height} is not applied"
        );

        self.set_tip(tx, (block.kernel.header.height.into(), block.hash))
            .await
    }

    /// Return all UTXOs we *expect* to receive in the block.
    ///
    /// Caller must verify that they are *actually* present by comparing the
    /// returned list with the list of addition records in the block before
    /// inserting UTXOs in the database and updating balances.
    async fn par_scan_for_incoming_utxo(
        &self,
        block: &WalletBlock,
    ) -> anyhow::Result<Vec<IncomingUtxo>> {
        let transaction = block.kernel.body.transaction_kernel();

        let all_addition_records: HashSet<_> = block.all_addition_records().into_iter().collect();

        let spending_keys = self.known_and_future_keys();

        let mut all_announced = vec![];
        for (key_type, keys) in &spending_keys {
            let incoming: Vec<_> = keys
                .par_iter()
                .map(|(key_idx, key)| {
                    let utxos: Vec<_> = key.scan_for_announced_utxos(transaction);
                    let actually_received = utxos
                        .iter()
                        .any(|utxo| all_addition_records.contains(&utxo.addition_record()));
                    if !utxos.is_empty() && actually_received {
                        // Only bump index if block actually contains this output.
                        self.bump_key_index(*key_type, *key_idx);
                    }

                    utxos
                })
                .flatten()
                .collect();

            all_announced.extend(incoming);
        }

        // The guesser reward may be locked to any of our known or future keys,
        // not only to the guesser-fee key (generation key 0).
        let guesser_key = find_guesser_key(&block.kernel.header, &spending_keys);
        let gusser_incoming_utxos = if let Some((key_type, key_idx, key)) = guesser_key {
            self.bump_key_index(key_type, key_idx);
            let guesser_key_preimage = key.privacy_preimage();
            let sender_randomness = block.hash;
            block
                .kernel
                .guesser_fee_utxos()
                .expect("Exported block must have guesser fee UTXOs")
                .into_iter()
                .map(|utxo| IncomingUtxo {
                    utxo,
                    sender_randomness,
                    receiver_preimage: guesser_key_preimage,
                    is_guesser_fee: true,
                })
                .collect_vec()
        } else {
            vec![]
        };

        let expected_utxos = self
            .scan_for_expected_utxos(block)
            .await?
            .into_iter()
            .map(|(utxo, _)| utxo)
            .collect_vec();

        // Ensure no double count in case UTXO is both expected and announced.
        // This is done by stroring all incoming UTXOs in a hash set, thus
        // removing duplicates.
        let receive: HashSet<_> = all_announced
            .into_iter()
            .chain(gusser_incoming_utxos)
            .chain(expected_utxos)
            .collect();

        // Bump derivation indices. Must be done *after* the iterators above
        // have been consumed.
        self.store_all_key_indices().await?;

        Ok(receive.into_iter().collect())
    }

    /// Bump the derivation index of `key_type` so that it is past `key_idx`.
    ///
    /// Does not persist. Caller must handle this.
    pub(crate) fn bump_key_index(&self, key_type: KeyType, key_idx: u64) {
        // The key index represents the *next* address to be derived.
        let new_index = key_idx + 1;
        let index = match key_type {
            KeyType::Generation => &self.generation_key_index,
            KeyType::Symmetric => &self.symmetric_key_index,
            KeyType::EcHybrid => &self.ec_hybrid_key_index,
            KeyType::ViewingAddress => &self.viewing_address_key_index,
            _ => todo!(),
        };
        index.fetch_max(new_index, Ordering::SeqCst);
    }

    /// Return a list of UTXOs spent by this wallet in the transaction
    ///
    /// Returns a list of tuples (utxo, absolute-index-set, index-into-database).
    async fn scan_for_spent_utxos(
        &self,
        tx: &mut SqliteConnection,
        block: &WalletBlock,
    ) -> Result<Vec<(Utxo, AbsoluteIndexSet, i64)>> {
        let confirmed_absolute_index_sets: HashSet<_> = block
            .kernel
            .body
            .transaction_kernel()
            .inputs
            .iter()
            .map(|rr| rr.absolute_indices)
            .collect();

        let monitored_utxos = self.get_unspent_utxos(tx).await?;

        let mut spent_own_utxos = vec![];

        for monitored_utxo in monitored_utxos {
            let utxo: UtxoRecoveryData = monitored_utxo.recovery_data;

            if confirmed_absolute_index_sets.contains(&utxo.abs_i()) {
                spent_own_utxos.push((utxo.utxo.clone(), utxo.abs_i(), monitored_utxo.id));
            }
        }

        Ok(spent_own_utxos)
    }

    // returns (IncomingUtxo, txid) pairs
    pub(crate) async fn scan_for_expected_utxos(
        &self,
        block: &WalletBlock,
    ) -> Result<Vec<(IncomingUtxo, String)>> {
        let outputs = block.all_addition_records();

        let expected_utxos = self.expected_utxos().await?;
        let eu_map: HashMap<_, _> = expected_utxos
            .into_iter()
            .map(|eu| (eu.expected_utxo.addition_record, eu))
            .collect();

        let incommings = outputs
            .iter()
            .filter_map(move |a| {
                eu_map
                    .get(a)
                    .map(|eu| (IncomingUtxo::from(&eu.expected_utxo), eu.txid.to_owned()))
            })
            .collect_vec();
        Ok(incommings)
    }
}

impl From<IncomingUtxoRecoveryData> for UtxoRecoveryData {
    fn from(value: IncomingUtxoRecoveryData) -> Self {
        Self {
            utxo: value.utxo,
            sender_randomness: value.sender_randomness,
            receiver_preimage: value.receiver_preimage,
            aocl_index: value.aocl_index,
        }
    }
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
pub(crate) struct UtxoRecoveryData {
    pub(crate) utxo: Utxo,
    pub(crate) sender_randomness: Digest,
    pub(crate) receiver_preimage: Digest,
    pub(crate) aocl_index: u64,
}

impl UtxoRecoveryData {
    pub(crate) fn abs_i(&self) -> AbsoluteIndexSet {
        let utxo_digest = Tip5::hash(&self.utxo);

        AbsoluteIndexSet::compute(
            utxo_digest,
            self.sender_randomness,
            self.receiver_preimage,
            self.aocl_index,
        )
    }

    pub(crate) fn addition_record(&self) -> AdditionRecord {
        commit(
            Tip5::hash(&self.utxo),
            self.sender_randomness,
            self.receiver_preimage.hash(),
        )
    }
}

/// Return the first of `keys` that the block's guesser reward is locked to.
fn find_guesser_key(
    header: &BlockHeader,
    keys: &HashMap<KeyType, HashMap<u64, Arc<SpendingKey>>>,
) -> Option<(KeyType, u64, Arc<SpendingKey>)> {
    keys.iter().find_map(|(key_type, keys)| {
        keys.iter()
            .find(|(_, key)| header.was_guessed_by(&key.guesser_receiver_data()))
            .map(|(key_idx, key)| (*key_type, *key_idx, key.clone()))
    })
}

fn incoming_utxo_recovery_data_from_incomming_utxo(
    utxo: IncomingUtxo,
    num_aocl_leafs: u64,
) -> UtxoRecoveryData {
    let aocl_index = num_aocl_leafs;

    UtxoRecoveryData {
        utxo: utxo.utxo,
        sender_randomness: utxo.sender_randomness,
        receiver_preimage: utxo.receiver_preimage,
        aocl_index,
    }
}

#[cfg(test)]
mod tests {
    use std::range::Range;

    use neptune_consensus::block::Block;
    use neptune_consensus::transaction::transaction_kernel::TransactionKernelProxy;
    use neptune_consensus::transaction::utxo::Coin;
    use neptune_consensus::transaction::utxo_triple::UtxoTriple;
    use neptune_rpc_api::model::wallet::block::RpcWalletBlock;
    use neptune_wallet::address::generation_address::GenerationReceivingAddress;
    use neptune_wallet::utxo_notification::UtxoNotificationPayload;
    use num_traits::Zero;
    use tracing_test::traced_test;

    use super::*;
    use crate::tests::test_devnet_wallet;
    use crate::tests::test_wallet_db;
    use crate::tests::wallet_block_from_test_data;
    use crate::wallet::sync::SyncState;

    impl WalletState {
        fn get_future_spending_keys(&self) -> Vec<(u64, std::sync::Arc<SpendingKey>)> {
            let mut keys = vec![];
            for key_type in KeyType::iter() {
                let start = 0;
                let end = self.ephemeral_key_index(key_type) + 1;
                let end = end + self.scan_config.num_keys;
                let range = Range { start, end };

                keys.extend(self.keys(range, key_type));
            }

            keys
        }

        // Available (spendable-now) balance. A test-only helper: the app persists
        // the total balance (via get_all_balance in balance.rs) for the accounts
        // list, so this lives here in the test module rather than as dead code.
        async fn get_balance(&self) -> Result<NativeCurrencyAmount> {
            let utxos = self.get_utxos().await?;

            let now = Timestamp::now();

            let mut balance = 0i128;
            for utxo in utxos {
                if utxo.spent_in_block.is_none() && utxo.recovery_data.utxo.can_spend_at(now) {
                    let value = utxo.recovery_data.utxo.get_native_currency_amount();
                    balance += value.to_nau();
                }
            }

            Ok(NativeCurrencyAmount::from_nau(balance))
        }
    }

    #[traced_test]
    #[tokio::test]
    async fn print_future_addresses() {
        let network = Network::Main;
        let config = WalletConfig {
            id: 0,
            key: WalletEntropy::devnet_wallet(),
            scan_config: ScanConfig {
                num_keys: 60,
                start_height: 0,
                ..Default::default()
            },
            network,
        };

        let db_path = test_wallet_db().await;

        let wallet_state = WalletState::new(config, &db_path).await.unwrap();

        println!("Known addresses:");
        for key in wallet_state.all_known_keys() {
            println!("{}", key.to_address().to_display_bech32m(network).unwrap());
            println!(
                "receiver ID: {}; privacy_preimage: {}",
                key.receiver_identifier(),
                key.privacy_preimage()
            );
        }

        println!("Future addresses:");
        for (i, key) in wallet_state.get_future_spending_keys() {
            println!("{i}: {}", key.to_address().to_bech32m(network).unwrap());
            println!(
                "receiver ID: {}; privacy_preimage: {:x}",
                key.receiver_identifier(),
                key.privacy_preimage()
            );
        }
    }

    #[traced_test]
    #[tokio::test]
    async fn credits_utxo_to_gen_address_idx_1_and_2() {
        let network = Network::Main;
        let config = WalletConfig {
            id: 0,
            key: WalletEntropy::devnet_wallet(),
            scan_config: ScanConfig {
                num_keys: 100,
                start_height: 0,
                ..Default::default()
            },
            network,
        };
        let db_path = test_wallet_db().await;
        let wallet_state = WalletState::new(config.clone(), &db_path).await.unwrap();

        assert_eq!(
            1,
            wallet_state.ephemeral_key_index(KeyType::Generation),
            "Key index must be 1 prior to handling of block"
        );

        let num_checked_addrs_before = wallet_state.get_future_spending_keys().len();
        let mut block_height = 38260;
        let block_38260 = wallet_block_from_test_data(block_height).unwrap();

        wallet_state.update_new_tip(&block_38260).await.unwrap();

        // Genesis block was never retrieved, so only income in block 38260
        // should be registered: 0.75 NPT.
        let three_quarters =
            NativeCurrencyAmount::coins(1).half() + NativeCurrencyAmount::coins(1).half().half();
        assert_eq!(three_quarters, wallet_state.get_balance().await.unwrap());
        assert_eq!(
            2,
            wallet_state.ephemeral_key_index(KeyType::Generation),
            "Key index must be 2 after handling block, as key with index 1 got a UTXO in it"
        );

        // Verify that bumping of keys was persisted.
        let wallet_state_persisted1 = WalletState::new(config.clone(), &db_path).await.unwrap();
        assert_eq!(
            2,
            wallet_state_persisted1.ephemeral_key_index(KeyType::Generation),
            "Persisted key index must match ephemeral key index"
        );

        // In block 38'289, the wallet sends 0.75 NPT, and receives 0.50 NPT.
        // Output is received on gen key with index 2.
        block_height += 1;
        while block_height < 38290 {
            let block = wallet_block_from_test_data(block_height).unwrap();
            wallet_state.update_new_tip(&block).await.unwrap();
            block_height += 1;
        }

        assert_eq!(
            NativeCurrencyAmount::coins(1).half(),
            wallet_state.get_balance().await.unwrap()
        );
        assert_eq!(
            3,
            wallet_state.ephemeral_key_index(KeyType::Generation),
            "Key index must be 3 after receiving UTXO to key with index 2"
        );

        // Verify that bumping of keys was persisted.
        let wallet_state_persisted2 = WalletState::new(config, &db_path).await.unwrap();
        assert_eq!(
            3,
            wallet_state_persisted2.ephemeral_key_index(KeyType::Generation),
            "Persisted key index must match ephemeral key index"
        );
        let num_checked_addrs_after = wallet_state.get_future_spending_keys().len();
        assert_eq!(
            num_checked_addrs_before + 2,
            num_checked_addrs_after,
            "Must check 2 more addresses since index was bumped by 2."
        );
    }

    #[traced_test]
    #[tokio::test]
    async fn credits_utxo_to_sym_address_idx_4() {
        let network = Network::Main;
        let config = WalletConfig {
            id: 0,
            key: WalletEntropy::devnet_wallet(),
            scan_config: ScanConfig {
                num_keys: 100,
                start_height: 0,
                ..Default::default()
            },
            network,
        };

        let db_path = test_wallet_db().await;
        let wallet_state = WalletState::new(config.clone(), &db_path).await.unwrap();
        assert_eq!(
            1,
            wallet_state.ephemeral_key_index(KeyType::Symmetric),
            "Key index must be 1 prior to handling of block"
        );

        let block = wallet_block_from_test_data(38404).unwrap();

        let num_checked_addrs_before = wallet_state.get_future_spending_keys().len();
        wallet_state.update_new_tip(&block).await.unwrap();
        assert_eq!(
            5,
            wallet_state.ephemeral_key_index(KeyType::Symmetric),
            "Symmetric key index must be 5 after handling block, as key with index 4 got a UTXO in it"
        );

        // Verify that bumping of keys was persisted.
        let wallet_state_persisted = WalletState::new(config, &db_path).await.unwrap();
        assert_eq!(
            5,
            wallet_state_persisted.ephemeral_key_index(KeyType::Symmetric),
            "Persisted key index must match key index"
        );
        assert_eq!(
            num_checked_addrs_before + 4,
            wallet_state_persisted.get_future_spending_keys().len(),
            "Must check 4 more addresses since index was bumped by 4, persisted wallet."
        );
        assert_eq!(
            num_checked_addrs_before + 4,
            wallet_state.get_future_spending_keys().len(),
            "Must check 4 more addresses since index was bumped by 4, non-persisted wallet."
        );
        assert_eq!(
            NativeCurrencyAmount::coins(1).half().half(),
            wallet_state.get_balance().await.unwrap(),
            "Expected balance, non-persisted wallet"
        );
        assert_eq!(
            NativeCurrencyAmount::coins(1).half().half(),
            wallet_state_persisted.get_balance().await.unwrap(),
            "Expected balance, persisted wallet"
        );
    }

    #[traced_test]
    #[tokio::test]
    async fn recover_from_malformed_sym_address() {
        // I accidently sent to the address `sym_key.to_display_bech32m` instead
        // of `sym_key.to_bech32m` as I should have done. Luckily the former's
        // seed is just the hash of the latter. So we can recover funds from
        // both addresses. Setting the flag in scan-config allows for that.
        let network = Network::Main;
        let config = WalletConfig {
            id: 0,
            key: WalletEntropy::devnet_wallet(),
            scan_config: ScanConfig {
                num_keys: 100,
                start_height: 0,
                recover_from_sym_digest_keys: true,
                ..Default::default()
            },
            network,
        };
        let db_path = test_wallet_db().await;
        let wallet_state = WalletState::new(config.clone(), &db_path).await.unwrap();

        let block = wallet_block_from_test_data(38333).unwrap();

        assert!(
            wallet_state.get_balance().await.unwrap().is_zero(),
            "Empty balance before applying block"
        );
        wallet_state.update_new_tip(&block).await.unwrap();
        assert!(
            !wallet_state.get_balance().await.unwrap().is_zero(),
            "Non-empty balance before applying block"
        );

        assert_eq!(
            5,
            wallet_state.ephemeral_key_index(KeyType::Symmetric),
            "Symmetric key index must be 5 after handling block, as key with index 4 got a UTXO in it"
        );
    }

    /// Rebuild `template` so its transaction announces `utxo` to `address` and
    /// its outputs contain that UTXO's addition record.
    pub(crate) fn block_announcing_utxo(
        template: &WalletBlock,
        address: &GenerationReceivingAddress,
        utxo: &Utxo,
        sender_randomness: Digest,
    ) -> WalletBlock {
        let payload = UtxoNotificationPayload::new(utxo.clone(), sender_randomness);
        let announcement = address.generate_announcement(&payload);
        let addition_record = UtxoTriple {
            utxo: utxo.clone(),
            sender_randomness,
            receiver_digest: address.receiver_postimage(),
        }
        .addition_record();

        let mut block = template.clone();
        let mut proxy =
            TransactionKernelProxy::from(block.kernel.body.transaction_kernel().clone());
        // No inputs: this block only pays us, it spends nothing of ours.
        proxy.inputs = vec![];
        proxy.outputs = vec![addition_record];
        proxy.announcements = vec![announcement];
        block.kernel.body.transaction_kernel = proxy.into_kernel();
        block
    }

    #[traced_test]
    #[tokio::test]
    async fn ignores_incoming_utxo_with_unknown_type_script() {
        let wallet_state = test_devnet_wallet().await;
        let template = wallet_block_from_test_data(38260).unwrap();
        // Index 0 is within the scanned key range, so the wallet will find it.
        let address = WalletEntropy::devnet_wallet()
            .nth_generation_spending_key(0)
            .to_address();
        let amount = NativeCurrencyAmount::coins(1);
        let sender_randomness = Digest::default();

        let good = Utxo::new(
            address.lock_script().hash(),
            vec![Coin::new_native_currency(amount)],
        );
        let block = block_announcing_utxo(&template, &address, &good, sender_randomness);
        wallet_state.update_new_tip(&block).await.unwrap();
        assert_eq!(
            1,
            wallet_state.get_utxos().await.unwrap().len(),
            "control UTXO must be recorded"
        );
        assert_eq!(amount, wallet_state.get_balance().await.unwrap());

        // Now the same UTXO plus a coin whose type script we cannot evaluate,
        let wallet_state = test_devnet_wallet().await;
        let bad = Utxo::new(
            address.lock_script().hash(),
            vec![
                Coin::new_native_currency(amount),
                Coin {
                    // Neither NativeCurrency nor TimeLock => unknown type script.
                    type_script_hash: Digest::default(),
                    state: vec![],
                },
            ],
        );
        assert!(
            !bad.all_type_script_states_are_valid(),
            "test UTXO must actually have an unresolvable type script"
        );

        let block = block_announcing_utxo(&template, &address, &bad, sender_randomness);
        wallet_state.update_new_tip(&block).await.unwrap();
        assert!(
            wallet_state.get_utxos().await.unwrap().is_empty(),
            "UTXO with an unresolvable type script must not be recorded"
        );
    }

    /// A test block that pays guesser fees but announces nothing to anyone, so
    /// that the only UTXOs a wallet can find in it are the guesser-fee UTXOs.
    pub(crate) fn template_with_guesser_fee() -> WalletBlock {
        let mut block = (38260..=38290)
            .filter_map(wallet_block_from_test_data)
            .find(|b| !b.kernel.guesser_fee_utxos().unwrap().is_empty())
            .expect("no test block with guesser fee");
        let mut proxy =
            TransactionKernelProxy::from(block.kernel.body.transaction_kernel().clone());
        proxy.announcements = vec![];
        block.kernel.body.transaction_kernel = proxy.into_kernel();
        block
    }

    /// Return a copy of `template` whose guesser reward is locked to `key`.
    pub(crate) fn block_guessed_by(template: &WalletBlock, key: &SpendingKey) -> WalletBlock {
        let mut block = template.clone();
        block.kernel.header.guesser_receiver_data = key.guesser_receiver_data();
        block
    }

    async fn assert_credits_guesser_reward(key_type: KeyType, idx: u64) {
        let wallet_state = test_devnet_wallet().await;
        let key = WalletEntropy::devnet_wallet().nth_spending_key(key_type, idx);
        let block = block_guessed_by(&template_with_guesser_fee(), &key);
        wallet_state.update_new_tip(&block).await.unwrap();

        let expected = block.kernel.guesser_fee_utxos().unwrap();
        let utxos = wallet_state.get_utxos().await.unwrap();
        assert_eq!(expected.len(), utxos.len());
        assert!(utxos
            .iter()
            .all(|u| u.recovery_data.receiver_preimage == key.privacy_preimage()));
        assert!(wallet_state.ephemeral_key_index(key_type) > idx);
        for u in &utxos {
            assert!(wallet_state
                .find_spending_key_for_utxo(&u.recovery_data.utxo)
                .is_some());
        }
    }

    #[traced_test]
    #[tokio::test]
    async fn credits_guesser_reward_to_gen_key_3() {
        assert_credits_guesser_reward(KeyType::Generation, 3).await;
    }

    #[traced_test]
    #[tokio::test]
    async fn credits_guesser_reward_to_ec_hybrid_key_0() {
        assert_credits_guesser_reward(KeyType::EcHybrid, 0).await;
    }

    #[traced_test]
    #[tokio::test]
    async fn credits_guesser_reward_to_viewing_key_0() {
        assert_credits_guesser_reward(KeyType::ViewingAddress, 0).await;
    }

    #[traced_test]
    #[tokio::test]
    async fn credits_guesser_reward_to_symmetric_key_1() {
        assert_credits_guesser_reward(KeyType::Symmetric, 1).await;
    }

    #[traced_test]
    #[tokio::test]
    async fn ignores_guesser_reward_beyond_look_ahead() {
        let wallet_state = test_devnet_wallet().await;
        let index_before = wallet_state.ephemeral_key_index(KeyType::Generation);
        let idx = index_before + wallet_state.num_future_keys() + 5;
        let key = WalletEntropy::devnet_wallet().nth_spending_key(KeyType::Generation, idx);
        let block = block_guessed_by(&template_with_guesser_fee(), &key);
        wallet_state.update_new_tip(&block).await.unwrap();

        assert!(wallet_state.get_utxos().await.unwrap().is_empty());
        assert_eq!(
            index_before,
            wallet_state.ephemeral_key_index(KeyType::Generation)
        );
    }

    /// Generation key 0 is also the guesser-fee key, which the wallet checked
    /// before #109. Its reward must still be credited, and exactly once.
    #[traced_test]
    #[tokio::test]
    async fn credits_guesser_reward_to_gen_key_0_once() {
        let wallet_state = test_devnet_wallet().await;
        let key = WalletEntropy::devnet_wallet().nth_spending_key(KeyType::Generation, 0);
        let block = block_guessed_by(&template_with_guesser_fee(), &key);
        wallet_state.update_new_tip(&block).await.unwrap();

        let expected = block.kernel.guesser_fee_utxos().unwrap();
        assert_eq!(
            expected.len(),
            wallet_state.get_utxos().await.unwrap().len()
        );
    }

    #[traced_test]
    #[tokio::test]
    async fn genesis_credits_devnet_wallet() {
        let network = Network::Main;
        let wallet_state = test_devnet_wallet().await;

        let genesis: RpcWalletBlock = (&Block::genesis(network)).into();
        let genesis: WalletBlock = genesis.into();
        let premine_keys = wallet_state.all_known_keys();
        println!("Num premine keys: {}", premine_keys.len());

        let expected_utxos = SyncState::check_premine_for_tests(network, &premine_keys);
        wallet_state
            .add_expected_utxo(expected_utxos)
            .await
            .unwrap();
        wallet_state.update_new_tip(&genesis).await.unwrap();

        assert_eq!(
            NativeCurrencyAmount::coins(20),
            wallet_state.get_balance().await.unwrap()
        );
    }
}
