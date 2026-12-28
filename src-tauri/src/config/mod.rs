use std::path::PathBuf;
use std::str::FromStr;
use std::sync::atomic::AtomicBool;
use std::sync::atomic::Ordering;

use anyhow::anyhow;
use anyhow::Context;
use anyhow::Result;
use neptune_primitives::data_directory::DataDirectory;
use neptune_primitives::network::Network;
use serde::de::DeserializeOwned;
use serde::Serialize;
use sqlx::Row;
use sqlx::SqlitePool;
use thiserror::Error;
use tokio::sync::Mutex;
use tracing::info;
use tracing::warn;

use crate::payment_link::handler::Choice;
use crate::rpc::tls;
use crate::service::price::CURRENCIES;
use password_hash::tip5_key;
use password_hash::PasswordHash;

mod config_migrate;
pub(crate) mod consts;
mod password_hash;
pub(crate) mod wallet;

pub(crate) struct Config {
    db: SqlitePool,
    // The stored secret key, opened with the password. None until then, and
    // while the wallet is locked.
    secret_key: Mutex<Option<Vec<u8>>>,
    // the key used to decrypt the wallet secret
    // this key is stored in the config file and encoded with the secret key
    // the secret key is encoded with a key made from the password
    pub(crate) decrypt_key: Mutex<Vec<u8>>,
    // Set while the wallet is manually locked, so that "locked" is explicit
    // state rather than something inferred from an absent secret key. Clearing
    // `secret_key` already makes `try_password` answer false, but only as a side
    // effect of the empty-password branch rejecting an encrypted canary. This
    // flag keeps the answer correct if any path repopulates the key, and
    // gives idle auto-lock a state to query.
    locked: AtomicBool,
}

const PASSWORD_TEST: &str = "hello world!";
const PASSWORD_TEST_KEY: &str = "password_test";
const PASSWORD_HASH_KEY: &str = "password_hash";
const AUTO_LOCK_MINUTES_KEY: &str = "auto_lock_minutes";
const DEFAULT_AUTO_LOCK_MINUTES: u64 = 15;
const FIAT_CURRENCY_KEY: &str = "fiat_currency";
const PAYMENT_LINK_HANDLER_KEY: &str = "payment_link_handler";
pub(crate) const DEFAULT_NODE: &str = "https://wallet.neptunefundamentals.org";
const SEND_PASSWORD_KEY: &str = "send_password";

#[derive(Debug, Error)]
#[error("password is wrong")]
pub(crate) struct WrongPassword;

/// The secret key and the password check as stored: sealed with the password,
/// or in the clear for a wallet without one.
struct Seal {
    /// None for a wallet without a password, and for one whose key still comes
    /// from [`tip5_key`].
    hash: Option<PasswordHash>,
    secret_key: Vec<u8>,
    check: Vec<u8>,
}

impl Seal {
    async fn new(password: &str, secret_key: &[u8]) -> Result<Self> {
        if password.is_empty() {
            return Ok(Self {
                hash: None,
                secret_key: secret_key.to_vec(),
                check: PASSWORD_TEST.as_bytes().to_vec(),
            });
        }
        let hash = PasswordHash::new();
        let key = hash.key(password).await?;

        Ok(Self {
            secret_key: tls::aes::aes_encode(&key, secret_key)?,
            check: tls::aes::aes_encode(&key, PASSWORD_TEST.as_bytes())?,
            hash: Some(hash),
        })
    }

    /// The secret key, or None if the password is wrong.
    async fn open(&self, password: &str) -> Result<Option<Vec<u8>>> {
        if password.is_empty() {
            let open = self.check == PASSWORD_TEST.as_bytes();
            return Ok(open.then(|| self.secret_key.clone()));
        }
        let key = match &self.hash {
            Some(hash) => hash.key(password).await?,
            None => tip5_key(password),
        };
        if !tls::aes::aes_decode(&key, &self.check)
            .is_ok_and(|check| check == PASSWORD_TEST.as_bytes())
        {
            return Ok(None);
        }

        tls::aes::aes_decode(&key, &self.secret_key)
            .context("decode secret key")
            .map(Some)
    }

    async fn store(&self, conn: &mut sqlx::SqliteConnection) -> Result<()> {
        Config::set_data_on(conn, PASSWORD_HASH_KEY, &self.hash).await?;
        Config::set_data_on(conn, "secret_key", &self.secret_key).await?;
        Config::set_data_on(conn, PASSWORD_TEST_KEY, &self.check).await
    }
}

impl Config {
    pub(crate) async fn new(data_dir: &PathBuf) -> Result<Self> {
        DataDirectory::create_dir_if_not_exists(data_dir).await?;
        let db_path = data_dir.join("config.db");

        let options = sqlx::sqlite::SqliteConnectOptions::new()
            .filename(db_path)
            // Overwrites what is deleted, so that no old key stays in the file.
            .pragma("secure_delete", "ON")
            .create_if_missing(true);

        let pool = sqlx::SqlitePool::connect_with(options)
            .await
            .map_err(|err| anyhow::anyhow!("Could not connect to database: {err}"))?;

        let config = Self {
            db: pool,
            secret_key: Mutex::new(None),
            decrypt_key: Mutex::new(Vec::new()),
            locked: AtomicBool::new(false),
        };

        config.migrate_tables().await?;

        config.set_data_dir(data_dir).await?;

        Ok(config)
    }

    async fn set_data<T: Serialize>(&self, key: &str, value: &T) -> Result<()> {
        let mut conn = self.db.acquire().await?;
        Self::set_data_on(&mut conn, key, value).await
    }

    async fn set_data_on<T: Serialize>(
        conn: &mut sqlx::SqliteConnection,
        key: &str,
        value: &T,
    ) -> Result<()> {
        let data = serde_json::to_vec(value)?;
        sqlx::query("INSERT OR REPLACE INTO config (key, value) VALUES (?1, ?2)")
            .bind(key)
            .bind(data)
            .execute(conn)
            .await
            .context("Failed to insert or replace data")?;
        Ok(())
    }

    async fn get_data<T: DeserializeOwned>(&self, key: &str) -> Result<Option<T>> {
        let mut conn = self.db.acquire().await?;
        Self::get_data_on(&mut conn, key).await
    }

    async fn get_data_on<T: DeserializeOwned>(
        conn: &mut sqlx::SqliteConnection,
        key: &str,
    ) -> Result<Option<T>> {
        let row = sqlx::query("SELECT value FROM config WHERE key = ?1")
            .bind(key)
            .fetch_optional(conn)
            .await
            .context("Failed to query data")?;

        match row {
            Some(row) => {
                let data: Vec<u8> = row.get(0);
                Ok(Some(serde_json::from_slice(&data)?))
            }
            None => Ok(None),
        }
    }

    pub(crate) async fn set_data_dir(&self, path: &PathBuf) -> Result<()> {
        self.set_data("data_dir", &path).await
    }

    pub(crate) async fn get_data_dir(&self) -> Result<PathBuf> {
        match self.get_data::<PathBuf>("data_dir").await? {
            Some(p) => Ok(p),
            None => Err(anyhow!("data_dir not set")),
        }
    }

    pub(crate) async fn set_wallet_id(&self, id: i64) -> Result<()> {
        self.set_data("wallet_id", &id).await
    }

    pub(crate) async fn get_wallet_id(&self) -> Result<i64> {
        match self.get_data::<i64>("wallet_id").await? {
            Some(v) => Ok(v),
            None => Ok(1),
        }
    }

    pub(crate) async fn set_network(&self, network: Network) -> Result<()> {
        self.set_data("network", &network.to_string()).await
    }

    pub(crate) async fn get_network(&self) -> Result<Network> {
        if let Some(n) = self.get_data::<String>("network").await? {
            return Network::from_str(&n).map_err(|e| anyhow!("{}", e));
        }
        Ok(Network::Main)
    }

    pub(crate) async fn set_disk_cache(&self, enabled: bool) -> Result<()> {
        self.set_data("disk_cache", &enabled).await
    }

    pub(crate) async fn get_disk_cache(&self) -> Result<bool> {
        match self.get_data::<bool>("disk_cache").await? {
            Some(v) => Ok(v),
            None => Ok(true),
        }
    }

    async fn remote_rest_key(&self) -> Result<&str> {
        let network = self.get_network().await?;
        match network {
            Network::Main => Ok("remote_rest"),
            Network::RegTest => Ok("remote_rest_regtest"),
            _ => Ok("remote_rest"),
        }
    }
    pub(crate) async fn set_remote_rest(&self, rest: &String) -> Result<()> {
        let key = self.remote_rest_key().await?;
        self.set_data::<String>(key, rest).await
    }

    pub(crate) async fn get_remote_rest(&self) -> Result<String> {
        let key = self.remote_rest_key().await?;
        Ok(self
            .get_data::<String>(key)
            .await?
            .unwrap_or(DEFAULT_NODE.to_string()))
    }

    pub(crate) async fn password_matches(&self, password: &str) -> Result<bool> {
        Ok(self.stored_seal().await?.open(password).await?.is_some())
    }

    async fn stored_seal(&self) -> Result<Seal> {
        // One transaction, so that a password change cannot come in between.
        let mut tx = self.db.begin().await?;
        let check = Self::get_data_on(&mut tx, PASSWORD_TEST_KEY)
            .await?
            .context("password not set")?;
        let secret_key = Self::get_data_on(&mut tx, "secret_key")
            .await?
            .context("secret not set!")?;
        let hash = Self::get_data_on::<Option<PasswordHash>>(&mut tx, PASSWORD_HASH_KEY).await?;
        tx.commit().await?;

        Ok(Seal {
            hash: hash.flatten(),
            secret_key,
            check,
        })
    }

    pub(crate) async fn decrypt_config(&self, password: &str) -> Result<()> {
        // Held to the end, so that a password change at the same time is not
        // undone.
        let mut opened = self.secret_key.lock().await;
        let seal = self.stored_seal().await?;
        let secret_key = self.open_seal(&seal, password).await?;

        if !password.is_empty() && seal.hash.is_none() {
            match self.renew_seal(password, &secret_key).await {
                Ok(()) => info!("Renewed the password protection of the wallet"),
                // The password still opens it, and the next unlock tries again.
                Err(e) => warn!("Could not renew the password protection: {e:#}"),
            }
        }
        *opened = Some(secret_key);

        Ok(())
    }

    /// Returns the secret key, and keeps the decrypt key it opens in
    /// `self.decrypt_key`.
    async fn open_seal(&self, seal: &Seal, password: &str) -> Result<Vec<u8>> {
        let secret_key = seal.open(password).await?.ok_or(WrongPassword)?;
        let decrypt_key = self
            .get_decrypt_key(&secret_key)
            .await
            .context("get_decrypt_key")?;
        *self.decrypt_key.lock().await = decrypt_key;

        Ok(secret_key)
    }

    /// Seals the same secret key with a new [`PasswordHash`].
    async fn renew_seal(&self, password: &str, secret_key: &[u8]) -> Result<()> {
        let seal = Seal::new(password, secret_key).await?;
        self.clear_deleted_data().await?;

        let mut tx = self.db.begin().await?;
        seal.store(&mut tx).await?;
        tx.commit().await?;

        Ok(())
    }

    /// Rebuilds the file without deleted data that is still in it, which can
    /// include old keys.
    async fn clear_deleted_data(&self) -> Result<()> {
        sqlx::query("VACUUM")
            .execute(&self.db)
            .await
            .context("could not clear deleted data")?;

        Ok(())
    }

    // used to set or change the password
    pub(crate) async fn set_password(&self, old: &str, password: &str) -> Result<()> {
        let mut opened = self.secret_key.lock().await;
        // make sure config is decrypted, otherwise decrypt_key will be generated and old key will be lost!
        if self.has_password().await? {
            let seal = self.stored_seal().await?;
            self.open_seal(&seal, old)
                .await
                .context("failed to decrypt config")?;
        }

        let secret_key = tls::generate_p256_secret().context("generate secret")?;
        let seal = Seal::new(password, &secret_key).await?;
        if let Err(e) = self.clear_deleted_data().await {
            warn!("Going on with the new password: {e:#}");
        }

        // The guard stays held until the commit below, so no reader can
        // observe the decrypt key while the rows sealing it are rewritten.
        let mut decrypt_key_guard = self.decrypt_key.lock().await;
        if decrypt_key_guard.is_empty() {
            *decrypt_key_guard = tls::aes::generate_aes_256_key();
        }
        let wallet_secret = tls::aes::aes_encode(&secret_key, &decrypt_key_guard)?;

        // The rows depend on one another: secret_key opens wallet_secret,
        // and the stored password hash and check must match the password
        // that opens secret_key. One transaction keeps a crash from
        // splitting them, which would leave every stored mnemonic
        // undecryptable.
        let mut tx = self.db.begin().await?;
        seal.store(&mut tx).await?;
        Self::set_data_on(&mut tx, "wallet_secret", &wallet_secret).await?;
        tx.commit().await?;

        *opened = Some(secret_key);

        Ok(())
    }

    pub(crate) async fn has_password(&self) -> Result<bool> {
        Ok(self.get_data::<Vec<u8>>(PASSWORD_TEST_KEY).await?.is_some())
    }

    /// Mark the wallet locked and forget the secret key held in memory.
    ///
    /// `decrypt_key` is deliberately left alone: an empty key is the signal
    /// `set_password` uses to generate a fresh one, so clearing it here
    /// would cost the ability to decrypt the wallet secrets.
    pub(crate) async fn lock(&self) {
        self.locked.store(true, Ordering::Relaxed);
        self.secret_key.lock().await.take();
    }

    /// Clear the locked flag. Called once a password has been accepted.
    pub(crate) fn unlock(&self) {
        self.locked.store(false, Ordering::Relaxed);
    }

    pub(crate) fn is_locked(&self) -> bool {
        self.locked.load(Ordering::Relaxed)
    }

    /// Whether the wallet has been opened with its password and not locked since.
    pub(crate) async fn is_open(&self) -> bool {
        !self.is_locked() && self.secret_key.lock().await.is_some()
    }

    pub(crate) async fn get_payment_link_choice(&self) -> Result<Option<Choice>> {
        self.get_data::<Choice>(PAYMENT_LINK_HANDLER_KEY).await
    }

    pub(crate) async fn set_payment_link_choice(&self, choice: Choice) -> Result<()> {
        self.set_data(PAYMENT_LINK_HANDLER_KEY, &choice).await
    }

    /// Creates the wallet encryption keys when none exist yet, so an account
    /// can be created before a password is chosen. Opens stored keys that no
    /// password seals yet, and leaves all others alone.
    pub(crate) async fn ensure_wallet_keys(&self) -> Result<()> {
        let mut opened = self.secret_key.lock().await;
        if let Some(secret_key) = self.get_data::<Vec<u8>>("secret_key").await? {
            if opened.is_none() && !self.has_password().await? {
                // The app closed before a password was chosen, so the key is
                // stored unencrypted.
                *self.decrypt_key.lock().await = self.get_decrypt_key(&secret_key).await?;
                *opened = Some(secret_key);
            }
            return Ok(());
        }

        // There is no password yet, so the key is stored unencrypted until
        // set_password seals a new one.
        let secret_key = tls::generate_p256_secret().context("generate secret")?;

        // Same discipline as set_password: the guard stays held until the
        // commit below, and the two rows land in one transaction, so a crash
        // cannot store a secret_key without the wallet_secret it opens.
        let mut decrypt_key_guard = self.decrypt_key.lock().await;
        if decrypt_key_guard.is_empty() {
            *decrypt_key_guard = tls::aes::generate_aes_256_key();
        }
        let wallet_secret = tls::aes::aes_encode(&secret_key, &decrypt_key_guard)?;

        let mut tx = self.db.begin().await?;
        Self::set_data_on(&mut tx, "secret_key", &secret_key).await?;
        Self::set_data_on(&mut tx, "wallet_secret", &wallet_secret).await?;
        tx.commit().await?;

        *opened = Some(secret_key);

        Ok(())
    }

    // secret_key is encoded with the password, it will be changed when the password is changed
    // it is not stable to use it as the key to decrypt the wallet secret, but can be used to validate access via rpc
    pub(crate) async fn get_secret_key(&self) -> Result<Vec<u8>> {
        self.secret_key
            .lock()
            .await
            .clone()
            .context("the wallet is locked")
    }

    async fn get_decrypt_key(&self, secret_key: &[u8]) -> Result<Vec<u8>> {
        let encoded = self
            .get_data::<Vec<u8>>("wallet_secret")
            .await?
            .context("wallet secret not set")?;

        let decoded = tls::aes::aes_decode(secret_key, &encoded).context("decode decrypt_key")?;
        Ok(decoded)
    }

    /// Stored here rather than in the frontend so the choice survives a reset
    /// of the webview's local storage.
    pub(crate) async fn set_auto_lock_minutes(&self, minutes: u64) -> Result<()> {
        self.set_data::<u64>(AUTO_LOCK_MINUTES_KEY, &minutes).await
    }

    pub(crate) async fn get_auto_lock_minutes(&self) -> Result<u64> {
        Ok(self
            .get_data::<u64>(AUTO_LOCK_MINUTES_KEY)
            .await?
            .unwrap_or(DEFAULT_AUTO_LOCK_MINUTES))
    }

    /// `None` turns fiat values off.
    pub(crate) async fn set_fiat_currency(&self, code: Option<&str>) -> Result<()> {
        if let Some(code) = code.filter(|code| !CURRENCIES.contains(code)) {
            return Err(anyhow!("unknown currency: {code}"));
        }
        self.set_data(FIAT_CURRENCY_KEY, &code).await
    }

    /// The currency amounts are also shown in, `None` while fiat values are off.
    pub(crate) async fn get_fiat_currency(&self) -> Result<Option<String>> {
        let code = self.get_data::<Option<String>>(FIAT_CURRENCY_KEY).await?;
        Ok(code
            .flatten()
            .filter(|code| CURRENCIES.contains(&code.as_str())))
    }

    /// On unless turned off in Settings, and never for a wallet whose password
    /// is empty.
    pub(crate) async fn send_password_required(&self) -> Result<bool> {
        let on = self
            .get_data::<bool>(SEND_PASSWORD_KEY)
            .await?
            .unwrap_or(true);
        Ok(on && !self.password_is_empty().await?)
    }

    /// An empty password stores its check value unencrypted, so no password
    /// is needed to recognise it.
    async fn password_is_empty(&self) -> Result<bool> {
        Ok(self
            .get_data::<Vec<u8>>(PASSWORD_TEST_KEY)
            .await?
            .is_some_and(|check| check == PASSWORD_TEST.as_bytes()))
    }

    /// Turning the requirement off needs the password, so whoever finds the
    /// wallet unlocked cannot simply switch it off.
    pub(crate) async fn set_send_password_required(
        &self,
        required: bool,
        password: &str,
    ) -> Result<()> {
        if !required && !self.password_matches(password).await? {
            return Err(WrongPassword.into());
        }
        self.set_data(SEND_PASSWORD_KEY, &required).await
    }

    pub(crate) async fn check_send_password(&self, password: Option<&str>) -> Result<()> {
        if !self.send_password_required().await? {
            return Ok(());
        }
        match password {
            None | Some("") => Err(anyhow!("The wallet password is required to send.")),
            Some(password) if self.password_matches(password).await? => Ok(()),
            Some(_) => Err(WrongPassword.into()),
        }
    }
}

#[cfg(test)]
mod tests {
    use std::path::Path;

    use itertools::Itertools;
    use tracing_test::traced_test;

    use super::*;
    use crate::tests::unit_test_dir;

    #[tokio::test]
    #[traced_test]
    async fn auto_lock_minutes_roundtrip() {
        let config = Config::new(&unit_test_dir()).await.unwrap();

        assert_eq!(
            DEFAULT_AUTO_LOCK_MINUTES,
            config.get_auto_lock_minutes().await.unwrap()
        );

        // 0 is "never", so it must read back as stored rather than falling
        // through to the default the way an absent value does.
        config.set_auto_lock_minutes(0).await.unwrap();
        assert_eq!(0, config.get_auto_lock_minutes().await.unwrap());

        config.set_auto_lock_minutes(5).await.unwrap();
        assert_eq!(5, config.get_auto_lock_minutes().await.unwrap());
    }

    #[tokio::test]
    #[traced_test]
    async fn fiat_currency_roundtrip() {
        let dir = unit_test_dir();
        let config = Config::new(&dir).await.unwrap();
        assert_eq!(None, config.get_fiat_currency().await.unwrap());

        config.set_fiat_currency(Some("EUR")).await.unwrap();
        assert!(config.set_fiat_currency(Some("eur")).await.is_err());
        let reopened = Config::new(&dir).await.unwrap();
        assert_eq!(
            Some("EUR"),
            reopened.get_fiat_currency().await.unwrap().as_deref()
        );

        config.set_fiat_currency(None).await.unwrap();
        assert_eq!(None, config.get_fiat_currency().await.unwrap());

        // Stored by a version that offered another currency.
        config.set_data(FIAT_CURRENCY_KEY, &"XYZ").await.unwrap();
        assert_eq!(None, config.get_fiat_currency().await.unwrap());
    }

    #[tokio::test]
    #[traced_test]
    async fn send_takes_the_password_by_default() {
        let config = Config::new(&unit_test_dir()).await.unwrap();
        config.set_password("", "right password").await.unwrap();

        assert!(config.send_password_required().await.unwrap());
        assert!(config.check_send_password(None).await.is_err());
        assert!(config.check_send_password(Some("")).await.is_err());
        assert!(config
            .check_send_password(Some("wrong password"))
            .await
            .is_err());
        assert!(config
            .check_send_password(Some("right password"))
            .await
            .is_ok());

        // Locking drops the key held in memory; the check still works.
        config.lock().await;
        assert!(config
            .check_send_password(Some("right password"))
            .await
            .is_ok());
    }

    #[tokio::test]
    #[traced_test]
    async fn turning_the_send_password_off_takes_the_password() {
        let config = Config::new(&unit_test_dir()).await.unwrap();
        config.set_password("", "right password").await.unwrap();

        assert!(config
            .set_send_password_required(false, "wrong password")
            .await
            .is_err());
        assert!(config.send_password_required().await.unwrap());

        config
            .set_send_password_required(false, "right password")
            .await
            .unwrap();
        assert!(!config.send_password_required().await.unwrap());
        assert!(config.check_send_password(None).await.is_ok());

        config.set_send_password_required(true, "").await.unwrap();
        assert!(config.check_send_password(None).await.is_err());
    }

    #[tokio::test]
    #[traced_test]
    async fn send_password_follows_a_password_change() {
        let config = Config::new(&unit_test_dir()).await.unwrap();
        config.set_password("", "first password").await.unwrap();
        config
            .set_password("first password", "second password")
            .await
            .unwrap();

        assert!(config
            .check_send_password(Some("first password"))
            .await
            .is_err());
        assert!(config
            .check_send_password(Some("second password"))
            .await
            .is_ok());
    }

    #[tokio::test]
    #[traced_test]
    async fn wallet_without_a_password_sends_without_one() {
        let config = Config::new(&unit_test_dir()).await.unwrap();
        config.set_password("", "").await.unwrap();

        assert!(!config.send_password_required().await.unwrap());
        assert!(config.check_send_password(None).await.is_ok());
    }

    fn devnet_mnemonic() -> Vec<String> {
        vec![
            "margin", "quality", "divorce", "tuition", "notable", "squirrel", "park", "jar", "end",
            "beauty", "attend", "cliff", "media", "letter", "private", "decline", "absurd",
            "uniform",
        ]
        .into_iter()
        .map(|x| x.to_string())
        .collect()
    }

    #[tokio::test]
    #[traced_test]
    async fn password_change_preserves_wallet_secrets() {
        let config = Config::new(&unit_test_dir()).await.unwrap();
        config.set_password("", "first password").await.unwrap();

        let sealed = config.mnemonic_to_secret(devnet_mnemonic()).await.unwrap();

        config
            .set_password("first password", "second password")
            .await
            .unwrap();

        // A mnemonic sealed before the change must survive the rekey.
        assert_eq!(
            devnet_mnemonic(),
            config.secret_to_mnemonic(sealed).await.unwrap()
        );
        assert!(config.decrypt_config("second password").await.is_ok());
        assert!(config.decrypt_config("first password").await.is_err());
    }

    #[tokio::test]
    #[traced_test]
    async fn password_change_rejects_wrong_old_password() {
        let config = Config::new(&unit_test_dir()).await.unwrap();
        config.set_password("", "right password").await.unwrap();
        let sealed = config.mnemonic_to_secret(devnet_mnemonic()).await.unwrap();

        assert!(config
            .set_password("wrong password", "new password")
            .await
            .is_err());

        // Nothing changed: the old password still opens everything.
        assert!(config.decrypt_config("right password").await.is_ok());
        assert_eq!(
            devnet_mnemonic(),
            config.secret_to_mnemonic(sealed).await.unwrap()
        );
    }

    #[tokio::test]
    #[traced_test]
    async fn add_wallet_before_password() {
        const PASSWORD: &str = "chosen after the account";
        let config = Config::new(&unit_test_dir()).await.unwrap();

        // First-run order: the account exists before any password does.
        let id = config
            .add_wallet("first", devnet_mnemonic(), Default::default())
            .await
            .unwrap();
        assert!(!config.has_password().await.unwrap());

        config.set_password("", PASSWORD).await.unwrap();

        // The mnemonic stored before the password must survive the re-wrap.
        assert_eq!(
            devnet_mnemonic(),
            config.get_wallet_mnemonic(id).await.unwrap()
        );
        assert!(config.decrypt_config(PASSWORD).await.is_ok());
    }

    #[tokio::test]
    #[traced_test]
    async fn setup_can_start_over_before_a_password() {
        let dir = unit_test_dir();
        let config = Config::new(&dir).await.unwrap();
        config
            .add_wallet("first", devnet_mnemonic(), Default::default())
            .await
            .unwrap();
        config.db.close().await;

        let config = Config::new(&dir).await.unwrap();
        config
            .add_wallet("second", devnet_mnemonic(), Default::default())
            .await
            .unwrap();
        config.set_password("", "right password").await.unwrap();
        for id in [1, 2] {
            assert_eq!(
                devnet_mnemonic(),
                config.get_wallet_mnemonic(id).await.unwrap()
            );
        }
    }

    /// A wallet whose key comes from [`tip5_key`], with one account. Also
    /// returns its sealed secret key, its password check, and a replaced value
    /// that is still in the file.
    async fn wallet_without_a_password_hash(dir: &PathBuf) -> (Config, [Vec<u8>; 3]) {
        let config = Config::new(dir).await.unwrap();
        config
            .add_wallet("first", devnet_mnemonic(), Default::default())
            .await
            .unwrap();
        let secret_key = config.get_secret_key().await.unwrap();
        let key = tip5_key("right password");
        let sealed = tls::aes::aes_encode(&key, &secret_key).unwrap();
        let check = tls::aes::aes_encode(&key, PASSWORD_TEST.as_bytes()).unwrap();
        let replaced = (0..100).flat_map(|_| key.clone()).collect_vec();
        let mut conn = config.db.acquire().await.unwrap();
        sqlx::query("PRAGMA secure_delete = OFF")
            .execute(&mut *conn)
            .await
            .unwrap();
        for (name, value) in [
            ("secret_key", &replaced),
            ("secret_key", &sealed),
            (PASSWORD_TEST_KEY, &check),
        ] {
            Config::set_data_on(&mut conn, name, value).await.unwrap();
        }
        drop(conn);
        config.db.close().await;
        assert!(in_file(dir, &replaced));

        (Config::new(dir).await.unwrap(), [sealed, check, replaced])
    }

    /// Whether the file holds any part of a stored value.
    fn in_file(dir: &Path, value: &[u8]) -> bool {
        let file = std::fs::read(dir.join("config.db")).unwrap();
        let stored = serde_json::to_vec(value).unwrap();
        let mut parts = stored.windows(24);
        parts.any(|part| file.windows(part.len()).any(|other| other == part))
    }

    async fn stored_hash(config: &Config) -> Option<PasswordHash> {
        config.stored_seal().await.unwrap().hash
    }

    #[tokio::test]
    #[traced_test]
    async fn unlocking_renews_the_password_protection() {
        let dir = unit_test_dir();
        let (config, old) = wallet_without_a_password_hash(&dir).await;

        let refused = config.decrypt_config("wrong password").await.unwrap_err();
        assert!(refused.is::<WrongPassword>());
        assert!(!config.is_open().await);
        assert!(stored_hash(&config).await.is_none());

        config.decrypt_config("right password").await.unwrap();
        let hash = stored_hash(&config).await.unwrap();
        let secret_key = config.get_secret_key().await.unwrap();

        // The key from `tip5_key` opens nothing any more, and what it sealed
        // is gone from the file.
        let seal = config.stored_seal().await.unwrap();
        let key = tip5_key("right password");
        assert!(tls::aes::aes_decode(&key, &seal.check).is_err());
        assert!(tls::aes::aes_decode(&key, &seal.secret_key).is_err());
        config.db.close().await;
        assert!(old.iter().all(|value| !in_file(&dir, value)));

        // The next start opens it with the same password, and changes nothing.
        let config = Config::new(&dir).await.unwrap();
        let refused = config.decrypt_config("wrong password").await.unwrap_err();
        assert!(refused.is::<WrongPassword>());
        config.decrypt_config("right password").await.unwrap();
        assert_eq!(Some(hash), stored_hash(&config).await);
        assert_eq!(secret_key, config.get_secret_key().await.unwrap());
        assert_eq!(
            devnet_mnemonic(),
            config.get_wallet_mnemonic(1).await.unwrap()
        );
    }

    #[tokio::test]
    #[traced_test]
    async fn a_failed_renewal_leaves_the_wallet_as_it_was() {
        let (config, [secret_key, check, _]) =
            wallet_without_a_password_hash(&unit_test_dir()).await;
        // Makes writing the last of the three rows fail.
        sqlx::query(
            "CREATE TRIGGER fail BEFORE INSERT ON config WHEN NEW.key = 'password_test' \
             BEGIN SELECT RAISE(ABORT, 'no space'); END",
        )
        .execute(&config.db)
        .await
        .unwrap();

        config.decrypt_config("right password").await.unwrap();
        assert!(config.is_open().await);
        let seal = config.stored_seal().await.unwrap();
        assert!(seal.hash.is_none());
        assert_eq!((secret_key, check), (seal.secret_key, seal.check));

        sqlx::query("DROP TRIGGER fail")
            .execute(&config.db)
            .await
            .unwrap();
        config.decrypt_config("right password").await.unwrap();
        assert!(stored_hash(&config).await.is_some());
        assert_eq!(
            devnet_mnemonic(),
            config.get_wallet_mnemonic(1).await.unwrap()
        );
    }

    #[tokio::test]
    #[traced_test]
    async fn an_unlock_and_a_password_change_at_once_keep_the_wallet() {
        for unlock_first in [true, false] {
            let (config, _) = wallet_without_a_password_hash(&unit_test_dir()).await;
            let unlock = config.decrypt_config("right password");
            let change = config.set_password("right password", "new password");
            let changed = if unlock_first {
                tokio::join!(unlock, change).1
            } else {
                tokio::join!(change, unlock).0
            };
            changed.unwrap();

            config.decrypt_config("new password").await.unwrap();
            assert!(config.decrypt_config("right password").await.is_err());
            assert_eq!(
                devnet_mnemonic(),
                config.get_wallet_mnemonic(1).await.unwrap()
            );
        }
    }

    #[tokio::test]
    #[traced_test]
    async fn a_locked_wallet_gives_no_key() {
        let config = Config::new(&unit_test_dir()).await.unwrap();
        config.set_password("", "right password").await.unwrap();
        assert!(config.get_secret_key().await.is_ok());

        config.lock().await;
        assert!(config.get_secret_key().await.is_err());
        assert!(config.decrypt_config("wrong password").await.is_err());
        assert!(config.get_secret_key().await.is_err());

        config.decrypt_config("right password").await.unwrap();
        assert!(config.get_secret_key().await.is_ok());
    }

    #[tokio::test]
    #[traced_test]
    async fn a_password_can_be_taken_off_and_set_again() {
        let config = Config::new(&unit_test_dir()).await.unwrap();
        config.set_password("", "right password").await.unwrap();
        let sealed = config.mnemonic_to_secret(devnet_mnemonic()).await.unwrap();

        config.set_password("right password", "").await.unwrap();
        assert!(stored_hash(&config).await.is_none());
        config.decrypt_config("").await.unwrap();
        assert!(config.decrypt_config("right password").await.is_err());

        config.set_password("", "new password").await.unwrap();
        assert!(stored_hash(&config).await.is_some());
        assert!(config.decrypt_config("").await.is_err());
        config.decrypt_config("new password").await.unwrap();
        assert_eq!(
            devnet_mnemonic(),
            config.secret_to_mnemonic(sealed).await.unwrap()
        );
    }

    #[tokio::test]
    #[traced_test]
    async fn mnemonic_roundtrip() {
        const PASSWORD: &str = "Once upon a midnight dreary";
        let config_path = unit_test_dir();
        let config = Config::new(&config_path).await.unwrap();

        config.set_password("", PASSWORD).await.unwrap();
        assert!(config.decrypt_config(PASSWORD).await.is_ok());

        let devnet_mnemonic = vec![
            "margin", "quality", "divorce", "tuition", "notable", "squirrel", "park", "jar", "end",
            "beauty", "attend", "cliff", "media", "letter", "private", "decline", "absurd",
            "uniform",
        ]
        .into_iter()
        .map(|x| x.to_string())
        .collect_vec();

        let secret = config
            .mnemonic_to_secret(devnet_mnemonic.clone())
            .await
            .unwrap();
        let mnemonic_again = config.secret_to_mnemonic(secret).await.unwrap();

        assert_eq!(devnet_mnemonic, mnemonic_again);
    }
}
