//! Stopping transfers (downloads/uploads) by their progress id.
//!
//! The frontend calls `cancel_transfer(id)`; the transfer's work is wrapped in
//! [`race`], which drops it (aborting in-flight requests) as soon as a stop is
//! requested and returns [`stopped`].

use std::collections::HashSet;
use std::future::Future;
use std::sync::{LazyLock, Mutex};
use std::time::Duration;

use crate::error::AppError;

/// Error text the frontend recognises as "stopped by the user".
pub const STOPPED: &str = "Transfer stopped";

static CANCELLED: LazyLock<Mutex<HashSet<String>>> = LazyLock::new(Default::default);

pub fn stopped() -> AppError {
    AppError::Other(STOPPED.into())
}

pub fn is_stopped_error(e: &AppError) -> bool {
    matches!(e, AppError::Other(m) if m == STOPPED)
}

pub fn is_cancelled(id: &str) -> bool {
    CANCELLED.lock().map(|s| s.contains(id)).unwrap_or(false)
}

fn forget(id: &str) {
    if let Ok(mut s) = CANCELLED.lock() {
        s.remove(id);
    }
}

/// Runs `work` for transfer `id`, abandoning it if a stop is requested.
pub async fn race<T>(
    id: &str,
    work: impl Future<Output = Result<T, AppError>>,
) -> Result<T, AppError> {
    let wait_for_stop = async {
        while !is_cancelled(id) {
            tokio::time::sleep(Duration::from_millis(150)).await;
        }
    };
    let result = tokio::select! {
        r = work => r,
        _ = wait_for_stop => Err(stopped()),
    };
    forget(id);
    result
}

#[tauri::command]
pub fn cancel_transfer(id: String) {
    if let Ok(mut s) = CANCELLED.lock() {
        s.insert(id);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn race_returns_work_result_when_not_stopped() {
        let r = race("t-ok", async { Ok::<_, AppError>(7) }).await;
        assert_eq!(r.unwrap(), 7);
    }

    #[tokio::test]
    async fn race_stops_pending_work() {
        let id = "t-stop";
        let work = async {
            tokio::time::sleep(Duration::from_secs(30)).await;
            Ok::<_, AppError>(())
        };
        let stopper = async {
            tokio::time::sleep(Duration::from_millis(50)).await;
            cancel_transfer(id.to_string());
        };
        let (r, _) = tokio::join!(race(id, work), stopper);
        assert!(is_stopped_error(&r.unwrap_err()));
        assert!(!is_cancelled(id), "stop request is cleared afterwards");
    }
}
