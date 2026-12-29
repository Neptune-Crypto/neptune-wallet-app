use std::sync::atomic::AtomicBool;
use std::sync::atomic::AtomicI8;
use std::sync::atomic::AtomicU32;
use std::sync::atomic::AtomicU64;
use std::sync::atomic::Ordering;
use std::sync::Arc;
use std::time::Duration;

use anyhow::Context;
use anyhow::Result;
use neptune_consensus::block::Block;
use neptune_mempool::transaction_kernel_id::Txid;
use neptune_primitives::network::Network;
use neptune_primitives::timestamp::Timestamp;
use neptune_wallet::address::SpendingKey;
use neptune_wallet::expected_utxo::ExpectedUtxo;
use neptune_wallet::expected_utxo::UtxoNotifier;
use serde::Serialize;
use tokio::select;
use tokio::sync::Mutex;
use tokio::sync::Notify;
use tokio::task::JoinHandle;
use tokio_util::sync::CancellationToken;
use tracing::*;

use super::fake_archival_state::FakeArchivalState;
use super::fake_archival_state::SnapshotReader;
use super::fast_restore::restore_obstacle;
use super::fast_restore::Ending;
use super::fast_restore::Fallback;
use super::fast_restore::FastRestore;
use super::fast_restore::NodeSource;
use super::fast_restore::RescanError;
use super::fast_restore::RestoreProgress;
use super::fast_restore::RestoreSource;
use super::fast_restore::RestoreStage;
use super::fast_restore::Seeded;
use super::fast_restore::SpentCheck;
use super::fast_restore::SpentVerdict;
use super::fast_restore::Step;
use super::WalletState;
use crate::config::Config;
use crate::logger::with_causes;
use crate::logger::LastFailure;
use crate::rpc_client::node_rpc_client;
use crate::wallet::block_cache::BlockCacheImpl;
use crate::wallet::wallet_state_table::ExpectedUtxoData;

const SYNC_STOPPED: i8 = 0;
const SYNC_SYNCING: i8 = 1;
const SYNC_PAUSED: i8 = 2;

pub(crate) const SYNC_BLOCK_BATCH_SIZE: u64 = 100;

/// A fast restore that fails this many times in a row, with no block scanned
/// in between, gives way to the normal scan if the node still answers.
const RESTORE_RETRIES: u32 = 5;

/// How long a rescan waits for the scan step in hand.
const RESCAN_WAIT: Duration = Duration::from_secs(30);

/// How long a look in the node's mempool may take.
pub(super) const MEMPOOL_WAIT: Duration = Duration::from_secs(20);

/// Held while the scan is stopped or replaced, so that two switches at once
/// leave one scan. Two of one account would write to the same database.
static SCAN_SWAP: Mutex<()> = Mutex::const_new(());

pub(crate) struct SyncState {
    height: AtomicU64,
    updated_to_tip: AtomicI8,
    syncing: AtomicI8,
    fake_archival_state: FakeArchivalState,
    pub(crate) wallet: super::WalletState,
    /// Cancelled to stop the scan, for good.
    stop: CancellationToken,
    /// Used to notify the sync task to wake up and check for new blocks.
    waker: Notify,
    handler: Mutex<Option<JoinHandle<()>>>,
    /// Held for each step of the scan and for the whole of a rescan, so that
    /// neither meets the other half done.
    scan_lock: Mutex<()>,
    /// The fast restore under way. Dropped on an error, and seeded again from
    /// the stored tip.
    restore: Mutex<Option<FastRestore>>,
    restore_failures: AtomicU32,
    /// Set when another node is chosen. What a restore under way learnt came
    /// from the node before.
    node_changed: AtomicBool,
    restore_progress: std::sync::Mutex<Option<RestoreProgress>>,
    restore_notice: std::sync::Mutex<Option<RestoreNotice>>,
    spent_check: Mutex<SpentCheck>,
    scan_failure: LastFailure,
    mempool_failure: LastFailure,
}

#[derive(Debug, Serialize)]
pub(crate) struct SyncStatus {
    pub(crate) height: u64,
    pub(crate) syncing: bool,
    pub(crate) updated_to_tip: bool,
    /// Set while a fast restore runs.
    pub(crate) restore: Option<RestoreProgress>,
    /// The last thing a fast restore had to tell, for a window that missed
    /// the event.
    pub(crate) restore_notice: Option<RestoreNotice>,
}

/// What the user is told about a fast restore that did not go as chosen.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub(crate) enum RestoreNotice {
    /// The node keeps no coin index. Every block is scanned.
    NoIndex,
    /// An address has payments in more blocks than the index lists. Every
    /// block is scanned from where the restore stopped.
    Capped,
    /// The index did not report a spend. Blocks are scanned again from here.
    MissedSpend { height: u64 },
    /// The node's index is still being filled. Every block is scanned.
    IndexBehind,
    /// The restore kept failing while the node answered. Every block is
    /// scanned from where it stopped.
    Failing,
}

impl From<Fallback> for RestoreNotice {
    fn from(value: Fallback) -> Self {
        match value {
            Fallback::NoIndex => Self::NoIndex,
            Fallback::Capped => Self::Capped,
            Fallback::Behind => Self::IndexBehind,
        }
    }
}

static LAST_SYNC_EVENT_TIME: AtomicU64 = AtomicU64::new(0);

impl SyncState {
    pub(crate) async fn new(config: &Config) -> Result<Self> {
        let wallet = WalletState::new_from_config(config).await?;
        let data_dir = config.get_data_dir().await?;
        let snapshot_reader = match SnapshotReader::new(&data_dir).await {
            Ok(v) => Some(v),
            Err(e) => {
                warn!("Could not read the snapshot files: {e:#}");
                None
            }
        };

        let block_cache = if config.get_disk_cache().await? {
            BlockCacheImpl::new_persist(&data_dir, config.get_network().await?, 200).await?
        } else {
            BlockCacheImpl::new_memory(200)
        };
        let stop = CancellationToken::new();

        Ok(Self {
            height: AtomicU64::new(0),
            updated_to_tip: AtomicI8::new(0),
            syncing: AtomicI8::new(0),
            fake_archival_state: FakeArchivalState::new(
                block_cache,
                wallet.network,
                snapshot_reader,
                stop.clone(),
            ),
            wallet,
            stop,
            waker: Notify::new(),
            handler: Mutex::new(None),
            scan_lock: Mutex::new(()),
            restore: Mutex::new(None),
            restore_failures: AtomicU32::new(0),
            node_changed: AtomicBool::new(false),
            restore_progress: std::sync::Mutex::new(None),
            restore_notice: std::sync::Mutex::new(None),
            spent_check: Mutex::new(SpentCheck::default()),
            scan_failure: LastFailure::default(),
            mempool_failure: LastFailure::default(),
        })
    }

    pub(crate) async fn status(&self) -> SyncStatus {
        SyncStatus {
            height: self.height.load(Ordering::SeqCst),
            syncing: self.syncing.load(Ordering::SeqCst) != 0,
            updated_to_tip: self.updated_to_tip.load(Ordering::SeqCst) != 0,
            restore: *self.restore_progress.lock().unwrap(),
            restore_notice: *self.restore_notice.lock().unwrap(),
        }
    }

    /// Looks in the node's mempool for payments to and from the account, if it
    /// is at the tip.
    pub(crate) async fn look_for_payments(&self) -> Result<()> {
        if self.updated_to_tip.load(Ordering::Relaxed) != 0 {
            let look = self
                .wallet
                .look_in_mempool(node_rpc_client(), Timestamp::now());
            let failure = match tokio::time::timeout(MEMPOOL_WAIT, look).await {
                Ok(Ok(changed)) => {
                    if self.mempool_failure.is_over() {
                        info!("The node shows its mempool again");
                    }
                    if changed {
                        self.store_balance().await?;
                    }
                    return Ok(());
                }
                Ok(Err(e)) => format!("Could not look in the node's mempool: {e:#}"),
                Err(_) => "The node took too long to show its mempool".to_string(),
            };
            if self.mempool_failure.is_new(&failure) {
                warn!("{failure}");
            } else {
                debug!("{failure}");
            }
        }

        Ok(())
    }

    /// Scans again from the block at `from`, with the wallet rolled back to
    /// the block before it: through the node's coin index if `fast`, else
    /// block by block.
    pub(crate) async fn reset_to_height(&self, from: u64, fast: bool) -> Result<(), RescanError> {
        // Said now, not after the wait below.
        if self.wallet.is_sending() {
            return Err(RescanError::Sending);
        }
        // A step that waits for the node has no end of its own, and a rescan
        // left waiting would roll back long after it was asked for.
        let Ok(scan_guard) = tokio::time::timeout(RESCAN_WAIT, self.scan_lock.lock()).await else {
            return Err(RescanError::Busy);
        };
        let result = match self.rescan(from, fast).await {
            Err(_) if self.stop.is_cancelled() => Err(RescanError::Stopped),
            result => result,
        };
        drop(scan_guard);
        self.waker.notify_one();

        result
    }

    async fn rescan(&self, from: u64, fast: bool) -> Result<(), RescanError> {
        // The account may have a new scan by now, which does not share the
        // lock held here.
        if self.stop.is_cancelled() {
            return Err(RescanError::Stopped);
        }
        // The first block is the same on every chain and stays.
        let height = from.saturating_sub(1);
        // Asked before anything is rolled back: the restore would find out
        // only after it, and end as a full scan nobody chose.
        if fast {
            let source = NodeSource {
                blocks: &self.fake_archival_state,
            };
            if let Some(fallback) = restore_obstacle(&source, height + 1).await? {
                return Err(RescanError::NoFast(fallback));
            }
        }
        let block = self
            .fake_archival_state
            .get_block_by_height(height)
            .await
            .context("could not get the block")?
            .context("the node has no such block")?;
        self.wallet.rescan_from(height, block.hash, fast).await?;
        let kind = if fast { "Fast" } else { "Full" };
        info!("{kind} rescan started from block {from}");

        self.height.store(height + 1, Ordering::Relaxed);
        *self.restore.lock().await = None;
        self.restore_failures.store(0, Ordering::Relaxed);
        *self.spent_check.lock().await = SpentCheck::default();
        self.report_restore(None);
        self.withdraw_notice();
        // The window shows the scan as under way from here, not as synced.
        self.update(height);
        // The rescan has begun by now. A block left in the cache gets the
        // same checks as a fetched one when the scan comes to it.
        if let Err(e) = self.fake_archival_state.clear_if_orphaned(height).await {
            warn!("Could not check the block cache, using it as it is: {e:#}");
        }

        Ok(())
    }

    /// Stops the scan under way, if any, and starts that of the active account.
    pub(crate) async fn restart_scan(config: &Config) -> Result<()> {
        let _swap = SCAN_SWAP.lock().await;
        if let Some(old) = crate::service::try_get_state::<Arc<Self>>() {
            old.cancel_sync().await;
        }

        let new = Arc::new(Self::new(config).await?);
        let cache = if config.get_disk_cache().await? {
            "on"
        } else {
            "off"
        };
        info!(
            "Opened account {} on network {}, block cache {cache}",
            config.account_in_log(new.wallet.id).await,
            new.wallet.network
        );
        crate::service::manage_or_replace(new.clone());
        new.sync().await;

        Ok(())
    }

    pub(crate) async fn stop_scan() {
        let _swap = SCAN_SWAP.lock().await;
        if let Some(current) = crate::service::try_get_state::<Arc<Self>>() {
            current.cancel_sync().await;
        }
    }

    async fn sync(self: Arc<Self>) {
        let scan = self.clone();
        let task = tokio::spawn(async move {
            while let Err(e) = scan.sync_inner().await {
                scan.log_failure(&e);
                let pause = tokio::time::sleep(Duration::from_secs(5));
                if scan.stop.run_until_cancelled(pause).await.is_none() {
                    break;
                }
            }
        });

        self.handler.lock().await.replace(task);
    }

    /// Stops the scan, and returns once neither it nor a rescan touches the
    /// wallet any more.
    async fn cancel_sync(&self) {
        self.stop.cancel();

        if let Some(mut handler) = self.handler.lock().await.take() {
            // Not every wait ends on the stop: a fork check waits for the node.
            if tokio::time::timeout(Duration::from_secs(5), &mut handler)
                .await
                .is_err()
            {
                warn!("The scan did not stop within 5 seconds, ending it");
                handler.abort();
                // The task runs on until it next waits.
                let _ = handler.await;
            }
        }
        drop(self.scan_lock.lock().await);

        // A scan stopped short of the tip would leave the accounts list with
        // an old balance, or none, for this account.
        if let Err(e) = self.store_balance().await {
            warn!("Could not store the account balance when the scan stopped: {e:#}");
        }
    }

    /// Stores the account's total, the figure the accounts list shows.
    async fn store_balance(&self) -> Result<()> {
        let (_available, _pending, total) = self.wallet.get_all_balance().await?;
        let config = crate::service::get_state::<Arc<Config>>();
        config
            .update_wallet_balance(self.wallet.id, total.display_lossless())
            .await
    }

    async fn sync_inner(&self) -> Result<()> {
        let premine_utxos = self.check_premine().await?;
        if !premine_utxos.is_empty() {
            self.wallet
                .add_expected_utxo(premine_utxos)
                .await
                .context("add the premine UTXOs")?;
        }

        self.wallet.begin_chosen_restore().await?;

        let start = self.wallet.start_height().await?;
        debug!("The scan starts at block {start}");

        self.update(if start > 1 { start - 1 } else { start });
        self.height.store(start, Ordering::Relaxed);

        // A fast restore reads few blocks, far apart.
        if !self.wallet.restore_pending().await? {
            self.prepare_from(start).await;
        }

        self.syncing.store(1, Ordering::Relaxed);

        loop {
            let step = {
                let _scan_guard = self.scan_lock.lock().await;
                if self.stop.is_cancelled() {
                    info!("Stopped the scan");
                    self.syncing.store(SYNC_STOPPED, Ordering::Relaxed);
                    return Ok(());
                }
                self.sync_height().await
            };
            if step.is_ok() && self.scan_failure.is_over() {
                info!("The scan goes on");
            }
            let pause = match step {
                Ok(None) => continue,
                Ok(Some(pause)) => {
                    self.syncing.store(SYNC_PAUSED, Ordering::Relaxed);
                    pause
                }
                // The stop cuts a request to the node short.
                Err(_) if self.stop.is_cancelled() => continue,
                Err(e) => {
                    self.log_failure(&e);
                    Duration::from_secs(5)
                }
            };
            select! {
                _ = tokio::time::sleep(pause) => {}
                _ = self.waker.notified() => {}
                _ = self.stop.cancelled() => {}
            }
            self.syncing.store(SYNC_SYNCING, Ordering::Relaxed);
        }
    }

    fn log_failure(&self, failure: &anyhow::Error) {
        let failure = format!(
            "The scan is held up, trying again every 5 seconds: {}",
            with_causes(failure)
        );
        if self.scan_failure.is_new(&failure) {
            error!("{failure}");
        } else {
            debug!("{failure}");
        }
    }

    /// Downloads the batch of blocks around `start` ahead of their scan.
    async fn prepare_from(&self, start: u64) {
        if let Err(e) = self
            .fake_archival_state
            .prepare(
                start - (start % SYNC_BLOCK_BATCH_SIZE),
                SYNC_BLOCK_BATCH_SIZE,
            )
            .await
        {
            if !self.stop.is_cancelled() {
                warn!("Could not download blocks ahead of the scan: {e:#}");
            }
        };
    }

    /// One step of a fast restore: seeds it, or scans its next block.
    async fn restore_step(&self) -> Result<Option<Duration>> {
        let source = NodeSource {
            blocks: &self.fake_archival_state,
        };
        let mut restore = self.restore.lock().await;
        if self.node_changed.swap(false, Ordering::Relaxed) {
            *restore = None;
        }

        let step = match restore.as_mut() {
            Some(running) => running.step(&self.wallet, &source).await,
            None => match FastRestore::seed(&self.wallet, &source).await {
                Ok(Seeded::Ready(seeded)) => {
                    info!(
                        "Fast restore started, blocks to scan: {}",
                        seeded.progress().total
                    );
                    self.report_restore(Some(seeded.progress()));
                    *restore = Some(seeded);
                    return Ok(None);
                }
                Ok(Seeded::Ended(ending)) => Ok(Step::Ended(ending)),
                Err(e) => Err(e),
            },
        };

        match step {
            Ok(Step::Scanned(height)) => {
                self.restore_failures.store(0, Ordering::Relaxed);
                self.report_restore(restore.as_ref().map(FastRestore::progress));
                self.height.store(height + 1, Ordering::Relaxed);
                self.update(height);
            }
            Ok(Step::Ended(ending)) => {
                *restore = None;
                self.restore_failures.store(0, Ordering::Relaxed);
                self.report_restore(None);
                let start = self.wallet.start_height().await?;
                self.height.store(start, Ordering::Relaxed);
                match ending {
                    Ending::HandedOver => {
                        info!("Fast restore done, scanning on from block {start}")
                    }
                    Ending::Fallback(fallback) => {
                        warn!("Fast restore is not possible, scanning every block from {start}: {fallback}");
                        self.notify_restore(fallback.into());
                        self.prepare_from(start).await;
                    }
                }
            }
            Err(e) => {
                *restore = None;
                // A node that cannot be reached at all is waited for, and the
                // wait does not count.
                if source.tip_height().await.is_err() {
                    return Err(e).context("could not go on with the fast restore");
                }
                let failures = self.restore_failures.fetch_add(1, Ordering::Relaxed) + 1;
                if failures < RESTORE_RETRIES {
                    return Err(e).context("could not go on with the fast restore");
                }

                self.restore_failures.store(0, Ordering::Relaxed);
                self.wallet.end_restore().await?;
                self.report_restore(None);
                let start = self.wallet.start_height().await?;
                self.height.store(start, Ordering::Relaxed);
                warn!("Fast restore failed {failures} times, scanning every block from {start}: {e:#}");
                self.notify_restore(RestoreNotice::Failing);
                self.prepare_from(start).await;
            }
        }

        Ok(None)
    }

    /// Runs the spent check that a fast restore leaves owed. Returns whether
    /// the wallet was rolled back to scan again.
    async fn check_spends(&self) -> Result<bool> {
        let marker = self.wallet.restore_marker().await?;
        if marker.is_none_or(|marker| marker.stage != RestoreStage::Verify) {
            return Ok(false);
        }

        let source = NodeSource {
            blocks: &self.fake_archival_state,
        };
        let verdict = self
            .spent_check
            .lock()
            .await
            .at_tip(&self.wallet, &source)
            .await?;
        match verdict {
            SpentVerdict::Waiting => Ok(false),
            SpentVerdict::Clean => {
                self.wallet.finish_spent_check().await?;
                Ok(false)
            }
            SpentVerdict::RollBack { height, digest } => {
                if !self.wallet.roll_back_to_rescan(height, digest).await? {
                    return Ok(false);
                }
                warn!("A spend was missing from the node's coin index, scanning again from block {height}");
                self.height.store(height + 1, Ordering::Relaxed);
                self.notify_restore(RestoreNotice::MissedSpend { height });
                self.update(height);
                Ok(true)
            }
        }
    }

    fn report_restore(&self, progress: Option<RestoreProgress>) {
        *self.restore_progress.lock().unwrap() = progress;
        let _ = crate::service::app::emit_event_to("main", "restore_progress", progress);
    }

    fn notify_restore(&self, notice: RestoreNotice) {
        *self.restore_notice.lock().unwrap() = Some(notice);
        let _ = crate::service::app::emit_event_to("main", "restore_notice", notice);
    }

    /// Withdraws the last notice, so that the same one can be shown again.
    fn withdraw_notice(&self) {
        *self.restore_notice.lock().unwrap() = None;
        let _ = crate::service::app::emit_event_to("main", "restore_notice", None::<RestoreNotice>);
    }

    /// To call when another node is chosen: a restore under way starts over
    /// on it, and blocks requested ahead from the node before are dropped.
    pub(crate) fn node_changed(&self) {
        self.node_changed.store(true, Ordering::Relaxed);
        self.fake_archival_state.drop_ahead();
    }

    async fn sync_height(&self) -> Result<Option<Duration>> {
        if self.wallet.restore_pending().await? {
            return self.restore_step().await;
        }

        let current_height = self.height.load(Ordering::Relaxed);

        // Attempt to always have all blocks downloaded, before they need to be
        // processed.
        if current_height.is_multiple_of(SYNC_BLOCK_BATCH_SIZE) {
            trace!("Preparing the blocks from {current_height}");
            self.fake_archival_state
                .prepare(current_height, SYNC_BLOCK_BATCH_SIZE)
                .await
                .context("could not download the blocks")?;
        }

        trace!("Getting block {current_height}");

        let current_block = match self
            .fake_archival_state
            .get_block_by_height(current_height)
            .await
            .context("could not get the block")?
        {
            Some(block) => {
                self.syncing_new_tip(block.kernel.header.height.into());
                block
            }
            None => {
                debug!("The node has no block {current_height} yet");
                {
                    if let Err(e) = self.wallet.forget_stranded_payments().await {
                        warn!("Could not forget payments whose coins a rescan did not find: {e:#}");
                    }
                    // Update the account's cached balance after sync. We store the
                    // TOTAL balance (available + time-locked + expected incoming from
                    // pending transactions) for display in the accounts list;
                    // spendability uses live UTXO queries, not this cached column, so
                    // persisting the total here is safe (no schema change).
                    self.store_balance().await?;
                }
                match self.check_spends().await {
                    Ok(true) => return Ok(None),
                    Ok(false) => {}
                    // The check stays owed and runs again at the next look
                    // for a block.
                    Err(e) => warn!("Could not check for spends that the coin index missed: {e:#}"),
                }
                if self.updated_to_tip.load(Ordering::Relaxed) == 0 {
                    info!("Up to date at block {}", current_height.saturating_sub(1));
                }
                self.updated_to_tip(current_height);
                return Ok(Some(Duration::from_secs(60)));
            }
        };

        if let Some(fork) = self
            .wallet
            .update_new_tip(&current_block)
            .await
            .context("could not add the block to the account")?
        {
            info!("The chain was reorganised, going back to block {fork}");

            self.update(fork);
            self.fake_archival_state
                .reset_to_height(fork)
                .await
                .context("could not remove the blocks after the fork from the cache")?;
            self.height.store(fork + 1, Ordering::Relaxed);
            return Ok(None);
        }

        let now = Timestamp::now().to_millis();
        if now - LAST_SYNC_EVENT_TIME.load(Ordering::Relaxed) > 100 {
            self.update(current_height);
            LAST_SYNC_EVENT_TIME.store(now, Ordering::Relaxed);
        }
        self.height.store(current_height + 1, Ordering::Relaxed);

        Ok(None)
    }

    fn update(&self, height: u64) {
        self.updated_to_tip.store(0, Ordering::Relaxed);
        let _ = crate::service::app::emit_event_to("main", "sync_height", height);
    }

    fn updated_to_tip(&self, height: u64) {
        self.updated_to_tip.store(1, Ordering::Relaxed);
        let _ = crate::service::app::emit_event_to("main", "sync_finish", height);
    }

    fn syncing_new_tip(&self, height: u64) {
        let _ = crate::service::app::emit_event_to("main", "syncing_new_block", height);
    }

    #[cfg(test)]
    pub(crate) fn check_premine_for_tests(
        network: Network,
        premine_keys: &[SpendingKey],
    ) -> Vec<ExpectedUtxoData> {
        Self::check_premine_inner(network, premine_keys)
    }

    /// Return premine UTXOs, if genesis block hasn't already been checked.
    async fn check_premine(&self) -> Result<Vec<ExpectedUtxoData>> {
        // Do some heuristics to attempt to only do this check once per wallet.
        let start = self.wallet.start_height().await?;
        let utxos = if 0 == start && self.wallet.expected_utxos().await?.is_empty() {
            let premine_keys = self.wallet.all_known_keys();
            Self::check_premine_inner(self.wallet.network, &premine_keys)
        } else {
            vec![]
        };

        Ok(utxos)
    }

    fn check_premine_inner(
        network: Network,
        premine_keys: &[SpendingKey],
    ) -> Vec<ExpectedUtxoData> {
        let mut our_premine_utxos = vec![];
        debug!("Looking for premine coins of this account");
        let mut id = 0;
        let network_launch = network.launch_date();
        for premine_key in premine_keys {
            let own_receiving_address = premine_key.to_address();
            for utxo in Block::premine_utxos() {
                if utxo.lock_script_hash() == own_receiving_address.lock_script_hash() {
                    let txid = Block::genesis(network)
                        .body()
                        .transaction_kernel()
                        .txid()
                        .to_string();
                    let expected_utxo = ExpectedUtxo::new(
                        utxo,
                        Block::premine_sender_randomness(network),
                        premine_key.privacy_preimage(),
                        UtxoNotifier::Premine,
                    );
                    let expected = ExpectedUtxoData {
                        id,
                        txid,
                        expected_utxo,
                        timestamp: network_launch,
                    };
                    our_premine_utxos.push(expected);
                }

                id += 1;
            }
        }

        our_premine_utxos
    }
}

#[cfg(test)]
mod tests {
    use std::net::TcpListener;
    use std::sync::atomic::AtomicUsize;
    use std::time::Instant;

    use anyhow::anyhow;
    use axum::http::StatusCode;
    use axum::Json;
    use neptune_consensus::type_scripts::native_currency_amount::NativeCurrencyAmount;
    use neptune_wallet::secret_key_material::SecretKeyMaterial;
    use neptune_wallet::wallet_entropy::WalletEntropy;
    use serde_json::json;
    use serde_json::Value;
    use tokio::sync::MutexGuard;
    use tracing_test::traced_test;

    use super::*;
    use crate::command::commands::set_wallet_id;
    use crate::config::wallet::ScanConfig;
    use crate::rpc_client;
    use crate::tests::rpc_block_from_test_data;
    use crate::tests::unit_test_dir;

    /// An app with one account, and a node that takes every request and never
    /// answers. Both are global, so the tests that use them take turns.
    struct SilentNode {
        url: String,
        config: Arc<Config>,
        requests: Arc<AtomicUsize>,
        _turn: MutexGuard<'static, ()>,
    }

    impl SilentNode {
        async fn new(fast_restore: bool) -> Self {
            static TURN: Mutex<()> = Mutex::const_new(());
            let turn = TURN.lock().await;

            let config = Arc::new(Config::new(&unit_test_dir()).await.unwrap());
            let mnemonic = SecretKeyMaterial::from(WalletEntropy::devnet_wallet()).to_phrase();
            let scan_config = ScanConfig {
                start_height: 1,
                fast_restore,
                ..Default::default()
            };
            let id = config
                .add_wallet("test", mnemonic, scan_config)
                .await
                .unwrap();
            config.set_wallet_id(id).await.unwrap();
            crate::service::manage_or_replace(config.clone());

            let listener = TcpListener::bind("127.0.0.1:0").unwrap();
            let url = format!("http://{}", listener.local_addr().unwrap());
            let requests = Arc::new(AtomicUsize::new(0));
            let open = requests.clone();
            std::thread::spawn(move || {
                for mut stream in listener.incoming().flatten() {
                    open.fetch_add(1, Ordering::SeqCst);
                    let open = open.clone();
                    std::thread::spawn(move || {
                        // Reads until the wallet hangs up.
                        let _ = std::io::copy(&mut stream, &mut std::io::sink());
                        open.fetch_sub(1, Ordering::SeqCst);
                    });
                }
            });
            rpc_client::node_rpc_client().set_rest_server(url.clone());

            Self {
                url,
                config,
                requests,
                _turn: turn,
            }
        }

        /// Waits until this many requests are open, and checks that it stays so.
        async fn holds(&self, count: usize) {
            let open = || self.requests.load(Ordering::SeqCst);
            for _ in 0..100 {
                if open() == count {
                    break;
                }
                tokio::time::sleep(Duration::from_millis(50)).await;
            }
            tokio::time::sleep(Duration::from_millis(300)).await;
            assert_eq!(count, open(), "requests the node holds");
        }
    }

    impl Drop for SilentNode {
        fn drop(&mut self) {
            rpc_client::node_rpc_client().set_rest_server(String::new());
        }
    }

    #[tokio::test]
    async fn two_switches_at_once_leave_one_scan() {
        let node = SilentNode::new(false).await;
        set_wallet_id(-1).await.unwrap();
        node.holds(1).await;

        let (first, second) = tokio::join!(set_wallet_id(-1), set_wallet_id(-1));
        first.unwrap();
        second.unwrap();
        node.holds(1).await;
    }

    #[tokio::test]
    async fn a_stop_ends_the_wait_for_the_node() {
        for fast_restore in [false, true] {
            let node = SilentNode::new(fast_restore).await;
            let state = Arc::new(SyncState::new(&node.config).await.unwrap());
            state.clone().sync().await;
            node.holds(1).await;

            let asked = Instant::now();
            state.cancel_sync().await;
            assert!(asked.elapsed() < Duration::from_secs(2));
            node.holds(0).await;
        }
    }

    #[tokio::test]
    async fn a_stop_ends_the_pause_after_an_error() {
        let node = SilentNode::new(false).await;
        rpc_client::node_rpc_client().set_rest_server(String::new());
        let state = Arc::new(SyncState::new(&node.config).await.unwrap());
        state.clone().sync().await;
        tokio::time::sleep(Duration::from_millis(500)).await;

        let asked = Instant::now();
        state.cancel_sync().await;
        assert!(asked.elapsed() < Duration::from_secs(2));
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn a_scan_that_ignores_the_stop_is_gone_afterwards() {
        let node = SilentNode::new(false).await;
        let state = SyncState::new(&node.config).await.unwrap();
        let alive = Arc::new(());
        let held = alive.clone();
        let task = tokio::spawn(async move {
            // Still busy when it is aborted.
            std::thread::sleep(Duration::from_secs(6));
            std::future::pending::<()>().await;
            drop(held);
        });
        state.handler.lock().await.replace(task);

        state.cancel_sync().await;
        assert_eq!(1, Arc::strong_count(&alive));
    }

    #[tokio::test]
    async fn a_stop_waits_for_a_rescan_and_ends_one_not_begun() {
        let node = SilentNode::new(false).await;
        let state = Arc::new(SyncState::new(&node.config).await.unwrap());

        // Held here as by a rescan under way.
        let under_way = state.scan_lock.lock().await;
        let queued = state.clone();
        let queued = tokio::spawn(async move { queued.reset_to_height(0, false).await });
        let stopping = state.clone();
        let stopping = tokio::spawn(async move { stopping.cancel_sync().await });
        tokio::time::sleep(Duration::from_millis(300)).await;
        assert!(!stopping.is_finished());

        drop(under_way);
        assert!(matches!(queued.await.unwrap(), Err(RescanError::Stopped)));
        stopping.await.unwrap();
    }

    #[tokio::test]
    async fn a_stop_ends_a_rescan_that_waits_for_the_node() {
        let node = SilentNode::new(false).await;
        let state = Arc::new(SyncState::new(&node.config).await.unwrap());
        let rescan = state.clone();
        let rescan = tokio::spawn(async move { rescan.reset_to_height(0, true).await });
        node.holds(1).await;

        state.cancel_sync().await;
        assert!(matches!(rescan.await.unwrap(), Err(RescanError::Stopped)));
    }

    /// A node that serves the test blocks up to `tip`.
    #[derive(Clone)]
    struct BlockNode {
        /// Its answer to whether a block is on its chain.
        canonical: bool,
        tip: Arc<AtomicU64>,
        /// Whether it fails when all blocks asked for are above the tip.
        fails_above_tip: bool,
        /// The first block of each batch it was asked for.
        served: Arc<std::sync::Mutex<Vec<u64>>>,
    }

    impl BlockNode {
        /// Starts it and makes it the wallet's node.
        async fn start(canonical: bool, tip: u64, fails_above_tip: bool) -> Self {
            let node = Self {
                canonical,
                tip: Arc::new(AtomicU64::new(tip)),
                fails_above_tip,
                served: Arc::default(),
            };
            let served = node.clone();
            let answer = move |Json(request): Json<Value>| async move { served.answer(request) };
            let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
            let url = format!("http://{}", listener.local_addr().unwrap());
            let router = axum::Router::new().fallback(answer);
            tokio::spawn(async move { axum::serve(listener, router).await });
            rpc_client::node_rpc_client().set_rest_server(url);
            node
        }

        fn answer(&self, request: Value) -> Result<Json<Value>, StatusCode> {
            let result = if request["method"] == "wallet_getBlocks" {
                let [first, last] = [0, 1].map(|n| request["params"][n].as_u64().unwrap());
                let tip = self.tip.load(Ordering::SeqCst);
                self.served.lock().unwrap().push(first);
                if first > tip && self.fails_above_tip {
                    return Err(StatusCode::INTERNAL_SERVER_ERROR);
                }
                let blocks: Vec<_> = (first..=last.min(tip))
                    .filter_map(rpc_block_from_test_data)
                    .collect();
                json!({ "blocks": blocks })
            } else {
                json!({ "canonical": self.canonical })
            };
            Ok(Json(
                json!({ "jsonrpc": "2.0", "id": request["id"], "result": result }),
            ))
        }

        /// Waits until it was asked for these batches, and checks that no more
        /// follow.
        async fn has_served(&self, batches: &[u64]) {
            for _ in 0..100 {
                if self.served.lock().unwrap().len() >= batches.len() {
                    break;
                }
                tokio::time::sleep(Duration::from_millis(20)).await;
            }
            tokio::time::sleep(Duration::from_millis(200)).await;
            assert_eq!(batches, *self.served.lock().unwrap());
        }
    }

    #[tokio::test]
    async fn a_rescan_keeps_the_cached_blocks_unless_the_node_disowns_them() {
        for (canonical, kept) in [(Some(true), true), (Some(false), false), (None, true)] {
            let silent = SilentNode::new(false).await;
            let state = SyncState::new(&silent.config).await.unwrap();
            let blocks = &state.fake_archival_state;
            BlockNode::start(canonical.unwrap_or(true), 38289, false).await;
            blocks.prepare(38260, 3).await.unwrap();

            if canonical.is_none() {
                rpc_client::node_rpc_client().set_rest_server(silent.url.clone());
            }
            state.reset_to_height(1, false).await.unwrap();

            rpc_client::node_rpc_client().set_rest_server(String::new());
            assert_eq!(kept, blocks.prepare(38260, 3).await.is_ok());
        }
    }

    #[tokio::test]
    async fn the_next_batch_is_downloaded_ahead() {
        let silent = SilentNode::new(false).await;
        let state = SyncState::new(&silent.config).await.unwrap();
        let blocks = &state.fake_archival_state;
        let node = BlockNode::start(true, 38289, false).await;
        blocks.prepare(38260, 3).await.unwrap();
        node.has_served(&[38260, 38263]).await;

        rpc_client::node_rpc_client().set_rest_server(silent.url.clone());
        let next = blocks.prepare(38263, 3);
        let next = tokio::time::timeout(Duration::from_secs(5), next).await;
        next.expect("waits for the node").unwrap();
        assert!(blocks.get_block_by_height(38265).await.unwrap().is_some());

        // The batch after it is asked for, until the scan stops.
        silent.holds(1).await;
        state.cancel_sync().await;
        silent.holds(0).await;
    }

    #[tokio::test]
    async fn only_the_batch_that_comes_next_is_used_and_only_if_missing() {
        let silent = SilentNode::new(false).await;
        let state = SyncState::new(&silent.config).await.unwrap();
        let blocks = &state.fake_archival_state;
        let node = BlockNode::start(true, 38289, false).await;
        blocks.prepare(38263, 3).await.unwrap();
        node.has_served(&[38263, 38266]).await;

        blocks.prepare(38260, 3).await.unwrap();
        node.has_served(&[38263, 38266, 38260]).await;
    }

    #[tokio::test]
    async fn a_batch_ahead_that_ends_at_the_tip_is_used() {
        let silent = SilentNode::new(false).await;
        let state = SyncState::new(&silent.config).await.unwrap();
        let blocks = &state.fake_archival_state;
        let node = BlockNode::start(true, 38264, false).await;
        blocks.prepare(38260, 3).await.unwrap();
        blocks.prepare(38263, 3).await.unwrap();
        assert!(blocks.get_block_by_height(38264).await.unwrap().is_some());
        node.has_served(&[38260, 38263]).await;

        node.tip.store(38265, Ordering::SeqCst);
        assert!(blocks.get_block_by_height(38265).await.unwrap().is_some());
        node.has_served(&[38260, 38263, 38265]).await;
    }

    #[tokio::test]
    async fn a_batch_ahead_that_is_empty_or_failed_is_asked_for_again() {
        for fails_above_tip in [false, true] {
            let silent = SilentNode::new(false).await;
            let state = SyncState::new(&silent.config).await.unwrap();
            let blocks = &state.fake_archival_state;
            let node = BlockNode::start(true, 38262, fails_above_tip).await;
            blocks.prepare(38260, 3).await.unwrap();
            node.has_served(&[38260, 38263]).await;

            node.tip.store(38265, Ordering::SeqCst);
            blocks.prepare(38263, 3).await.unwrap();
            node.has_served(&[38260, 38263, 38263, 38266]).await;
            assert!(blocks.get_block_by_height(38265).await.unwrap().is_some());
        }
    }

    #[tokio::test]
    async fn a_fork_and_another_node_drop_the_batch_ahead() {
        for fork in [true, false] {
            let silent = SilentNode::new(false).await;
            let state = SyncState::new(&silent.config).await.unwrap();
            let blocks = &state.fake_archival_state;
            let node = BlockNode::start(true, 38289, false).await;
            blocks.prepare(38260, 3).await.unwrap();
            node.has_served(&[38260, 38263]).await;

            if fork {
                blocks.reset_to_height(38262).await.unwrap();
            } else {
                state.node_changed();
            }
            blocks.prepare(38263, 3).await.unwrap();
            node.has_served(&[38260, 38263, 38263, 38266]).await;
        }
    }

    #[test]
    fn identifies_devnet_premine_utxo() {
        let network = Network::Main;
        let devnet_wallet = WalletEntropy::devnet_wallet();
        let premine_key = devnet_wallet.nth_generation_spending_key(0);
        let utxos = SyncState::check_premine_inner(network, &[premine_key.into()]);
        assert_eq!(
            1,
            utxos.len(),
            "devnet wallet must have exactly one premine UTXO"
        );
        assert_eq!(
            NativeCurrencyAmount::coins(20),
            utxos[0].expected_utxo.utxo.get_native_currency_amount(),
            "devnet's premine UTXO must be 20 NPT"
        );

        assert!(
            Block::genesis(network)
                .body()
                .transaction_kernel()
                .outputs
                .contains(&utxos[0].expected_utxo.addition_record),
            "Wallet's premine addition record must agree with that in genesis block."
        );
    }

    #[tokio::test]
    #[traced_test]
    async fn an_outage_is_logged_once() {
        let node = SilentNode::new(false).await;
        let scan = SyncState::new(&node.config).await.unwrap();

        let failure = anyhow!("no answer").context("could not get the block");
        scan.log_failure(&failure);
        scan.log_failure(&failure);
        scan.log_failure(&anyhow!("database is locked"));

        logs_assert(|lines| {
            let errors: Vec<_> = lines.iter().filter(|line| line.contains("ERROR")).collect();
            match errors[..] {
                [first, second]
                    if first.contains("could not get the block: no answer")
                        && second.contains("database is locked") =>
                {
                    Ok(())
                }
                _ => Err(format!("{errors:?}")),
            }
        });
    }
}
