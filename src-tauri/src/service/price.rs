//! What NPT is worth in other currencies, for the fiat values a user can turn on.
//!
//! Only the display uses it: sends, receiving and syncing never wait for a price.

use std::collections::HashMap;
use std::time::Duration;
use std::time::SystemTime;

use anyhow::ensure;
use anyhow::Context;
use anyhow::Result;
use neptune_primitives::network::Network;
use once_cell::sync::Lazy;
use serde::Serialize;
use tokio::sync::Mutex;
use tracing::debug;
use tracing::info;
use tracing::warn;
use tracing::Level;

use crate::config::Config;
use crate::service::app::USER_AGENT;

/// The currencies a user can choose from, in the order they are listed.
pub(crate) const CURRENCIES: [&str; 15] = [
    "EUR", "USD", "GBP", "CHF", "JPY", "CAD", "AUD", "SEK", "NOK", "DKK", "PLN", "BRL", "INR",
    "CNY", "KRW",
];

const PRICE_URL: &str = "https://api.coingecko.com/api/v3/simple/price";
const COIN: &str = "neptune-cash";
const UPDATED_AT: &str = "last_updated_at";
/// The dialog that turns fiat values on names this interval.
const ASK_EVERY: Duration = Duration::from_secs(10 * 60);
const TIMEOUT: Duration = Duration::from_secs(15);

pub(crate) static COINGECKO: Lazy<PriceSource> = Lazy::new(|| PriceSource::new(PRICE_URL));

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct NptPrice {
    /// What one NPT is worth, by currency code.
    rates: HashMap<&'static str, f64>,
    /// When CoinGecko last updated the price, in Unix seconds.
    updated_at: f64,
}

/// By coin, then by lowercase currency code.
type Answer = HashMap<String, HashMap<String, Option<f64>>>;

impl NptPrice {
    fn from_answer(answer: &Answer) -> Result<Self> {
        let prices = answer.get(COIN).context("NPT is not in the answer")?;
        let price = |key: &str| prices.get(key).copied().flatten();
        let rates: HashMap<_, _> = CURRENCIES
            .into_iter()
            .filter_map(|code| Some((code, price(&code.to_lowercase())?)))
            .filter(|(_, rate)| *rate > 0.0)
            .collect();
        ensure!(!rates.is_empty(), "the answer has no price");
        let updated_at = price(UPDATED_AT).context("the price has no time")?;
        Ok(Self { rates, updated_at })
    }
}

#[derive(Clone, Copy, PartialEq)]
enum Outcome {
    Price,
    Unreachable,
    /// Refused, too slow or without a usable price.
    NoPrice,
}

#[derive(Default)]
struct Latest {
    price: Option<NptPrice>,
    asked_at: Option<SystemTime>,
    outcome: Option<Outcome>,
}

impl Latest {
    /// Takes in the result of a request and returns the line to log. Only a
    /// change from the request before is logged above Debug, so that neither
    /// the regular requests nor a long outage fill the log.
    fn update(&mut self, result: Result<NptPrice>) -> (Level, String) {
        let (outcome, level, line) = match result {
            Ok(price) => {
                let again = if self.price.is_some() { " again" } else { "" };
                self.price = Some(price);
                let line = format!("Got the NPT price from CoinGecko{again}");
                (Outcome::Price, Level::INFO, line)
            }
            Err(error) => {
                let (outcome, pause) = if never_arrived(&error) {
                    self.asked_at = None;
                    // As often as the page calls.
                    (Outcome::Unreachable, "minute".to_string())
                } else {
                    let minutes = ASK_EVERY.as_secs() / 60;
                    (Outcome::NoPrice, format!("{minutes} minutes"))
                };
                let line = format!(
                    "Could not get the NPT price from CoinGecko, trying again every {pause}: {error:#}"
                );
                (outcome, Level::WARN, line)
            }
        };
        let changed = self.outcome.replace(outcome) != Some(outcome);
        (if changed { level } else { Level::DEBUG }, line)
    }
}

pub(crate) struct PriceSource {
    url: String,
    latest: Mutex<Latest>,
}

impl PriceSource {
    fn new(url: &str) -> Self {
        Self {
            url: url.to_string(),
            latest: Mutex::default(),
        }
    }

    /// The latest price, asked for once every [`ASK_EVERY`], or again at the next
    /// call when CoinGecko could not be reached. A failed request leaves the
    /// price before it, whose age the caller has to check.
    async fn price(&self, now: SystemTime) -> Option<NptPrice> {
        // Held during the request, so that two callers never both ask.
        let mut latest = self.latest.lock().await;
        // A clock that was set back counts as due.
        let due = latest.asked_at.is_none_or(|asked_at| {
            now.duration_since(asked_at)
                .map_or(true, |passed| passed >= ASK_EVERY)
        });
        if due {
            latest.asked_at = Some(now);
            match latest.update(self.request().await) {
                (Level::INFO, line) => info!("{line}"),
                (Level::WARN, line) => warn!("{line}"),
                (_, line) => debug!("{line}"),
            }
        }
        latest.price.clone()
    }

    /// Asks for every currency, so the request does not tell which one is in use.
    async fn request(&self) -> Result<NptPrice> {
        let currencies = CURRENCIES.join(",").to_lowercase();
        let request = reqwest::Client::new()
            .get(&self.url)
            .query(&[
                ("ids", COIN),
                ("vs_currencies", &currencies),
                ("include_last_updated_at", "true"),
            ])
            .header("User-Agent", USER_AGENT)
            .timeout(TIMEOUT);
        let answer = async { request.send().await?.error_for_status()?.json().await }
            .await
            // Kept out of the log, as it is long and always the same.
            .map_err(reqwest::Error::without_url)?;
        NptPrice::from_answer(&answer)
    }
}

fn never_arrived(error: &anyhow::Error) -> bool {
    error
        .downcast_ref::<reqwest::Error>()
        .is_some_and(reqwest::Error::is_connect)
}

/// The latest price, or none, without a request, while fiat values are off or
/// the network is a test network, whose coins are worth nothing.
pub(crate) async fn price_for(config: &Config, source: &PriceSource) -> Result<Option<NptPrice>> {
    let wanted = config.get_fiat_currency().await?.is_some()
        && matches!(config.get_network().await?, Network::Main);
    if !wanted {
        return Ok(None);
    }
    Ok(source.price(SystemTime::now()).await)
}

#[cfg(test)]
mod tests {
    use std::sync::atomic::AtomicUsize;
    use std::sync::atomic::Ordering;
    use std::sync::Arc;

    use axum::extract::RawQuery;
    use axum::http::HeaderMap;
    use axum::http::StatusCode;
    use serde_json::json;

    use super::*;
    use crate::tests::unit_test_dir;

    const GOOD: &str =
        r#"{"neptune-cash":{"eur":0.1217,"usd":0.1299,"last_updated_at":1798500897}}"#;

    /// A stand-in for CoinGecko that gives the answers in turn, then repeats
    /// the last one, and counts the requests.
    async fn source(answers: &'static [(u16, &'static str)]) -> (PriceSource, Arc<AtomicUsize>) {
        let requests = Arc::new(AtomicUsize::new(0));
        let counter = requests.clone();
        let answer = move |headers: HeaderMap, RawQuery(query): RawQuery| async move {
            assert_eq!(headers["user-agent"], USER_AGENT);
            let query = query.unwrap();
            assert!(query.contains("ids=neptune-cash"));
            assert!(CURRENCIES
                .iter()
                .all(|code| query.contains(&code.to_lowercase())));
            let nth = counter.fetch_add(1, Ordering::Relaxed);
            let (status, body) = answers[nth.min(answers.len() - 1)];
            (StatusCode::from_u16(status).unwrap(), body)
        };
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let url = format!("http://{}", listener.local_addr().unwrap());
        let server = axum::Router::new().fallback(answer);
        tokio::spawn(async move { axum::serve(listener, server).await });
        (PriceSource::new(&url), requests)
    }

    fn price(answer: serde_json::Value) -> Result<NptPrice> {
        NptPrice::from_answer(&serde_json::from_value(answer)?)
    }

    #[test]
    fn unusable_prices_are_left_out() {
        let read = price(json!({ "neptune-cash": {
            "eur": 0.1217, "usd": null, "gbp": 0, "chf": -1, "jpy": 20, "xyz": 5,
            "last_updated_at": 1798500897,
        }}))
        .unwrap();
        assert_eq!(read.rates, HashMap::from([("EUR", 0.1217), ("JPY", 20.0)]));
        assert_eq!(read.updated_at, 1798500897.0);
    }

    #[test]
    fn an_answer_without_a_usable_price_is_an_error() {
        for answer in [
            json!({}),
            json!({ "neptune-cash": {} }),
            json!({ "other-coin": { "eur": 1, "last_updated_at": 1 } }),
            json!({ "neptune-cash": { "eur": 0, "last_updated_at": 1 } }),
            json!({ "neptune-cash": { "eur": 0.1 } }),
            json!({ "neptune-cash": { "eur": "0.1", "last_updated_at": 1 } }),
            json!({ "status": { "error_code": 429 } }),
            json!([]),
        ] {
            assert!(price(answer.clone()).is_err(), "{answer}");
        }
    }

    #[tokio::test]
    async fn asks_once_per_interval() {
        let (source, requests) = source(&[(200, GOOD)]).await;
        let start = SystemTime::now();
        let (first, second) = tokio::join!(source.price(start), source.price(start));
        assert_eq!(first.unwrap().rates["EUR"], 0.1217);
        assert!(second.is_some());
        source.price(start + ASK_EVERY - TIMEOUT).await;
        assert_eq!(requests.load(Ordering::Relaxed), 1);

        source.price(start + ASK_EVERY).await;
        assert_eq!(requests.load(Ordering::Relaxed), 2);
        // The clock is set back by a day.
        source.price(start - 144 * ASK_EVERY).await;
        assert_eq!(requests.load(Ordering::Relaxed), 3);
    }

    #[tokio::test]
    async fn a_refused_request_keeps_the_last_price_and_waits() {
        let (source, requests) = source(&[(200, GOOD), (429, "{}"), (200, "not JSON")]).await;
        let start = SystemTime::now();
        let first = source.price(start).await;
        assert!(first.is_some());
        for (interval, expected) in [(1, 2), (2, 3)] {
            let now = start + interval * ASK_EVERY;
            assert_eq!(source.price(now).await, first);
            assert_eq!(source.price(now).await, first);
            assert_eq!(requests.load(Ordering::Relaxed), expected);
        }
    }

    async fn unreachable_source() -> PriceSource {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        PriceSource::new(&format!("http://{}", listener.local_addr().unwrap()))
    }

    #[tokio::test]
    async fn only_a_change_is_logged_above_debug() {
        let (source, _) = source(&[
            (200, GOOD),
            (200, GOOD),
            (429, "{}"),
            (200, "{}"),
            (200, GOOD),
        ])
        .await;
        let unreachable = unreachable_source().await;
        let mut latest = Latest::default();
        for (source, level, words) in [
            (&unreachable, Level::WARN, "every minute: "),
            (&unreachable, Level::DEBUG, "every minute: "),
            (&source, Level::INFO, "Got the NPT price from CoinGecko"),
            (
                &source,
                Level::DEBUG,
                "Got the NPT price from CoinGecko again",
            ),
            (
                &source,
                Level::WARN,
                "every 10 minutes: HTTP status client error (429 Too Many Requests)",
            ),
            (
                &source,
                Level::DEBUG,
                "every 10 minutes: NPT is not in the answer",
            ),
            (&unreachable, Level::WARN, "every minute: "),
            (
                &source,
                Level::INFO,
                "Got the NPT price from CoinGecko again",
            ),
        ] {
            let (logged_at, line) = latest.update(source.request().await);
            assert_eq!(logged_at, level, "{line}");
            assert!(line.contains(words), "{line}");
            assert_eq!(line.ends_with("again"), words.ends_with("again"), "{line}");
            assert!(!line.contains("http://"), "{line}");
        }
    }

    #[tokio::test]
    async fn an_unreachable_server_is_tried_again_at_the_next_call() {
        let source = unreachable_source().await;
        assert_eq!(source.price(SystemTime::now()).await, None);
        assert_eq!(source.latest.lock().await.asked_at, None);
    }

    #[tokio::test]
    async fn no_request_while_off_or_on_a_test_network() {
        let (source, requests) = source(&[(200, GOOD)]).await;
        let config = Config::new(&unit_test_dir()).await.unwrap();
        assert_eq!(price_for(&config, &source).await.unwrap(), None);

        config.set_fiat_currency(Some("EUR")).await.unwrap();
        config.set_network(Network::RegTest).await.unwrap();
        assert_eq!(price_for(&config, &source).await.unwrap(), None);
        assert_eq!(requests.load(Ordering::Relaxed), 0);

        config.set_network(Network::Main).await.unwrap();
        assert!(price_for(&config, &source).await.unwrap().is_some());
        assert_eq!(requests.load(Ordering::Relaxed), 1);

        config.set_fiat_currency(None).await.unwrap();
        assert_eq!(price_for(&config, &source).await.unwrap(), None);
    }
}
