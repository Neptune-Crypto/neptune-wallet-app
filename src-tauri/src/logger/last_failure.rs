use std::sync::Mutex;

/// The last failure of something that is tried again and again, so that an
/// outage is logged once and not at every try.
#[derive(Debug, Default)]
pub(crate) struct LastFailure(Mutex<Option<String>>);

impl LastFailure {
    /// Takes in a failure and returns whether it differs from the last one.
    pub(crate) fn is_new(&self, failure: &str) -> bool {
        let last = self.0.lock().unwrap().replace(failure.to_string());
        last.as_deref() != Some(failure)
    }

    /// Takes in a success and returns whether it follows a failure.
    pub(crate) fn is_over(&self) -> bool {
        self.0.lock().unwrap().take().is_some()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn an_outage_starts_and_ends_once() {
        let last = LastFailure::default();
        assert!(!last.is_over());

        assert!(last.is_new("no answer"));
        assert!(!last.is_new("no answer"));
        assert!(last.is_new("database is locked"));

        assert!(last.is_over());
        assert!(!last.is_over());
        assert!(last.is_new("database is locked"));
    }
}
