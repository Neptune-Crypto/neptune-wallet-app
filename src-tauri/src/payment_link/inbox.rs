//! The link the operating system last handed to the wallet, kept until the
//! unlocked wallet asks for it. Only the newest is kept, so links that arrive
//! together open one dialog. A link may hold a secret key: it is never logged.

use std::sync::Mutex;

use super::is_link;

/// Tells the window that a link is waiting.
pub(crate) const EVENT: &str = "payment-link";

static PENDING: Mutex<Option<String>> = Mutex::new(None);

/// Keeps the link among a program's arguments; true if there was one.
pub(crate) fn offer(args: impl IntoIterator<Item = String>) -> bool {
    match args.into_iter().filter(|arg| is_link(arg)).last() {
        Some(link) => {
            *PENDING.lock().unwrap_or_else(|e| e.into_inner()) = Some(link);
            true
        }
        None => false,
    }
}

pub(crate) fn take() -> Option<String> {
    PENDING.lock().unwrap_or_else(|e| e.into_inner()).take()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn keeps_only_the_newest_link() {
        let args = |link: &str| vec!["wallet.exe".to_string(), link.to_string()];
        assert!(!offer(args("--minimized")));
        assert!(offer(args("neptunecash:first")));
        assert!(offer(args("NEPTUNECASH:second")));
        assert_eq!(take().as_deref(), Some("NEPTUNECASH:second"));
        assert_eq!(take(), None);
    }

    #[test]
    fn knows_a_link_by_its_scheme() {
        assert!(is_link("neptunecash:nolgam1"));
        assert!(is_link(" \tNeptuneCash:"));
        assert!(!is_link("neptunecash"));
        assert!(!is_link("neptunecashx:nolgam1"));
        assert!(!is_link("C:\\neptunecash:"));
        assert!(!is_link("n\u{e9}ptunecash:"));
    }
}
