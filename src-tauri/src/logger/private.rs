//! Keeps the computer's user name and the address of the user's own node out of
//! the log, whichever line they are in. Errors from libraries can hold both.

use std::sync::RwLock;

use once_cell::sync::Lazy;
use reqwest::Url;

/// Each text to hide, with what stands in for it.
static HIDDEN: Lazy<RwLock<Vec<(String, &str)>>> = Lazy::new(|| RwLock::new(home_folder()));

/// The home folder, whose path holds the user name.
fn home_folder() -> Vec<(String, &'static str)> {
    let Some(home) = std::env::home_dir() else {
        return vec![];
    };
    let home = home.to_string_lossy().into_owned();
    if home.len() < 2 {
        return vec![];
    }
    // Debug output doubles the backslashes of a Windows path.
    vec![(home.replace('\\', r"\\"), "~"), (home, "~")]
}

/// Hides the address of a node, unless it is this computer.
pub(crate) fn hide_node(url: &str) {
    let Some(address) = private_address(url) else {
        return;
    };
    let mut hidden = HIDDEN.write().unwrap();
    if !hidden.iter().any(|(text, _)| *text == address) {
        hidden.push((address, "custom-node"));
    }
}

/// The host and port of `url` as errors show them, or None if it is this
/// computer.
fn private_address(url: &str) -> Option<String> {
    let url = Url::parse(url).ok()?;
    let host = url.host_str()?;
    if ["localhost", "127.0.0.1", "[::1]"].contains(&host) {
        return None;
    }
    let port = url.port().map(|port| format!(":{port}"));
    Some(format!("{host}{}", port.unwrap_or_default()))
}

pub(super) fn without_private(line: &str) -> String {
    hide(line, &HIDDEN.read().unwrap())
}

fn hide(line: &str, hidden: &[(String, &str)]) -> String {
    hidden
        .iter()
        .fold(line.to_string(), |line, (text, instead)| {
            line.replace(text, instead)
        })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_address_of_an_own_node_is_hidden() {
        let hidden = |url| private_address(url);
        assert_eq!(
            Some("192.168.1.20:9797".to_string()),
            hidden("http://192.168.1.20:9797")
        );
        assert_eq!(
            Some("node.example.org".to_string()),
            hidden("https://me:secret@Node.Example.org/rpc")
        );
        assert_eq!(None, hidden("http://localhost:9797"));
        assert_eq!(None, hidden("http://127.0.0.1:9797"));
        assert_eq!(None, hidden("not a url"));

        hide_node("http://192.0.2.1:9797");
        assert_eq!(
            "error sending request for url (http://custom-node/)",
            without_private("error sending request for url (http://192.0.2.1:9797/)")
        );
    }

    #[test]
    fn the_home_folder_is_hidden() {
        let home = std::env::home_dir().unwrap();
        let file = home.join("coins.dat");

        for line in [format!("no file {}", file.display()), format!("{file:?}")] {
            let shown = without_private(&line);
            assert!(!shown.contains(home.file_name().unwrap().to_str().unwrap()));
            assert!(shown.contains('~') && shown.contains("coins.dat"));
        }
    }
}
