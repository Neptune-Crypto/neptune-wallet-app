use std::collections::HashSet;
use std::sync::Arc;

use anyhow::Result;
use neptune_mutator_set::removal_record::absolute_index_set::AbsoluteIndexSet;
use neptune_wallet::transaction_details::TransactionDetails;
use neptune_wallet::twenty_first::tip5::Tip5;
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
    // txid, amount
    pub(crate) async fn get_pending_transactions(&self) -> Result<Vec<String>> {
        self.updater.get_pending_transaction_ids().await
    }

    pub(crate) async fn forget_tx(&self, txid: &str) -> Result<()> {
        self.updater.delete_transaction(txid).await?;

        // Forgetting frees the pending inputs, so the account's balance grows
        // back; refresh the accounts list's cached total (otherwise only
        // rewritten on block sync). Best-effort, same as after a send: the
        // forget itself already succeeded.
        match self.get_all_balance().await {
            Ok((_available, _pending, total)) => {
                let config = crate::service::get_state::<Arc<Config>>();
                if let Err(e) = config
                    .update_wallet_balance(self.id, total.display_lossless())
                    .await
                {
                    warn!(
                        "Could not update cached account balance after forget: {}",
                        e
                    );
                }
            }
            Err(e) => warn!("Could not compute balance after forget: {}", e),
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

        let mut conn = self.pool.acquire().await?;
        // use apply all to apply all pending migration
        migrator.run(&mut *conn, &Plan::apply_all()).await?;

        Ok(())
    }

    pub(crate) async fn add_transaction(
        &self,
        tx_id: String,
        detail: TransactionDetails,
        input_ids: Vec<i64>,
    ) -> Result<()> {
        let mut conn = self.pool.begin().await?;

        let detail = bincode::serialize(&detail)?;

        sqlx::query("INSERT INTO wallet_state_pending (id, details) VALUES (?, ?)")
            .bind(&tx_id)
            .bind(&detail)
            .execute(&mut *conn)
            .await?;

        for utxo_id in input_ids {
            sqlx::query("INSERT INTO wallet_state_pending_ids (txid, utxo_id) VALUES (?, ?)")
                .bind(&tx_id)
                .bind(utxo_id)
                .execute(&mut *conn)
                .await?;
        }

        conn.commit().await?;

        Ok(())
    }

    pub(crate) async fn get_pending_transactions(
        &self,
        tx: &mut SqliteConnection,
    ) -> Result<Vec<(String, TransactionDetails, Vec<i64>)>> {
        let rows = sqlx::query("SELECT * FROM wallet_state_pending WHERE finished = 0")
            .fetch_all(&mut *tx)
            .await?;

        let mut result = vec![];
        for row in rows {
            let txid = row.get::<String, _>("id");
            let detail = row.get::<Vec<u8>, _>("details");
            let detail = bincode::deserialize::<TransactionDetails>(&detail)?;

            let spent_utxos =
                sqlx::query("SELECT utxo_id FROM wallet_state_pending_ids WHERE txid = ?")
                    .bind(&txid)
                    .fetch_all(&mut *tx)
                    .await?
                    .into_iter()
                    .map(|row| row.get::<i64, _>(0))
                    .collect::<Vec<_>>();

            result.push((txid, detail, spent_utxos));
        }

        Ok(result)
    }

    pub(crate) async fn delete_transaction(&self, tx_id: &str) -> Result<()> {
        let mut conn = self.pool.acquire().await?;

        sqlx::query("DELETE FROM wallet_state_pending WHERE id = ?")
            .bind(tx_id)
            .execute(&mut *conn)
            .await?;

        sqlx::query("DELETE FROM wallet_state_pending_ids WHERE txid = ?")
            .bind(tx_id)
            .execute(&mut *conn)
            .await?;

        sqlx::query("DELETE FROM wallet_state_pending_inputs WHERE txid = ?")
            .bind(tx_id)
            .execute(&mut *conn)
            .await?;

        Ok(())
    }

    /// Pending transaction ids, newest send first.
    /// No send timestamp exists, so insertion order stands in: `rowid` only ever
    /// reuses the largest freed value, so descending is newest-first.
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

    // remove pending and returns transaction id
    pub(crate) async fn try_remove_pending_by_utxo_id(
        &self,
        tx: &mut SqliteConnection,
        id: i64,
    ) -> Result<Option<String>> {
        // Oldest first: the payment linked last counts as the spender.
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
            remove = Some(txid);
        }

        Ok(remove)
    }

    pub(crate) async fn try_clean_pending_by_utxo(
        &self,
        tx: &mut SqliteConnection,
        utxoid: Vec<i64>,
    ) -> Result<()> {
        let transactions = match self.get_pending_transactions(&mut *tx).await {
            Ok(transactions) => transactions,
            Err(err) => {
                error!("Error getting pending transactions: {}", err);
                vec![]
            }
        };

        for transaction in transactions {
            if let Some(_utxo) = transaction.2.iter().find(|id| utxoid.contains(id)) {
                //should be deleted
                let txid = transaction.0;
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
                debug!("payment {txid} cannot be read, its inputs stay unknown");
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
            if let Some(txid) = self.try_remove_pending_by_utxo_id(&mut *tx, id).await? {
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
