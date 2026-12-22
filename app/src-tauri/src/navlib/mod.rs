//! 3D mouse through 3Dconnexion's Navigation Library (`TDxNavLib.dll`, installed with their driver), the way CAD
//! programs on Windows take it: the driver moves the camera, and its own settings (speed, axes, lock horizon, keys,
//! radial menu) apply. No file of the 3Dconnexion SDK is bundled; `ffi` declares the few types and calls by hand.
//!
//! The page sends what the view shows (`navlib_state`) and the commands the keys may run (`navlib_commands`).
//! `mirror` answers the library's questions from that and turns its writes into `navlib-view`, `navlib-motion`,
//! `navlib-command` and `navlib-pivot` events. `worker` runs one connection. Only `win` (loading the DLL and the
//! message pump) is Windows-only, so the rest is tested everywhere.

// only Windows connects; elsewhere the rest still builds and is tested
#![cfg_attr(not(windows), allow(dead_code))]

mod ffi;
mod mirror;
#[cfg(windows)]
mod win;
mod worker;

use mirror::{Command, Mirror, Snapshot};
use serde_json::Value;
use std::sync::{Mutex, MutexGuard};

#[cfg(windows)]
pub use win::run_installed;

static MIRROR: Mutex<Mirror> = Mutex::new(Mirror::new());

fn locked(mirror: &Mutex<Mirror>) -> MutexGuard<'_, Mirror> {
    mirror.lock().unwrap_or_else(|p| p.into_inner())
}

/// What the view shows now.
pub fn set_state(snapshot: Value) -> Result<(), String> {
    let snapshot: Snapshot = serde_json::from_value(snapshot).map_err(|e| format!("3D mouse view state: {e}"))?;
    locked(&MIRROR).set_snapshot(snapshot);
    Ok(())
}

/// The commands a 3D mouse key may be given in the driver's settings.
pub fn set_commands(commands: Value) -> Result<(), String> {
    let commands: Vec<Command> = serde_json::from_value(commands).map_err(|e| format!("3D mouse commands: {e}"))?;
    locked(&MIRROR).set_commands(commands);
    Ok(())
}

/// The window gained or lost the keyboard focus.
pub fn set_focus(focused: bool) {
    locked(&MIRROR).set_focus(focused);
}
