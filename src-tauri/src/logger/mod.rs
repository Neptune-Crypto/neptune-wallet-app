mod last_failure;
mod private;

use std::collections::VecDeque;
use std::io::Write;
use std::str::FromStr;
use std::sync::Mutex;

pub(crate) use last_failure::LastFailure;
pub(crate) use private::hide_node;
use tracing::Level;
use tracing::Metadata;
use tracing_subscriber::filter;
use tracing_subscriber::filter::LevelFilter;
use tracing_subscriber::fmt::MakeWriter;
use tracing_subscriber::fmt::{self};
use tracing_subscriber::layer::SubscriberExt;
use tracing_subscriber::util::SubscriberInitExt;

/// How many lines each list of the log keeps.
const MAX_LINES: usize = 5_000;

static LOG: Mutex<Log> = Mutex::new(Log::new());

/// The log, which is only held in memory. Debug and Trace lines have a list of
/// their own, as there are enough of them to push all others out.
struct Log {
    events: VecDeque<(u64, String)>,
    details: VecDeque<(u64, String)>,
    /// How many lines were ever added. It gives each line its number, which
    /// puts the lines of both lists in order.
    num_added: u64,
}

impl Log {
    const fn new() -> Self {
        Self {
            events: VecDeque::new(),
            details: VecDeque::new(),
            num_added: 0,
        }
    }

    fn add(&mut self, line: String, is_detail: bool) {
        let list = if is_detail {
            &mut self.details
        } else {
            &mut self.events
        };
        if list.len() == MAX_LINES {
            list.pop_front();
        }
        list.push_back((self.num_added, line));
        self.num_added += 1;
    }

    fn lines(&self, with_details: bool) -> Vec<String> {
        let details = with_details.then_some(&self.details).into_iter().flatten();
        let mut lines: Vec<_> = self.events.iter().chain(details).collect();
        lines.sort_by_key(|(number, _)| *number);
        lines.into_iter().map(|(_, line)| line.clone()).collect()
    }

    fn clear(&mut self) {
        self.events.clear();
        self.details.clear();
    }
}

struct MemoryLogger;

/// Adds to the log. The fmt layer writes each line in one go.
struct LineWriter {
    is_detail: bool,
}

impl Write for LineWriter {
    fn write(&mut self, buf: &[u8]) -> std::io::Result<usize> {
        let line = private::without_private(&String::from_utf8_lossy(buf));

        let debug = cfg!(any(
            feature = "dev-release",
            not(feature = "gui"),
            debug_assertions
        )) || std::env::var("DEBUG").is_ok();
        if debug {
            std::io::stdout().write_all(line.as_bytes())?;
        }

        LOG.lock().unwrap().add(line, self.is_detail);
        Ok(buf.len())
    }

    fn flush(&mut self) -> std::io::Result<()> {
        Ok(())
    }
}

impl<'a> MakeWriter<'a> for MemoryLogger {
    type Writer = LineWriter;

    fn make_writer(&'a self) -> LineWriter {
        LineWriter { is_detail: false }
    }

    fn make_writer_for(&'a self, meta: &Metadata<'_>) -> LineWriter {
        LineWriter {
            is_detail: *meta.level() > Level::INFO,
        }
    }
}

/// Starts to record lines up to `level`.
pub(crate) fn setup_logger(level: &str) {
    let fmt = fmt::Layer::default().with_writer(MemoryLogger);
    tracing_subscriber::registry()
        .with(build_target_filter(level))
        .with(fmt)
        .init();
}

/// The message of an error and those of its causes. Some libraries put the
/// cause in their own message too; it is then said once.
pub(crate) fn with_causes(error: &anyhow::Error) -> String {
    let mut text = String::new();
    for message in error.chain().map(ToString::to_string) {
        if text.is_empty() {
            text = message;
        } else if !text.contains(&message) {
            text = format!("{text}: {message}");
        }
    }
    text
}

fn build_target_filter(level: &str) -> tracing_subscriber::filter::Targets {
    let level = LevelFilter::from_str(level).unwrap_or(LevelFilter::DEBUG);
    // Other libraries only have their warnings and errors logged.
    filter::Targets::new()
        .with_default(level.min(LevelFilter::WARN))
        .with_targets(vec![
            ("neptune_cash", level),
            ("neptune_wallet", level),
            ("wallet", level),
            // Warns about each slow query, with all of its SQL.
            ("sqlx::query", level.min(LevelFilter::ERROR)),
        ])
}

/// The lines of the log, the oldest first. Those at Debug and Trace are left
/// out unless `details` is set.
#[cfg_attr(feature = "gui", tauri::command)]
#[cfg_attr(not(feature = "gui"), allow(unused))]
pub(crate) fn get_logs(details: bool) -> Vec<String> {
    LOG.lock().unwrap().lines(details)
}

#[cfg_attr(feature = "gui", tauri::command)]
#[cfg(feature = "gui")]
pub(crate) fn clear_logs() {
    LOG.lock().unwrap().clear();
}

#[cfg_attr(feature = "gui", tauri::command)]
#[cfg(feature = "gui")]
pub(crate) fn log(level: &str, message: &str) {
    const INTERFACE: &str = "wallet::interface";
    match level {
        "trace" => tracing::trace!(target: INTERFACE, "{}", message),
        "debug" => tracing::debug!(target: INTERFACE, "{}", message),
        "info" => tracing::info!(target: INTERFACE, "{}", message),
        "warn" => tracing::warn!(target: INTERFACE, "{}", message),
        "error" => tracing::error!(target: INTERFACE, "{}", message),
        _ => (),
    }
}

#[cfg(test)]
mod tests {
    use anyhow::anyhow;

    use super::*;

    #[test]
    fn details_do_not_push_out_an_error() {
        let mut log = Log::new();
        log.add("the scan started".to_string(), false);
        for number in 0..MAX_LINES + 10 {
            log.add(format!("detail {number}"), true);
        }
        log.add("an error".to_string(), false);

        assert_eq!(vec!["the scan started", "an error"], log.lines(false));

        let all = log.lines(true);
        assert_eq!(MAX_LINES + 2, all.len());
        assert_eq!(["the scan started", "detail 10"], all[..2]);
        assert_eq!("an error", all[MAX_LINES + 1]);

        log.clear();
        assert!(log.lines(true).is_empty());
    }

    #[test]
    fn only_debug_and_trace_lines_are_details() {
        let subscriber = tracing_subscriber::registry()
            .with(build_target_filter("trace"))
            .with(fmt::Layer::default().with_writer(MemoryLogger));
        tracing::subscriber::with_default(subscriber, || {
            tracing::trace!(target: "wallet", "marked trace");
            tracing::debug!(target: "wallet", "marked debug");
            tracing::info!(target: "wallet", "marked info");
            tracing::warn!(target: "wallet", "marked warn");
            tracing::error!(target: "wallet", "marked error");
        });

        let marked = |details| -> Vec<String> {
            let lines = get_logs(details).into_iter();
            lines
                .filter_map(|line| Some(line.split_once("marked ")?.1.trim_end().to_string()))
                .collect()
        };
        assert_eq!(["info", "warn", "error"], marked(false)[..]);
        assert_eq!(
            ["trace", "debug", "info", "warn", "error"],
            marked(true)[..]
        );
    }

    #[test]
    fn each_cause_is_said_once() {
        let locked = std::io::Error::other("database is locked");
        let error = anyhow!(sqlx::Error::from(locked)).context("could not store the block");
        assert_eq!(
            "could not store the block: error communicating with database: database is locked",
            with_causes(&error)
        );
        assert_eq!("no wallet", with_causes(&anyhow!("no wallet")));
    }

    #[test]
    fn libraries_only_get_their_warnings_logged() {
        for (chosen, own_debug, library_warns) in [
            ("debug", true, true),
            ("info", false, true),
            ("error", false, false),
        ] {
            let filter = build_target_filter(chosen);
            assert_eq!(own_debug, filter.would_enable("wallet::rpc", &Level::DEBUG));
            assert_eq!(library_warns, filter.would_enable("tauri", &Level::WARN));
            assert!(!filter.would_enable("tauri", &Level::INFO));
            assert!(filter.would_enable("sqlx::pool", &Level::ERROR));
            assert!(!filter.would_enable("sqlx::query", &Level::WARN));
        }
    }
}
