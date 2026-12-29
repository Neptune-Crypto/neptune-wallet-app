use anyhow::Result;
use neptune_primitives::network::Network;
use neptune_wallet::address::KeyType;
use neptune_wallet::address::SpendingKey;
use neptune_wallet::secret_key_material::SecretKeyMaterial;
use neptune_wallet::wallet_entropy::WalletEntropy;
use serde::Deserialize;
use serde::Serialize;
use sqlx::Row;

use super::Config;
use crate::wallet::WalletState;

impl Config {
    pub(crate) async fn get_current_wallet(&self) -> Result<WalletConfig> {
        let mut conn = self.db.acquire().await?;

        let id = self.get_wallet_id().await?;

        let row = sqlx::query("select id,secret_key,scan_config from wallets where id = ?")
            .bind(id)
            .fetch_one(&mut *conn)
            .await?;

        let secret = row.get::<Vec<u8>, _>("secret_key");
        let mnemonic = self.secret_to_mnemonic(secret).await?;
        let secret = SecretKeyMaterial::from_phrase(&mnemonic)?;
        let key = WalletEntropy::new(secret);

        let scan_config = row.get::<String, _>("scan_config");
        let scan_config = serde_json::from_str::<ScanConfig>(&scan_config)?;

        let network = self.get_network().await?;

        let id = row.get::<i64, _>("id");

        Ok(WalletConfig {
            id,
            key,
            scan_config,
            network,
        })
    }

    pub(crate) async fn get_wallet_mnemonic(&self, id: i64) -> Result<Vec<String>> {
        let mut conn = self.db.acquire().await?;

        let row = sqlx::query("select secret_key from wallets where id = ?")
            .bind(id)
            .fetch_one(&mut *conn)
            .await?;

        let secret = row.get::<Vec<u8>, _>("secret_key");
        self.secret_to_mnemonic(secret).await
    }

    pub(crate) async fn add_wallet(
        &self,
        name: &str,
        mnemonic: Vec<String>,
        scan_config: ScanConfig,
    ) -> Result<i64> {
        // The mnemonic is encrypted with the wallet keys below, which do not
        // exist yet when the first account is created before a password.
        self.ensure_wallet_keys().await?;

        let mut conn = self.db.acquire().await?;

        let network = self.get_network().await?;

        let address = mnemonic_to_address(&mnemonic, network)?;

        let scan_config = serde_json::to_string(&scan_config)?;

        let secret = self.mnemonic_to_secret(mnemonic).await?;

        let res =  sqlx::query(
            "INSERT INTO wallets (name, secret_key, scan_config, address, balance) VALUES (?,?,?,?,?)",
        )
        .bind(name)
        .bind(&secret)
        .bind(&scan_config)
        .bind(&address)
        .bind("".to_string())
        .execute(&mut *conn)
        .await?;

        Ok(res.last_insert_rowid())
    }

    pub(crate) async fn remove_wallet(&self, id: i64) -> Result<()> {
        let mut conn = self.db.acquire().await?;
        sqlx::query("delete from wallets where id = ?")
            .bind(id)
            .execute(&mut *conn)
            .await?;
        Ok(())
    }

    pub(crate) async fn get_wallets(&self) -> Result<Vec<WalletData>> {
        let mut conn = self.db.acquire().await?;

        let rows = sqlx::query("select id,name,address,balance from wallets")
            .fetch_all(&mut *conn)
            .await?;

        let mut wallets = vec![];
        for row in rows {
            let id = row.get::<i64, _>("id");
            let name = row.get::<String, _>("name");
            let address = row.get::<String, _>("address");
            let balance = row.get::<String, _>("balance");

            // 2. Open a temporary connection to JUST this wallet database such
            // that the number of keys per wallet can be read.
            let wallet_pool = WalletState::wallet_database_connection(self, id).await?;
            let num_generation_addresses =
                WalletState::persisted_key_index_from_pool(KeyType::Generation, &wallet_pool)
                    .await
                    .unwrap_or(1);
            let num_symmetric_addresses =
                WalletState::persisted_key_index_from_pool(KeyType::Symmetric, &wallet_pool)
                    .await
                    .unwrap_or(1);
            let num_ec_hybrid_addresses =
                WalletState::persisted_key_index_from_pool(KeyType::EcHybrid, &wallet_pool)
                    .await
                    .unwrap_or(1);
            let num_viewing_addresses =
                WalletState::persisted_key_index_from_pool(KeyType::ViewingAddress, &wallet_pool)
                    .await
                    .unwrap_or(1);

            // The last block this account has scanned. None for an account
            // that has never synced; the UI shows staleness from this, so a
            // read failure degrades to "not synced" rather than an error.
            let sync_height = WalletState::persisted_tip_from_pool(&wallet_pool)
                .await
                .ok()
                .flatten()
                .map(|(height, _digest)| height);

            wallet_pool.close().await; // Clean up

            wallets.push(WalletData {
                id,
                name,
                address,
                balance,
                num_generation_addresses,
                num_symmetric_addresses,
                num_ec_hybrid_addresses,
                num_viewing_addresses,
                sync_height,
            })
        }
        Ok(wallets)
    }

    /// How the log names an account: by its number, which stays the same, and its
    /// name, if that can be read.
    pub(crate) async fn account_in_log(&self, id: i64) -> String {
        let name = sqlx::query_scalar::<_, String>("select name from wallets where id = ?")
            .bind(id)
            .fetch_optional(&self.db)
            .await;
        match name {
            Ok(Some(name)) => format!("{id} \"{name}\""),
            _ => id.to_string(),
        }
    }

    pub(crate) async fn update_wallet_balance(&self, id: i64, balance: String) -> Result<()> {
        let mut conn = self.db.acquire().await?;
        sqlx::query("update wallets set balance = ? where id = ?")
            .bind(&balance)
            .bind(id)
            .execute(&mut *conn)
            .await?;
        Ok(())
    }

    pub(crate) async fn update_wallet_name(&self, id: i64, name: &str) -> Result<()> {
        let mut conn = self.db.acquire().await?;
        sqlx::query("update wallets set name = ? where id = ?")
            .bind(name)
            .bind(id)
            .execute(&mut *conn)
            .await?;
        Ok(())
    }

    pub(crate) async fn mnemonic_to_secret(&self, mnemonic: Vec<String>) -> Result<Vec<u8>> {
        let phase = mnemonic.join(" ");
        let encoded =
            crate::rpc::tls::aes::aes_encode(&self.decrypt_key.lock().await, phase.as_bytes())?;
        Ok(encoded)
    }

    pub(crate) async fn secret_to_mnemonic(&self, secret: Vec<u8>) -> Result<Vec<String>> {
        let decode_key = self.decrypt_key.lock().await.clone();
        let phrase = crate::rpc::tls::aes::aes_decode(&decode_key, &secret)?;
        let phrase = String::from_utf8(phrase)?;
        let phrase = phrase.split(" ").map(|v| v.to_string()).collect::<Vec<_>>();
        Ok(phrase)
    }
}

#[derive(Debug, Serialize, Deserialize)]
pub(crate) struct WalletData {
    id: i64,
    name: String,
    address: String,
    balance: String,
    num_generation_addresses: u64,
    num_symmetric_addresses: u64,
    num_ec_hybrid_addresses: u64,
    num_viewing_addresses: u64,
    /// Height of the last block this account scanned; `None` if never synced.
    sync_height: Option<u64>,
}

#[derive(Debug, Clone, serde::Serialize, serde::Deserialize)]
pub(crate) struct ScanConfig {
    #[serde(default = "default_num_keys")]
    pub(crate) num_keys: u64,
    #[serde(default)]
    pub(crate) start_height: u64,

    #[serde(default)]
    pub(crate) recover_from_sym_digest_keys: bool,

    /// Restore through the node's coin index, scanning only the blocks it
    /// names, in place of every block from the start height.
    #[serde(default)]
    pub(crate) fast_restore: bool,
}

#[derive(Debug, Clone)]
pub(crate) struct WalletConfig {
    pub(crate) id: i64,
    pub(crate) key: WalletEntropy,
    pub(crate) scan_config: ScanConfig,
    pub(crate) network: Network,
}

impl Default for ScanConfig {
    fn default() -> Self {
        Self {
            num_keys: default_num_keys(),
            start_height: 0,
            recover_from_sym_digest_keys: false,
            fast_restore: false,
        }
    }
}

fn default_num_keys() -> u64 {
    25
}
pub(crate) fn mnemonic_to_address(mnemonic: &[String], network: Network) -> Result<String> {
    let secret = SecretKeyMaterial::from_phrase(mnemonic)?;
    let key = WalletEntropy::new(secret);
    let generation_spending_key = key.nth_generation_spending_key(0);
    let spending_key = SpendingKey::from(generation_spending_key);

    spending_key.to_address().to_bech32m(network)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::tests::unit_test_dir;

    #[tokio::test]
    async fn the_log_names_an_account() {
        let config = Config::new(&unit_test_dir()).await.unwrap();
        let mnemonic = SecretKeyMaterial::from(WalletEntropy::devnet_wallet()).to_phrase();
        let id = config
            .add_wallet("Savings", mnemonic, ScanConfig::default())
            .await
            .unwrap();
        assert_eq!(format!("{id} \"Savings\""), config.account_in_log(id).await);

        config.update_wallet_name(id, "Holidays").await.unwrap();
        assert_eq!(
            format!("{id} \"Holidays\""),
            config.account_in_log(id).await
        );

        config.remove_wallet(id).await.unwrap();
        assert_eq!(id.to_string(), config.account_in_log(id).await);
    }
}
