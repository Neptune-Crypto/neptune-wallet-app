use std::collections::HashMap;
use std::collections::HashSet;
use std::range::Range;

use anyhow::Result;
use itertools::Itertools;
use neptune_mutator_set::removal_record::absolute_index_set::AbsoluteIndexSet;
use neptune_wallet::address::KeyType;
use neptune_wallet::incoming_utxo::IncomingUtxoRecoveryData;
use neptune_wallet::twenty_first::tip5::Digest;
use strum::IntoEnumIterator;
use tracing::debug;
use tracing::trace;

use crate::wallet::UtxoRecoveryData;

impl super::WalletState {
    pub(super) fn deduplicate_recovery_data(
        incoming_utxos: Vec<IncomingUtxoRecoveryData>,
    ) -> Vec<IncomingUtxoRecoveryData> {
        let mut seen_absis = HashSet::new();
        let mut ret = vec![];

        for incoming in incoming_utxos {
            let urd: UtxoRecoveryData = incoming.clone().into();
            if seen_absis.insert(urd.abs_i()) {
                ret.push(incoming);
            }
        }

        ret
    }

    /// Return the highest key index that has received an incoming UTXO for each
    /// key type.
    ///
    /// Will look ahead exactly [`Self::num_future_keys`]. If a gap of more than
    /// this number of keys exist in the incoming UTXOs, those UTXOs will not be
    /// considered. In other words: If the wallet has received UTXOs for keys
    /// with key indices more than [`Self::num_future_keys`] above the key index
    /// where the previous UTXO was received, then all UTXOs received after this
    /// gap will not be counted.
    pub(super) fn max_key_index_used(
        &self,
        incoming_utxos: &[IncomingUtxoRecoveryData],
    ) -> HashMap<KeyType, Option<u64>> {
        let mut ret = HashMap::new();
        let receiver_preimages: HashSet<_> =
            incoming_utxos.iter().map(|x| x.receiver_preimage).collect();
        for key_type in KeyType::iter() {
            let mut max_index = None;

            loop {
                let start = max_index.map(|x| x + 1).unwrap_or(0);
                let end = start + self.num_future_keys();
                let keys = self.keys(Range { start, end }, key_type);

                trace!(
                    "Looking for used {key_type} keys, from {start} to {}",
                    end - 1
                );

                let max = keys
                    .iter()
                    .filter(|(_index, key)| receiver_preimages.contains(&key.privacy_preimage()))
                    .map(|(index, _key)| *index)
                    .max();

                if let Some(max) = max {
                    debug!("Found a used {key_type} key, index: {max}");
                    max_index = Some(max);
                } else {
                    break;
                }
            }

            ret.insert(key_type, max_index);
        }

        ret
    }

    /// Bump key indices to match the provided values.
    ///
    /// Does not persist. Caller must handle this.
    pub(super) fn bump_key_indices(&self, key_indices: HashMap<KeyType, Option<u64>>) {
        for (key_type, max_index) in key_indices {
            let max_index = max_index.unwrap_or(0);
            self.bump_key_index(key_type, max_index);
        }
    }

    /// Return the incoming UTXOs that are not yet known to this wallet.
    pub(super) async fn not_yet_claimed(
        &self,
        incoming_utxos: Vec<IncomingUtxoRecoveryData>,
    ) -> Result<Vec<UtxoRecoveryData>> {
        let already_claimed: HashSet<_> = self
            .get_utxos()
            .await?
            .into_iter()
            .map(|x| x.recovery_data.abs_i())
            .collect();

        let incoming_utxos: Vec<_> = incoming_utxos
            .into_iter()
            .map(|incoming| {
                let recovery_data: UtxoRecoveryData = incoming.into();
                recovery_data
            })
            .filter(|incoming| {
                let absi = incoming.abs_i();
                !already_claimed.contains(&absi)
            })
            .collect();

        Ok(incoming_utxos)
    }

    /// Return the incoming UTXOs that have keys that are known to this wallet.
    pub(super) fn have_matching_keys(
        &self,
        incoming_utxos: Vec<UtxoRecoveryData>,
    ) -> Vec<UtxoRecoveryData> {
        let all_keys = self.known_and_future_keys();
        let all_privacy_preimages: HashSet<Digest> = all_keys
            .values()
            .flat_map(|keys| keys.values().map(|key| key.privacy_preimage()))
            .collect();

        let num_keys: usize = all_keys.values().map(|x| x.len()).sum();
        debug!("Keys to compare the imported coins with: {num_keys}");

        let mut ret = vec![];
        for incoming in incoming_utxos {
            if all_privacy_preimages.contains(&incoming.receiver_preimage) {
                ret.push(incoming);
            } else {
                debug!(
                    "No key for the imported coin with AOCL leaf index {}",
                    incoming.aocl_index
                );
            }
        }

        ret

        // incoming_utxos
        //     .into_iter()
        //     .filter(|incoming| all_privacy_preimages.contains(&incoming.receiver_preimage))
        //     .collect()
    }

    /// Only return those UTXOs that are not spent.
    pub(super) async fn filter_unspent_utxos<F, Fut>(
        utxos: Vec<UtxoRecoveryData>,
        rpc_call: F,
    ) -> Result<Vec<UtxoRecoveryData>>
    where
        F: FnOnce(Vec<AbsoluteIndexSet>) -> Fut,
        Fut: std::future::Future<Output = Result<Vec<bool>>>,
    {
        let absis: Vec<_> = utxos.iter().map(|x| x.abs_i()).collect();

        let spent_flags = rpc_call(absis).await?;

        let unspent_utxos: Vec<_> = utxos
            .into_iter()
            .zip_eq(spent_flags)
            .filter(|(_utxo, is_spent)| !*is_spent)
            .map(|(utxo, _is_spent)| utxo)
            .collect();

        Ok(unspent_utxos)
    }
}

#[cfg(test)]
mod tests {
    use std::collections::BTreeMap;
    use std::sync::Arc;
    use std::sync::Mutex;

    use axum::Json;
    use neptune_consensus::transaction::utxo::Utxo;
    use neptune_consensus::type_scripts::native_currency_amount::NativeCurrencyAmount;
    use neptune_mutator_set::ms_membership_proof::MsMembershipProof;
    use neptune_mutator_set::mutator_set_accumulator::MutatorSetAccumulator;
    use neptune_primitives::network::Network;
    use neptune_rpc_api::model::message::BlockAoclInfo;
    use neptune_rpc_api::model::wallet::mutator_set::RpcIndexedAoclAuthPaths;
    use neptune_rpc_api::model::wallet::mutator_set::RpcMsMembershipProofPrivacyPreserving;
    use neptune_wallet::address::SpendingKey;
    use neptune_wallet::twenty_first::tip5::Tip5;
    use neptune_wallet::wallet_entropy::WalletEntropy;
    use serde_json::json;
    use serde_json::Value;
    use tracing_test::traced_test;

    use super::*;
    use crate::config::wallet::ScanConfig;
    use crate::config::wallet::WalletConfig;
    use crate::rpc_client::NodeRpcClient;
    use crate::tests::load_incoming_randomness;
    use crate::tests::test_wallet_db;
    use crate::tests::wallet_block_from_test_data;
    use crate::wallet::WalletState;

    async fn setup_wallet(num_future_keys: u64) -> WalletState {
        let network = Network::Main;
        let config = WalletConfig {
            id: 0,
            key: WalletEntropy::devnet_wallet(),
            scan_config: ScanConfig {
                num_keys: num_future_keys,
                start_height: 0,
                ..Default::default()
            },
            network,
        };

        let db_path = test_wallet_db().await;
        WalletState::new(config.clone(), &db_path).await.unwrap()
    }

    /// Coins of the wallet, one for each AOCL leaf from 0 on.
    fn coins_of(wallet: &WalletState, count: u64) -> Vec<IncomingUtxoRecoveryData> {
        let keys = wallet.keys(
            Range {
                start: 0,
                end: count,
            },
            KeyType::Symmetric,
        );
        let coin = |(index, key): &(u64, Arc<SpendingKey>)| {
            let amount = NativeCurrencyAmount::coins(1);
            IncomingUtxoRecoveryData {
                utxo: Utxo::new_native_currency(Digest::default(), amount),
                sender_randomness: Tip5::hash(index),
                receiver_preimage: key.privacy_preimage(),
                aocl_index: *index,
            }
        };
        keys.iter().map(coin).collect()
    }

    /// The test block at `height`, with a made-up range of AOCL leaves.
    fn block_with(height: u64, range: std::ops::RangeInclusive<u64>) -> BlockAoclInfo {
        let block = wallet_block_from_test_data(height).unwrap();
        BlockAoclInfo {
            header: (&block.kernel.header).into(),
            block_hash: block.hash,
            min_aocl_index: *range.start(),
            max_aocl_index: *range.end(),
        }
    }

    /// Starts a node that holds the coins, all unspent, and names `blocks` as
    /// the possible origin of each. Returns a client and the requests it sends.
    async fn node_with(
        coins: &[IncomingUtxoRecoveryData],
        blocks: Vec<BlockAoclInfo>,
    ) -> (NodeRpcClient, Arc<Mutex<Vec<Value>>>) {
        let mut set = MutatorSetAccumulator::default();
        let mut proofs: Vec<(Digest, MsMembershipProof)> = vec![];
        for coin in coins {
            let (item, record) = (Tip5::hash(&coin.utxo), coin.addition_record());
            for (item, proof) in &mut proofs {
                proof.update_from_addition(*item, &set, &record).unwrap();
            }
            let proof = set.prove(item, coin.sender_randomness, coin.receiver_preimage);
            proofs.push((item, proof));
            set.add(&record);
        }
        let proof_of = move |(coin, (_, proof)): (&IncomingUtxoRecoveryData, _)| {
            let proof: MsMembershipProof = proof;
            let paths = BTreeMap::from([(coin.aocl_index, proof.auth_path_aocl.into())]);
            let proof = RpcMsMembershipProofPrivacyPreserving {
                aocl_auth_paths: RpcIndexedAoclAuthPaths(paths),
                target_chunks: proof.target_chunks.into(),
            };
            let index_set = UtxoRecoveryData::from(coin.clone()).abs_i();
            (json!([[index_set]]), json!(proof))
        };
        let proofs: Vec<(Value, Value)> = coins.iter().zip(proofs).map(proof_of).collect();
        let set = json!(neptune_rpc_api::model::block::body::RpcMutatorSetAccumulator::from(&set));

        let asked = Arc::new(Mutex::new(vec![]));
        let log = asked.clone();
        let answer = move |Json(request): Json<Value>| async move {
            log.lock().unwrap().push(request.clone());
            let result = match request["method"].as_str().unwrap() {
                "archival_areBloomIndicesSet" => json!({ "areSet": false }),
                "wallet_restoreMembershipProof" => {
                    let proof = proofs.iter().find(|(coin, _)| *coin == request["params"]);
                    json!({ "snapshot": {
                        "syncedHeight": 38289,
                        "syncedHash": Digest::default(),
                        "syncedMutatorSet": set,
                        "membershipProofs": [proof.unwrap().1],
                    }})
                }
                "archival_utxoOriginFromAbsoluteIndices" => json!({ "blockInfos": blocks }),
                other => panic!("the import has no need for {other}"),
            };
            Json(json!({ "jsonrpc": "2.0", "id": request["id"], "result": result }))
        };
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let url = format!("http://{}", listener.local_addr().unwrap());
        let node = axum::Router::new().fallback(answer);
        tokio::spawn(async move { axum::serve(listener, node).await });

        (NodeRpcClient::new(&url), asked)
    }

    #[tokio::test]
    async fn an_import_does_not_tell_the_node_which_coins_it_is_for() {
        let wallet = setup_wallet(5).await;
        let coins = coins_of(&wallet, 5);
        let blocks = vec![
            block_with(38262, 5..=9),
            block_with(38260, 0..=2),
            block_with(38261, 3..=4),
        ];
        let (node, asked) = node_with(&coins, blocks).await;

        let recovered = wallet.import_randomness(&node, coins.clone()).await;

        let index_sets = coins.iter().map(|coin| {
            let recovery_data: UtxoRecoveryData = coin.clone().into();
            recovery_data.abs_i()
        });
        let allowed = index_sets.flat_map(|set| [json!([set]), json!([[set]])]);
        let allowed = allowed.collect_vec();
        for request in asked.lock().unwrap().iter() {
            assert!(allowed.contains(&request["params"]), "sent: {request}");
        }
        assert_eq!(NativeCurrencyAmount::coins(5), recovered.unwrap());
        let mut found = wallet.get_utxos().await.unwrap();
        found.sort_by_key(|coin| coin.recovery_data.aocl_index);
        let found: Vec<_> = found
            .iter()
            .map(|coin| {
                let block = &coin.confirmed_in_block;
                assert_eq!(
                    block.block_height,
                    u64::try_from(coin.confirm_height).unwrap()
                );
                (block.block_height, block.block_digest, block.timestamp)
            })
            .collect();
        let expected = [38260, 38260, 38260, 38261, 38261].map(|height| {
            let block = wallet_block_from_test_data(height).unwrap();
            (height, block.hash, block.kernel.header.timestamp)
        });
        assert_eq!(expected.to_vec(), found);
    }

    #[tokio::test]
    async fn a_coin_from_a_block_the_node_does_not_name_is_left_out() {
        let wallet = setup_wallet(3).await;
        let coins = coins_of(&wallet, 3);
        let blocks = vec![block_with(38260, 0..=0), block_with(38262, 2..=2)];
        let (node, _) = node_with(&coins, blocks).await;

        let recovered = wallet.import_randomness(&node, coins).await.unwrap();

        assert_eq!(NativeCurrencyAmount::coins(2), recovered);
        assert_eq!(2, wallet.get_utxos().await.unwrap().len());
    }

    fn incoming_randomness_38343() -> Vec<IncomingUtxoRecoveryData> {
        load_incoming_randomness("devnet_incoming_randomness_block38434.dat")
    }

    fn incoming_randomness_41089() -> Vec<IncomingUtxoRecoveryData> {
        load_incoming_randomness("devnet_incoming_randomness_block41089.dat")
    }

    fn incoming_randomness_41098() -> Vec<IncomingUtxoRecoveryData> {
        load_incoming_randomness("devnet_incoming_randomness_block41098.dat")
    }

    #[tokio::test]
    async fn deduplicate_devnet() {
        let incoming = incoming_randomness_38343();
        let expected = incoming.clone();
        let result = WalletState::deduplicate_recovery_data(incoming);
        assert_eq!(expected, result);
    }

    #[traced_test]
    #[tokio::test]
    async fn max_key_index_devnet_38343_short_lookahead() {
        let wallet = setup_wallet(4).await;
        let incoming = incoming_randomness_38343();
        let result = wallet.max_key_index_used(&incoming);
        assert_eq!(result[&KeyType::Generation], Some(2));
        assert_eq!(result[&KeyType::Symmetric], Some(4));
    }

    #[traced_test]
    #[tokio::test]
    async fn have_matching_keys_devnet_short_lookahead() {
        let wallet = setup_wallet(4).await;
        let incoming = incoming_randomness_38343();
        let result = wallet.max_key_index_used(&incoming);
        wallet.bump_key_indices(result);
        let incoming: Vec<UtxoRecoveryData> = incoming.into_iter().map(|x| x.into()).collect();
        let expected = incoming.clone();
        let result = wallet.have_matching_keys(incoming);
        assert_eq!(expected.len(), result.len());
        assert_eq!(expected, result);
    }

    #[tokio::test]
    async fn max_key_index_devnet_38343() {
        let wallet = setup_wallet(25).await;
        let incoming = incoming_randomness_38343();
        let result = wallet.max_key_index_used(&incoming);
        assert_eq!(result[&KeyType::Generation], Some(2));
        assert_eq!(result[&KeyType::Symmetric], Some(4));
        assert_eq!(result[&KeyType::EcHybrid], None);
        assert_eq!(result[&KeyType::ViewingAddress], None);
    }

    #[tokio::test]
    async fn max_key_index_devnet_41089() {
        let wallet = setup_wallet(25).await;
        let incoming = incoming_randomness_41089();
        let result = wallet.max_key_index_used(&incoming);
        assert_eq!(result[&KeyType::Generation], Some(2));
        assert_eq!(result[&KeyType::Symmetric], Some(4));
        assert_eq!(result[&KeyType::EcHybrid], Some(21));
        assert_eq!(result[&KeyType::ViewingAddress], Some(11));
    }

    #[tokio::test]
    async fn max_key_index_devnet_41098() {
        let wallet = setup_wallet(25).await;
        let incoming = incoming_randomness_41098();
        let result = wallet.max_key_index_used(&incoming);
        assert_eq!(result[&KeyType::Generation], Some(2));
        assert_eq!(result[&KeyType::Symmetric], Some(4));
        assert_eq!(result[&KeyType::EcHybrid], Some(42));
        assert_eq!(result[&KeyType::ViewingAddress], Some(12));
    }

    #[tokio::test]
    async fn bump_key_indices_devnet_38343() {
        let wallet = setup_wallet(25).await;
        let incoming = incoming_randomness_38343();
        let num_keys_before: usize = wallet
            .known_and_future_keys()
            .values()
            .map(|x| x.len())
            .sum();
        let key_indices = wallet.max_key_index_used(&incoming);
        wallet.bump_key_indices(key_indices);
        let num_keys_after: usize = wallet
            .known_and_future_keys()
            .values()
            .map(|x| x.len())
            .sum();

        assert_eq!(6 + num_keys_before, num_keys_after);

        // Verify that wallet's index represents *next* derived key
        assert_eq!(3, wallet.ephemeral_key_index(KeyType::Generation));
        assert_eq!(5, wallet.ephemeral_key_index(KeyType::Symmetric));
        assert_eq!(1, wallet.ephemeral_key_index(KeyType::EcHybrid));
        assert_eq!(1, wallet.ephemeral_key_index(KeyType::ViewingAddress));

        // Verify known (not future) keys after
        let known_keys = wallet.all_known_keys();
        assert_eq!(
            3,
            known_keys
                .iter()
                .filter(|x| matches!(x, SpendingKey::Generation(_)))
                .count()
        );
        assert_eq!(
            5,
            known_keys
                .iter()
                .filter(|x| matches!(x, SpendingKey::Symmetric(_)))
                .count()
        );
        assert_eq!(
            1,
            known_keys
                .iter()
                .filter(|x| matches!(x, SpendingKey::EcHybrid(_)))
                .count()
        );
        assert_eq!(
            1,
            known_keys
                .iter()
                .filter(|x| matches!(x, SpendingKey::ViewingAddressKey(_)))
                .count()
        );
    }

    #[tokio::test]
    async fn not_yet_claimed_devnet() {
        let wallet = setup_wallet(25).await;
        let incoming = incoming_randomness_38343();
        let expected: Vec<UtxoRecoveryData> =
            incoming.clone().into_iter().map(|x| x.into()).collect();
        let result = wallet.not_yet_claimed(incoming).await.unwrap();
        assert_eq!(expected, result);
    }

    #[traced_test]
    #[tokio::test]
    async fn have_matching_keys_devnet() {
        for incoming in [
            incoming_randomness_38343(),
            incoming_randomness_41089(),
            incoming_randomness_41098(),
        ] {
            let wallet = setup_wallet(25).await;
            let key_indices = wallet.max_key_index_used(&incoming);
            wallet.bump_key_indices(key_indices);
            let incoming: Vec<UtxoRecoveryData> = incoming.into_iter().map(|x| x.into()).collect();
            let expected = incoming.clone();
            let result = wallet.have_matching_keys(incoming);
            assert_eq!(expected.len(), result.len());
            assert_eq!(expected, result);
        }
    }

    #[tokio::test]
    async fn filter_unspents() {
        let incoming = incoming_randomness_38343();
        let incoming: Vec<UtxoRecoveryData> = incoming.into_iter().map(|x| x.into()).collect();

        // Mock spent status to what it was at block height 38,434
        let mut mock_spent_status = vec![true; 30];
        mock_spent_status[26] = false;
        mock_spent_status[28] = false;
        mock_spent_status[29] = false;

        let result = WalletState::filter_unspent_utxos(incoming.clone(), |_absis| async move {
            Ok(mock_spent_status)
        })
        .await
        .expect("Filtering failed");

        assert_eq!(
            vec![
                incoming[26].clone(),
                incoming[28].clone(),
                incoming[29].clone()
            ],
            result
        );
    }
}
