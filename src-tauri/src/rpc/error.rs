use axum::http::StatusCode;
use axum::response::IntoResponse;
use axum::response::Response;

use crate::config::WrongPassword;
use crate::logger::with_causes;
use crate::wallet::spend::NotEnoughFunds;
use crate::wallet::spend::SendError;

/// Why the REST API server did not do what a request asked for.
#[derive(Debug)]
pub(crate) enum RestError {
    Failed(String),
    /// Nothing went wrong: the user stopped it or has to decide or change
    /// something first. Not logged as an error.
    Declined(String),
}

/// What every answer about a failure starts with. Left out of the log.
pub(super) const PREFIX: &str = "Something went wrong: ";

pub(super) const DECLINED: StatusCode = StatusCode::CONFLICT;

impl IntoResponse for RestError {
    fn into_response(self) -> Response {
        let status = match self {
            Self::Failed(_) => StatusCode::INTERNAL_SERVER_ERROR,
            Self::Declined(_) => DECLINED,
        };
        (status, format!("{PREFIX}{}", String::from(self))).into_response()
    }
}

impl From<anyhow::Error> for RestError {
    fn from(err: anyhow::Error) -> Self {
        let text = with_causes(&err);
        if is_up_to_the_user(&err) {
            Self::Declined(text)
        } else {
            Self::Failed(text)
        }
    }
}

fn is_up_to_the_user(err: &anyhow::Error) -> bool {
    match err.downcast_ref::<SendError>() {
        Some(SendError::Stopped(_) | SendError::RequiresLustration(_)) => true,
        Some(SendError::Proof(err)) => err.is::<NotEnoughFunds>(),
        Some(SendError::Broadcast(_) | SendError::NotConfirmable(_)) => false,
        None => err.is::<NotEnoughFunds>() || err.is::<WrongPassword>(),
    }
}

impl From<RestError> for String {
    fn from(val: RestError) -> Self {
        match val {
            RestError::Failed(text) | RestError::Declined(text) => text,
        }
    }
}

#[cfg(test)]
mod tests {
    use anyhow::anyhow;

    use super::*;
    use crate::wallet::send_stop::SendStopped;

    #[test]
    fn what_is_up_to_the_user_is_no_failure() {
        let status = |err: anyhow::Error| RestError::from(err).into_response().status();
        let no_funds = || NotEnoughFunds("Insufficient funds.".to_string());

        assert_eq!(DECLINED, status(SendError::from(SendStopped).into()));
        assert_eq!(DECLINED, status(no_funds().into()));
        assert_eq!(DECLINED, status(WrongPassword.into()));
        assert_eq!(
            DECLINED,
            status(SendError::from(anyhow!(no_funds())).into())
        );
        assert_eq!(
            StatusCode::INTERNAL_SERVER_ERROR,
            status(SendError::from(anyhow!("no proof")).into())
        );
        assert_eq!(
            StatusCode::INTERNAL_SERVER_ERROR,
            status(anyhow!("no answer"))
        );
    }
}
