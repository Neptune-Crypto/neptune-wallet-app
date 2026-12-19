//! Keeps the computer from sleeping on its idle timer for as long as a
//! [`KeepAwake`] lives; on Linux it also blocks a sleep chosen from the system
//! menu. The screen may still turn off. Where the system offers no way to do
//! this, the guard does nothing.

pub(crate) struct KeepAwake(#[allow(dead_code)] Option<imp::Request>);

impl KeepAwake {
    pub(crate) fn new(reason: &str) -> Self {
        let request = imp::request(reason);
        if request.is_none() {
            tracing::warn!("Could not keep the computer awake: {reason}");
        }
        Self(request)
    }
}

#[cfg(windows)]
mod imp {
    use windows_sys::Win32::Foundation::CloseHandle;
    use windows_sys::Win32::Foundation::HANDLE;
    use windows_sys::Win32::Foundation::INVALID_HANDLE_VALUE;
    use windows_sys::Win32::System::Power::PowerClearRequest;
    use windows_sys::Win32::System::Power::PowerCreateRequest;
    use windows_sys::Win32::System::Power::PowerRequestSystemRequired;
    use windows_sys::Win32::System::Power::PowerSetRequest;
    use windows_sys::Win32::System::SystemServices::POWER_REQUEST_CONTEXT_VERSION;
    use windows_sys::Win32::System::Threading::POWER_REQUEST_CONTEXT_SIMPLE_STRING;
    use windows_sys::Win32::System::Threading::REASON_CONTEXT;
    use windows_sys::Win32::System::Threading::REASON_CONTEXT_0;

    /// A power request; `powercfg /requests` lists it with its reason.
    pub(super) struct Request(HANDLE);

    // A kernel handle, usable from any thread.
    unsafe impl Send for Request {}
    unsafe impl Sync for Request {}

    pub(super) fn request(reason: &str) -> Option<Request> {
        let mut reason: Vec<u16> = reason.encode_utf16().chain([0]).collect();
        let context = REASON_CONTEXT {
            Version: POWER_REQUEST_CONTEXT_VERSION,
            Flags: POWER_REQUEST_CONTEXT_SIMPLE_STRING,
            Reason: REASON_CONTEXT_0 {
                SimpleReasonString: reason.as_mut_ptr(),
            },
        };
        let handle = unsafe { PowerCreateRequest(&context) };
        if handle.is_null() || handle == INVALID_HANDLE_VALUE {
            return None;
        }
        if unsafe { PowerSetRequest(handle, PowerRequestSystemRequired) } == 0 {
            unsafe { CloseHandle(handle) };
            return None;
        }
        Some(Request(handle))
    }

    impl Drop for Request {
        fn drop(&mut self) {
            unsafe {
                PowerClearRequest(self.0, PowerRequestSystemRequired);
                CloseHandle(self.0);
            }
        }
    }
}

#[cfg(target_os = "macos")]
mod imp {
    use std::ffi::c_char;
    use std::ffi::c_void;
    use std::ffi::CString;

    type CFStringRef = *const c_void;

    #[link(name = "CoreFoundation", kind = "framework")]
    extern "C" {
        fn CFStringCreateWithCString(
            alloc: *const c_void,
            c_str: *const c_char,
            encoding: u32,
        ) -> CFStringRef;
        fn CFRelease(cf: *const c_void);
    }

    #[link(name = "IOKit", kind = "framework")]
    extern "C" {
        fn IOPMAssertionCreateWithName(
            assertion_type: CFStringRef,
            level: u32,
            name: CFStringRef,
            id: *mut u32,
        ) -> i32;
        fn IOPMAssertionRelease(id: u32) -> i32;
    }

    const UTF8: u32 = 0x0800_0100;
    const ASSERTION_LEVEL_ON: u32 = 255;

    /// A power assertion; `pmset -g assertions` lists it with its reason.
    pub(super) struct Request(u32);

    fn cf_string(text: &str) -> CFStringRef {
        let text = CString::new(text).unwrap_or_default();
        unsafe { CFStringCreateWithCString(std::ptr::null(), text.as_ptr(), UTF8) }
    }

    pub(super) fn request(reason: &str) -> Option<Request> {
        let kind = cf_string("PreventUserIdleSystemSleep");
        let name = cf_string(reason);
        let mut id = 0;
        let status = if kind.is_null() || name.is_null() {
            -1
        } else {
            unsafe { IOPMAssertionCreateWithName(kind, ASSERTION_LEVEL_ON, name, &mut id) }
        };
        for text in [kind, name] {
            if !text.is_null() {
                unsafe { CFRelease(text) };
            }
        }
        (status == 0).then_some(Request(id))
    }

    impl Drop for Request {
        fn drop(&mut self) {
            unsafe { IOPMAssertionRelease(self.0) };
        }
    }
}

#[cfg(target_os = "linux")]
mod imp {
    use std::process::Child;
    use std::process::Command;
    use std::process::Stdio;

    /// A logind sleep inhibitor, held by a `systemd-inhibit` child for as long
    /// as its `cat` reads an open pipe. Dropping the guard closes the pipe; so
    /// does the wallet exiting in any way, which ends the inhibitor with it.
    pub(super) struct Request(Child);

    pub(super) fn request(reason: &str) -> Option<Request> {
        Command::new("systemd-inhibit")
            .arg("--what=sleep")
            .arg("--who=Neptune Wallet")
            .arg(format!("--why={reason}"))
            .arg("--mode=block")
            .arg("cat")
            .stdin(Stdio::piped())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn()
            .ok()
            .map(Request)
    }

    impl Drop for Request {
        fn drop(&mut self) {
            drop(self.0.stdin.take());
            let _ = self.0.wait();
        }
    }
}

#[cfg(not(any(windows, target_os = "macos", target_os = "linux")))]
mod imp {
    pub(super) struct Request;

    pub(super) fn request(_reason: &str) -> Option<Request> {
        None
    }
}

#[cfg(test)]
mod tests {
    // Windows and macOS grant this to any user; on Linux it needs
    // systemd-inhibit, which a build machine may not have.
    #[cfg(any(windows, target_os = "macos"))]
    #[test]
    fn the_system_grants_the_request() {
        assert!(super::imp::request("Testing Neptune Wallet").is_some());
    }
}
