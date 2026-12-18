//! Lets the user stop a send until its broadcast begins.
//!
//! A proof cannot be interrupted, so a send stopped while proving runs on until
//! the proof is made, then ends without broadcasting it.

use std::sync::Arc;
use std::sync::Mutex;
use std::sync::MutexGuard;

use serde::Serialize;
use thiserror::Error;

/// One for the whole process, not per account, so a stop reaches a send started
/// from an account that is no longer active.
pub(crate) static SENDS: SendStops = SendStops::new();

/// What a stop request found.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub(crate) enum StopOutcome {
    /// The send will end without broadcasting.
    Stopped,
    /// The transaction is already on its way to the node.
    Broadcasting,
    /// No send was under way.
    NoSend,
}

/// The user stopped the send before it was broadcast.
#[derive(Debug, Error)]
#[error("The send was stopped. Nothing was sent.")]
pub(crate) struct SendStopped;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Phase {
    Running,
    Stopped,
    Broadcasting,
}

struct Ticket {
    phase: Mutex<Phase>,
}

impl Ticket {
    fn phase(&self) -> MutexGuard<'_, Phase> {
        self.phase.lock().unwrap_or_else(|e| e.into_inner())
    }
}

pub(crate) struct SendStops {
    /// The send on screen: the one started last.
    newest: Mutex<Option<Arc<Ticket>>>,
}

impl SendStops {
    pub(crate) const fn new() -> Self {
        Self {
            newest: Mutex::new(None),
        }
    }

    fn newest(&self) -> MutexGuard<'_, Option<Arc<Ticket>>> {
        self.newest.lock().unwrap_or_else(|e| e.into_inner())
    }

    /// Makes a starting send the one [`Self::stop`] reaches, until it ends or a
    /// later send begins.
    pub(crate) fn begin(&self) -> SendGuard<'_> {
        let ticket = Arc::new(Ticket {
            phase: Mutex::new(Phase::Running),
        });
        *self.newest() = Some(ticket.clone());
        SendGuard {
            stops: self,
            ticket,
        }
    }

    /// Stops the newest send, unless its broadcast has begun.
    pub(crate) fn stop(&self) -> StopOutcome {
        let Some(ticket) = self.newest().clone() else {
            return StopOutcome::NoSend;
        };
        let mut phase = ticket.phase();
        match *phase {
            Phase::Running | Phase::Stopped => {
                *phase = Phase::Stopped;
                StopOutcome::Stopped
            }
            Phase::Broadcasting => StopOutcome::Broadcasting,
        }
    }
}

/// One send, from its start until it ends.
pub(crate) struct SendGuard<'a> {
    stops: &'a SendStops,
    ticket: Arc<Ticket>,
}

impl SendGuard<'_> {
    pub(crate) fn check(&self) -> Result<(), SendStopped> {
        match *self.ticket.phase() {
            Phase::Stopped => Err(SendStopped),
            Phase::Running | Phase::Broadcasting => Ok(()),
        }
    }

    /// From here on a stop is refused. Fails if the send was stopped first.
    pub(crate) fn begin_broadcast(&self) -> Result<(), SendStopped> {
        let mut phase = self.ticket.phase();
        match *phase {
            Phase::Stopped => Err(SendStopped),
            Phase::Running | Phase::Broadcasting => {
                *phase = Phase::Broadcasting;
                Ok(())
            }
        }
    }

    /// The node refused the transaction, so nothing was sent: while the proof is
    /// made again, the send can still be stopped.
    pub(crate) fn broadcast_refused(&self) {
        *self.ticket.phase() = Phase::Running;
    }
}

impl Drop for SendGuard<'_> {
    fn drop(&mut self) {
        let mut newest = self.stops.newest();
        if newest
            .as_ref()
            .is_some_and(|ticket| Arc::ptr_eq(ticket, &self.ticket))
        {
            *newest = None;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_stop_before_the_broadcast_ends_the_send() {
        let stops = SendStops::new();
        let send = stops.begin();
        assert!(send.check().is_ok());
        assert_eq!(stops.stop(), StopOutcome::Stopped);
        assert!(send.check().is_err());
        assert!(send.begin_broadcast().is_err());
    }

    #[test]
    fn a_stop_during_the_broadcast_is_refused() {
        let stops = SendStops::new();
        let send = stops.begin();
        send.begin_broadcast().unwrap();
        assert_eq!(stops.stop(), StopOutcome::Broadcasting);
        assert!(send.check().is_ok());
    }

    #[test]
    fn a_refused_broadcast_can_be_stopped_again() {
        let stops = SendStops::new();
        let send = stops.begin();
        send.begin_broadcast().unwrap();
        send.broadcast_refused();
        assert_eq!(stops.stop(), StopOutcome::Stopped);
        assert!(send.begin_broadcast().is_err());
    }

    #[test]
    fn a_stop_reaches_only_the_newest_send() {
        let stops = SendStops::new();
        let first = stops.begin();
        let second = stops.begin();
        assert_eq!(stops.stop(), StopOutcome::Stopped);
        assert!(first.check().is_ok());
        assert!(second.check().is_err());

        // The first ending must not forget the second.
        drop(first);
        assert_eq!(stops.stop(), StopOutcome::Stopped);
        drop(second);
        assert_eq!(stops.stop(), StopOutcome::NoSend);
    }
}
