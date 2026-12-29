//! Fast restore: the node's coin index names the blocks that hold this wallet's
//! coins, and only those are scanned, in place of every block from the start
//! height.
//!
//! The heights wait in a queue and are scanned lowest first, with the scan the
//! normal sync uses. What a block turns up only adds heights above it: a new
//! coin, whose spend the index can find, or a key index moved up, which brings
//! new keys into the scanned window. So no block is scanned before an earlier
//! one that matters, the result is that of scanning every block, and the
//! wallet is right up to the block just scanned whenever the restore stops.
//!
//! Not found this way: proof-of-work rewards, which have no announcement.

use std::collections::BTreeSet;
use std::collections::HashMap;
use std::collections::HashSet;
use std::fmt::Display;
use std::fmt::Formatter;
use std::range::Range;

use anyhow::ensure;
use anyhow::Context;
use anyhow::Result;
use itertools::Itertools;
use neptune_mutator_set::addition_record::AdditionRecord;
use neptune_mutator_set::removal_record::absolute_index_set::AbsoluteIndexSet;
use neptune_primitives::announcement_flag::AnnouncementFlag;
use neptune_wallet::address::KeyType;
use neptune_wallet::address::SpendingKey;
use neptune_wallet::twenty_first::tip5::Digest;
use serde::Deserialize;
use serde::Serialize;
use sqlx::Row;
use sqlx::Sqlite;
use sqlx::SqliteConnection;
use strum::IntoEnumIterator;

use super::fake_archival_state::FakeArchivalState;
use super::wallet_block::WalletBlock;
use super::wallet_state_table::RollBack;
use super::WalletState;
use crate::rpc_client;
use crate::rpc_client::IndexError;

/// The node lists at most this many blocks for one flag, the first ones, and
/// gives no sign that it stopped.
const FLAG_LIST_CAP: usize = 10_000;

/// Items in one question to the node. It refuses request bodies above 1 MiB,
/// and takes at most 1,000 index sets in a spent check.
const INDEX_BATCH: usize = 1_000;

/// The restore ends this many blocks below the tip seen at its start: a
/// reorganisation while it runs seldom reaches that deep.
const HANDOVER_MARGIN: u64 = 10;

const MARKER_ID: &str = "fast_restore";

/// Where a restore gets its blocks and index answers.
pub(crate) trait RestoreSource {
    async fn tip_height(&self) -> Result<u64>;

    /// The canonical block at `height`.
    async fn block(&self, height: u64) -> Result<Option<WalletBlock>>;

    /// The addition records of the canonical block at `height`.
    async fn records_of(&self, height: u64) -> Result<Vec<AdditionRecord>>;

    /// Heights of blocks with an announcement under one of `flags`, orphaned
    /// blocks included.
    async fn heights_by_flags(&self, flags: &[AnnouncementFlag]) -> Result<Vec<u64>, IndexError>;

    /// Heights of the blocks that spend one of `index_sets`.
    async fn heights_by_index_sets(
        &self,
        index_sets: &[AbsoluteIndexSet],
    ) -> Result<Vec<u64>, IndexError>;

    /// Heights of the blocks that hold one of `records`.
    async fn heights_by_addition_records(
        &self,
        records: &[AdditionRecord],
    ) -> Result<Vec<u64>, IndexError>;

    /// Whether the coin behind each index set is spent, in the order asked.
    async fn are_spent(&self, index_sets: &[AbsoluteIndexSet]) -> Result<Vec<bool>>;
}

/// The node, with blocks read through the wallet's block cache.
pub(crate) struct NodeSource<'a> {
    pub(crate) blocks: &'a FakeArchivalState,
}

impl RestoreSource for NodeSource<'_> {
    async fn tip_height(&self) -> Result<u64> {
        let request = rpc_client::node_rpc_client().get_tip_header();
        let tip = self.blocks.unless_stopped(request).await??;
        Ok(tip.height.into())
    }

    async fn block(&self, height: u64) -> Result<Option<WalletBlock>> {
        let Some(block) = self.blocks.get_block_by_height(height).await? else {
            return Ok(None);
        };

        // The cache can hold a block that has been orphaned since, and a
        // restore has no fork check to catch it.
        let request = rpc_client::node_rpc_client().is_block_canonical(block.hash);
        if height == 0 || self.blocks.unless_stopped(request).await?? {
            return Ok(Some(block));
        }
        self.blocks.reset_to_height(height - 1).await?;
        self.blocks.get_block_by_height(height).await
    }

    async fn records_of(&self, height: u64) -> Result<Vec<AdditionRecord>> {
        let block = self
            .block(height)
            .await?
            .with_context(|| format!("the node has no block {height}"))?;
        Ok(block.all_addition_records())
    }

    async fn heights_by_flags(&self, flags: &[AnnouncementFlag]) -> Result<Vec<u64>, IndexError> {
        let request = rpc_client::node_rpc_client().block_heights_by_flags(flags.to_vec());
        self.blocks
            .unless_stopped(request)
            .await
            .map_err(IndexError::Other)?
    }

    async fn heights_by_index_sets(
        &self,
        index_sets: &[AbsoluteIndexSet],
    ) -> Result<Vec<u64>, IndexError> {
        let request =
            rpc_client::node_rpc_client().block_heights_by_absolute_index_sets(index_sets.to_vec());
        self.blocks
            .unless_stopped(request)
            .await
            .map_err(IndexError::Other)?
    }

    async fn heights_by_addition_records(
        &self,
        records: &[AdditionRecord],
    ) -> Result<Vec<u64>, IndexError> {
        let request =
            rpc_client::node_rpc_client().block_heights_by_addition_records(records.to_vec());
        self.blocks
            .unless_stopped(request)
            .await
            .map_err(IndexError::Other)?
    }

    async fn are_spent(&self, index_sets: &[AbsoluteIndexSet]) -> Result<Vec<bool>> {
        let request =
            rpc_client::node_rpc_client().batch_are_bloom_indices_set(index_sets.to_vec());
        self.blocks.unless_stopped(request).await?
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub(crate) enum RestoreStage {
    /// Blocks are still to be found through the index.
    Pending,
    /// The restore is over. The coins left unspent await the spent check.
    Verify,
}

/// What the wallet database keeps about a fast restore, so that one cut short
/// goes on after a restart.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub(crate) struct RestoreMarker {
    pub(crate) stage: RestoreStage,
    /// Whether a restore has skipped blocks. The spent check is owed for
    /// those.
    pub(crate) skipped: bool,
    /// The lowest block a restore may have skipped, if that is on record.
    #[serde(default)]
    pub(crate) skipped_from: Option<u64>,
}

/// Why a rescan did not start.
#[derive(Debug, thiserror::Error)]
pub(crate) enum RescanError {
    #[error("a payment is being sent")]
    Sending,
    /// The scan step in hand did not end in time.
    #[error("the scan is busy")]
    Busy,
    /// The scan was stopped first, as by a switch to another account.
    #[error("the scan was stopped")]
    Stopped,
    /// The block to roll back to is not scanned yet. `scanned_to` is the last
    /// block that is.
    #[error("the start block is not scanned yet")]
    NotScanned { scanned_to: Option<u64> },
    /// The node cannot serve the fast scan that was asked for.
    #[error("the node cannot serve a fast scan")]
    NoFast(Fallback),
    #[error(transparent)]
    Failed(#[from] anyhow::Error),
}

/// Why a restore gave way to the normal scan.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Fallback {
    /// The node keeps no coin index.
    NoIndex,
    /// An address has payments in more blocks than the index lists for it.
    Capped,
    /// The index does not hold the chain up to the handover height. A node
    /// that has just switched its index on answers before the index is
    /// filled, and so would leave coins out without a sign.
    Behind,
}

impl Display for Fallback {
    fn fmt(&self, f: &mut Formatter<'_>) -> std::fmt::Result {
        f.write_str(match self {
            Self::NoIndex => "the node keeps no coin index",
            Self::Capped => "an address has too many payments for the node's coin index",
            Self::Behind => "the node's coin index is not up to date",
        })
    }
}

/// How a restore ended. Either way the normal scan goes on from the block
/// after the stored tip, and the wallet is right up to that tip.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Ending {
    /// Every block the index named is scanned, up to the handover height.
    HandedOver,
    Fallback(Fallback),
}

pub(crate) enum Seeded {
    Ready(FastRestore),
    Ended(Ending),
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Step {
    /// The block at this height is scanned, and more are queued.
    Scanned(u64),
    Ended(Ending),
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
pub(crate) struct RestoreProgress {
    /// Blocks scanned so far.
    pub(crate) scanned: u64,
    /// Scanned and queued blocks together. Grows as blocks name more blocks.
    pub(crate) total: u64,
}

/// A coin held as unspent. A spend of it shows `index_set` on chain.
pub(crate) struct HeldCoin {
    pub(crate) index_set: AbsoluteIndexSet,
    pub(crate) confirm_height: u64,
    pub(crate) confirm_digest: Digest,
}

/// A question the index did not answer.
enum Unanswered {
    Fallback(Fallback),
    Failed(anyhow::Error),
}

impl From<IndexError> for Unanswered {
    fn from(value: IndexError) -> Self {
        match value {
            IndexError::NotPresent => Self::Fallback(Fallback::NoIndex),
            IndexError::Other(e) => Self::Failed(e),
        }
    }
}

fn flag_of(key: &SpendingKey) -> AnnouncementFlag {
    AnnouncementFlag {
        flag: KeyType::from(key).into(),
        receiver_id: key.receiver_identifier(),
    }
}

/// The heights the index names for the flags, the spends of the coins and the
/// expected coins.
async fn ask_index<S: RestoreSource>(
    source: &S,
    flags: &[AnnouncementFlag],
    coins: &[HeldCoin],
    expected: &[AdditionRecord],
) -> Result<BTreeSet<u64>, Unanswered> {
    let mut heights = BTreeSet::new();

    // An answer is the union of the flags' lists. A long one is split until
    // it is clear whether a single flag fills its list: a full list may be
    // cut short.
    let mut groups = flags.chunks(INDEX_BATCH).collect_vec();
    while let Some(group) = groups.pop() {
        let answer = source.heights_by_flags(group).await?;
        if answer.len() < FLAG_LIST_CAP {
            heights.extend(answer);
        } else if group.len() == 1 {
            return Err(Unanswered::Fallback(Fallback::Capped));
        } else {
            let (left, right) = group.split_at(group.len() / 2);
            groups.extend([left, right]);
        }
    }

    for batch in coins.chunks(INDEX_BATCH) {
        let index_sets = batch.iter().map(|coin| coin.index_set).collect_vec();
        heights.extend(source.heights_by_index_sets(&index_sets).await?);
    }

    for batch in expected.chunks(INDEX_BATCH) {
        heights.extend(source.heights_by_addition_records(batch).await?);
    }

    Ok(heights)
}

/// Whether the index holds the block at `height`, told by the block's own
/// addition records. One of them alone can mislead: a record can be in many
/// blocks, and the index lists only so many blocks for it.
async fn index_holds<S: RestoreSource>(source: &S, height: u64) -> Result<bool, Unanswered> {
    let records = source.records_of(height).await;
    let records = records.map_err(Unanswered::Failed)?;
    // Taken from the end: a block's last records are the guesser's, made
    // with its own hash, so no other block has them.
    let asked = &records[records.len().saturating_sub(INDEX_BATCH)..];
    if asked.is_empty() {
        return Ok(false);
    }
    let heights = source.heights_by_addition_records(asked).await?;

    Ok(heights.contains(&height))
}

/// What keeps the index from serving a restore that hands over at
/// `handover`, if anything.
async fn index_gap<S: RestoreSource>(source: &S, handover: u64) -> Result<Option<Fallback>> {
    match index_holds(source, handover).await {
        Ok(true) => Ok(None),
        Ok(false) => Ok(Some(Fallback::Behind)),
        Err(Unanswered::Fallback(fallback)) => Ok(Some(fallback)),
        Err(Unanswered::Failed(e)) => Err(e),
    }
}

/// What keeps the node from serving a restore of the blocks from `first` on,
/// if anything. Nothing does where a restore has no block left to skip.
pub(crate) async fn restore_obstacle<S: RestoreSource>(
    source: &S,
    first: u64,
) -> Result<Option<Fallback>> {
    let handover = source.tip_height().await?.saturating_sub(HANDOVER_MARGIN);
    if first > handover {
        return Ok(None);
    }
    index_gap(source, handover).await
}

/// A restore under way. Kept in memory only: after an error or a restart a new
/// one is seeded from the stored tip.
pub(crate) struct FastRestore {
    /// Heights still to scan, all above the last block scanned.
    queue: BTreeSet<u64>,
    /// The last height to scan. The stored tip then links to the next block,
    /// and the normal scan takes over.
    handover: u64,
    /// For each key type, the end of the key range whose flags are asked.
    asked: HashMap<KeyType, u64>,
    /// The flags asked for watch-only addresses.
    watched: HashSet<AnnouncementFlag>,
    /// The first height not scanned yet.
    position: u64,
    /// The stored tip as this restore left it. A block is applied only on
    /// top of it.
    tip: Option<(u64, Digest)>,
    scanned: u64,
}

impl FastRestore {
    /// Asks the index about everything the wallet knows now, and queues the
    /// heights between the wallet's position and the handover height.
    pub(crate) async fn seed<S: RestoreSource>(wallet: &WalletState, source: &S) -> Result<Seeded> {
        let tip = wallet.get_tip().await?;
        let first = tip.map_or(wallet.scan_config.start_height, |(height, _)| height + 1);
        let handover = source.tip_height().await?.saturating_sub(HANDOVER_MARGIN);
        if first > handover {
            wallet.end_restore().await?;
            return Ok(Seeded::Ended(Ending::HandedOver));
        }

        let mut restore = Self {
            queue: BTreeSet::new(),
            handover,
            asked: HashMap::new(),
            watched: HashSet::new(),
            position: first,
            tip,
            scanned: 0,
        };
        if let Some(fallback) = index_gap(source, handover).await? {
            return restore.give_way(wallet, fallback).await;
        }
        let coins = wallet.held_coins(None).await?;
        let expected = wallet
            .expected_utxos()
            .await?
            .into_iter()
            .map(|expected| expected.expected_utxo.addition_record)
            .collect_vec();
        if let Some(ending) = restore
            .queue_named(wallet, source, &coins, &expected)
            .await?
        {
            return Ok(Seeded::Ended(ending));
        }
        // Premine coins sit in the first block, which nothing announces.
        if first == 0 {
            restore.queue.insert(0);
        }
        restore.queue.insert(handover);

        // The first block is scanned in any case.
        wallet.mark_skipping_from(first.max(1)).await?;

        Ok(Seeded::Ready(restore))
    }

    /// Scans the lowest queued block, then queues what it turned up. After an
    /// error this restore is no longer complete and must be dropped.
    pub(crate) async fn step<S: RestoreSource>(
        &mut self,
        wallet: &WalletState,
        source: &S,
    ) -> Result<Step> {
        // An address made or watched since the last step counts from the
        // first block not scanned yet.
        if let Some(ending) = self.queue_named(wallet, source, &[], &[]).await? {
            return Ok(Step::Ended(ending));
        }

        let height = *self.queue.first().context("no block is queued")?;
        let block = source
            .block(height)
            .await?
            .with_context(|| format!("the node has no block {height}"))?;
        ensure!(
            u64::from(block.kernel.header.height) == height,
            "asked for block {height}, got block {}",
            block.kernel.header.height
        );

        wallet.apply_block(&block, self.tip).await?;
        self.tip = Some((height, block.hash));
        self.queue.remove(&height);
        self.position = height + 1;
        self.scanned += 1;

        // The handover height is the highest queued, so it comes last.
        if self.queue.is_empty() {
            wallet.end_restore().await?;
            return Ok(Step::Ended(Ending::HandedOver));
        }

        // A coin is never spent in the block that creates it, and a key that
        // enters the window is scanned for from the next block on.
        let coins = wallet.held_coins(Some(height)).await?;
        if let Some(ending) = self.queue_named(wallet, source, &coins, &[]).await? {
            return Ok(Step::Ended(ending));
        }

        Ok(Step::Scanned(height))
    }

    /// Asks the index about `coins`, `expected` and the flags that are new,
    /// and queues the heights it names from the first block not scanned yet.
    /// Returns how the restore ended, if the index cannot serve it.
    async fn queue_named<S: RestoreSource>(
        &mut self,
        wallet: &WalletState,
        source: &S,
        coins: &[HeldCoin],
        expected: &[AdditionRecord],
    ) -> Result<Option<Ending>> {
        let flags = self.new_flags(wallet).await?;
        match ask_index(source, &flags, coins, expected).await {
            Ok(heights) => {
                let unscanned = self.position..=self.handover;
                self.queue.extend(
                    heights
                        .into_iter()
                        .filter(|height| unscanned.contains(height)),
                );
                Ok(None)
            }
            Err(Unanswered::Fallback(fallback)) => {
                wallet.end_restore().await?;
                Ok(Some(Ending::Fallback(fallback)))
            }
            Err(Unanswered::Failed(e)) => Err(e),
        }
    }

    /// Ends a restore that has not scanned a block.
    async fn give_way(self, wallet: &WalletState, fallback: Fallback) -> Result<Seeded> {
        wallet.end_restore().await?;
        Ok(Seeded::Ended(Ending::Fallback(fallback)))
    }

    pub(crate) fn progress(&self) -> RestoreProgress {
        RestoreProgress {
            scanned: self.scanned,
            total: self.scanned + self.queue.len() as u64,
        }
    }

    /// The flags of the keys that came into the scanned window and of the
    /// watch-only addresses added since the last call. The first call gives
    /// all of them.
    async fn new_flags(&mut self, wallet: &WalletState) -> Result<Vec<AnnouncementFlag>> {
        let mut flags = wallet.watch_only_flags().await?;
        flags.retain(|flag| self.watched.insert(*flag));

        for key_type in KeyType::iter() {
            let end = wallet.ephemeral_key_index(key_type) + wallet.num_future_keys();
            let start = self.asked.insert(key_type, end).unwrap_or(0);
            if start < end {
                let keys = wallet.keys(Range { start, end }, key_type);
                flags.extend(keys.iter().map(|(_, key)| flag_of(key)));
            }
        }
        Ok(flags)
    }
}

/// What a spent check found.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum SpentVerdict {
    /// Every coin held as unspent is unspent on chain.
    Clean,
    /// Some coins are spent on chain. The scan of the next block tells a
    /// spend that just arrived from one the index did not report.
    Waiting,
    /// A spend was not reported: the wallet is to roll back to this block,
    /// where the oldest such coin was confirmed, and scan on from it.
    RollBack { height: u64, digest: Digest },
}

/// Looks for spends the index did not report. The index keeps one height for
/// a spend, and can lose it when blocks are reorganised more than once.
#[derive(Default)]
pub(crate) struct SpentCheck {
    /// The stored tip at the last check, and the coins then found spent on
    /// chain but unspent here.
    suspects: Option<(u64, HashSet<AbsoluteIndexSet>)>,
}

impl SpentCheck {
    /// To call when the wallet has scanned up to the node's tip.
    pub(crate) async fn at_tip<S: RestoreSource>(
        &mut self,
        wallet: &WalletState,
        source: &S,
    ) -> Result<SpentVerdict> {
        let tip = wallet.get_tip().await?.map_or(0, |(height, _)| height);
        if self
            .suspects
            .as_ref()
            .is_some_and(|(seen_at, _)| *seen_at >= tip)
        {
            return Ok(SpentVerdict::Waiting);
        }
        // A node that is behind knows nothing of spends above its own tip.
        if source.tip_height().await? < tip {
            return Ok(SpentVerdict::Waiting);
        }

        let coins = wallet.held_coins(None).await?;
        let mut spent = vec![];
        for batch in coins.chunks(INDEX_BATCH) {
            let index_sets = batch.iter().map(|coin| coin.index_set).collect_vec();
            let answer = source.are_spent(&index_sets).await?;
            ensure!(
                answer.len() == batch.len(),
                "asked about {} coins, got {} answers",
                batch.len(),
                answer.len()
            );
            spent.extend(
                batch
                    .iter()
                    .zip(answer)
                    .filter_map(|(coin, is_spent)| is_spent.then_some(coin)),
            );
        }

        // Spent at the last check too, with a block scanned in between: that
        // block's spends are recorded by now, so this one is in a skipped block.
        let earlier = self.suspects.take().map(|(_, coins)| coins);
        let missed = spent
            .iter()
            .filter(|coin| {
                earlier
                    .as_ref()
                    .is_some_and(|e| e.contains(&coin.index_set))
            })
            .min_by_key(|coin| coin.confirm_height);
        if let Some(coin) = missed {
            return Ok(SpentVerdict::RollBack {
                height: coin.confirm_height,
                digest: coin.confirm_digest,
            });
        }
        if spent.is_empty() {
            return Ok(SpentVerdict::Clean);
        }

        let suspects = spent.iter().map(|coin| coin.index_set).collect();
        self.suspects = Some((tip, suspects));
        Ok(SpentVerdict::Waiting)
    }
}

impl WalletState {
    pub(crate) async fn restore_marker(&self) -> Result<Option<RestoreMarker>> {
        let mut conn = self.pool.acquire().await?;
        Self::restore_marker_on(&mut conn).await
    }

    async fn restore_marker_on(conn: &mut SqliteConnection) -> Result<Option<RestoreMarker>> {
        let row = sqlx::query("SELECT value FROM wallet_state_keys WHERE id = ?")
            .bind(MARKER_ID)
            .fetch_optional(&mut *conn)
            .await?;
        let marker = row
            .map(|row| serde_json::from_str(&row.get::<String, _>(0)))
            .transpose()?;
        Ok(marker)
    }

    pub(crate) async fn set_restore_marker<'c, E>(
        &self,
        executor: E,
        marker: Option<RestoreMarker>,
    ) -> Result<()>
    where
        E: sqlx::Executor<'c, Database = Sqlite>,
    {
        let query = match marker {
            Some(marker) => sqlx::query(
                "INSERT INTO wallet_state_keys (id, value) VALUES (?1, ?2) \
                 ON CONFLICT(id) DO UPDATE SET value = ?2",
            )
            .bind(MARKER_ID)
            .bind(serde_json::to_string(&marker)?),
            None => sqlx::query("DELETE FROM wallet_state_keys WHERE id = ?").bind(MARKER_ID),
        };
        query.execute(executor).await?;
        Ok(())
    }

    /// Whether a fast restore is to run before the normal scan goes on.
    pub(crate) async fn restore_pending(&self) -> Result<bool> {
        let marker = self.restore_marker().await?;
        Ok(marker.is_some_and(|marker| marker.stage == RestoreStage::Pending))
    }

    /// Asks for a fast restore from the wallet's position, or withdraws one.
    /// The spent check stays owed for blocks skipped before. Reads and writes
    /// on `conn` alone, so it can run inside a transaction that has written.
    pub(crate) async fn request_restore(
        &self,
        conn: &mut SqliteConnection,
        fast: bool,
    ) -> Result<()> {
        let owed = Self::restore_marker_on(&mut *conn)
            .await?
            .filter(|marker| marker.skipped);
        let marker = match (fast, owed) {
            (true, owed) => Some(RestoreMarker {
                stage: RestoreStage::Pending,
                skipped: owed.is_some(),
                skipped_from: owed.and_then(|marker| marker.skipped_from),
            }),
            (false, Some(owed)) => Some(RestoreMarker {
                stage: RestoreStage::Verify,
                ..owed
            }),
            (false, None) => None,
        };
        self.set_restore_marker(&mut *conn, marker).await
    }

    /// Records that a restore may skip blocks from `first` on. The lowest
    /// such block on record stays.
    async fn mark_skipping_from(&self, first: u64) -> Result<()> {
        let mut conn = self.pool.acquire().await?;
        let owed = Self::restore_marker_on(&mut conn)
            .await?
            .filter(|marker| marker.skipped);
        let skipped_from = match owed {
            Some(owed) => owed.skipped_from.map(|from| from.min(first)),
            None => Some(first),
        };
        let marker = RestoreMarker {
            stage: RestoreStage::Pending,
            skipped: true,
            skipped_from,
        };
        self.set_restore_marker(&mut *conn, Some(marker)).await
    }

    /// Begins a transaction that holds the write lock from its start. One
    /// that reads first is refused the lock, without a wait, if another
    /// connection is writing when it comes to its first write.
    async fn begin_write(&self) -> Result<sqlx::Transaction<'static, Sqlite>> {
        Ok(self.pool.begin_with("BEGIN IMMEDIATE").await?)
    }

    /// Starts the fast restore chosen at import, on a wallet that has not
    /// scanned a block yet.
    pub(crate) async fn begin_chosen_restore(&self) -> Result<()> {
        if self.scan_config.fast_restore
            && self.get_tip().await?.is_none()
            && self.restore_marker().await?.is_none()
        {
            let mut conn = self.pool.acquire().await?;
            self.request_restore(&mut conn, true).await?;
        }
        Ok(())
    }

    /// Ends the restore stage, leaving the spent check owed if blocks were
    /// skipped. The normal scan goes on from the stored tip.
    pub(crate) async fn end_restore(&self) -> Result<()> {
        let mut conn = self.pool.acquire().await?;
        self.request_restore(&mut conn, false).await
    }

    /// Records that the spent check found nothing missing.
    pub(crate) async fn finish_spent_check(&self) -> Result<()> {
        self.set_restore_marker(&self.pool, None).await
    }

    /// Rolls the wallet back to the block at `height` and sets how the scan
    /// goes on from there: through the index if `fast`, else block by block.
    /// Both happen or neither.
    pub(crate) async fn rescan_from(
        &self,
        height: u64,
        digest: Digest,
        fast: bool,
    ) -> Result<(), RescanError> {
        // A send keeps the records of the coins it spends while it proves,
        // and one begun meanwhile waits here.
        let Ok(_send_guard) = self.send_lock.try_lock() else {
            return Err(RescanError::Sending);
        };
        let _spend_guard = self.spend_lock.lock().await;
        let mut tx = self.begin_write().await?;

        // A rollback sets the tip, and above the last block scanned it would
        // leave the blocks between unscanned.
        let scanned_to = Self::tip_on(&mut tx).await?.map(|(tip, _)| tip);
        let scanned = match scanned_to {
            Some(tip) => height <= tip,
            None => height < self.scan_config.start_height,
        };
        if !scanned {
            return Err(RescanError::NotScanned { scanned_to });
        }

        self.roll_back(&mut tx, height, digest, RollBack::Rescan)
            .await?;
        // With every block a restore may have skipped above `height`, the
        // scan from here reads them all, or a new restore skips anew. The
        // spent check is then no longer owed for them.
        let marker = Self::restore_marker_on(&mut tx).await?;
        if marker.is_some_and(|marker| marker.skipped_from.is_some_and(|from| from > height)) {
            self.set_restore_marker(&mut *tx, None).await?;
        }
        self.request_restore(&mut tx, fast).await?;
        tx.commit().await.context("commit the rollback")?;

        Ok(())
    }

    /// Rolls back to the block of a coin whose spend was not reported, for
    /// the normal scan to find the spend. That scan reads every block from
    /// there, so nothing is owed after it. Returns whether it rolled back:
    /// not if the stored tip is no longer above the block, and not while a
    /// payment is being sent, which keeps the records of the coins it spends.
    /// The check then stays owed.
    pub(crate) async fn roll_back_to_rescan(&self, height: u64, digest: Digest) -> Result<bool> {
        let Ok(_send_guard) = self.send_lock.try_lock() else {
            return Ok(false);
        };
        let _spend_guard = self.spend_lock.lock().await;
        let mut tx = self.begin_write().await?;

        // The tip as it is under the write lock: a rollback must not move
        // it up.
        if Self::tip_on(&mut tx)
            .await?
            .is_none_or(|(tip, _)| tip <= height)
        {
            return Ok(false);
        }

        self.roll_back(&mut tx, height, digest, RollBack::Rescan)
            .await?;
        self.set_restore_marker(&mut *tx, None).await?;
        tx.commit().await?;
        Ok(true)
    }

    /// The coins held as unspent, of the wallet's own keys and of watch-only
    /// addresses with a known preimage. Only those confirmed at
    /// `confirmed_at`, if given.
    async fn held_coins(&self, confirmed_at: Option<u64>) -> Result<Vec<HeldCoin>> {
        let own = match confirmed_at {
            Some(height) => self.unspent_utxos_confirmed_at(height).await?,
            None => {
                let mut conn = self.pool.acquire().await?;
                self.get_unspent_utxos(&mut conn).await?
            }
        };
        let mut coins = own
            .into_iter()
            .map(|utxo| HeldCoin {
                index_set: utxo.recovery_data.abs_i(),
                confirm_height: utxo.confirmed_in_block.block_height,
                confirm_digest: utxo.confirmed_in_block.block_digest,
            })
            .collect_vec();
        coins.extend(self.watch_only_held_coins(confirmed_at).await?);
        Ok(coins)
    }
}

#[cfg(test)]
mod tests {
    use neptune_consensus::block::block_body::BlockBody;
    use neptune_consensus::block::Block;
    use neptune_consensus::transaction::announcement::Announcement;
    use neptune_consensus::transaction::transaction_kernel::TransactionKernelProxy;
    use neptune_consensus::transaction::utxo::Utxo;
    use neptune_consensus::transaction::utxo_triple::UtxoTriple;
    use neptune_consensus::type_scripts::native_currency_amount::NativeCurrencyAmount;
    use neptune_mutator_set::ms_membership_proof::MsMembershipProof;
    use neptune_mutator_set::mutator_set_accumulator::MutatorSetAccumulator;
    use neptune_mutator_set::removal_record::chunk_dictionary::ChunkDictionary;
    use neptune_mutator_set::removal_record::RemovalRecord;
    use neptune_primitives::network::Network;
    use neptune_primitives::timestamp::Timestamp;
    use neptune_rpc_api::model::wallet::block::RpcWalletBlock;
    use neptune_wallet::address::viewing_address::ViewingAddressKey;
    use neptune_wallet::address::ReceivingAddress;
    use neptune_wallet::secret_key_material::SecretKeyMaterial;
    use neptune_wallet::transaction_details::TransactionDetails;
    use neptune_wallet::transaction_output::TxOutputList;
    use neptune_wallet::twenty_first::math::b_field_element::BFieldElement;
    use neptune_wallet::twenty_first::math::x_field_element::XFieldElement;
    use neptune_wallet::twenty_first::tip5::Tip5;
    use neptune_wallet::twenty_first::util_types::mmr::mmr_membership_proof::MmrMembershipProof;
    use neptune_wallet::unlocked_utxo::UnlockedUtxo;
    use neptune_wallet::utxo_notification::UtxoNotificationPayload;
    use neptune_wallet::wallet_entropy::WalletEntropy;
    use tokio_util::sync::CancellationToken;

    use super::*;
    use crate::config::wallet::ScanConfig;
    use crate::config::wallet::WalletConfig;
    use crate::tests::test_wallet_db;
    use crate::wallet::block_cache::BlockCacheImpl;
    use crate::wallet::pending::Ended;
    use crate::wallet::sync::SyncState;
    use crate::wallet::tests::block_announcing_utxo;
    use crate::wallet::tests::template_with_guesser_fee;
    use crate::wallet::wallet_state_table::UtxoDbData;
    use crate::wallet::UtxoRecoveryData;

    const KINDS: [KeyType; 4] = [
        KeyType::Generation,
        KeyType::Symmetric,
        KeyType::EcHybrid,
        KeyType::ViewingAddress,
    ];

    /// A payment in a block being made.
    struct Payment {
        address: ReceivingAddress,
        utxo: Utxo,
        sender_randomness: Digest,
        /// The receiver's preimage, which a spend of the coin is made from.
        preimage: Digest,
    }

    impl Payment {
        fn addition_record(&self) -> AdditionRecord {
            UtxoTriple {
                utxo: self.utxo.clone(),
                sender_randomness: self.sender_randomness,
                receiver_digest: self.address.privacy_digest(),
            }
            .addition_record()
        }

        fn announcement(&self) -> Announcement {
            let payload = UtxoNotificationPayload::new(self.utxo.clone(), self.sender_randomness);
            self.address.generate_announcement(payload)
        }
    }

    /// Blocks made for a test, and what a node would answer about them.
    struct Chain {
        blocks: Vec<WalletBlock>,
        template: WalletBlock,
        /// The mutator set after the last block, which places its coins.
        mutator_set: MutatorSetAccumulator,
        by_flag: HashMap<AnnouncementFlag, BTreeSet<u64>>,
        by_spend: HashMap<AbsoluteIndexSet, u64>,
        by_record: HashMap<AdditionRecord, BTreeSet<u64>>,
        nonce: u64,
        /// Whether the node keeps a coin index.
        indexed: bool,
        /// The last block the index holds, if it is not filled to the tip.
        filled_to: Option<u64>,
        /// Heights the index lists for a flag beside those of the blocks here.
        padding: HashMap<AnnouncementFlag, Vec<u64>>,
        /// Spends the index does not report.
        unreported: HashSet<AbsoluteIndexSet>,
        /// The heights of the blocks asked for, in the order asked.
        fetched: std::sync::Mutex<Vec<u64>>,
    }

    impl Chain {
        /// A chain of the first block alone.
        fn new() -> Self {
            let genesis: RpcWalletBlock = (&Block::genesis(Network::Main)).into();
            let genesis = WalletBlock::from(genesis);
            let mut chain = Self {
                blocks: vec![],
                template: template_with_guesser_fee(),
                mutator_set: genesis.mutator_set_accumulator_after(),
                by_flag: HashMap::new(),
                by_spend: HashMap::new(),
                by_record: HashMap::new(),
                nonce: 0,
                indexed: true,
                filled_to: None,
                padding: HashMap::new(),
                unreported: HashSet::new(),
                fetched: std::sync::Mutex::new(vec![]),
            };
            chain.index(genesis);
            chain
        }

        fn height(&self) -> u64 {
            self.blocks.len() as u64 - 1
        }

        fn digest(&mut self) -> Digest {
            self.nonce += 1;
            Tip5::hash(&self.nonce)
        }

        fn fetched(&self) -> Vec<u64> {
            self.fetched.lock().unwrap().clone()
        }

        fn index(&mut self, block: WalletBlock) {
            let height = self.blocks.len() as u64;
            let kernel = block.kernel.body.transaction_kernel();
            for announcement in &kernel.announcements {
                if let Ok(flag) = AnnouncementFlag::try_from(announcement) {
                    self.by_flag.entry(flag).or_default().insert(height);
                }
            }
            for input in &kernel.inputs {
                self.by_spend.insert(input.absolute_indices, height);
            }
            for record in block.all_addition_records() {
                self.by_record.entry(record).or_default().insert(height);
            }
            self.blocks.push(block);
        }

        /// Appends `block` as the next block of the chain, with its coins
        /// placed after those of the blocks before. Returns its height.
        fn push(&mut self, mut block: WalletBlock) -> u64 {
            block.kernel.header.height = (self.height() + 1).into();
            block.kernel.header.prev_block_digest = self.blocks.last().unwrap().hash;
            block.hash = self.digest();

            let body = &block.kernel.body;
            for record in &body.transaction_kernel().outputs {
                self.mutator_set.add(record);
            }
            let body = BlockBody::new(
                body.transaction_kernel().clone(),
                self.mutator_set.clone(),
                body.lock_free_mmr_accumulator.clone(),
                body.block_mmr_accumulator.clone(),
            );
            block.kernel.body = body;
            let guesser_records = block.kernel.guesser_fee_addition_records(block.hash);
            for record in guesser_records.unwrap() {
                self.mutator_set.add(&record);
            }

            self.index(block);
            self.height()
        }

        /// Appends a block with these payments and spends. Returns what the
        /// receiver of each payment keeps of its coin.
        fn add_block(
            &mut self,
            payments: &[Payment],
            spends: &[AbsoluteIndexSet],
        ) -> Vec<UtxoRecoveryData> {
            let mut block = self.template.clone();
            let mut proxy =
                TransactionKernelProxy::from(block.kernel.body.transaction_kernel().clone());
            proxy.inputs = spends
                .iter()
                .map(|&absolute_indices| RemovalRecord {
                    absolute_indices,
                    target_chunks: ChunkDictionary::empty(),
                })
                .collect();
            proxy.outputs = payments.iter().map(Payment::addition_record).collect();
            proxy.announcements = payments.iter().map(Payment::announcement).collect();
            block.kernel.body.transaction_kernel = proxy.into_kernel();

            self.push(block);
            let first_leaf = self.blocks.last().unwrap().num_aocl_leafs_prior();

            payments
                .iter()
                .zip(first_leaf..)
                .map(|(payment, aocl_index)| UtxoRecoveryData {
                    utxo: payment.utxo.clone(),
                    sender_randomness: payment.sender_randomness,
                    receiver_preimage: payment.preimage,
                    aocl_index,
                })
                .collect()
        }

        fn add_empty(&mut self, count: u64) {
            for _ in 0..count {
                self.add_block(&[], &[]);
            }
        }

        /// A payment of a coin to `key`.
        fn payment(&mut self, key: &SpendingKey) -> Payment {
            let address = key.to_address();
            let amount = NativeCurrencyAmount::coins(1 + (self.nonce % 5) as u32);
            Payment {
                utxo: Utxo::new_native_currency(address.lock_script_hash(), amount),
                sender_randomness: self.digest(),
                preimage: key.privacy_preimage(),
                address,
            }
        }

        /// Appends a block that pays a coin to a generation address of
        /// `owner`. Returns its height.
        fn pay_generation(&mut self, owner: &WalletEntropy, key_index: u64) -> u64 {
            let address = owner.nth_generation_spending_key(key_index).to_address();
            let utxo = Utxo::new_native_currency(
                address.lock_script().hash(),
                NativeCurrencyAmount::coins(1),
            );
            let sender_randomness = self.digest();
            let block = block_announcing_utxo(&self.template, &address, &utxo, sender_randomness);
            self.push(block)
        }

        fn holds(&self, height: &u64) -> bool {
            self.filled_to.is_none_or(|filled_to| *height <= filled_to)
        }

        fn answer(&self, items: usize) -> Result<(), IndexError> {
            assert!(items <= INDEX_BATCH, "{items} items in one question");
            if self.indexed {
                Ok(())
            } else {
                Err(IndexError::NotPresent)
            }
        }
    }

    impl RestoreSource for Chain {
        async fn tip_height(&self) -> Result<u64> {
            Ok(self.height())
        }

        async fn block(&self, height: u64) -> Result<Option<WalletBlock>> {
            self.fetched.lock().unwrap().push(height);
            Ok(self.blocks.get(height as usize).cloned())
        }

        async fn records_of(&self, height: u64) -> Result<Vec<AdditionRecord>> {
            Ok(self.blocks[height as usize].all_addition_records())
        }

        async fn heights_by_flags(
            &self,
            flags: &[AnnouncementFlag],
        ) -> Result<Vec<u64>, IndexError> {
            self.answer(flags.len())?;
            let mut heights = BTreeSet::new();
            for flag in flags {
                heights.extend(self.by_flag.get(flag).into_iter().flatten());
                heights.extend(self.padding.get(flag).into_iter().flatten());
            }
            // The node gives them in no order.
            Ok(heights
                .into_iter()
                .rev()
                .filter(|h| self.holds(h))
                .collect())
        }

        async fn heights_by_index_sets(
            &self,
            index_sets: &[AbsoluteIndexSet],
        ) -> Result<Vec<u64>, IndexError> {
            self.answer(index_sets.len())?;
            Ok(index_sets
                .iter()
                .filter(|index_set| !self.unreported.contains(index_set))
                .filter_map(|index_set| self.by_spend.get(index_set).copied())
                .filter(|height| self.holds(height))
                .collect())
        }

        async fn heights_by_addition_records(
            &self,
            records: &[AdditionRecord],
        ) -> Result<Vec<u64>, IndexError> {
            self.answer(records.len())?;
            Ok(records
                .iter()
                .flat_map(|record| self.by_record.get(record).into_iter().flatten().copied())
                .filter(|height| self.holds(height))
                .collect())
        }

        async fn are_spent(&self, index_sets: &[AbsoluteIndexSet]) -> Result<Vec<bool>> {
            assert!(index_sets.len() <= INDEX_BATCH);
            Ok(index_sets
                .iter()
                .map(|index_set| self.by_spend.contains_key(index_set))
                .collect())
        }
    }

    /// A small generator of numbers, the same ones for the same seed, so that
    /// a history that fails can be made again.
    struct Numbers(u64);

    impl Numbers {
        fn next(&mut self) -> u64 {
            self.0 = self.0.wrapping_add(0x9E37_79B9_7F4A_7C15);
            let mut z = self.0;
            z = (z ^ (z >> 30)).wrapping_mul(0xBF58_476D_1CE4_E5B9);
            z = (z ^ (z >> 27)).wrapping_mul(0x94D0_49BB_1331_11EB);
            z ^ (z >> 31)
        }

        fn below(&mut self, limit: u64) -> u64 {
            self.next() % limit
        }

        fn chance(&mut self, percent: u64) -> bool {
            self.below(100) < percent
        }
    }

    fn entropy(number: u64) -> WalletEntropy {
        let seed = [number, number + 1, number + 2].map(BFieldElement::new);
        WalletEntropy::new(SecretKeyMaterial(XFieldElement::new(seed)))
    }

    async fn open_wallet(
        owner: &WalletEntropy,
        look_ahead: u64,
        start_height: u64,
        database: &std::path::Path,
    ) -> WalletState {
        let config = WalletConfig {
            id: 0,
            key: owner.clone(),
            scan_config: ScanConfig {
                num_keys: look_ahead,
                start_height,
                ..Default::default()
            },
            network: Network::Main,
        };
        WalletState::new(config, database).await.unwrap()
    }

    /// A wallet that has scanned nothing, as the sync finds it before its
    /// first block.
    async fn new_wallet(owner: &WalletEntropy, look_ahead: u64) -> WalletState {
        let wallet = open_wallet(owner, look_ahead, 0, &test_wallet_db().await).await;
        let premine = SyncState::check_premine_for_tests(Network::Main, &wallet.all_known_keys());
        wallet.add_expected_utxo(premine).await.unwrap();
        wallet
    }

    async fn watch(wallet: &WalletState, watched: &ViewingAddressKey) {
        wallet
            .add_watch_only(
                "ViewingAddress",
                &watched.to_address().to_bech32m(Network::Main),
                Some(watched.receiver_preimage().to_hex()),
                "Watched".to_string(),
            )
            .await
            .unwrap();
    }

    /// Scans every block from the wallet's position to the tip, as the normal
    /// sync does.
    async fn scan_to_tip(wallet: &WalletState, chain: &Chain) {
        let start = wallet.start_height().await.unwrap();
        for height in start..=chain.height() {
            let fork = wallet
                .update_new_tip(&chain.blocks[height as usize])
                .await
                .unwrap();
            assert_eq!(None, fork, "block {height} must follow the stored tip");
        }
    }

    /// Asks for a fast restore from the wallet's position.
    async fn ask_fast(wallet: &WalletState) {
        let mut conn = wallet.pool.acquire().await.unwrap();
        wallet.request_restore(&mut conn, true).await.unwrap();
    }

    /// Applies the blocks from `from` to the tip without a look at the
    /// blocks between, as a restore applies the ones it scans.
    async fn apply_from(wallet: &WalletState, chain: &Chain, from: u64) {
        for height in from..=chain.height() {
            let tip = wallet.get_tip().await.unwrap();
            let block = &chain.blocks[height as usize];
            wallet.apply_block(block, tip).await.unwrap();
        }
    }

    /// Asks for a fast restore and runs it to its end.
    async fn restore(wallet: &WalletState, chain: &Chain) -> Ending {
        ask_fast(wallet).await;
        let mut running = match FastRestore::seed(wallet, chain).await.unwrap() {
            Seeded::Ready(running) => running,
            Seeded::Ended(ending) => return ending,
        };
        loop {
            if let Step::Ended(ending) = running.step(wallet, chain).await.unwrap() {
                return ending;
            }
        }
    }

    /// What a scan leaves in the wallet, to compare two wallets by.
    #[derive(Debug, PartialEq, Eq)]
    struct Snapshot {
        tip: Option<(u64, Digest)>,
        /// For each kind of key, the index in memory and the stored one.
        key_indices: Vec<(u64, u64)>,
        coins: Vec<String>,
        watched_coins: Vec<String>,
    }

    async fn snapshot(wallet: &WalletState) -> Snapshot {
        let mut key_indices = vec![];
        for kind in KINDS {
            let stored = wallet.persisted_key_index(kind).await.unwrap();
            key_indices.push((wallet.ephemeral_key_index(kind), stored));
        }

        let mut coins = wallet
            .get_utxos()
            .await
            .unwrap()
            .into_iter()
            .map(|utxo| {
                let data = &utxo.recovery_data;
                let spent = utxo
                    .spent_in_block
                    .map(|block| (block.block_height, block.block_digest.to_hex()));
                format!(
                    "{} leaf {} randomness {} preimage {} confirmed {} {} {} spent {:?} {:?}",
                    utxo.hash,
                    data.aocl_index,
                    data.sender_randomness.to_hex(),
                    data.receiver_preimage.to_hex(),
                    utxo.confirm_height,
                    utxo.confirmed_in_block.block_height,
                    utxo.confirmed_in_block.block_digest.to_hex(),
                    utxo.spent_height,
                    spent,
                )
            })
            .collect_vec();
        coins.sort();

        let watched_coins = sqlx::query(
            "SELECT watch_only_id, aocl_index, amount, confirm_height, block_digest, spent_height \
             FROM watch_only_utxos ORDER BY watch_only_id, aocl_index, confirm_height",
        )
        .fetch_all(&wallet.pool)
        .await
        .unwrap()
        .into_iter()
        .map(|row| {
            format!(
                "{} leaf {} amount {} confirmed {} {} spent {:?}",
                row.get::<i64, _>(0),
                row.get::<i64, _>(1),
                row.get::<String, _>(2),
                row.get::<i64, _>(3),
                row.get::<String, _>(4),
                row.get::<Option<i64>, _>(5),
            )
        })
        .collect_vec();

        Snapshot {
            tip: wallet.get_tip().await.unwrap(),
            key_indices,
            coins,
            watched_coins,
        }
    }

    /// Makes up a wallet's history: payments to its addresses in no order and
    /// to addresses used before, sends that pay change to the next change
    /// key, payments to a watched address and spends from it, blocks with
    /// nothing for the wallet, and in `strays` of a hundred a payment to an
    /// address beyond the look-ahead. A `fork` of (shared, branch) makes the
    /// blocks after the first `shared` depend on `branch`: two histories of
    /// one seed then have those first blocks in common and no later one.
    fn random_history(
        seed: u64,
        owner: &WalletEntropy,
        watched: &ViewingAddressKey,
        look_ahead: u64,
        blocks: u64,
        strays: u64,
        fork: Option<(u64, u64)>,
    ) -> Chain {
        enum Receiver {
            Wallet,
            Watched,
            Other,
        }

        let mut numbers = Numbers(seed);
        let mut chain = Chain::new();
        let stranger = entropy(1_000 + seed);
        let watched = SpendingKey::from(*watched);
        // The wallet's key indices, as a scan of every block moves them.
        let mut indices: HashMap<KeyType, u64> = KINDS.iter().map(|kind| (*kind, 1)).collect();
        let mut coins: Vec<UtxoRecoveryData> = vec![];
        let mut watched_coins: Vec<UtxoRecoveryData> = vec![];

        for made in 0..blocks {
            if let Some((_, branch)) = fork.filter(|(shared, _)| *shared == made) {
                numbers = Numbers(seed ^ (branch << 20));
                chain.nonce += branch << 32;
            }
            let mut payments = vec![];
            let mut receivers = vec![];
            let mut spends = vec![];
            let mut reached = vec![];

            if numbers.chance(40) {
                if numbers.chance(50) {
                    let kind = KINDS[numbers.below(4) as usize];
                    let key = stranger.nth_spending_key(kind, numbers.below(3));
                    payments.push(chain.payment(&key));
                    receivers.push(Receiver::Other);
                }
            } else {
                for _ in 0..numbers.below(3) {
                    let kind = KINDS[numbers.below(4) as usize];
                    let window = indices[&kind] + look_ahead;
                    let key_index = if numbers.chance(strays) {
                        window + numbers.below(2)
                    } else {
                        numbers.below(window)
                    };
                    payments.push(chain.payment(&owner.nth_spending_key(kind, key_index)));
                    if key_index < window {
                        reached.push((kind, key_index + 1));
                        receivers.push(Receiver::Wallet);
                    } else {
                        receivers.push(Receiver::Other);
                    }
                }

                if !coins.is_empty() && numbers.chance(55) {
                    for _ in 0..=numbers.below(2) {
                        if !coins.is_empty() {
                            let picked = numbers.below(coins.len() as u64) as usize;
                            spends.push(coins.swap_remove(picked).abs_i());
                        }
                    }
                    if numbers.chance(85) {
                        let key_index = indices[&KeyType::Symmetric];
                        let key = owner.nth_spending_key(KeyType::Symmetric, key_index);
                        payments.push(chain.payment(&key));
                        reached.push((KeyType::Symmetric, key_index + 1));
                        receivers.push(Receiver::Wallet);
                    }
                }

                if numbers.chance(15) {
                    payments.push(chain.payment(&watched));
                    receivers.push(Receiver::Watched);
                }
                if !watched_coins.is_empty() && numbers.chance(10) {
                    let picked = numbers.below(watched_coins.len() as u64) as usize;
                    spends.push(watched_coins.swap_remove(picked).abs_i());
                }
            }

            let made = chain.add_block(&payments, &spends);
            for (coin, receiver) in made.into_iter().zip(receivers) {
                match receiver {
                    Receiver::Wallet => coins.push(coin),
                    Receiver::Watched => watched_coins.push(coin),
                    Receiver::Other => {}
                }
            }
            for (kind, next) in reached {
                let index = indices.get_mut(&kind).unwrap();
                *index = (*index).max(next);
            }
        }

        chain
    }

    #[tokio::test]
    async fn random_histories_restore_as_a_full_scan_does() {
        for seed in 0..12 {
            let owner = entropy(10 * seed + 1);
            let watched = entropy(10 * seed + 5).nth_viewing_address_key(0);
            let look_ahead = 2 + seed % 4;
            let blocks = 60 + 15 * (seed % 4);
            let chain = random_history(seed, &owner, &watched, look_ahead, blocks, 6, None);

            let full = new_wallet(&owner, look_ahead).await;
            watch(&full, &watched).await;
            scan_to_tip(&full, &chain).await;
            assert!(
                full.get_utxos().await.unwrap().len() > 10,
                "history {seed} must give the wallet coins"
            );

            let fast = new_wallet(&owner, look_ahead).await;
            watch(&fast, &watched).await;
            assert_eq!(Ending::HandedOver, restore(&fast, &chain).await);
            assert!(
                chain.fetched().len() < chain.blocks.len(),
                "history {seed} must leave blocks to skip"
            );
            scan_to_tip(&fast, &chain).await;

            assert_eq!(
                snapshot(&full).await,
                snapshot(&fast).await,
                "history {seed}"
            );
            let verdict = SpentCheck::default().at_tip(&fast, &chain).await.unwrap();
            assert_eq!(SpentVerdict::Clean, verdict, "history {seed}");
        }
    }

    /// One turn of the scan as the sync loop takes it: a step of a restore
    /// that is asked for, else the next block. Returns whether there was one
    /// to take.
    async fn turn(wallet: &WalletState, chain: &Chain, restore: &mut Option<FastRestore>) -> bool {
        if wallet.restore_pending().await.unwrap() {
            match restore.take() {
                Some(mut running) => {
                    if let Step::Scanned(_) = running.step(wallet, chain).await.unwrap() {
                        *restore = Some(running);
                    }
                }
                None => {
                    if let Seeded::Ready(seeded) = FastRestore::seed(wallet, chain).await.unwrap() {
                        *restore = Some(seeded);
                    }
                }
            }
            return true;
        }

        let next = wallet.start_height().await.unwrap();
        let Some(block) = chain.blocks.get(next as usize) else {
            return false;
        };
        assert_eq!(None, wallet.update_new_tip(block).await.unwrap());
        true
    }

    /// Rescans from any block and with either method, begun at any point of
    /// a scan, of a restore or of another rescan, leave the wallet as one
    /// scan of every block does, and each sent payment known as the spender
    /// of its coin.
    #[tokio::test]
    async fn rescans_at_any_point_end_as_one_full_scan_does() {
        for seed in 0..6 {
            let owner = entropy(10 * seed + 1);
            let watched = entropy(10 * seed + 5).nth_viewing_address_key(0);
            let look_ahead = 2 + seed % 4;
            let blocks = 60 + 15 * (seed % 4);
            let chain = random_history(seed, &owner, &watched, look_ahead, blocks, 0, None);
            let mut numbers = Numbers(500 + seed);

            let full = new_wallet(&owner, look_ahead).await;
            watch(&full, &watched).await;
            scan_to_tip(&full, &chain).await;

            // Scans part of the way, with a payment on record for some of
            // the coins the next block spends.
            let wallet = new_wallet(&owner, look_ahead).await;
            watch(&wallet, &watched).await;
            let mut sent = vec![];
            for height in 0..blocks / 2 + numbers.below(blocks / 2) {
                let block = &chain.blocks[height as usize];
                let inputs = &block.kernel.body.transaction_kernel().inputs;
                let spent = inputs.iter().map(|input| input.absolute_indices);
                let spent: HashSet<_> = spent.collect();
                for utxo in wallet.get_utxos().await.unwrap() {
                    let coin = utxo.recovery_data;
                    if spent.contains(&coin.abs_i()) && numbers.chance(60) {
                        let txid = format!("payment {}", sent.len());
                        record_send(&wallet, &chain, &txid, &coin).await;
                        sent.push((coin, txid));
                    }
                }
                if height + 1 < blocks / 2 || numbers.chance(50) {
                    wallet.update_new_tip(block).await.unwrap();
                } else {
                    // The payments of this block stay awaiting confirmation.
                    break;
                }
            }
            assert!(!sent.is_empty(), "history {seed} must hold a sent payment");

            let mut restore = None;
            let mut rescans = 0;
            for _ in 0..8 {
                let (tip, _) = wallet.get_tip().await.unwrap().unwrap();
                let from = if numbers.chance(25) {
                    0
                } else {
                    numbers.below(tip + 1)
                };
                let digest = chain.blocks[from as usize].hash;
                let fast = numbers.chance(50);
                wallet.rescan_from(from, digest, fast).await.unwrap();
                restore = None;
                rescans += u64::from(from < tip);

                for _ in 0..numbers.below(30) {
                    turn(&wallet, &chain, &mut restore).await;
                }
            }
            assert!(rescans > 3, "history {seed} must roll back");
            assert!(
                !chain.fetched().is_empty(),
                "history {seed} must restore through the index"
            );

            let mut turns = 0;
            while turn(&wallet, &chain, &mut restore).await {
                turns += 1;
                assert!(turns < 1_000, "history {seed}: the scan must end");
            }

            assert_eq!(
                snapshot(&full).await,
                snapshot(&wallet).await,
                "history {seed}"
            );
            let verdict = SpentCheck::default().at_tip(&wallet, &chain).await.unwrap();
            assert_eq!(SpentVerdict::Clean, verdict, "history {seed}");
            for (coin, txid) in &sent {
                assert_eq!(
                    Some(txid.clone()),
                    held(&wallet, coin).await.spent_txid,
                    "history {seed}, {txid}"
                );
            }
            assert!(wallet.get_pending_transactions().await.unwrap().is_empty());
            assert_eq!(0, parked_inputs(&wallet).await, "history {seed}");
        }
    }

    /// A restart between any two steps of a scan, of a restore or of a
    /// rescan, and a reorganisation no deeper than the handover margin, leave
    /// the wallet as one scan of the blocks that stayed does.
    #[tokio::test]
    async fn restarts_and_a_reorganisation_end_as_one_full_scan_does() {
        for seed in 0..3 {
            let owner = entropy(10 * seed + 2);
            let watched = entropy(10 * seed + 6).nth_viewing_address_key(0);
            let look_ahead = 2 + seed % 4;
            let shared = 50 + 10 * (seed % 3);
            let depth = [1, HANDOVER_MARGIN, 4][seed as usize];
            let history = |blocks, branch| {
                let fork = Some((shared, branch));
                random_history(seed, &owner, &watched, look_ahead, blocks, 0, fork)
            };
            let orphaned = history(shared + depth, 1);
            let chain = history(shared + depth + 3 + 2 * seed, 2);
            let last_shared = shared as usize;
            assert_eq!(
                orphaned.blocks[last_shared].hash,
                chain.blocks[last_shared].hash
            );
            assert_ne!(
                orphaned.blocks[last_shared + 1].hash,
                chain.blocks[last_shared + 1].hash
            );
            let mut numbers = Numbers(900 + seed);

            let full = new_wallet(&owner, look_ahead).await;
            watch(&full, &watched).await;
            scan_to_tip(&full, &chain).await;

            let database = test_wallet_db().await;
            let mut wallet = open_wallet(&owner, look_ahead, 0, &database).await;
            let premine =
                SyncState::check_premine_for_tests(Network::Main, &wallet.all_known_keys());
            wallet.add_expected_utxo(premine).await.unwrap();
            watch(&wallet, &watched).await;

            // Scans part of the shared blocks, with a payment on record for
            // some of the coins the next block spends.
            let mut sent = vec![];
            for height in 0..shared / 2 + numbers.below(shared / 2) {
                let block = &orphaned.blocks[height as usize];
                let inputs = &block.kernel.body.transaction_kernel().inputs;
                let spent = inputs.iter().map(|input| input.absolute_indices);
                let spent: HashSet<_> = spent.collect();
                for utxo in wallet.get_utxos().await.unwrap() {
                    let coin = utxo.recovery_data;
                    if spent.contains(&coin.abs_i()) && numbers.chance(60) {
                        let txid = format!("payment {}", sent.len());
                        record_send(&wallet, &orphaned, &txid, &coin).await;
                        sent.push((coin, txid));
                    }
                }
                wallet.update_new_tip(block).await.unwrap();
            }

            let mut node = &orphaned;
            let mut restore = None;
            let (mut restarts, mut rescans) = (0, 0);
            for round in 0..12 {
                if round == 6 {
                    // The node moves to the other branch, with the wallet on
                    // a block of the first. A restore asked for that high is
                    // above the handover height and ends at its first step.
                    // The scan then rolls back to the last block they share.
                    while wallet.get_tip().await.unwrap().unwrap().0 <= shared {
                        assert!(turn(&wallet, node, &mut restore).await);
                    }
                    if wallet.restore_pending().await.unwrap() {
                        turn(&wallet, node, &mut restore).await;
                    }
                    assert!(!wallet.restore_pending().await.unwrap());
                    roll_back(&wallet, &chain, shared, RollBack::Fork).await;
                    restore = None;
                    node = &chain;
                }

                let (tip, _) = wallet.get_tip().await.unwrap().unwrap();
                if numbers.chance(60) {
                    let from = numbers.below(tip + 1);
                    let digest = node.blocks[from as usize].hash;
                    let fast = numbers.chance(50);
                    wallet.rescan_from(from, digest, fast).await.unwrap();
                    restore = None;
                    rescans += u64::from(from < tip);
                }
                for _ in 0..numbers.below(25) {
                    if numbers.chance(12) {
                        // Nothing is kept but the database.
                        wallet.pool.close().await;
                        wallet = open_wallet(&owner, look_ahead, 0, &database).await;
                        restore = None;
                        restarts += 1;
                    }
                    turn(&wallet, node, &mut restore).await;
                }
            }
            assert!(restarts > 2, "history {seed} must restart");
            assert!(rescans > 2, "history {seed} must roll back");

            let mut turns = 0;
            while turn(&wallet, &chain, &mut restore).await {
                turns += 1;
                assert!(turns < 1_000, "history {seed}: the scan must end");
            }

            // A key index that an orphaned block raised stays raised.
            let scanned_once = snapshot(&full).await;
            let mut scanned = snapshot(&wallet).await;
            let indices = scanned.key_indices.iter().zip(&scanned_once.key_indices);
            for ((in_memory, stored), (once, _)) in indices {
                assert_eq!(in_memory, stored, "history {seed}");
                assert!(stored >= once, "history {seed}");
            }
            scanned.key_indices.clone_from(&scanned_once.key_indices);
            assert_eq!(scanned_once, scanned, "history {seed}");
            let verdict = SpentCheck::default().at_tip(&wallet, &chain).await.unwrap();
            assert_eq!(SpentVerdict::Clean, verdict, "history {seed}");
            for (coin, txid) in &sent {
                assert_eq!(
                    Some(txid.clone()),
                    held(&wallet, coin).await.spent_txid,
                    "history {seed}, {txid}"
                );
            }
            assert!(wallet.get_pending_transactions().await.unwrap().is_empty());
            assert_eq!(0, parked_inputs(&wallet).await, "history {seed}");
        }
    }

    /// One coin on address 0, one on each of the next 60 addresses, 60 sends
    /// that each spend one of those and pay change to the next change key,
    /// and then the first coin spent. A change key comes within the
    /// look-ahead only when the sends before it are known.
    #[tokio::test]
    async fn sixty_sends_and_then_the_first_coin() {
        let owner = WalletEntropy::devnet_wallet();
        let mut chain = Chain::new();
        let mut named = vec![0];

        let mut coins = vec![];
        for key_index in 0..=60 {
            let payment = chain.payment(&owner.nth_spending_key(KeyType::Generation, key_index));
            coins.extend(chain.add_block(&[payment], &[]));
            named.push(chain.height());
            chain.add_empty(key_index % 3);
        }
        for send in 1..=60 {
            let change = chain.payment(&owner.nth_spending_key(KeyType::Symmetric, send));
            chain.add_block(&[change], &[coins[send as usize].abs_i()]);
            named.push(chain.height());
            chain.add_empty(send % 2);
        }
        let change = chain.payment(&owner.nth_spending_key(KeyType::Symmetric, 61));
        chain.add_block(&[change], &[coins[0].abs_i()]);
        named.push(chain.height());
        chain.add_empty(15);
        named.push(chain.height() - HANDOVER_MARGIN);

        let full = new_wallet(&owner, 25).await;
        scan_to_tip(&full, &chain).await;

        let fast = new_wallet(&owner, 25).await;
        assert_eq!(Ending::HandedOver, restore(&fast, &chain).await);
        assert_eq!(named, chain.fetched(), "the blocks that matter, in order");
        assert_eq!((124, 228), (named.len(), chain.blocks.len()));
        scan_to_tip(&fast, &chain).await;

        assert_eq!(snapshot(&full).await, snapshot(&fast).await);

        // The premine coin and the change coins are left, the rest is spent.
        let utxos = fast.get_utxos().await.unwrap();
        assert_eq!(1 + 61 + 61, utxos.len());
        let spent = utxos.iter().filter(|utxo| utxo.spent_in_block.is_some());
        assert_eq!(61, spent.count());
        assert_eq!(62, fast.ephemeral_key_index(KeyType::Symmetric));
        assert_eq!(61, fast.ephemeral_key_index(KeyType::Generation));
    }

    #[tokio::test]
    async fn hands_over_ten_blocks_below_the_tip() {
        let owner = entropy(21);
        let mut chain = Chain::new();
        chain.add_empty(2);
        let early = chain.pay_generation(&owner, 0);
        chain.add_empty(20);
        let late = chain.pay_generation(&owner, 1);
        chain.add_empty(4);
        let handover = chain.height() - HANDOVER_MARGIN;
        assert!(early < handover && handover < late);

        let full = new_wallet(&owner, 25).await;
        scan_to_tip(&full, &chain).await;

        let fast = new_wallet(&owner, 25).await;
        assert_eq!(Ending::HandedOver, restore(&fast, &chain).await);
        assert_eq!(vec![0, early, handover], chain.fetched());
        let handover_block = &chain.blocks[handover as usize];
        assert_eq!(
            Some((handover, handover_block.hash)),
            fast.get_tip().await.unwrap()
        );
        assert_eq!(1, fast.get_utxos().await.unwrap().len());
        assert!(!fast.restore_pending().await.unwrap());
        assert_eq!(
            Some(RestoreMarker {
                stage: RestoreStage::Verify,
                skipped: true,
                skipped_from: Some(1),
            }),
            fast.restore_marker().await.unwrap()
        );

        // The normal scan goes on from the next block, with its fork check.
        scan_to_tip(&fast, &chain).await;
        assert_eq!(snapshot(&full).await, snapshot(&fast).await);
        assert_eq!(2, fast.get_utxos().await.unwrap().len());
    }

    #[tokio::test]
    async fn a_wallet_near_the_tip_has_nothing_to_restore() {
        let owner = entropy(22);
        let mut chain = Chain::new();
        chain.add_empty(30);

        let wallet = open_wallet(&owner, 25, 25, &test_wallet_db().await).await;
        assert_eq!(Ending::HandedOver, restore(&wallet, &chain).await);
        assert!(chain.fetched().is_empty());
        assert_eq!(None, wallet.restore_marker().await.unwrap());
        assert_eq!(25, wallet.start_height().await.unwrap());
    }

    #[tokio::test]
    async fn goes_on_after_a_restart() {
        let owner = entropy(31);
        let watched = entropy(35).nth_viewing_address_key(0);
        let chain = random_history(77, &owner, &watched, 3, 90, 6, None);

        let full = new_wallet(&owner, 3).await;
        watch(&full, &watched).await;
        scan_to_tip(&full, &chain).await;

        let database = test_wallet_db().await;
        let fast = open_wallet(&owner, 3, 0, &database).await;
        watch(&fast, &watched).await;
        ask_fast(&fast).await;
        let Seeded::Ready(mut running) = FastRestore::seed(&fast, &chain).await.unwrap() else {
            panic!("the history must name blocks");
        };
        for _ in 0..9 {
            let step = running.step(&fast, &chain).await.unwrap();
            assert!(matches!(step, Step::Scanned(_)));
        }
        let stopped_at = fast.get_tip().await.unwrap().unwrap().0;
        drop(running);
        fast.pool.close().await;

        // Nothing is kept but the database.
        let fast = open_wallet(&owner, 3, 0, &database).await;
        assert!(fast.restore_pending().await.unwrap());
        assert_eq!(stopped_at + 1, fast.start_height().await.unwrap());
        let Seeded::Ready(mut running) = FastRestore::seed(&fast, &chain).await.unwrap() else {
            panic!("blocks must be left to scan");
        };
        while let Step::Scanned(_) = running.step(&fast, &chain).await.unwrap() {}
        assert!(!fast.restore_pending().await.unwrap());
        scan_to_tip(&fast, &chain).await;

        assert_eq!(snapshot(&full).await, snapshot(&fast).await);
        let fetched = chain.fetched();
        assert!(
            fetched.is_sorted_by(|a, b| a < b),
            "no block twice: {fetched:?}"
        );
    }

    #[tokio::test]
    async fn rescan_from_a_height_restores_from_there() {
        let owner = entropy(41);
        let mut chain = Chain::new();
        chain.add_empty(4);
        let payment = chain.payment(&owner.nth_spending_key(KeyType::Generation, 0));
        let spent_later = chain.add_block(&[payment], &[]).remove(0);
        chain.add_empty(6);
        chain.pay_generation(&owner, 1);
        chain.add_empty(17);
        let change = chain.payment(&owner.nth_spending_key(KeyType::Symmetric, 1));
        chain.add_block(&[change], &[spent_later.abs_i()]);
        let spend = chain.height();
        chain.add_empty(9);
        let received = chain.pay_generation(&owner, 2);
        chain.add_empty(20);

        let full = new_wallet(&owner, 25).await;
        scan_to_tip(&full, &chain).await;

        // As a Rescan from block 20 with the fast choice leaves the wallet.
        let wallet = new_wallet(&owner, 25).await;
        scan_to_tip(&wallet, &chain).await;
        wallet
            .rescan_from(20, chain.blocks[20].hash, true)
            .await
            .unwrap();
        assert!(wallet.restore_pending().await.unwrap());
        let kept = wallet.get_utxos().await.unwrap();
        assert_eq!(2, kept.len());
        assert!(kept.iter().all(|utxo| utxo.spent_in_block.is_none()));

        let Seeded::Ready(mut running) = FastRestore::seed(&wallet, &chain).await.unwrap() else {
            panic!("blocks above 20 must be named");
        };
        while let Step::Scanned(_) = running.step(&wallet, &chain).await.unwrap() {}

        // The spend of the coin kept from before the rescan is found too.
        let handover = chain.height() - HANDOVER_MARGIN;
        assert_eq!(vec![spend, received, handover], chain.fetched());
        scan_to_tip(&wallet, &chain).await;
        assert_eq!(snapshot(&full).await, snapshot(&wallet).await);
    }

    /// An address watched from part of the way on counts from the first
    /// block not scanned yet, as in a full scan.
    #[tokio::test]
    async fn an_address_watched_part_of_the_way_is_asked_about() {
        let owner = entropy(121);
        let watched = entropy(125).nth_viewing_address_key(0);
        let mut chain = Chain::new();
        chain.add_empty(2);
        let payment = chain.payment(&SpendingKey::from(watched));
        let coin = chain.add_block(&[payment], &[]).remove(0);
        let paid = chain.height();
        chain.add_empty(2);
        let own = chain.pay_generation(&owner, 0);
        chain.add_empty(3);
        chain.add_block(&[], &[coin.abs_i()]);
        let spent = chain.height();
        chain.add_empty(20);

        let full = new_wallet(&owner, 25).await;
        full.update_new_tip(&chain.blocks[0]).await.unwrap();
        watch(&full, &watched).await;
        scan_to_tip(&full, &chain).await;

        let fast = new_wallet(&owner, 25).await;
        ask_fast(&fast).await;
        let Seeded::Ready(mut running) = FastRestore::seed(&fast, &chain).await.unwrap() else {
            panic!("the first block must be queued");
        };
        let step = running.step(&fast, &chain).await.unwrap();
        assert_eq!(Step::Scanned(0), step);
        watch(&fast, &watched).await;
        while let Step::Scanned(_) = running.step(&fast, &chain).await.unwrap() {}

        let handover = chain.height() - HANDOVER_MARGIN;
        assert_eq!(vec![0, paid, own, spent, handover], chain.fetched());
        scan_to_tip(&fast, &chain).await;
        let restored = snapshot(&fast).await;
        assert_eq!(snapshot(&full).await, restored);
        assert_eq!(1, restored.watched_coins.len());
    }

    #[tokio::test]
    async fn a_node_without_the_index_gets_the_full_scan() {
        let owner = entropy(51);
        let mut chain = Chain::new();
        chain.add_empty(3);
        chain.pay_generation(&owner, 0);
        chain.add_empty(20);
        chain.indexed = false;

        let full = new_wallet(&owner, 25).await;
        scan_to_tip(&full, &chain).await;

        let fast = new_wallet(&owner, 25).await;
        assert_eq!(
            Ending::Fallback(Fallback::NoIndex),
            restore(&fast, &chain).await
        );
        assert!(chain.fetched().is_empty());
        assert_eq!(None, fast.restore_marker().await.unwrap());
        assert_eq!(0, fast.start_height().await.unwrap());

        scan_to_tip(&fast, &chain).await;
        assert_eq!(snapshot(&full).await, snapshot(&fast).await);
    }

    #[tokio::test]
    async fn a_full_flag_list_gives_way_to_the_full_scan() {
        let owner = entropy(61);
        let mut chain = Chain::new();
        chain.add_empty(3);
        chain.pay_generation(&owner, 0);
        chain.add_empty(20);
        // An address in as many blocks as the index lists for one flag.
        let busy = flag_of(&owner.nth_spending_key(KeyType::Generation, 0));
        let listed = (0..FLAG_LIST_CAP as u64).map(|i| 1_000_000 + i).collect();
        chain.padding.insert(busy, listed);

        let full = new_wallet(&owner, 25).await;
        scan_to_tip(&full, &chain).await;

        let fast = new_wallet(&owner, 25).await;
        assert_eq!(
            Ending::Fallback(Fallback::Capped),
            restore(&fast, &chain).await
        );
        assert!(chain.fetched().is_empty());
        assert_eq!(None, fast.restore_marker().await.unwrap());

        scan_to_tip(&fast, &chain).await;
        assert_eq!(snapshot(&full).await, snapshot(&fast).await);
    }

    /// A key whose list is full comes into the window part of the way. The
    /// wallet is right up to the block scanned last, and the normal scan
    /// takes the rest.
    #[tokio::test]
    async fn a_full_list_found_later_ends_the_restore_there() {
        let owner = entropy(71);
        let mut chain = Chain::new();
        chain.add_empty(3);
        let first = chain.pay_generation(&owner, 2);
        chain.add_empty(5);
        chain.pay_generation(&owner, 3);
        chain.add_empty(20);
        // With a look-ahead of 2 the window is keys 0 to 2, until the first
        // payment brings in keys 3 and 4.
        let busy = flag_of(&owner.nth_spending_key(KeyType::Generation, 3));
        let listed = (0..FLAG_LIST_CAP as u64).map(|i| 1_000_000 + i).collect();
        chain.padding.insert(busy, listed);

        let full = new_wallet(&owner, 2).await;
        scan_to_tip(&full, &chain).await;

        let fast = new_wallet(&owner, 2).await;
        assert_eq!(
            Ending::Fallback(Fallback::Capped),
            restore(&fast, &chain).await
        );
        assert_eq!(vec![0, first], chain.fetched());
        assert_eq!(first + 1, fast.start_height().await.unwrap());
        let marker = fast.restore_marker().await.unwrap();
        assert_eq!(Some(RestoreStage::Verify), marker.map(|m| m.stage));

        scan_to_tip(&fast, &chain).await;
        assert_eq!(snapshot(&full).await, snapshot(&fast).await);
        assert_eq!(2, fast.get_utxos().await.unwrap().len());
    }

    /// 1,604 flags go out in questions of 1,000 at most, which the chain
    /// checks. Two lists that are long only together are not taken for a
    /// full one.
    #[tokio::test]
    async fn questions_are_split_and_long_answers_looked_into() {
        let owner = entropy(81);
        let mut chain = Chain::new();
        chain.add_empty(3);
        let paid = chain.pay_generation(&owner, 300);
        chain.add_empty(20);
        for (key_index, base) in [(1, 1_000_000), (2, 2_000_000)] {
            let flag = flag_of(&owner.nth_spending_key(KeyType::Generation, key_index));
            let listed = (0..FLAG_LIST_CAP as u64 * 3 / 5)
                .map(|i| base + i)
                .collect();
            chain.padding.insert(flag, listed);
        }

        let fast = new_wallet(&owner, 400).await;
        assert_eq!(Ending::HandedOver, restore(&fast, &chain).await);
        let handover = chain.height() - HANDOVER_MARGIN;
        assert_eq!(vec![0, paid, handover], chain.fetched());
        assert_eq!(1, fast.get_utxos().await.unwrap().len());
    }

    /// A send with no change, in a block the index does not report: nothing
    /// names the block, and the coin stays unspent until the spent check.
    #[tokio::test]
    async fn a_spend_the_index_lost_is_found_by_the_spent_check() {
        let owner = entropy(91);
        let mut chain = Chain::new();
        chain.add_empty(3);
        let payment = chain.payment(&owner.nth_spending_key(KeyType::Generation, 0));
        let coin = chain.add_block(&[payment], &[]).remove(0);
        let confirmed = chain.height();
        chain.add_empty(4);
        chain.pay_generation(&owner, 1);
        chain.add_empty(2);
        chain.add_block(&[], &[coin.abs_i()]);
        chain.unreported.insert(coin.abs_i());
        chain.add_empty(20);

        let full = new_wallet(&owner, 25).await;
        scan_to_tip(&full, &chain).await;

        let fast = new_wallet(&owner, 25).await;
        assert_eq!(Ending::HandedOver, restore(&fast, &chain).await);
        scan_to_tip(&fast, &chain).await;
        assert_ne!(snapshot(&full).await, snapshot(&fast).await);

        // The first sight of a spent coin proves nothing, and neither does a
        // second one at the same tip.
        let mut check = SpentCheck::default();
        for _ in 0..2 {
            let verdict = check.at_tip(&fast, &chain).await.unwrap();
            assert_eq!(SpentVerdict::Waiting, verdict);
        }

        chain.add_empty(1);
        scan_to_tip(&full, &chain).await;
        scan_to_tip(&fast, &chain).await;
        let verdict = check.at_tip(&fast, &chain).await.unwrap();
        let digest = chain.blocks[confirmed as usize].hash;
        assert_eq!(
            SpentVerdict::RollBack {
                height: confirmed,
                digest
            },
            verdict
        );

        assert!(fast.roll_back_to_rescan(confirmed, digest).await.unwrap());
        assert_eq!(None, fast.restore_marker().await.unwrap());
        scan_to_tip(&fast, &chain).await;
        assert_eq!(snapshot(&full).await, snapshot(&fast).await);
        let verdict = SpentCheck::default().at_tip(&fast, &chain).await.unwrap();
        assert_eq!(SpentVerdict::Clean, verdict);
    }

    /// The node can know a block before the wallet has scanned it. A coin
    /// spent there is spent on chain and unspent here for a moment.
    #[tokio::test]
    async fn a_spend_in_a_block_not_yet_scanned_is_no_miss() {
        let owner = entropy(101);
        let mut chain = Chain::new();
        chain.add_empty(3);
        let payment = chain.payment(&owner.nth_spending_key(KeyType::Generation, 0));
        let coin = chain.add_block(&[payment], &[]).remove(0);
        chain.add_empty(20);

        let fast = new_wallet(&owner, 25).await;
        assert_eq!(Ending::HandedOver, restore(&fast, &chain).await);
        scan_to_tip(&fast, &chain).await;

        let mut check = SpentCheck::default();
        chain.add_block(&[], &[coin.abs_i()]);
        let verdict = check.at_tip(&fast, &chain).await.unwrap();
        assert_eq!(SpentVerdict::Waiting, verdict);

        scan_to_tip(&fast, &chain).await;
        let verdict = check.at_tip(&fast, &chain).await.unwrap();
        assert_eq!(SpentVerdict::Clean, verdict);
    }

    #[tokio::test]
    async fn the_choice_at_import_starts_a_restore_once() {
        let owner = entropy(111);
        let mut chain = Chain::new();
        chain.add_empty(1);

        let full_scan = new_wallet(&owner, 25).await;
        full_scan.begin_chosen_restore().await.unwrap();
        assert_eq!(None, full_scan.restore_marker().await.unwrap());

        let config = WalletConfig {
            id: 0,
            key: owner,
            scan_config: ScanConfig {
                fast_restore: true,
                ..Default::default()
            },
            network: Network::Main,
        };
        let wallet = WalletState::new(config, &test_wallet_db().await)
            .await
            .unwrap();
        wallet.begin_chosen_restore().await.unwrap();
        assert!(wallet.restore_pending().await.unwrap());

        // Once a block is scanned the choice is used up.
        wallet.set_restore_marker(&wallet.pool, None).await.unwrap();
        scan_to_tip(&wallet, &chain).await;
        wallet.begin_chosen_restore().await.unwrap();
        assert_eq!(None, wallet.restore_marker().await.unwrap());
    }

    /// Records a payment that spends `coin`, as a send leaves it.
    async fn record_send(wallet: &WalletState, chain: &Chain, txid: &str, coin: &UtxoRecoveryData) {
        record_send_of(wallet, chain, txid, &[coin]).await;
    }

    /// Records a payment that spends `coins`, as a send leaves it.
    async fn record_send_of(
        wallet: &WalletState,
        chain: &Chain,
        txid: &str,
        coins: &[&UtxoRecoveryData],
    ) {
        let mut inputs = vec![];
        let mut ids = vec![];
        for coin in coins {
            let key = wallet.find_spending_key_for_utxo(&coin.utxo).unwrap();
            inputs.push(UnlockedUtxo::unlock(
                coin.utxo.clone(),
                key.lock_script_and_witness(),
                MsMembershipProof {
                    sender_randomness: coin.sender_randomness,
                    receiver_preimage: coin.receiver_preimage,
                    auth_path_aocl: MmrMembershipProof::new(vec![]),
                    aocl_leaf_index: coin.aocl_index,
                    target_chunks: ChunkDictionary::empty(),
                },
            ));
            ids.push(held(wallet, coin).await.id);
        }
        let details = TransactionDetails::new_without_coinbase(
            inputs,
            TxOutputList::default(),
            NativeCurrencyAmount::coins(0),
            Timestamp::now(),
            chain.mutator_set.clone(),
            Network::Main,
        );
        wallet
            .updater
            .add_transaction(txid.to_string(), details, ids, None)
            .await
            .unwrap();
    }

    /// The wallet's record of `coin`.
    async fn held(wallet: &WalletState, coin: &UtxoRecoveryData) -> UtxoDbData {
        let utxos = wallet.get_utxos().await.unwrap();
        utxos
            .into_iter()
            .find(|utxo| utxo.recovery_data == *coin)
            .expect("the wallet must hold the coin")
    }

    /// Rolls back to `height` and scans to the tip again, as a Rescan does.
    async fn rescan(wallet: &WalletState, chain: &Chain, height: u64) {
        let digest = chain.blocks[height as usize].hash;
        wallet.rescan_from(height, digest, false).await.unwrap();
        scan_to_tip(wallet, chain).await;
    }

    async fn roll_back(wallet: &WalletState, chain: &Chain, height: u64, cause: RollBack) {
        let mut tx = wallet.pool.begin().await.unwrap();
        let digest = chain.blocks[height as usize].hash;
        wallet
            .roll_back(&mut tx, height, digest, cause)
            .await
            .unwrap();
        tx.commit().await.unwrap();
    }

    /// A chain that pays the owner a coin in block 3 and is 5 blocks long.
    fn chain_with_a_coin(owner: &WalletEntropy) -> (Chain, UtxoRecoveryData) {
        let mut chain = Chain::new();
        chain.add_empty(2);
        let payment = chain.payment(&owner.nth_spending_key(KeyType::Generation, 0));
        let coin = chain.add_block(&[payment], &[]).remove(0);
        chain.add_empty(2);
        (chain, coin)
    }

    /// Appends a block that spends `coin` and pays change, then three more.
    fn confirm_send(chain: &mut Chain, owner: &WalletEntropy, coin: &UtxoRecoveryData) {
        let change = chain.payment(&owner.nth_spending_key(KeyType::Symmetric, 1));
        chain.add_block(&[change], &[coin.abs_i()]);
        chain.add_empty(3);
    }

    /// The ids of the coins held back for payments awaiting confirmation.
    async fn held_back(wallet: &WalletState) -> Vec<i64> {
        wallet.updater.get_pending_spent_utxos().await.unwrap()
    }

    async fn parked_inputs(wallet: &WalletState) -> i64 {
        sqlx::query("SELECT COUNT(*) FROM wallet_state_pending_inputs")
            .fetch_one(&wallet.pool)
            .await
            .unwrap()
            .get(0)
    }

    /// A rescan finds the coins of a sent payment again as new records. The
    /// payment must still be known as the one that spent them: History finds
    /// its recipient and fees through that.
    #[tokio::test]
    async fn a_rescan_keeps_which_payment_spent_a_coin() {
        let owner = entropy(121);
        let mut chain = Chain::new();
        chain.add_empty(2);
        let payments =
            [0, 1].map(|index| chain.payment(&owner.nth_spending_key(KeyType::Generation, index)));
        let mut coins = chain.add_block(&payments, &[]);
        let (other, coin) = (coins.remove(1), coins.remove(0));
        chain.add_empty(2);

        let wallet = new_wallet(&owner, 25).await;
        scan_to_tip(&wallet, &chain).await;
        record_send(&wallet, &chain, "payment", &coin).await;
        confirm_send(&mut chain, &owner, &coin);
        // Spent by a payment this wallet has no record of.
        chain.add_block(&[], &[other.abs_i()]);
        scan_to_tip(&wallet, &chain).await;
        let sent = Some("payment".to_string());
        assert_eq!(sent, held(&wallet, &coin).await.spent_txid);

        // From above the coin's block its record stays, from below it is
        // made anew.
        for from in [4, 0] {
            let id = held(&wallet, &coin).await.id;
            rescan(&wallet, &chain, from).await;

            assert_eq!(from == 4, id == held(&wallet, &coin).await.id);
            assert_eq!(sent, held(&wallet, &coin).await.spent_txid);
            assert_eq!(None, held(&wallet, &other).await.spent_txid);
            assert!(held(&wallet, &other).await.spent_in_block.is_some());
            assert!(wallet.get_pending_transactions().await.unwrap().is_empty());
            assert_eq!(0, parked_inputs(&wallet).await);
        }
    }

    /// A payment that spends a coin below the start of a rescan and one above
    /// it keeps both, awaiting confirmation and confirmed, also where a
    /// second rescan starts before the first has ended.
    #[tokio::test]
    async fn a_rescan_between_the_coins_of_a_payment_keeps_both() {
        let owner = entropy(127);
        let mut chain = Chain::new();
        chain.add_empty(2);
        let payment = chain.payment(&owner.nth_spending_key(KeyType::Generation, 0));
        let below = chain.add_block(&[payment], &[]).remove(0);
        chain.add_empty(2);
        let payment = chain.payment(&owner.nth_spending_key(KeyType::Generation, 1));
        let above = chain.add_block(&[payment], &[]).remove(0);
        chain.add_empty(2);

        let wallet = new_wallet(&owner, 25).await;
        scan_to_tip(&wallet, &chain).await;
        record_send_of(&wallet, &chain, "payment", &[&below, &above]).await;
        let awaiting = vec!["payment".to_string()];
        let sent = Some("payment".to_string());

        // Block 5 lies between the two coins.
        roll_back(&wallet, &chain, 5, RollBack::Rescan).await;
        assert_eq!(
            vec![held(&wallet, &below).await.id],
            held_back(&wallet).await
        );
        assert_eq!(1, parked_inputs(&wallet).await);
        for from in [5, 0, 5] {
            rescan(&wallet, &chain, from).await;

            assert_eq!(awaiting, wallet.get_pending_transactions().await.unwrap());
            let mut ids = vec![];
            for coin in [&below, &above] {
                ids.push(held(&wallet, coin).await.id);
            }
            ids.sort_unstable();
            let mut kept = held_back(&wallet).await;
            kept.sort_unstable();
            assert_eq!(ids, kept, "from block {from}");
            assert_eq!(0, parked_inputs(&wallet).await, "from block {from}");
        }

        let change = chain.payment(&owner.nth_spending_key(KeyType::Symmetric, 1));
        chain.add_block(&[change], &[below.abs_i(), above.abs_i()]);
        chain.add_empty(3);
        scan_to_tip(&wallet, &chain).await;
        let full = snapshot(&wallet).await;
        for from in [5, 0, 5] {
            // A rollback with no block scanned after it, then the rescan.
            roll_back(&wallet, &chain, 7, RollBack::Rescan).await;
            rescan(&wallet, &chain, from).await;

            assert!(wallet.get_pending_transactions().await.unwrap().is_empty());
            assert!(held_back(&wallet).await.is_empty());
            for coin in [&below, &above] {
                let record = held(&wallet, coin).await;
                assert_eq!(sent, record.spent_txid, "from block {from}");
                assert!(record.spent_in_block.is_some(), "from block {from}");
            }
            assert_eq!(0, parked_inputs(&wallet).await, "from block {from}");
            assert_eq!(full, snapshot(&wallet).await, "from block {from}");
        }
    }

    /// A payment still awaiting confirmation stays through a rescan, holds
    /// its coin back once that is found again, and ends when it confirms.
    #[tokio::test]
    async fn a_rescan_keeps_a_payment_awaiting_confirmation() {
        let owner = entropy(122);
        let (mut chain, coin) = chain_with_a_coin(&owner);
        let wallet = new_wallet(&owner, 25).await;
        scan_to_tip(&wallet, &chain).await;
        record_send(&wallet, &chain, "payment", &coin).await;
        let awaiting = vec!["payment".to_string()];

        roll_back(&wallet, &chain, 0, RollBack::Rescan).await;
        assert_eq!(awaiting, wallet.get_pending_transactions().await.unwrap());
        assert!(held_back(&wallet).await.is_empty());

        scan_to_tip(&wallet, &chain).await;
        assert_eq!(awaiting, wallet.get_pending_transactions().await.unwrap());
        assert_eq!(
            vec![held(&wallet, &coin).await.id],
            held_back(&wallet).await
        );

        confirm_send(&mut chain, &owner, &coin);
        scan_to_tip(&wallet, &chain).await;
        assert!(wallet.get_pending_transactions().await.unwrap().is_empty());
        assert!(held_back(&wallet).await.is_empty());
        assert_eq!(
            awaiting.first(),
            held(&wallet, &coin).await.spent_txid.as_ref()
        );
    }

    /// After a fork a payment awaiting confirmation that spends a coin of the
    /// blocks left behind is forgotten, and the coin is free when it returns.
    #[tokio::test]
    async fn a_fork_forgets_a_payment_awaiting_confirmation() {
        let owner = entropy(123);
        let (chain, coin) = chain_with_a_coin(&owner);
        let wallet = new_wallet(&owner, 25).await;
        scan_to_tip(&wallet, &chain).await;
        record_send(&wallet, &chain, "payment", &coin).await;

        roll_back(&wallet, &chain, 0, RollBack::Fork).await;
        scan_to_tip(&wallet, &chain).await;

        assert!(wallet.get_pending_transactions().await.unwrap().is_empty());
        assert!(held_back(&wallet).await.is_empty());
        assert_eq!(0, parked_inputs(&wallet).await);
    }

    /// Forgetting a payment while a rescan has its coin's record deleted
    /// leaves the coin free when it is found again.
    #[tokio::test]
    async fn a_payment_forgotten_during_a_rescan_frees_its_coin() {
        let owner = entropy(124);
        let (chain, coin) = chain_with_a_coin(&owner);
        let wallet = new_wallet(&owner, 25).await;
        scan_to_tip(&wallet, &chain).await;
        record_send(&wallet, &chain, "payment", &coin).await;

        roll_back(&wallet, &chain, 0, RollBack::Rescan).await;
        assert_eq!(1, parked_inputs(&wallet).await);
        assert!(wallet.updater.end("payment", Ended::Freed).await.unwrap());

        scan_to_tip(&wallet, &chain).await;
        assert!(held_back(&wallet).await.is_empty());
    }

    /// A payment whose link names a coin record that is gone gets the link
    /// back from its own record at the next rescan, wherever that starts:
    /// below the coin's block, between it and the spend, or above both.
    #[tokio::test]
    async fn a_rescan_restores_links_an_earlier_one_dropped() {
        for from in [0, 4, 9] {
            let owner = entropy(125);
            let (mut chain, coin) = chain_with_a_coin(&owner);
            let wallet = new_wallet(&owner, 25).await;
            scan_to_tip(&wallet, &chain).await;
            record_send(&wallet, &chain, "payment", &coin).await;
            confirm_send(&mut chain, &owner, &coin);
            scan_to_tip(&wallet, &chain).await;
            assert_eq!(9, chain.height());

            // The coin found again as a new record, and the payment pointing
            // at the old one.
            let old_id = held(&wallet, &coin).await.id;
            roll_back(&wallet, &chain, 0, RollBack::Rescan).await;
            sqlx::query("DELETE FROM wallet_state_pending_inputs")
                .execute(&wallet.pool)
                .await
                .unwrap();
            sqlx::query(
                "INSERT INTO wallet_state_pending_ids (txid, utxo_id, finished) VALUES ('payment', ?, 1)",
            )
            .bind(old_id)
            .execute(&wallet.pool)
            .await
            .unwrap();
            scan_to_tip(&wallet, &chain).await;
            assert_eq!(None, held(&wallet, &coin).await.spent_txid);

            rescan(&wallet, &chain, from).await;

            assert_eq!(
                Some("payment".to_string()),
                held(&wallet, &coin).await.spent_txid,
                "rescan from {from}"
            );
            assert_eq!(0, parked_inputs(&wallet).await, "rescan from {from}");
        }
    }

    /// A rescan whose rollback deletes many coin records still reaches the
    /// restore marker: it reads the marker inside the rollback's transaction.
    #[tokio::test]
    async fn a_rescan_of_many_coins_can_ask_for_a_restore() {
        let owner = entropy(126);
        let (chain, coin) = chain_with_a_coin(&owner);
        let wallet = new_wallet(&owner, 25).await;
        scan_to_tip(&wallet, &chain).await;
        let mut record = held(&wallet, &coin).await;
        record.confirm_height = 4;
        let mut tx = wallet.pool.begin().await.unwrap();
        for _ in 0..12_000 {
            record.create(&mut *tx).await.unwrap();
        }
        tx.commit().await.unwrap();

        let digest = chain.blocks[3].hash;
        wallet.rescan_from(3, digest, true).await.unwrap();

        assert!(wallet.restore_pending().await.unwrap());
        assert_eq!(1, wallet.get_utxos().await.unwrap().len());
    }

    /// A payment awaiting confirmation whose coin a rescan does not find
    /// again is forgotten once the scan is past the blocks scanned before.
    /// One whose coin returns stays.
    #[tokio::test]
    async fn a_payment_whose_coin_does_not_return_is_forgotten() {
        let owner = entropy(127);
        let mut chain = Chain::new();
        chain.add_empty(2);
        let lost = chain.payment(&owner.nth_spending_key(KeyType::Generation, 0));
        let lost = chain.add_block(&[lost], &[]).remove(0);
        let kept = chain.payment(&owner.nth_spending_key(KeyType::Generation, 1));
        let kept = chain.add_block(&[kept], &[]).remove(0);
        chain.add_empty(2);
        let wallet = new_wallet(&owner, 25).await;
        scan_to_tip(&wallet, &chain).await;
        record_send(&wallet, &chain, "lost", &lost).await;
        record_send(&wallet, &chain, "kept", &kept).await;
        let scanned_to = chain.height();

        // Block 3, with the first coin, is not scanned again: so a fast scan
        // passes by a block that holds only a mining reward.
        roll_back(&wallet, &chain, 2, RollBack::Rescan).await;
        let block = &chain.blocks[4];
        let tip = wallet.get_tip().await.unwrap();
        wallet.apply_block(block, tip).await.unwrap();
        wallet.forget_stranded_payments().await.unwrap();
        assert_eq!(2, wallet.get_pending_transactions().await.unwrap().len());

        apply_from(&wallet, &chain, 5).await;
        assert_eq!(scanned_to, wallet.get_tip().await.unwrap().unwrap().0);
        wallet.forget_stranded_payments().await.unwrap();

        let awaiting = vec!["kept".to_string()];
        assert_eq!(awaiting, wallet.get_pending_transactions().await.unwrap());
        assert_eq!(
            vec![held(&wallet, &kept).await.id],
            held_back(&wallet).await
        );
        assert_eq!(0, parked_inputs(&wallet).await);
    }

    /// When two payments name one coin, the one made last counts as its
    /// spender, also after a rescan has made the coin's record anew.
    #[tokio::test]
    async fn the_later_of_two_payments_on_a_coin_stays_its_spender() {
        let owner = entropy(128);
        let (mut chain, coin) = chain_with_a_coin(&owner);
        let wallet = new_wallet(&owner, 25).await;
        scan_to_tip(&wallet, &chain).await;
        // Named against the order they are made in.
        record_send(&wallet, &chain, "b-earlier", &coin).await;
        record_send(&wallet, &chain, "a-later", &coin).await;
        confirm_send(&mut chain, &owner, &coin);
        scan_to_tip(&wallet, &chain).await;
        let later = Some("a-later".to_string());
        assert_eq!(later, held(&wallet, &coin).await.spent_txid);

        rescan(&wallet, &chain, 0).await;

        assert_eq!(later, held(&wallet, &coin).await.spent_txid);
    }

    /// A node that has just switched its index on answers before the index
    /// is filled. The restore does not trust it, and the full scan runs.
    #[tokio::test]
    async fn an_index_not_filled_yet_gives_way_to_the_full_scan() {
        let owner = entropy(129);
        let mut chain = Chain::new();
        chain.add_empty(3);
        chain.pay_generation(&owner, 0);
        chain.add_empty(20);
        let handover = chain.height() - HANDOVER_MARGIN;

        let full = new_wallet(&owner, 25).await;
        scan_to_tip(&full, &chain).await;

        // Only the first block is in the index.
        chain.filled_to = Some(0);
        let fast = new_wallet(&owner, 25).await;
        assert_eq!(
            Ending::Fallback(Fallback::Behind),
            restore(&fast, &chain).await
        );
        assert!(chain.fetched().is_empty());
        assert_eq!(None, fast.restore_marker().await.unwrap());
        scan_to_tip(&fast, &chain).await;
        assert_eq!(snapshot(&full).await, snapshot(&fast).await);

        // Filled to the handover height is enough: the blocks above it are
        // scanned one by one.
        chain.filled_to = Some(handover);
        let fast = new_wallet(&owner, 25).await;
        assert_eq!(Ending::HandedOver, restore(&fast, &chain).await);
        scan_to_tip(&fast, &chain).await;
        assert_eq!(snapshot(&full).await, snapshot(&fast).await);
    }

    /// The node lists only so many blocks for one addition record, the
    /// earliest. A block whose first record is in more blocks than that is
    /// still found in the index, by its other records.
    #[tokio::test]
    async fn a_record_listed_no_further_does_not_hide_its_block() {
        let owner = entropy(141);
        let (mut chain, _) = chain_with_a_coin(&owner);
        chain.add_empty(20);
        let handover = chain.height() - HANDOVER_MARGIN;
        let records = chain.blocks[handover as usize].all_addition_records();
        assert!(records.len() > 1);
        assert!(chain
            .by_record
            .get_mut(&records[0])
            .unwrap()
            .remove(&handover));

        assert_eq!(None, restore_obstacle(&chain, 1).await.unwrap());
        let wallet = new_wallet(&owner, 25).await;
        ask_fast(&wallet).await;
        let seeded = FastRestore::seed(&wallet, &chain).await.unwrap();
        assert!(matches!(seeded, Seeded::Ready(_)));

        // With none of its records listed the block is not in the index.
        for record in &records[1..] {
            chain.by_record.get_mut(record).unwrap().remove(&handover);
        }
        let obstacle = restore_obstacle(&chain, 1).await.unwrap();
        assert_eq!(Some(Fallback::Behind), obstacle);
    }

    /// A rescan asks this before it rolls anything back. Asked only by the
    /// restore itself, a node that cannot serve one would turn a fast rescan
    /// into a full one after the rollback.
    #[tokio::test]
    async fn a_node_that_cannot_serve_a_restore_is_known_up_front() {
        let mut chain = Chain::new();
        chain.add_empty(30);
        let handover = chain.height() - HANDOVER_MARGIN;
        assert_eq!(None, restore_obstacle(&chain, 1).await.unwrap());

        chain.filled_to = Some(handover - 1);
        let behind = Some(Fallback::Behind);
        assert_eq!(behind, restore_obstacle(&chain, 1).await.unwrap());
        assert_eq!(behind, restore_obstacle(&chain, handover).await.unwrap());
        // Above the handover height every block is scanned, and the index
        // is not asked.
        assert_eq!(None, restore_obstacle(&chain, handover + 1).await.unwrap());

        chain.indexed = false;
        let no_index = Some(Fallback::NoIndex);
        assert_eq!(no_index, restore_obstacle(&chain, 1).await.unwrap());
        assert_eq!(None, restore_obstacle(&chain, handover + 1).await.unwrap());
    }

    /// A rollback under a running restore stops it: its next block would
    /// leave the blocks between unscanned. A new restore then finds all.
    #[tokio::test]
    async fn a_rollback_under_a_restore_stops_it() {
        let owner = entropy(130);
        let mut chain = Chain::new();
        chain.add_empty(2);
        for key_index in 0..3 {
            chain.pay_generation(&owner, key_index);
            chain.add_empty(4);
        }
        chain.add_empty(20);

        let full = new_wallet(&owner, 25).await;
        scan_to_tip(&full, &chain).await;

        let fast = new_wallet(&owner, 25).await;
        ask_fast(&fast).await;
        let Seeded::Ready(mut running) = FastRestore::seed(&fast, &chain).await.unwrap() else {
            panic!("the payments must be named");
        };
        // Blocks 0, 3 and 8.
        for _ in 0..3 {
            running.step(&fast, &chain).await.unwrap();
        }
        assert_eq!(8, fast.get_tip().await.unwrap().unwrap().0);

        roll_back(&fast, &chain, 5, RollBack::Rescan).await;
        assert!(running.step(&fast, &chain).await.is_err());
        assert_eq!(5, fast.get_tip().await.unwrap().unwrap().0);

        assert_eq!(Ending::HandedOver, restore(&fast, &chain).await);
        scan_to_tip(&fast, &chain).await;
        assert_eq!(snapshot(&full).await, snapshot(&fast).await);
    }

    /// A rollback that lands while the scan has a block in hand stops that
    /// block: on top of the rolled back wallet it would leave the blocks
    /// between unscanned.
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn a_rollback_under_the_normal_scan_stops_its_block() {
        let owner = entropy(131);
        let (chain, _) = chain_with_a_coin(&owner);
        let last = chain.height() as usize;
        let full = new_wallet(&owner, 25).await;
        scan_to_tip(&full, &chain).await;

        let wallet = new_wallet(&owner, 25).await;
        for block in &chain.blocks[..last] {
            wallet.update_new_tip(block).await.unwrap();
        }

        // Not committed yet when the scan reads the tip.
        let mut tx = wallet.pool.begin().await.unwrap();
        let start = chain.blocks[0].hash;
        wallet
            .roll_back(&mut tx, 0, start, RollBack::Rescan)
            .await
            .unwrap();
        let scan = wallet.update_new_tip(&chain.blocks[last]);
        let commit = async {
            tokio::time::sleep(std::time::Duration::from_millis(300)).await;
            tx.commit().await.unwrap();
        };
        let (scanned, ()) = tokio::join!(scan, commit);

        assert!(scanned.is_err());
        assert_eq!(Some((0, start)), wallet.get_tip().await.unwrap());
        scan_to_tip(&wallet, &chain).await;
        assert_eq!(snapshot(&full).await, snapshot(&wallet).await);
    }

    /// A block is scanned only on top of the tip its caller decided on.
    #[tokio::test]
    async fn a_block_is_not_scanned_on_a_tip_that_moved() {
        let owner = entropy(132);
        let (chain, _) = chain_with_a_coin(&owner);
        let last = chain.height() as usize;
        let wallet = new_wallet(&owner, 25).await;
        for block in &chain.blocks[..last] {
            wallet.update_new_tip(block).await.unwrap();
        }
        let seen = wallet.get_tip().await.unwrap();
        roll_back(&wallet, &chain, 2, RollBack::Rescan).await;
        let rolled_back = wallet.get_tip().await.unwrap();

        let mut tx = wallet.pool.begin().await.unwrap();
        let scanned = wallet.scan_block(&mut tx, &chain.blocks[last], seen).await;
        drop(tx);

        assert!(scanned.is_err());
        assert_eq!(rolled_back, wallet.get_tip().await.unwrap());
    }

    /// A rescan is refused where it would lose something: from a block the
    /// scan has not reached, and while a payment is being sent.
    #[tokio::test]
    async fn a_rescan_is_refused_where_it_would_lose_something() {
        let owner = entropy(133);
        let (chain, _) = chain_with_a_coin(&owner);
        let digest = |height: u64| chain.blocks[height as usize].hash;

        // Nothing scanned yet, and the scan is to start at block 4.
        let fresh = open_wallet(&owner, 25, 4, &test_wallet_db().await).await;
        let refused = fresh.rescan_from(4, digest(4), false).await;
        assert!(matches!(
            refused,
            Err(RescanError::NotScanned { scanned_to: None })
        ));
        assert_eq!(4, fresh.start_height().await.unwrap());
        fresh.rescan_from(2, digest(2), false).await.unwrap();
        assert_eq!(3, fresh.start_height().await.unwrap());

        let wallet = new_wallet(&owner, 25).await;
        for block in &chain.blocks[..=3] {
            wallet.update_new_tip(block).await.unwrap();
        }
        let before = snapshot(&wallet).await;
        let tip = wallet.get_tip().await.unwrap();

        let refused = wallet.rescan_from(4, digest(4), true).await;
        assert!(matches!(
            refused,
            Err(RescanError::NotScanned {
                scanned_to: Some(3)
            })
        ));
        {
            let _sending = wallet.send_lock.lock().await;
            let refused = wallet.rescan_from(0, digest(0), true).await;
            assert!(matches!(refused, Err(RescanError::Sending)));
            // The rollback for a missed spend waits for the send too.
            assert!(!wallet.roll_back_to_rescan(0, digest(0)).await.unwrap());
        }
        assert_eq!(before, snapshot(&wallet).await);
        assert_eq!(tip, wallet.get_tip().await.unwrap());
        assert_eq!(None, wallet.restore_marker().await.unwrap());

        // The last block scanned is the highest start block.
        wallet.rescan_from(3, digest(3), true).await.unwrap();
        assert_eq!(tip, wallet.get_tip().await.unwrap());
        assert!(wallet.restore_pending().await.unwrap());
        wallet.rescan_from(0, digest(0), false).await.unwrap();
        assert_eq!(1, wallet.start_height().await.unwrap());
        assert!(!wallet.restore_pending().await.unwrap());
    }

    /// A randomness file can put a coin on record before the scan reaches the
    /// coin's block. The scan does not record the coin a second time.
    #[tokio::test]
    async fn a_coin_imported_ahead_of_the_scan_is_held_once() {
        let owner = entropy(134);
        let (chain, coin) = chain_with_a_coin(&owner);
        let full = new_wallet(&owner, 25).await;
        scan_to_tip(&full, &chain).await;

        let wallet = new_wallet(&owner, 25).await;
        wallet.update_new_tip(&chain.blocks[0]).await.unwrap();
        let imported = held(&full, &coin).await;
        let mut tx = wallet.pool.begin().await.unwrap();
        wallet.append_utxos(&mut tx, vec![imported]).await.unwrap();
        tx.commit().await.unwrap();
        scan_to_tip(&wallet, &chain).await;

        assert_eq!(snapshot(&full).await, snapshot(&wallet).await);
    }

    /// A payment with a link to a coin record that is gone has all its coins
    /// looked up again. One that kept its link is not linked a second time.
    #[tokio::test]
    async fn a_rescan_links_a_coin_to_a_payment_once() {
        let owner = entropy(135);
        let (mut chain, coin) = chain_with_a_coin(&owner);
        let wallet = new_wallet(&owner, 25).await;
        scan_to_tip(&wallet, &chain).await;
        record_send(&wallet, &chain, "payment", &coin).await;
        confirm_send(&mut chain, &owner, &coin);
        scan_to_tip(&wallet, &chain).await;
        sqlx::query(
            "INSERT INTO wallet_state_pending_ids (txid, utxo_id, finished) VALUES ('payment', -1, 1)",
        )
        .execute(&wallet.pool)
        .await
        .unwrap();

        // From above the coin's block: its record and its link stay.
        rescan(&wallet, &chain, 4).await;

        let links: i64 =
            sqlx::query("SELECT COUNT(*) FROM wallet_state_pending_ids WHERE txid = 'payment'")
                .fetch_one(&wallet.pool)
                .await
                .unwrap()
                .get(0);
        assert_eq!(1, links);
        let sent = Some("payment".to_string());
        assert_eq!(sent, held(&wallet, &coin).await.spent_txid);
    }

    /// The spent check is owed for the blocks a restore skipped. A rescan
    /// from below all of them reads every one again, and the node is not
    /// asked about the wallet's coins for it.
    #[tokio::test]
    async fn a_rescan_from_below_every_skipped_block_owes_no_spent_check() {
        let owner = entropy(136);
        let mut chain = Chain::new();
        chain.add_empty(29);
        chain.pay_generation(&owner, 0);
        chain.add_empty(30);
        let digest = |height: u64| chain.blocks[height as usize].hash;
        let owed = |stage| {
            Some(RestoreMarker {
                stage,
                skipped: true,
                skipped_from: Some(21),
            })
        };

        // A restore from block 21 on, cut short after its first block.
        let wallet = new_wallet(&owner, 25).await;
        for block in &chain.blocks[..=20] {
            wallet.update_new_tip(block).await.unwrap();
        }
        ask_fast(&wallet).await;
        let Seeded::Ready(mut running) = FastRestore::seed(&wallet, &chain).await.unwrap() else {
            panic!("the restore must start");
        };
        assert_eq!(
            Step::Scanned(30),
            running.step(&wallet, &chain).await.unwrap()
        );
        assert_eq!(
            owed(RestoreStage::Pending),
            wallet.restore_marker().await.unwrap()
        );

        // From above the first skipped block the check stays owed, through
        // another restore too.
        wallet.rescan_from(25, digest(25), true).await.unwrap();
        let Seeded::Ready(_) = FastRestore::seed(&wallet, &chain).await.unwrap() else {
            panic!("the restore must start");
        };
        assert_eq!(
            owed(RestoreStage::Pending),
            wallet.restore_marker().await.unwrap()
        );
        wallet.rescan_from(25, digest(25), false).await.unwrap();
        assert_eq!(
            owed(RestoreStage::Verify),
            wallet.restore_marker().await.unwrap()
        );

        wallet.rescan_from(20, digest(20), false).await.unwrap();
        assert_eq!(None, wallet.restore_marker().await.unwrap());
    }

    /// A node that is behind the wallet knows nothing of spends above its
    /// own tip, so its answer does not end the spent check.
    #[tokio::test]
    async fn a_node_that_is_behind_does_not_end_the_spent_check() {
        let owner = entropy(137);
        let (mut chain, _) = chain_with_a_coin(&owner);
        let wallet = new_wallet(&owner, 25).await;
        scan_to_tip(&wallet, &chain).await;

        chain.blocks.truncate(3);
        let verdict = SpentCheck::default().at_tip(&wallet, &chain).await;
        assert_eq!(SpentVerdict::Waiting, verdict.unwrap());
    }

    #[tokio::test]
    async fn no_question_to_the_node_outlives_a_stop() {
        let stop = CancellationToken::new();
        stop.cancel();
        let cache = BlockCacheImpl::new_memory(100);
        let blocks = FakeArchivalState::new(cache, Network::Main, None, stop);
        let source = NodeSource { blocks: &blocks };

        let errors = [
            blocks.prepare(1, 100).await.unwrap_err().to_string(),
            source.tip_height().await.unwrap_err().to_string(),
            source.block(1).await.unwrap_err().to_string(),
            source.heights_by_flags(&[]).await.unwrap_err().to_string(),
            source
                .heights_by_index_sets(&[])
                .await
                .unwrap_err()
                .to_string(),
            source
                .heights_by_addition_records(&[])
                .await
                .unwrap_err()
                .to_string(),
            source.are_spent(&[]).await.unwrap_err().to_string(),
        ];
        assert_eq!(["the scan was stopped"; 7], errors);
    }

    /// The index calls and a restore against a real node, with the chain's
    /// public data and a wallet that holds nothing. Run by hand:
    /// `FAST_RESTORE_NODE=<url> cargo test --lib -- --ignored against_a_node`
    #[tokio::test]
    #[ignore = "needs a node with the coin index"]
    async fn the_index_calls_hold_against_a_node() {
        let Ok(node) = std::env::var("FAST_RESTORE_NODE") else {
            panic!("FAST_RESTORE_NODE names no node");
        };
        rpc_client::node_rpc_client().set_rest_server(node);
        let cache = BlockCacheImpl::new_memory(100);
        let blocks = FakeArchivalState::new(cache, Network::Main, None, CancellationToken::new());
        let source = NodeSource { blocks: &blocks };

        let tip = source.tip_height().await.unwrap();
        let handover = tip - HANDOVER_MARGIN;
        assert_eq!(None, restore_obstacle(&source, 1).await.unwrap());

        // What the chain itself shows of recent blocks is found by the index.
        let (mut flags_seen, mut spends_seen, mut longest) = (0, 0, 0);
        for height in (handover - 40..=handover).rev() {
            let block = source.block(height).await.unwrap().unwrap();
            assert_eq!(height, u64::from(block.kernel.header.height));
            let kernel = block.kernel.body.transaction_kernel();

            let records = block.all_addition_records();
            for record in &records[..records.len().min(INDEX_BATCH)] {
                let named = source.heights_by_addition_records(&[*record]).await;
                let named = named.unwrap();
                assert!(named.contains(&height), "a record of block {height}");
                longest = longest.max(named.len());
            }

            let spends = kernel.inputs.iter().map(|input| input.absolute_indices);
            let spends = spends.take(INDEX_BATCH).collect_vec();
            if !spends.is_empty() {
                let named = source.heights_by_index_sets(&spends).await.unwrap();
                assert_eq!(vec![height], named, "spends of block {height}");
                let spent = source.are_spent(&spends).await.unwrap();
                assert_eq!(vec![true; spends.len()], spent);
                spends_seen += spends.len();
            }

            let flags = kernel.announcements.iter();
            let flags = flags.filter_map(|a| AnnouncementFlag::try_from(a).ok());
            for flag in flags.take(2) {
                let named = source.heights_by_flags(&[flag]).await.unwrap();
                assert!(named.contains(&height), "a flag of block {height}");
                longest = longest.max(named.len());
                flags_seen += 1;
            }
            if flags_seen >= 6 && spends_seen >= 6 {
                break;
            }
        }
        assert!(flags_seen > 0 && spends_seen > 0);
        eprintln!(
            "tip {tip}: {flags_seen} flags and {spends_seen} spends found, \
             the longest list names {longest} blocks"
        );

        // A coin that does not exist is neither spent nor named.
        let nowhere = UtxoRecoveryData {
            utxo: Utxo::new_native_currency(Digest::default(), NativeCurrencyAmount::coins(1)),
            sender_randomness: Tip5::hash(&tip),
            receiver_preimage: Tip5::hash(&(tip + 1)),
            aocl_index: 7,
        };
        let nowhere = [nowhere.abs_i()];
        assert_eq!(vec![false], source.are_spent(&nowhere).await.unwrap());
        let named = source.heights_by_index_sets(&nowhere).await.unwrap();
        assert!(named.is_empty());

        // A wallet with nothing on chain restores to the handover height and
        // passes the spent check.
        let now = std::time::SystemTime::now();
        let nanos = now
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let wallet = new_wallet(&entropy(nanos as u64 >> 8), 25).await;
        ask_fast(&wallet).await;
        let Seeded::Ready(mut running) = FastRestore::seed(&wallet, &source).await.unwrap() else {
            panic!("the restore must start");
        };
        assert_eq!(2, running.progress().total);
        assert_eq!(
            Step::Scanned(0),
            running.step(&wallet, &source).await.unwrap()
        );
        let ended = running.step(&wallet, &source).await.unwrap();
        assert_eq!(Step::Ended(Ending::HandedOver), ended);
        let (scanned_to, _) = wallet.get_tip().await.unwrap().unwrap();
        assert!(scanned_to >= handover);
        let verdict = SpentCheck::default().at_tip(&wallet, &source).await;
        assert_eq!(SpentVerdict::Clean, verdict.unwrap());
        eprintln!("an empty wallet restored to block {scanned_to}");
    }

    #[test]
    fn a_key_has_the_flag_of_its_address() {
        let owner = WalletEntropy::devnet_wallet();
        for (kind, flag) in KINDS.into_iter().zip([79, 80, 81, 82]) {
            let key = owner.nth_spending_key(kind, 3);
            assert_eq!(AnnouncementFlag::from(&key.to_address()), flag_of(&key));
            assert_eq!(BFieldElement::new(flag), flag_of(&key).flag);
        }
    }
}
