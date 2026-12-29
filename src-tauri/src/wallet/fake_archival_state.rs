use std::cmp::Ordering;
use std::collections::LinkedList;
use std::future::Future;
use std::io::Read;
use std::io::SeekFrom;
use std::io::Write;
use std::path::Path;
use std::path::PathBuf;
use std::range::Range;
use std::sync::Arc;
use std::sync::Mutex;
use std::time::Duration;

use anyhow::bail;
use anyhow::ensure;
use anyhow::Context;
use anyhow::Result;
use neptune_consensus::block::Block;
use neptune_primitives::network::Network;
use neptune_rpc_api::model::wallet::block::RpcWalletBlock;
use num_traits::Zero;
use serde::Deserialize;
use serde::Serialize;
use tokio::fs::File;
use tokio::io::AsyncReadExt;
use tokio::io::AsyncSeekExt;
use tokio::io::AsyncWriteExt;
use tokio::task::JoinHandle;
use tokio_util::sync::CancellationToken;
use tokio_util::sync::DropGuard;
use tracing::*;

use crate::rpc_client;
use crate::wallet::block_cache::BlockCache;
use crate::wallet::block_cache::BlockCacheImpl;
use crate::wallet::wallet_block::WalletBlock;

#[derive(Clone)]
pub(crate) struct FakeArchivalState {
    block_cache: Arc<BlockCacheImpl>,
    snapshot_reader: Arc<Option<SnapshotReader>>,
    network: Network,
    /// Cancelled to stop the scan.
    stop: CancellationToken,
    ahead: Arc<Mutex<Option<BatchAhead>>>,
}

/// A batch of blocks requested before the scan comes to it. Dropping this ends
/// the request.
struct BatchAhead {
    first_block: u64,
    /// None if the request failed or was ended.
    blocks: JoinHandle<Option<Vec<WalletBlock>>>,
    _cancel: DropGuard,
}

impl FakeArchivalState {
    pub(crate) fn new(
        cache: BlockCacheImpl,
        network: Network,
        snapshot_reader: Option<SnapshotReader>,
        stop: CancellationToken,
    ) -> Self {
        Self {
            block_cache: Arc::new(cache),
            snapshot_reader: Arc::new(snapshot_reader),
            network,
            stop,
            ahead: Arc::default(),
        }
    }

    /// Waits for an answer from the node. Fails once the scan is stopped.
    pub(crate) async fn unless_stopped<T>(&self, request: impl Future<Output = T>) -> Result<T> {
        self.stop
            .run_until_cancelled(request)
            .await
            .context("the scan was stopped")
    }

    /// Puts a batch of blocks in the cache, and requests the one after it to
    /// have it ready for the next call.
    pub(crate) async fn prepare(&self, first_block: u64, batch_size: u64) -> Result<()> {
        let last_block = first_block + batch_size - 1;

        // Genesis block is always available don't attempt to prepare it.
        let first_block = if first_block == 0 { 1 } else { first_block };
        let num_blocks = last_block + 1 - first_block;

        if self.is_cached(first_block, last_block).await? {
            debug!("Blocks {first_block} to {last_block} are in the cache already");
            return self.request_ahead(last_block + 1, batch_size).await;
        }

        if let Some(blocks) = self.read_block_from_snapshot(first_block, num_blocks).await {
            // add to temp cache as it is already in snapshot
            self.block_cache.add_blocks_temp(blocks.into_iter()).await?;
            return Ok(());
        }

        let blocks = match self.take_ahead(first_block).await? {
            Some(blocks) => blocks,
            None => {
                let request = rpc_client::node_rpc_client()
                    .request_block_by_height_range(first_block, num_blocks);
                self.unless_stopped(request).await??
            }
        };
        // Fewer blocks than asked for: the node has no more.
        if blocks.len() as u64 == num_blocks {
            self.request_ahead(last_block + 1, batch_size).await?;
        }
        for block in blocks {
            // Safe to stop here: a batch stored in part is requested again.
            ensure!(!self.stop.is_cancelled(), "the scan was stopped");
            self.block_cache.add_block(block).await?;
        }
        Ok(())
    }

    async fn is_cached(&self, first_block: u64, last_block: u64) -> Result<bool> {
        Ok(self.block_cache.has_block_by_height(first_block).await?
            && self.block_cache.has_block_by_height(last_block).await?)
    }

    /// Requests a batch in the background, unless it is cached or requested
    /// already.
    async fn request_ahead(&self, first_block: u64, batch_size: u64) -> Result<()> {
        if self
            .is_cached(first_block, first_block + batch_size - 1)
            .await?
        {
            return Ok(());
        }
        let mut ahead = self.ahead.lock().unwrap();
        if ahead
            .as_ref()
            .is_some_and(|ahead| ahead.first_block == first_block)
        {
            return Ok(());
        }

        let cancel = self.stop.child_token();
        let guard = cancel.clone().drop_guard();
        let blocks = tokio::spawn(async move {
            let request = rpc_client::node_rpc_client()
                .request_block_by_height_range(first_block, batch_size);
            cancel
                .run_until_cancelled(request)
                .await?
                .inspect_err(|e| {
                    debug!("Could not download the blocks ahead, from block {first_block}: {e:#}")
                })
                .ok()
        });
        *ahead = Some(BatchAhead {
            first_block,
            blocks,
            _cancel: guard,
        });
        Ok(())
    }

    /// Waits for the batch from `first_block` if it was requested ahead. None
    /// if it was not, if the request failed, or if the node had no blocks yet:
    /// it may have some by now.
    async fn take_ahead(&self, first_block: u64) -> Result<Option<Vec<WalletBlock>>> {
        let ahead = self.ahead.lock().unwrap().take();
        let Some(ahead) = ahead.filter(|ahead| ahead.first_block == first_block) else {
            return Ok(None);
        };
        let blocks = self.unless_stopped(ahead.blocks).await?;
        Ok(blocks.ok().flatten().filter(|blocks| !blocks.is_empty()))
    }

    pub(crate) fn drop_ahead(&self) {
        self.ahead.lock().unwrap().take();
    }

    async fn read_block_from_snapshot(
        &self,
        height: u64,
        batch_size: u64,
    ) -> Option<Vec<WalletBlock>> {
        if let Some(reader) = self.snapshot_reader.as_ref() {
            return reader
                .read_blocks(self.network, (height..height + batch_size).into())
                .await;
        }
        None
    }

    pub(crate) async fn get_block_by_height(&self, height: u64) -> Result<Option<WalletBlock>> {
        if height.is_zero() {
            let block: RpcWalletBlock = (&Block::genesis(self.network)).into();
            return Ok(Some(block.into()));
        }

        if let Some(block) = self.block_cache.get_block_by_height(height).await? {
            return Ok(Some(block.clone()));
        }

        let request = rpc_client::node_rpc_client().request_block(height);
        let result = self.unless_stopped(request).await??;
        if self.block_cache.is_persist() {
            if let Some(block) = &result {
                self.block_cache.add_block(block.clone()).await?;
            }
        }

        Ok(result)
    }

    pub(crate) async fn reset_to_height(&self, height: u64) -> Result<()> {
        self.drop_ahead();
        self.block_cache
            .delete_block_by_start_height(height + 1)
            .await?;
        Ok(())
    }

    /// Clears the cached blocks above `height` if the node says that the
    /// highest cached block is not on its chain.
    pub(crate) async fn clear_if_orphaned(&self, height: u64) -> Result<()> {
        let Some(highest) = self.block_cache.highest_block_hash().await? else {
            return Ok(());
        };
        let request = rpc_client::node_rpc_client().is_block_canonical(highest);
        let request = tokio::time::timeout(Duration::from_secs(5), request);
        let canonical = self
            .unless_stopped(request)
            .await?
            .context("the node did not answer in time")??;
        if !canonical {
            self.reset_to_height(height).await?;
        }
        Ok(())
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
struct BlockPosition {
    pub(crate) pos: u64,
    pub(crate) size: u64,
}

impl BlockPosition {
    const SIZE: usize = 16;

    fn to_le_bytes(&self) -> [u8; Self::SIZE] {
        let pos = self.pos.to_le_bytes();
        let size = self.size.to_le_bytes();
        [
            pos[0], pos[1], pos[2], pos[3], pos[4], pos[5], pos[6], pos[7], size[0], size[1],
            size[2], size[3], size[4], size[5], size[6], size[7],
        ]
    }

    fn from_le_bytes(bytes: [u8; Self::SIZE]) -> Self {
        let pos = u64::from_le_bytes([
            bytes[0], bytes[1], bytes[2], bytes[3], bytes[4], bytes[5], bytes[6], bytes[7],
        ]);
        let size = u64::from_le_bytes([
            bytes[8], bytes[9], bytes[10], bytes[11], bytes[12], bytes[13], bytes[14], bytes[15],
        ]);
        Self { pos, size }
    }
}
#[derive(Debug, Clone, PartialEq, Eq)]
struct SnapshotNetwork(Network);
impl SnapshotNetwork {
    fn to_byte(&self) -> u8 {
        match self.0 {
            Network::Main => 0,
            Network::TestnetMock => 1,
            Network::RegTest => 2,
            Network::Testnet(i) => i + 3,
            _ => todo!(),
        }
    }

    fn try_from_byte(bytes: u8) -> Result<Self> {
        Ok(Self(match bytes {
            0 => Network::Main,
            1 => Network::TestnetMock,
            2 => Network::RegTest,
            3 => Network::Testnet(0),
            _ => bail!("unknown network"),
        }))
    }
}

impl Ord for SnapshotNetwork {
    fn cmp(&self, other: &Self) -> Ordering {
        self.to_byte().cmp(&other.to_byte())
    }
}

impl PartialOrd for SnapshotNetwork {
    fn partial_cmp(&self, other: &Self) -> Option<Ordering> {
        Some(self.cmp(other))
    }
}

#[derive(Debug, Clone)]
struct SnapshotMetadata {
    pub(crate) range: Range<u64>,
    pub(crate) network: SnapshotNetwork,
    pub(crate) path: PathBuf,
}

impl SnapshotMetadata {
    async fn read_from_file(path: PathBuf) -> Result<Self> {
        let mut file = File::open(&path).await?;
        let mut buf = [0u8; 17];
        file.read_exact(&mut buf)
            .await
            .context("could not read its first bytes")?;
        let start = u64::from_le_bytes([
            buf[0], buf[1], buf[2], buf[3], buf[4], buf[5], buf[6], buf[7],
        ]);
        let end = u64::from_le_bytes([
            buf[8], buf[9], buf[10], buf[11], buf[12], buf[13], buf[14], buf[15],
        ]);
        let network = SnapshotNetwork::try_from_byte(buf[16])?;
        Ok(Self {
            path,
            range: (start..end).into(),
            network,
        })
    }

    async fn read_dict(&self, file: &mut File) -> Result<Vec<u8>> {
        let dict_pos = 17u64 + ((self.range.end - self.range.start) * BlockPosition::SIZE as u64);
        file.seek(SeekFrom::Start(dict_pos)).await?;
        let dict_size = file.read_u64_le().await?;
        let mut dict = vec![0u8; dict_size as usize];
        file.read_exact(&mut dict).await?;
        Ok(dict)
    }

    async fn write_metadata_and_place_holder(&self, file: &mut File) -> Result<()> {
        let start = self.range.start.to_le_bytes();
        let end = self.range.end.to_le_bytes();
        file.write_all(&start).await?;
        file.write_all(&end).await?;
        file.write_u8(self.network.to_byte()).await?;

        let placeholder = vec![0; BlockPosition::SIZE];
        for _ in self.range {
            file.write_all(&placeholder).await?;
        }

        Ok(())
    }

    async fn update_block_position(
        &self,
        file: &mut File,
        blocks: Vec<BlockPosition>,
    ) -> Result<()> {
        let seek_pos = file.seek(SeekFrom::Start(17)).await?; // Skip the metadata size u64
        ensure!(seek_pos == 17, "Seek failed to move to metadata position");
        for block in blocks.iter() {
            file.write_all(&block.to_le_bytes()).await?;
        }
        Ok(())
    }

    fn contains_block(&self, range: Range<u64>) -> bool {
        self.range.start <= range.start && self.range.end >= range.end
    }
}

// [size][vec<block_pos>][0][vec[block]]
pub(crate) async fn generate_snapshot(
    dir: &Path,
    network: Network,
    range: Range<u64>,
) -> Result<()> {
    let path = dir.join(format!(
        "neptune_{}_{}-{}.{}",
        network, range.start, range.end, SNAPSHOT_EXT
    ));

    let size = (range.end - range.start) as usize;

    let mut file = File::create(&path).await?;

    let metadata = SnapshotMetadata {
        path: path.clone(),
        range,
        network: SnapshotNetwork(network),
    };

    metadata.write_metadata_and_place_holder(&mut file).await?;

    let cache = BlockCacheImpl::new_memory(200);
    let state = FakeArchivalState::new(cache, network, None, CancellationToken::new());
    state.prepare(range.start, 100).await?;
    // Write block data and update positions

    let mut blocks = Vec::with_capacity(size);
    let mut block_sizes = Vec::with_capacity(size);
    for height in range {
        if (height - 1) % 100 == 0 {
            info!("Getting blocks for the snapshot, from block {height}");
            state.prepare(height, 100).await?;
        }
        let block = state
            .get_block_by_height(height)
            .await?
            .context("block not found")?;

        let mut buffer = bincode::serialize(&block)?;
        block_sizes.push(buffer.len());
        blocks.append(&mut buffer);
    }
    file.sync_all().await?;

    info!("Training the zstd dictionary of the snapshot");
    let dict = zstd::dict::from_continuous(&blocks, &block_sizes, 32 * 1024)?;
    file.write_u64_le(dict.len() as u64).await?;
    file.write_all(&dict).await?;
    file.sync_all().await?;

    info!("Writing the blocks of the snapshot");
    let mut cursor = 0;
    let mut block_positions = Vec::with_capacity(size);
    for block_size in block_sizes {
        let pos = file.stream_position().await?;
        let mut buffer = vec![];
        let mut encoder = zstd::Encoder::with_dictionary(&mut buffer, 17, &dict)?;
        encoder.write_all(&blocks[cursor..cursor + block_size])?;
        cursor += block_size;
        encoder.finish()?;
        let size = buffer.len() as u64;
        file.write_all(&buffer).await?;

        block_positions.push(BlockPosition { pos, size });
    }

    // Rewrite metadata with updated block positions
    metadata
        .update_block_position(&mut file, block_positions)
        .await?;

    file.sync_all().await?;

    info!("Wrote the snapshot to {}", path.display());

    Ok(())
}

const SNAPSHOT_EXT: &str = "snapshot";
#[derive(Default, Debug)]
pub(crate) struct SnapshotReader {
    snapshots: LinkedList<SnapshotMetadata>,
}

impl SnapshotReader {
    pub(crate) async fn new(dir: &PathBuf) -> Result<Self> {
        let mut snapshots = LinkedList::new();
        let mut read_dir = tokio::fs::read_dir(dir)
            .await
            .context("could not list the folder")?;
        while let Some(entry) = read_dir.next_entry().await? {
            let path = entry.path();
            if let Some(ext) = path.extension() {
                if ext == SNAPSHOT_EXT {
                    match SnapshotMetadata::read_from_file(path).await {
                        Ok(metadata) => snapshots.push_back(metadata),
                        Err(e) => warn!(
                            "Skipped snapshot {}, as it could not be read: {e:#}",
                            entry.file_name().to_string_lossy()
                        ),
                    }
                }
            }
        }

        debug!("Snapshot files found: {}", snapshots.len());

        Ok(Self { snapshots })
    }

    async fn read_blocks(&self, network: Network, range: Range<u64>) -> Option<Vec<WalletBlock>> {
        for metadata in &self.snapshots {
            if metadata.network == SnapshotNetwork(network) && metadata.contains_block(range) {
                debug!(
                    "Reading blocks {} to {} from snapshot {}",
                    range.start,
                    range.end - 1,
                    metadata.path.file_name().unwrap().to_string_lossy()
                );
                match Self::read_block_from_snapshot(metadata, range).await {
                    Ok(b) => return Some(b),
                    Err(e) => {
                        warn!(
                            "Could not read snapshot {}: {e:#}",
                            metadata.path.file_name().unwrap().to_string_lossy()
                        );
                    }
                }
            }
        }

        None
    }

    async fn read_block_from_snapshot(
        metadata: &SnapshotMetadata,
        range: Range<u64>,
    ) -> Result<Vec<WalletBlock>> {
        let mut file = File::open(&metadata.path)
            .await
            .context("open snapshot file")?;

        let dict = metadata
            .read_dict(&mut file)
            .await
            .context("read snapshot dict")?;
        let dict = Arc::new(dict);

        let mut blocks = Vec::with_capacity((range.end - range.start) as usize);
        for height in range {
            let block = Self::read_compressed_block(&mut file, dict.clone(), height).await?;
            blocks.push(block);
        }
        Ok(blocks)
    }

    async fn block_position(file: &mut File, height: u64) -> Result<BlockPosition> {
        file.seek(SeekFrom::Start(0)).await?;
        let start = file.read_u64_le().await?;
        let pos = 17u64 + ((height - start) * BlockPosition::SIZE as u64);
        file.seek(SeekFrom::Start(pos)).await?;
        let mut buf = [0u8; BlockPosition::SIZE];
        let _ = file.read_exact(&mut buf).await?;
        Ok(BlockPosition::from_le_bytes(buf))
    }

    async fn read_compressed_block(
        file: &mut File,
        dict: Arc<Vec<u8>>,
        height: u64,
    ) -> Result<WalletBlock> {
        let pos = Self::block_position(file, height)
            .await
            .context("get block position")?;
        file.seek(std::io::SeekFrom::Start(pos.pos))
            .await
            .context("seek to block position")?;

        let mut buffer = vec![0u8; pos.size as usize];
        file.read_exact(&mut buffer)
            .await
            .context("read compressed block")?;

        let block = tokio::task::spawn_blocking(move || -> Result<WalletBlock> {
            let mut decoder =
                zstd::Decoder::with_dictionary(&buffer[..], &dict).context("create decoder")?;

            let mut decoded = Vec::new();
            decoder.read_to_end(&mut decoded).context("decode block")?;
            let block =
                bincode::deserialize::<WalletBlock>(&decoded).context("deserialize block")?;
            Ok(block)
        })
        .await??;

        if Into::<u64>::into(block.kernel.header.height) == height {
            Ok(block)
        } else {
            bail!(
                "block height mismatch, {},{}",
                Into::<u64>::into(block.kernel.header.height),
                height
            )
        }
    }
}

#[cfg(test)]
mod tests {
    use std::time::Instant;

    use neptune_primitives::block_height::BlockHeight;
    use tracing_test::traced_test;

    use super::*;
    use crate::tests::snapshot_dir_path;

    #[traced_test]
    #[tokio::test]
    async fn a_snapshot_that_cannot_be_read_is_skipped_and_logged() {
        let dir = snapshot_dir_path().await;
        let mut header = [0u8; 17];
        header[8] = 5;
        std::fs::write(dir.join("good.snapshot"), header).unwrap();
        std::fs::write(dir.join("short.snapshot"), &header[..9]).unwrap();
        header[16] = 9;
        std::fs::write(dir.join("strange.snapshot"), header).unwrap();
        std::fs::write(dir.join("notes.txt"), "").unwrap();

        let reader = SnapshotReader::new(&dir).await.unwrap();
        assert_eq!(1, reader.snapshots.len());
        assert!(logs_contain(
            "Skipped snapshot short.snapshot, as it could not be read: could not read its first bytes"
        ));
        assert!(logs_contain(
            "Skipped snapshot strange.snapshot, as it could not be read: unknown network"
        ));
        assert!(!logs_contain("good.snapshot"));
        assert!(!logs_contain("notes.txt"));
    }

    #[traced_test]
    #[tokio::test]
    async fn test_snapshot_write_read() {
        // Requires main net server running on localhost, with rpc modules:
        // "wallet" and "network".
        rpc_client::node_rpc_client().set_rest_server("http://127.0.0.1:9797".to_string());

        let temp_snapshot_file_path = snapshot_dir_path().await;

        generate_snapshot(&temp_snapshot_file_path, Network::Main, Range::from(5..15))
            .await
            .unwrap();

        generate_snapshot(
            &temp_snapshot_file_path,
            Network::Main,
            Range::from(200..210),
        )
        .await
        .unwrap();

        let snapshot_reader = SnapshotReader::new(&temp_snapshot_file_path).await.unwrap();
        let cache = BlockCacheImpl::new_memory(25);
        let state = FakeArchivalState::new(
            cache,
            Network::Main,
            Some(snapshot_reader),
            CancellationToken::new(),
        );
        rpc_client::node_rpc_client().set_rest_server("https:/".to_string());

        let instant = Instant::now();
        state.prepare(5, 10).await.unwrap();
        info!("Prepare time: {:?}", instant.elapsed());

        let block = state.get_block_by_height(14).await.unwrap().unwrap();

        assert_eq!(block.kernel.header.height, BlockHeight::from(14));

        let block5 = state.get_block_by_height(5).await.unwrap().unwrap();
        assert_eq!(block5.kernel.header.height, BlockHeight::from(5));

        let instant = Instant::now();
        state.prepare(200, 10).await.unwrap();
        info!("Prepare time: {:?}", instant.elapsed());

        assert!(state.prepare(200, 11).await.is_err());

        let block206 = state.get_block_by_height(206).await.unwrap().unwrap();
        assert_eq!(block206.kernel.header.height, BlockHeight::from(206));
    }
}
