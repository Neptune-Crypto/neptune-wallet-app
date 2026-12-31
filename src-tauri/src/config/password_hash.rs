//! Turns the wallet password into the key that seals the wallet's secret key.

use aes_gcm::aead::rand_core::RngCore;
use aes_gcm::aead::OsRng;
use anyhow::anyhow;
use anyhow::Context;
use anyhow::Result;
use argon2::Algorithm;
use argon2::Argon2;
use argon2::Params;
use argon2::Version;
use neptune_wallet::tasm_lib::prelude::Digest;
use neptune_wallet::tasm_lib::prelude::Tip5;
use neptune_wallet::triton_vm::prelude::BFieldCodec;
use neptune_wallet::twenty_first::bfe_array;
use neptune_wallet::twenty_first::math::b_field_element::BFieldElement;
use serde::Deserialize;
use serde::Serialize;

const KEY_LENGTH: usize = 32;

// Argon2id with the settings that RFC 9106 gives for limited memory, except
// for a single lane, since the lanes are computed one after another here.
const MEMORY_KIB: u32 = 64 * 1024;
const PASSES: u32 = 3;
const LANES: u32 = 1;

/// The salt and the settings of one wallet's password hash. Stored with what
/// the password seals.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub(super) struct PasswordHash {
    salt: [u8; 16],
    memory_kib: u32,
    passes: u32,
    lanes: u32,
}

impl PasswordHash {
    /// The current settings with a random salt.
    pub(super) fn new() -> Self {
        let mut salt = [0; 16];
        OsRng.fill_bytes(&mut salt);
        Self {
            salt,
            memory_kib: MEMORY_KIB,
            passes: PASSES,
            lanes: LANES,
        }
    }

    /// Slow on purpose, so it runs off the async threads.
    pub(super) async fn key(&self, password: &str) -> Result<Vec<u8>> {
        let hash = self.clone();
        let password = password.to_owned();
        tokio::task::spawn_blocking(move || hash.key_blocking(&password))
            .await
            .context("the password hash did not finish")?
    }

    fn key_blocking(&self, password: &str) -> Result<Vec<u8>> {
        let params = Params::new(self.memory_kib, self.passes, self.lanes, Some(KEY_LENGTH))
            .map_err(|e| anyhow!("bad password hash settings: {e}"))?;
        let mut key = vec![0; KEY_LENGTH];
        Argon2::new(Algorithm::Argon2id, Version::V0x13, params)
            .hash_password_into(password.as_bytes(), &self.salt, &mut key)
            .map_err(|e| anyhow!("could not hash the password: {e}"))?;

        Ok(key)
    }
}

/// The key for a wallet without a stored [`PasswordHash`].
pub(super) fn tip5_key(password: &str) -> Vec<u8> {
    const NUM_ROUNDS: usize = 100;
    let salt = Digest::new(bfe_array![
        0xECA2F4D64CA79464u64,
        0x2B13424E6F75CAF4u64,
        0u64,
        0u64,
        0u64
    ]);

    let input = BFieldCodec::encode(&password.as_bytes().to_vec());
    let input = Tip5::hash(&input);
    let mut state = Tip5::hash_pair(input, Tip5::hash(&salt));
    for _ in 0..NUM_ROUNDS {
        state = Tip5::hash_pair(input, state);
    }

    let state = state.values();
    let key256_bits = state
        .into_iter()
        .flat_map(|elem| elem.value().to_be_bytes())
        .take(KEY_LENGTH);

    key256_bits.collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Wallets in use depend on these values.
    #[tokio::test]
    async fn keys_stay_the_same() {
        let hash = PasswordHash {
            salt: *b"sixteen bytes ok",
            ..PasswordHash::new()
        };
        assert_eq!(
            "5fab368ac12b7f642357cdac68c19ae181c3598c3db499bb7cf3d81718945485",
            hex::encode(hash.key("right password").await.unwrap())
        );
        assert_eq!(
            "44da655301d0100b4d8f38fb04f7a2ae1626fb4992f2161f20faf3cf58dfdbb3",
            hex::encode(tip5_key("right password"))
        );
    }

    #[tokio::test]
    async fn the_same_password_gives_each_wallet_its_own_key() {
        let one = PasswordHash::new();
        let other = PasswordHash::new();
        assert_ne!(
            one.key("right password").await.unwrap(),
            other.key("right password").await.unwrap()
        );
    }
}
