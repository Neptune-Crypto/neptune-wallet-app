use std::collections::HashSet;
use std::sync::Arc;

use anyhow::ensure;
use anyhow::Result;
use neptune_mutator_set::addition_record::AdditionRecord;
use neptune_mutator_set::removal_record::absolute_index_set::AbsoluteIndexSet;
use neptune_primitives::timestamp::Timestamp;
use neptune_wallet::transaction_details::TransactionDetails;
use neptune_wallet::twenty_first::tip5::Tip5;
use sqlx::sqlite::SqliteRow;
use sqlx::Row;
use sqlx::SqliteConnection;
use sqlx::SqlitePool;
use sqlx_migrator::Info;
use sqlx_migrator::Migrate;
use sqlx_migrator::Migrator;
use sqlx_migrator::Plan;
use tracing::*;

use super::UtxoRecoveryData;
use crate::config::Config;

impl super::WalletState {
    #[cfg(test)]
    pub(crate) async fn get_pending_transactions(&self) -> Result<Vec<String>> {
        self.updater.get_pending_transaction_ids().await
    }

    /// Stops waiting for a payment, so that its coins can be spent on
    /// anything. It stays on record: a block can still take it, and History
    /// then names it.
    pub(crate) async fn forget_tx(&self, txid: &str) -> Result<()> {
        ensure!(
            self.updater.end(txid, Ended::Freed).await?,
            "This payment no longer holds any coins. They are free already, or a block took them."
        );
        info!("Freed the coins of a payment");
        debug!("Transaction id of the payment that held them: {txid}");

        // The total grows if the payment did not count as dropped yet, so
        // refresh the accounts list's cached one. Best-effort, same as after a
        // send: the forget itself already succeeded.
        match self.get_all_balance().await {
            Ok((_available, _pending, total)) => {
                let config = crate::service::get_state::<Arc<Config>>();
                if let Err(e) = config
                    .update_wallet_balance(self.id, total.display_lossless())
                    .await
                {
                    warn!("Could not update the accounts list after freeing coins: {e:#}");
                }
            }
            Err(e) => warn!("Could not compute the balance after freeing coins: {e:#}"),
        }

        Ok(())
    }
}

struct CreatePendingTxMigration;

sqlx_migrator::sqlite_migration!(
    CreatePendingTxMigration,
    "wallet_state",
    "create_pengind_tx",
    sqlx_migrator::vec_box![],
    sqlx_migrator::vec_box![(
        "CREATE TABLE wallet_state_pending (
        id TEXT PRIMARY KEY,
        details BLOB NOT NULL,
        finished INTEGER NOT NULL DEFAULT 0
        )", //up
        "DROP TABLE wallet_state_pending" //down
    )]
);

struct CreatePendingTxDbIdsMigration;

sqlx_migrator::sqlite_migration!(
    CreatePendingTxDbIdsMigration,
    "wallet_state",
    "create_pengind_tx_dbids",
    sqlx_migrator::vec_box![],
    sqlx_migrator::vec_box![(
        "CREATE TABLE wallet_state_pending_ids (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        txid TEXT NOT NULL,
        utxo_id INTEGER NOT NULL,
        finished INTEGER NOT NULL DEFAULT 0
        )", //up
        "DROP TABLE wallet_state_pending_ids" //down
    )]
);

struct CreatePendingTxInputsMigration;

sqlx_migrator::sqlite_migration!(
    CreatePendingTxInputsMigration,
    "wallet_state",
    "create_pending_tx_inputs",
    sqlx_migrator::vec_box![],
    sqlx_migrator::vec_box![(
        // Which payment spends a coin, by the coin's absolute index set, while
        // a rollback has the coin's record deleted.
        "CREATE TABLE wallet_state_pending_inputs (
        txid TEXT NOT NULL,
        index_set TEXT NOT NULL,
        PRIMARY KEY (index_set, txid)
        )", //up
        "DROP TABLE wallet_state_pending_inputs" //down
    )]
);

struct AddPendingTxStateMigration;

sqlx_migrator::sqlite_migration!(
    AddPendingTxStateMigration,
    "wallet_state",
    "add_pending_tx_state",
    sqlx_migrator::vec_box![CreatePendingTxMigration],
    sqlx_migrator::vec_box![
        // Whether the node no longer has the payment.
        (
            "ALTER TABLE wallet_state_pending ADD COLUMN dropped INTEGER NOT NULL DEFAULT 0",
            "ALTER TABLE wallet_state_pending DROP COLUMN dropped"
        ),
        // Where the payment's age counts from, in milliseconds. A merge with
        // other payments makes it newer. NULL stands for its own timestamp.
        (
            "ALTER TABLE wallet_state_pending ADD COLUMN renewed_at INTEGER DEFAULT NULL",
            "ALTER TABLE wallet_state_pending DROP COLUMN renewed_at"
        ),
        // Why the wallet stopped waiting for a payment that no block took.
        (
            "ALTER TABLE wallet_state_pending ADD COLUMN ended TEXT DEFAULT NULL",
            "ALTER TABLE wallet_state_pending DROP COLUMN ended"
        ),
        // The payment that this one is another try of.
        (
            "ALTER TABLE wallet_state_pending ADD COLUMN replaces TEXT DEFAULT NULL",
            "ALTER TABLE wallet_state_pending DROP COLUMN replaces"
        )
    ]
);

/// Why the wallet stopped waiting for a payment that no block took.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) enum Ended {
    /// It got too old for any block.
    Expired,
    /// Another payment spends its coins.
    Replaced,
    /// The user wanted its coins back.
    Freed,
    /// It expired, and the user took it out of History.
    Removed,
}

impl Ended {
    pub(super) const fn as_str(self) -> &'static str {
        match self {
            Self::Expired => "expired",
            Self::Replaced => "replaced",
            Self::Freed => "freed",
            Self::Removed => "removed",
        }
    }
}

/// A payment that no block has taken yet.
pub(super) struct PendingPayment {
    pub(super) txid: String,
    pub(super) details: TransactionDetails,
    pub(super) input_ids: Vec<i64>,
    pub(super) dropped: bool,
    /// The age of the payment counts from here.
    pub(super) timestamp: Timestamp,
    pub(super) sent_again: bool,
}

impl PendingPayment {
    fn from_row(row: &SqliteRow, input_ids: Vec<i64>) -> Result<Self> {
        let details: TransactionDetails = bincode::deserialize(row.get("details"))?;
        let renewed_at = row
            .get::<Option<i64>, _>("renewed_at")
            .map(|renewed_at| renewed_at.try_into().map(Timestamp::millis))
            .transpose()?;

        Ok(Self {
            txid: row.get("id"),
            input_ids,
            dropped: row.get("dropped"),
            timestamp: renewed_at.map_or(details.timestamp, |at| at.max(details.timestamp)),
            sent_again: row.get::<Option<String>, _>("replaces").is_some(),
            details,
        })
    }

    pub(super) fn addition_records(&self) -> Vec<AdditionRecord> {
        self.details.tx_outputs.addition_records()
    }
}

/// Pending ids whose coin record is gone.
const ORPHANED: &str = "utxo_id NOT IN (SELECT id FROM wallet_state_utxos)";

fn index_set_key(index_set: &AbsoluteIndexSet) -> String {
    Tip5::hash(index_set).to_hex()
}

pub(crate) struct TransactionUpdater {
    pool: SqlitePool,
}

// upgrade transaction after new block
impl TransactionUpdater {
    pub(crate) async fn new(pool: SqlitePool) -> anyhow::Result<Self> {
        let updater = Self { pool };

        updater.migrate_tables().await?;
        Ok(updater)
    }

    pub(crate) async fn migrate_tables(&self) -> anyhow::Result<()> {
        let mut migrator = Migrator::default();
        // Adding migration can fail if another migration with same app and name and different values gets added
        // Adding migrations add its parents, replaces and not before as well
        migrator.add_migration(Box::new(CreatePendingTxMigration))?;
        migrator.add_migration(Box::new(CreatePendingTxDbIdsMigration))?;
        migrator.add_migration(Box::new(CreatePendingTxInputsMigration))?;
        migrator.add_migration(Box::new(AddPendingTxStateMigration))?;

        let mut conn = self.pool.acquire().await?;
        // use apply all to apply all pending migration
        migrator.run(&mut *conn, &Plan::apply_all()).await?;

        Ok(())
    }

    /// Records a payment that was sent. `replaces` is the one that it is
    /// another try of.
    pub(crate) async fn add_transaction(
        &self,
        tx_id: String,
        detail: TransactionDetails,
        input_ids: Vec<i64>,
        replaces: Option<&str>,
    ) -> Result<()> {
        let mut conn = self.pool.begin().await?;

        let detail = bincode::serialize(&detail)?;

        sqlx::query("INSERT INTO wallet_state_pending (id, details, replaces) VALUES (?, ?, ?)")
            .bind(&tx_id)
            .bind(&detail)
            .bind(replaces)
            .execute(&mut *conn)
            .await?;

        for utxo_id in input_ids {
            sqlx::query("INSERT INTO wallet_state_pending_ids (txid, utxo_id) VALUES (?, ?)")
                .bind(&tx_id)
                .bind(utxo_id)
                .execute(&mut *conn)
                .await?;
        }

        // At most one payment can spend a coin, so this one takes the place of
        // the dropped ones it shares a coin with.
        sqlx::query(
            "UPDATE wallet_state_pending SET finished = 1, ended = ?1 \
             WHERE (id = ?2 AND ended IS NOT NULL) \
             OR (id != ?3 AND finished = 0 AND dropped = 1 AND id IN \
             (SELECT txid FROM wallet_state_pending_ids WHERE utxo_id IN \
             (SELECT utxo_id FROM wallet_state_pending_ids WHERE txid = ?3)))",
        )
        .bind(Ended::Replaced.as_str())
        .bind(replaces)
        .bind(&tx_id)
        .execute(&mut *conn)
        .await?;
        // A block scanned since the broadcast can have spent its coins.
        sqlx::query(
            "UPDATE wallet_state_pending SET finished = 1 WHERE id = ?1 AND EXISTS \
             (SELECT 1 FROM wallet_state_pending_ids p JOIN wallet_state_utxos u \
             ON u.id = p.utxo_id WHERE p.txid = ?1 AND u.spent_in_block IS NOT NULL)",
        )
        .bind(&tx_id)
        .execute(&mut *conn)
        .await?;
        Self::finish_links(&mut conn).await?;

        conn.commit().await?;

        Ok(())
    }

    /// The payments that the wallet still waits for.
    pub(super) async fn get_pending_transactions(
        &self,
        tx: &mut SqliteConnection,
    ) -> Result<Vec<PendingPayment>> {
        let rows = sqlx::query("SELECT * FROM wallet_state_pending WHERE finished = 0")
            .fetch_all(&mut *tx)
            .await?;

        let mut result = vec![];
        for row in rows {
            let input_ids = Self::input_ids(tx, row.get("id")).await?;
            result.push(PendingPayment::from_row(&row, input_ids)?);
        }

        Ok(result)
    }

    /// The payments of [`Self::get_pending_transactions`] and those that
    /// expired, newest first, each with whether it expired.
    pub(super) async fn listed_payments(&self) -> Result<Vec<(PendingPayment, bool)>> {
        // No time of recording exists, so insertion order stands in.
        let rows = sqlx::query(
            "SELECT * FROM wallet_state_pending WHERE finished = 0 OR ended = ? \
             ORDER BY rowid DESC",
        )
        .bind(Ended::Expired.as_str())
        .fetch_all(&self.pool)
        .await?;

        let mut conn = self.pool.acquire().await?;
        let mut result = vec![];
        for row in rows {
            let expired = row.get::<bool, _>("finished");
            let input_ids = Self::input_ids(&mut conn, row.get("id")).await?;
            match PendingPayment::from_row(&row, input_ids) {
                Ok(payment) => result.push((payment, expired)),
                // A record written by another release may not be readable.
                Err(e) if expired => debug!("Could not read an expired payment: {e}"),
                Err(e) => return Err(e),
            }
        }

        Ok(result)
    }

    async fn input_ids(tx: &mut SqliteConnection, txid: &str) -> Result<Vec<i64>> {
        Ok(
            sqlx::query_scalar("SELECT utxo_id FROM wallet_state_pending_ids WHERE txid = ?")
                .bind(txid)
                .fetch_all(&mut *tx)
                .await?,
        )
    }

    /// Notes that the node has the payment, or no longer has it, and the time
    /// that its age counts from.
    pub(super) async fn set_dropped(
        &self,
        txid: &str,
        dropped: bool,
        timestamp: Timestamp,
    ) -> Result<()> {
        sqlx::query(
            "UPDATE wallet_state_pending SET dropped = ?, renewed_at = ? \
             WHERE id = ? AND finished = 0",
        )
        .bind(dropped)
        .bind(i64::try_from(timestamp.to_millis())?)
        .bind(txid)
        .execute(&self.pool)
        .await?;

        Ok(())
    }

    /// Stops waiting for a payment, which frees its coins. False if the wallet
    /// was not waiting for it.
    pub(super) async fn end(&self, txid: &str, why: Ended) -> Result<bool> {
        let mut tx = self.pool.begin().await?;
        let ended = sqlx::query(
            "UPDATE wallet_state_pending SET finished = 1, ended = ? WHERE id = ? AND finished = 0",
        )
        .bind(why.as_str())
        .bind(txid)
        .execute(&mut *tx)
        .await?
        .rows_affected();
        Self::finish_links(&mut tx).await?;
        tx.commit().await?;

        Ok(ended > 0)
    }

    /// Removes an expired payment from [`Self::listed_payments`]. False if it is
    /// not among them.
    pub(super) async fn remove_expired(&self, txid: &str) -> Result<bool> {
        let removed =
            sqlx::query("UPDATE wallet_state_pending SET ended = ? WHERE id = ? AND ended = ?")
                .bind(Ended::Removed.as_str())
                .bind(txid)
                .bind(Ended::Expired.as_str())
                .execute(&self.pool)
                .await?
                .rows_affected();

        Ok(removed > 0)
    }

    /// Marks the links of finished payments, so that they no longer hold coins.
    async fn finish_links(tx: &mut SqliteConnection) -> Result<()> {
        sqlx::query(
            "UPDATE wallet_state_pending_ids SET finished = 1 WHERE finished = 0 \
             AND txid IN (SELECT id FROM wallet_state_pending WHERE finished = 1)",
        )
        .execute(&mut *tx)
        .await?;

        Ok(())
    }

    /// Pending transaction ids, newest send first.
    #[cfg(test)]
    pub(crate) async fn get_pending_transaction_ids(&self) -> Result<Vec<String>> {
        let mut conn = self.pool.acquire().await?;

        let transactions = sqlx::query(
            "SELECT id FROM wallet_state_pending WHERE finished = 0 ORDER BY rowid DESC",
        )
        .fetch_all(&mut *conn)
        .await?
        .into_iter()
        .map(|row| row.get::<String, _>(0))
        .collect::<Vec<_>>();

        Ok(transactions)
    }

    // returns all spent utxos database index
    pub(crate) async fn get_pending_spent_utxos(&self) -> Result<Vec<i64>> {
        let mut conn = self.pool.acquire().await?;

        let spent_utxos =
            sqlx::query("SELECT utxo_id FROM wallet_state_pending_ids WHERE finished = 0")
                .fetch_all(&mut *conn)
                .await?
                .into_iter()
                .map(|row| row.get::<i64, _>(0))
                .collect::<Vec<_>>();

        Ok(spent_utxos)
    }

    /// The coins that only dropped payments spend.
    pub(super) async fn coins_of_dropped_payments(&self) -> Result<HashSet<i64>> {
        let coins: Vec<i64> = sqlx::query_scalar(
            "SELECT i.utxo_id FROM wallet_state_pending_ids i \
             JOIN wallet_state_pending p ON p.id = i.txid WHERE i.finished = 0 \
             GROUP BY i.utxo_id HAVING MIN(p.dropped) = 1",
        )
        .fetch_all(&self.pool)
        .await?;

        Ok(coins.into_iter().collect())
    }

    /// Ends the payments that spend the coin `id`, now that a block has spent
    /// it, and returns the id of the one in the block. That is the one with all
    /// its outputs in `outputs`, the block's addition records. Without those,
    /// it is the payment linked last.
    pub(crate) async fn try_remove_pending_by_utxo_id(
        &self,
        tx: &mut SqliteConnection,
        id: i64,
        outputs: Option<&HashSet<AdditionRecord>>,
    ) -> Result<Option<String>> {
        let txids =
            sqlx::query("SELECT txid FROM wallet_state_pending_ids WHERE utxo_id = ? ORDER BY id")
                .bind(id)
                .fetch_all(&mut *tx)
                .await?
                .into_iter()
                .map(|row| row.get::<String, _>(0))
                .collect::<Vec<_>>();

        let mut remove = None;
        for txid in txids {
            sqlx::query("UPDATE wallet_state_pending SET finished = 1 WHERE id = ?")
                .bind(&txid)
                .execute(&mut *tx)
                .await?;

            sqlx::query("UPDATE wallet_state_pending_ids SET finished = 1 WHERE txid = ?")
                .bind(&txid)
                .execute(&mut *tx)
                .await?;

            let taken = match outputs {
                Some(outputs) => Self::is_among(tx, &txid, outputs).await?,
                None => true,
            };
            if taken {
                remove = Some(txid);
            }
        }

        Ok(remove)
    }

    /// Whether all outputs of a payment are among `outputs`. Also true for a
    /// payment whose record cannot be read.
    async fn is_among(
        tx: &mut SqliteConnection,
        txid: &str,
        outputs: &HashSet<AdditionRecord>,
    ) -> Result<bool> {
        let details: Option<Vec<u8>> =
            sqlx::query_scalar("SELECT details FROM wallet_state_pending WHERE id = ?")
                .bind(txid)
                .fetch_optional(&mut *tx)
                .await?;
        let details = details.and_then(|details| {
            bincode::deserialize::<TransactionDetails>(&details)
                .inspect_err(|e| debug!("Could not read payment {txid}: {e}"))
                .ok()
        });

        Ok(details.is_none_or(|details| {
            let mut records = details.tx_outputs.addition_records().into_iter();
            records.all(|record| outputs.contains(&record))
        }))
    }

    pub(crate) async fn try_clean_pending_by_utxo(
        &self,
        tx: &mut SqliteConnection,
        utxoid: Vec<i64>,
    ) -> Result<()> {
        let transactions = match self.get_pending_transactions(&mut *tx).await {
            Ok(transactions) => transactions,
            Err(err) => {
                error!("Could not read the payments that await confirmation: {err:#}");
                vec![]
            }
        };

        for transaction in transactions {
            if transaction.input_ids.iter().any(|id| utxoid.contains(id)) {
                //should be deleted
                let txid = transaction.txid;
                sqlx::query("DELETE FROM wallet_state_pending WHERE id = ?")
                    .bind(&txid)
                    .execute(&mut *tx)
                    .await?;

                sqlx::query("DELETE FROM wallet_state_pending_ids WHERE txid = ?")
                    .bind(&txid)
                    .execute(&mut *tx)
                    .await?;

                sqlx::query("DELETE FROM wallet_state_pending_inputs WHERE txid = ?")
                    .bind(&txid)
                    .execute(&mut *tx)
                    .await?;
            }
        }

        Ok(())
    }

    /// Parks the links between payments and the coins confirmed above
    /// `height`, whose records a rollback is about to delete. A coin found
    /// again gets a new record, and `link_found_coin` links it.
    pub(crate) async fn park_inputs_above(
        &self,
        tx: &mut SqliteConnection,
        height: i64,
    ) -> Result<()> {
        let links = sqlx::query(
            "SELECT p.txid, u.recovery_data FROM wallet_state_pending_ids p \
             JOIN wallet_state_utxos u ON u.id = p.utxo_id WHERE u.confirm_height > ?",
        )
        .bind(height)
        .fetch_all(&mut *tx)
        .await?;

        for link in links {
            let coin: UtxoRecoveryData = bincode::deserialize(&link.get::<Vec<u8>, _>(1))?;
            Self::park_input(tx, &link.get::<String, _>(0), &coin.abs_i()).await?;
        }

        sqlx::query(
            "DELETE FROM wallet_state_pending_ids WHERE utxo_id IN \
             (SELECT id FROM wallet_state_utxos WHERE confirm_height > ?)",
        )
        .bind(height)
        .execute(&mut *tx)
        .await?;

        Ok(())
    }

    /// Parks the inputs of payments whose link names a coin record that is
    /// gone, read from the payment's own record. Databases rolled back by
    /// earlier releases hold such links.
    pub(crate) async fn park_orphaned_inputs(&self, tx: &mut SqliteConnection) -> Result<()> {
        let payments = sqlx::query(&format!(
            "SELECT id, details FROM wallet_state_pending WHERE id IN \
             (SELECT txid FROM wallet_state_pending_ids WHERE {ORPHANED})"
        ))
        .fetch_all(&mut *tx)
        .await?;

        for payment in payments {
            let txid = payment.get::<String, _>(0);
            let details = payment.get::<Vec<u8>, _>(1);
            // A record written by another release may not be readable.
            let Ok(details) = bincode::deserialize::<TransactionDetails>(&details) else {
                debug!("Could not read payment {txid}, so its coins stay unknown");
                continue;
            };
            for input in details.tx_inputs.iter() {
                let proof = input.mutator_set_mp();
                let index_set = AbsoluteIndexSet::compute(
                    input.mutator_set_item(),
                    proof.sender_randomness,
                    proof.receiver_preimage,
                    proof.aocl_leaf_index,
                );
                Self::park_input(tx, &txid, &index_set).await?;
            }
        }

        sqlx::query(&format!(
            "DELETE FROM wallet_state_pending_ids WHERE {ORPHANED}"
        ))
        .execute(&mut *tx)
        .await?;

        Ok(())
    }

    async fn park_input(
        tx: &mut SqliteConnection,
        txid: &str,
        index_set: &AbsoluteIndexSet,
    ) -> Result<()> {
        sqlx::query(
            "INSERT OR IGNORE INTO wallet_state_pending_inputs (txid, index_set) VALUES (?, ?)",
        )
        .bind(txid)
        .bind(index_set_key(index_set))
        .execute(&mut *tx)
        .await?;

        Ok(())
    }

    pub(crate) async fn has_parked_inputs(&self, tx: &mut SqliteConnection) -> Result<bool> {
        let parked = sqlx::query("SELECT 1 FROM wallet_state_pending_inputs LIMIT 1")
            .fetch_optional(&mut *tx)
            .await?;

        Ok(parked.is_some())
    }

    /// Links a coin's record to the payments parked as spending the coin,
    /// unless it is linked to them already.
    pub(crate) async fn link_found_coin(
        &self,
        tx: &mut SqliteConnection,
        utxo_id: i64,
        index_set: &AbsoluteIndexSet,
    ) -> Result<()> {
        let key = index_set_key(index_set);

        sqlx::query(
            "INSERT INTO wallet_state_pending_ids (txid, utxo_id, finished) \
             SELECT p.id, ?1, p.finished FROM wallet_state_pending_inputs i \
             JOIN wallet_state_pending p ON p.id = i.txid WHERE i.index_set = ?2 \
             AND NOT EXISTS (SELECT 1 FROM wallet_state_pending_ids l \
             WHERE l.txid = p.id AND l.utxo_id = ?1) \
             ORDER BY p.rowid",
        )
        .bind(utxo_id)
        .bind(&key)
        .execute(&mut *tx)
        .await?;

        sqlx::query("DELETE FROM wallet_state_pending_inputs WHERE index_set = ?")
            .bind(&key)
            .execute(&mut *tx)
            .await?;

        Ok(())
    }

    /// Links the parked inputs whose coin still has its record, which a
    /// rollback from above the coin's block leaves in place. A coin that is
    /// spent with no payment named gets its payment.
    pub(crate) async fn link_kept_coins(&self, tx: &mut SqliteConnection) -> Result<()> {
        let parked = sqlx::query("SELECT DISTINCT index_set FROM wallet_state_pending_inputs")
            .fetch_all(&mut *tx)
            .await?
            .into_iter()
            .map(|row| row.get::<String, _>(0))
            .collect::<HashSet<_>>();
        if parked.is_empty() {
            return Ok(());
        }

        let coins = sqlx::query(
            "SELECT id, recovery_data, spent_in_block IS NOT NULL AND spent_txid IS NULL \
             FROM wallet_state_utxos",
        )
        .fetch_all(&mut *tx)
        .await?;
        for coin in coins {
            let id = coin.get::<i64, _>(0);
            let data: UtxoRecoveryData = bincode::deserialize(&coin.get::<Vec<u8>, _>(1))?;
            let index_set = data.abs_i();
            if !parked.contains(&index_set_key(&index_set)) {
                continue;
            }

            self.link_found_coin(&mut *tx, id, &index_set).await?;
            if !coin.get::<bool, _>(2) {
                continue;
            }
            if let Some(txid) = self
                .try_remove_pending_by_utxo_id(&mut *tx, id, None)
                .await?
            {
                sqlx::query("UPDATE wallet_state_utxos SET spent_txid = ? WHERE id = ?")
                    .bind(&txid)
                    .bind(id)
                    .execute(&mut *tx)
                    .await?;
            }
        }

        Ok(())
    }

    /// Forgets the payments awaiting confirmation that have parked inputs
    /// and no coin linked. Returns their ids.
    pub(crate) async fn forget_stranded(&self, tx: &mut SqliteConnection) -> Result<Vec<String>> {
        let stranded = sqlx::query(
            "SELECT id FROM wallet_state_pending WHERE finished = 0 \
             AND id IN (SELECT txid FROM wallet_state_pending_inputs) \
             AND id NOT IN (SELECT txid FROM wallet_state_pending_ids)",
        )
        .fetch_all(&mut *tx)
        .await?
        .into_iter()
        .map(|row| row.get::<String, _>(0))
        .collect::<Vec<_>>();

        for txid in &stranded {
            sqlx::query("DELETE FROM wallet_state_pending WHERE id = ?")
                .bind(txid)
                .execute(&mut *tx)
                .await?;
            sqlx::query("DELETE FROM wallet_state_pending_inputs WHERE txid = ?")
                .bind(txid)
                .execute(&mut *tx)
                .await?;
        }

        Ok(stranded)
    }
}
