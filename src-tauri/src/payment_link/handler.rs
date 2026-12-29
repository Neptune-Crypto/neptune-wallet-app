//! Which app opens `neptunecash:` links. Windows and Linux register at run
//! time, never from the installers: NIP-2 lets a wallet take the scheme from
//! another app only when the user asks.

use std::io;
use std::path::Path;
use std::path::PathBuf;
use std::sync::Arc;

use anyhow::Context;
use anyhow::Result;
use tracing::warn;

use crate::config::Config;

#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) enum Holder {
    This,
    Other,
    Nobody,
    /// This system has no handler this wallet can set.
    Unsupported,
}

/// What the wallet keeps about the links, between starts.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) enum Choice {
    On,
    Off,
    /// The wallet held the links and another app took them; the user has not
    /// yet said whether to take them back.
    Lost,
}

/// Run at start in release builds. Takes the links when no app holds them,
/// unless the user turned them off, and notes when another app took them.
#[cfg_attr(debug_assertions, allow(dead_code))]
pub(crate) async fn check_at_start() {
    if let Err(e) = hold_links().await {
        warn!("Could not check which app opens payment links: {e:#}");
    }
}

#[cfg_attr(debug_assertions, allow(dead_code))]
async fn hold_links() -> Result<()> {
    let config = crate::service::get_state::<Arc<Config>>();
    let choice = config.get_payment_link_choice().await?;
    let holder = tokio::task::spawn_blocking(holder).await?;
    let next = match (choice, holder) {
        (_, Holder::Unsupported) | (Some(Choice::Off), _) => return Ok(()),
        // Taken again when this wallet holds them, which also updates where
        // the wallet is, such as a moved AppImage.
        (_, Holder::Nobody | Holder::This) => {
            tokio::task::spawn_blocking(take)
                .await?
                .context("could not make this wallet open them")?;
            Choice::On
        }
        // A first start never asks for links another app holds.
        (None, Holder::Other) => Choice::Off,
        (Some(Choice::On | Choice::Lost), Holder::Other) => Choice::Lost,
    };
    if Some(next) != choice {
        config.set_payment_link_choice(next).await?;
    }
    Ok(())
}

/// The program links should start: on Linux the AppImage, if this runs from one.
fn this_program() -> io::Result<PathBuf> {
    #[cfg(target_os = "linux")]
    if let Some(appimage) = std::env::var_os("APPIMAGE") {
        return Ok(PathBuf::from(appimage));
    }
    std::env::current_exe()
}

#[cfg_attr(not(windows), allow(dead_code))]
fn same_program(a: &Path, b: &Path) -> bool {
    match (a.canonicalize(), b.canonicalize()) {
        (Ok(a), Ok(b)) => a == b,
        _ => a
            .to_string_lossy()
            .eq_ignore_ascii_case(&b.to_string_lossy()),
    }
}

pub(crate) fn holder() -> Holder {
    match this_program() {
        Ok(program) => platform::holder(&program),
        Err(_) => Holder::Unsupported,
    }
}

/// Makes this wallet open the links, or points them at its current location.
pub(crate) fn take() -> io::Result<()> {
    platform::take(&this_program()?)
}

/// Lets go of the links, if this wallet holds them.
pub(crate) fn release() -> io::Result<()> {
    let program = this_program()?;
    if platform::holder(&program) == Holder::This {
        platform::release()
    } else {
        Ok(())
    }
}

#[cfg(windows)]
use windows as platform;

#[cfg(windows)]
mod windows {
    use std::io;
    use std::path::Path;
    use std::ptr::null;
    use std::ptr::null_mut;

    use windows_sys::Win32::Foundation::ERROR_SUCCESS;
    use windows_sys::Win32::System::Registry::RegDeleteTreeW;
    use windows_sys::Win32::System::Registry::RegGetValueW;
    use windows_sys::Win32::System::Registry::RegSetKeyValueW;
    use windows_sys::Win32::System::Registry::HKEY;
    use windows_sys::Win32::System::Registry::HKEY_CLASSES_ROOT;
    use windows_sys::Win32::System::Registry::HKEY_CURRENT_USER;
    use windows_sys::Win32::System::Registry::REG_SZ;
    use windows_sys::Win32::System::Registry::RRF_RT_ANY;
    use windows_sys::Win32::System::Registry::RRF_RT_REG_SZ;

    use super::program_of;
    use super::Holder;

    const USER_KEY: &str = r"Software\Classes\neptunecash";
    const COMMAND: &str = r"shell\open\command";

    fn wide(text: &str) -> Vec<u16> {
        text.encode_utf16().chain(Some(0)).collect()
    }

    /// Whether a key has a default value of any type.
    fn has_value(root: HKEY, key: &str) -> bool {
        let key = wide(key);
        let mut size = 0u32;
        // SAFETY: the key is NUL-terminated, and a null buffer asks only for its size.
        let status = unsafe {
            RegGetValueW(
                root,
                key.as_ptr(),
                null(),
                RRF_RT_ANY,
                null_mut(),
                null_mut(),
                &mut size,
            )
        };
        status == ERROR_SUCCESS
    }

    /// A key's default string value; expandable strings come expanded.
    fn read(root: HKEY, key: &str) -> Option<String> {
        let key = wide(key);
        let mut size = 0u32;
        // SAFETY: the key is NUL-terminated, and a null buffer asks only for its size.
        let status = unsafe {
            RegGetValueW(
                root,
                key.as_ptr(),
                null(),
                RRF_RT_REG_SZ,
                null_mut(),
                null_mut(),
                &mut size,
            )
        };
        if status != ERROR_SUCCESS {
            return None;
        }
        let mut buffer = vec![0u16; (size as usize).div_ceil(2)];
        // SAFETY: the buffer holds `size` bytes.
        let status = unsafe {
            RegGetValueW(
                root,
                key.as_ptr(),
                null(),
                RRF_RT_REG_SZ,
                null_mut(),
                buffer.as_mut_ptr().cast(),
                &mut size,
            )
        };
        if status != ERROR_SUCCESS {
            return None;
        }
        let end = buffer.iter().position(|&c| c == 0).unwrap_or(buffer.len());
        Some(String::from_utf16_lossy(&buffer[..end]))
    }

    fn write(key: &str, name: Option<&str>, value: &str) -> io::Result<()> {
        let key = wide(key);
        let name = name.map(wide);
        let data = wide(value);
        // SAFETY: every string is NUL-terminated, and the size is the data's in bytes.
        let status = unsafe {
            RegSetKeyValueW(
                HKEY_CURRENT_USER,
                key.as_ptr(),
                name.as_ref().map_or(null(), |n| n.as_ptr()),
                REG_SZ,
                data.as_ptr().cast(),
                (data.len() * 2) as u32,
            )
        };
        match status {
            ERROR_SUCCESS => Ok(()),
            error => Err(io::Error::from_raw_os_error(error as i32)),
        }
    }

    pub(super) fn holder(program: &Path) -> Holder {
        // Classes root merges the user's handlers over the machine's.
        let key = format!(r"neptunecash\{COMMAND}");
        if !has_value(HKEY_CLASSES_ROOT, &key) {
            return Holder::Nobody;
        }
        match read(HKEY_CLASSES_ROOT, &key) {
            Some(command) => super::judge(Path::new(program_of(&command)), program),
            // A command this wallet cannot read is still another app's.
            None => Holder::Other,
        }
    }

    pub(super) fn take(program: &Path) -> io::Result<()> {
        take_at(USER_KEY, program)
    }

    pub(super) fn release() -> io::Result<()> {
        release_at(USER_KEY)
    }

    fn take_at(key: &str, program: &Path) -> io::Result<()> {
        write(key, None, "URL:Neptune Cash payment link")?;
        write(key, Some("URL Protocol"), "")?;
        let command = format!("\"{}\" \"%1\"", program.display());
        write(&format!(r"{key}\{COMMAND}"), None, &command)
    }

    fn release_at(key: &str) -> io::Result<()> {
        let key = wide(key);
        // SAFETY: the key is NUL-terminated.
        match unsafe { RegDeleteTreeW(HKEY_CURRENT_USER, key.as_ptr()) } {
            ERROR_SUCCESS => Ok(()),
            error => Err(io::Error::from_raw_os_error(error as i32)),
        }
    }

    #[cfg(test)]
    mod tests {
        use super::*;

        #[test]
        #[ignore = "writes to the registry, under a key no app reads"]
        fn writes_and_removes_a_handler() {
            let key = r"Software\neptune-wallet-test\neptunecash";
            let program = Path::new(r"C:\Program Files\Wallet\wallet.exe");
            take_at(key, program).unwrap();
            let command = format!(r"{key}\{COMMAND}");
            assert_eq!(
                read(HKEY_CURRENT_USER, &command).as_deref(),
                Some(r#""C:\Program Files\Wallet\wallet.exe" "%1""#)
            );
            assert_eq!(
                read(HKEY_CURRENT_USER, key).as_deref(),
                Some("URL:Neptune Cash payment link")
            );
            assert!(has_value(HKEY_CURRENT_USER, &command));
            release_at(r"Software\neptune-wallet-test").unwrap();
            assert!(!has_value(HKEY_CURRENT_USER, &command));
        }
    }
}

/// Who holds the links, from the program a registered command starts.
#[cfg_attr(not(windows), allow(dead_code))]
fn judge(registered: &Path, program: &Path) -> Holder {
    if registered.as_os_str().is_empty() {
        Holder::Nobody
    } else if same_program(registered, program) {
        Holder::This
    } else if registered.is_file()
        // A program named without a folder cannot be checked, so it counts as installed.
        || registered.parent().is_none_or(|dir| dir.as_os_str().is_empty())
    {
        Holder::Other
    } else {
        // Left behind by an app that is gone.
        Holder::Nobody
    }
}

/// The program a registered command line starts.
#[cfg_attr(not(windows), allow(dead_code))]
fn program_of(command: &str) -> &str {
    let command = command.trim_start();
    match command.strip_prefix('"') {
        Some(quoted) => quoted.split('"').next().unwrap_or_default(),
        None => command.split_whitespace().next().unwrap_or_default(),
    }
}

#[cfg(target_os = "linux")]
use linux as platform;

// Built in tests everywhere, so it is compiled and checked on every system.
#[cfg(any(target_os = "linux", test))]
#[cfg_attr(not(target_os = "linux"), allow(dead_code))]
mod linux {
    use std::io;
    use std::path::Path;
    use std::path::PathBuf;
    use std::process::Command;

    use super::Holder;

    pub(super) const DESKTOP_FILE: &str = "neptune-wallet-links.desktop";
    const MIME_TYPE: &str = "x-scheme-handler/neptunecash";

    fn data_home() -> Option<PathBuf> {
        std::env::var_os("XDG_DATA_HOME")
            .filter(|dir| !dir.is_empty())
            .map(PathBuf::from)
            .or_else(|| {
                std::env::var_os("HOME").map(|home| PathBuf::from(home).join(".local/share"))
            })
    }

    fn applications_dirs() -> Vec<PathBuf> {
        let system = std::env::var("XDG_DATA_DIRS")
            .ok()
            .filter(|dirs| !dirs.is_empty())
            .unwrap_or_else(|| "/usr/local/share:/usr/share".into());
        data_home()
            .into_iter()
            .chain(system.split(':').map(PathBuf::from))
            .map(|dir| dir.join("applications"))
            .collect()
    }

    pub(super) fn holder(_program: &Path) -> Holder {
        let Ok(output) = Command::new("xdg-mime")
            .args(["query", "default", MIME_TYPE])
            .output()
        else {
            return Holder::Unsupported;
        };
        let id = String::from_utf8_lossy(&output.stdout).trim().to_string();
        let installed = !id.is_empty()
            && applications_dirs()
                .iter()
                .any(|dir| dir.join(&id).is_file());
        match (installed, id == DESKTOP_FILE) {
            (false, _) => Holder::Nobody,
            (true, true) => Holder::This,
            (true, false) => Holder::Other,
        }
    }

    /// A desktop entry that opens links with `program`.
    pub(super) fn desktop_entry(program: &Path) -> String {
        // The Exec key's rules: inside quotes, `"`, `` ` ``, `$` and `\` take a
        // backslash; every backslash is then doubled, as in any desktop-entry
        // string; and `%` is doubled so it is not read as a field code.
        let mut exec = String::from("\"");
        for c in program.to_string_lossy().chars() {
            match c {
                '"' | '`' | '$' => {
                    exec.push_str("\\\\");
                    exec.push(c);
                }
                '\\' => exec.push_str("\\\\\\\\"),
                '%' => exec.push_str("%%"),
                c => exec.push(c),
            }
        }
        exec.push('"');
        format!(
            "[Desktop Entry]\nType=Application\nName=Neptune Wallet\n\
             Comment=Opens neptunecash: payment links\nExec={exec} %u\n\
             Terminal=false\nNoDisplay=true\nMimeType={MIME_TYPE};\n"
        )
    }

    pub(super) fn take(program: &Path) -> io::Result<()> {
        let dir = data_home()
            .ok_or_else(|| io::Error::other("no home folder"))?
            .join("applications");
        std::fs::create_dir_all(&dir)?;
        std::fs::write(dir.join(DESKTOP_FILE), desktop_entry(program))?;
        let status = Command::new("xdg-mime")
            .args(["default", DESKTOP_FILE, MIME_TYPE])
            .status()?;
        if !status.success() {
            return Err(io::Error::other("xdg-mime failed"));
        }
        // Only refreshes a cache; links work without it.
        let _ = Command::new("update-desktop-database").arg(&dir).status();
        Ok(())
    }

    /// Removes the desktop entry. The default-handler setting stays, naming the
    /// removed file, which reads as no handler.
    pub(super) fn release() -> io::Result<()> {
        let Some(home) = data_home() else {
            return Ok(());
        };
        match std::fs::remove_file(home.join("applications").join(DESKTOP_FILE)) {
            Err(e) if e.kind() != io::ErrorKind::NotFound => Err(e),
            _ => Ok(()),
        }
    }
}

#[cfg(not(any(windows, target_os = "linux")))]
mod platform {
    use std::io;
    use std::path::Path;

    use super::Holder;

    pub(super) fn holder(_program: &Path) -> Holder {
        Holder::Unsupported
    }

    pub(super) fn take(_program: &Path) -> io::Result<()> {
        Err(io::ErrorKind::Unsupported.into())
    }

    pub(super) fn release() -> io::Result<()> {
        Err(io::ErrorKind::Unsupported.into())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_the_program_of_a_command() {
        assert_eq!(
            program_of(r#""C:\Program Files\App\app.exe" "%1""#),
            r"C:\Program Files\App\app.exe"
        );
        assert_eq!(program_of(r"C:\app.exe %1"), r"C:\app.exe");
        assert_eq!(program_of(""), "");
    }

    #[test]
    fn judges_who_holds_the_links() {
        let this = std::env::current_exe().unwrap();
        assert_eq!(judge(&this, &this), Holder::This);
        assert_eq!(judge(Path::new(""), &this), Holder::Nobody);
        assert_eq!(judge(Path::new("rundll32.exe"), &this), Holder::Other);
        let gone = this.with_file_name("no-such-wallet.exe");
        assert_eq!(judge(&gone, &this), Holder::Nobody);
        let cargo = PathBuf::from(env!("CARGO"));
        assert_eq!(judge(&cargo, &this), Holder::Other);
    }

    /// Reads the system's handler and changes nothing.
    #[test]
    #[ignore = "depends on the apps installed here"]
    fn shows_who_holds_the_links() {
        println!("holder: {:?}", holder());
    }

    #[test]
    fn desktop_entry_quotes_the_program() {
        let entry = linux::desktop_entry(Path::new("/opt/My Apps/wallet$1%.AppImage"));
        assert!(entry.contains("Exec=\"/opt/My Apps/wallet\\\\$1%%.AppImage\" %u\n"));
        assert!(entry.contains("MimeType=x-scheme-handler/neptunecash;\n"));
        assert!(entry.starts_with("[Desktop Entry]\n"));
    }
}
