//! Copies secrets, such as a seed phrase, marked so that clipboard history and
//! sync keep no copy: on Windows its history and cloud clipboard, elsewhere the
//! clipboard managers that honour the common hint.

#[cfg_attr(feature = "gui", tauri::command)]
#[cfg(feature = "gui")]
pub(crate) fn copy_secret(text: String) -> Result<(), String> {
    imp::copy(text).map_err(|error| {
        tracing::warn!("Could not copy to the clipboard: {error}");
        "Could not copy to the clipboard.".to_string()
    })
}

#[cfg(all(
    feature = "gui",
    any(windows, target_os = "macos", target_os = "linux")
))]
mod imp {
    use std::sync::Mutex;

    // Kept for the app's life: on Linux the copy lasts only while its
    // clipboard does, and a clipboard manager told to skip it will not keep it.
    static CLIPBOARD: Mutex<Option<arboard::Clipboard>> = Mutex::new(None);

    pub(super) fn copy(text: String) -> Result<(), arboard::Error> {
        let mut clipboard = CLIPBOARD
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        if clipboard.is_none() {
            *clipboard = Some(arboard::Clipboard::new()?);
        }
        let Some(clipboard) = clipboard.as_mut() else {
            unreachable!("set above");
        };
        let set = clipboard.set();
        // Covers both clipboard history and the cloud clipboard.
        #[cfg(windows)]
        let set = arboard::SetExtWindows::exclude_from_monitoring(set);
        #[cfg(target_os = "macos")]
        let set = arboard::SetExtApple::exclude_from_history(set);
        #[cfg(target_os = "linux")]
        let set = arboard::SetExtLinux::exclude_from_history(set);
        set.text(text)
    }
}

#[cfg(all(
    feature = "gui",
    not(any(windows, target_os = "macos", target_os = "linux"))
))]
mod imp {
    pub(super) fn copy(_text: String) -> Result<(), &'static str> {
        Err("no clipboard on this system")
    }
}
