//! The Windows-only part: loading the installed `TDxNavLib.dll` and pumping the messages its calls arrive as.
//! The DLL is looked for in System32 and then in the folder the driver recorded in the registry; never on PATH or in
//! the current folder.

use super::ffi::{Accessor, NavlibApi, Options, Value};
use super::mirror::Event;
use super::worker::{serve, Host, Modes, FOCUS_VAR, THREADS_VAR};
use super::MIRROR;
use crate::spacemouse::{set_status, Status};
use libloading::os::windows::Library;
use std::ffi::{c_char, c_long, CStr, OsString};
use std::os::windows::ffi::OsStringExt;
use std::path::PathBuf;
use tauri::Emitter;
use windows_sys::Win32::System::Registry::{RegGetValueW, HKEY_LOCAL_MACHINE, RRF_RT_REG_SZ};
use windows_sys::Win32::UI::WindowsAndMessaging::{
    DispatchMessageW, MsgWaitForMultipleObjectsEx, PeekMessageW, TranslateMessage, MSG, MWMO_INPUTAVAILABLE, PM_REMOVE,
    QS_ALLINPUT,
};

const DLL: &str = "TDxNavLib.dll";
const LOAD_LIBRARY_SEARCH_DLL_LOAD_DIR: u32 = 0x100;
const LOAD_LIBRARY_SEARCH_SYSTEM32: u32 = 0x800;
const WAIT_MS: u32 = 30;
/// In multithreaded mode no message announces what the library's threads queued, so it is looked for more often.
const MULTI_THREADED_WAIT_MS: u32 = 8;

type Create = unsafe extern "C" fn(*mut u64, *const c_char, *const Accessor, usize, *const Options) -> c_long;
type Close = unsafe extern "C" fn(u64) -> c_long;
type Write = unsafe extern "C" fn(u64, *const c_char, *const Value) -> c_long;

struct Installed {
    create: Create,
    close: Close,
    write: Write,
    _library: Library,
}

impl Installed {
    fn load() -> Option<Self> {
        let library = unsafe { Library::load_with_flags(DLL, LOAD_LIBRARY_SEARCH_SYSTEM32) }
            .ok()
            .or_else(|| {
                let path = driver_folder()?.join(DLL);
                if !path.is_absolute() {
                    return None;
                }
                unsafe {
                    Library::load_with_flags(path, LOAD_LIBRARY_SEARCH_DLL_LOAD_DIR | LOAD_LIBRARY_SEARCH_SYSTEM32)
                }
                .ok()
            })?;
        unsafe {
            Some(Self {
                create: *library.get::<Create>(b"NlCreate\0").ok()?,
                close: *library.get::<Close>(b"NlClose\0").ok()?,
                write: *library.get::<Write>(b"NlWriteValue\0").ok()?,
                _library: library,
            })
        }
    }
}

fn driver_folder() -> Option<PathBuf> {
    let wide = |s: &str| s.encode_utf16().chain([0]).collect::<Vec<u16>>();
    let (key, name) = (wide(r"SOFTWARE\3Dconnexion\3DxWare"), wide("Home Directory"));
    let mut buffer = [0u16; 512];
    let mut bytes = std::mem::size_of_val(&buffer) as u32;
    let status = unsafe {
        RegGetValueW(
            HKEY_LOCAL_MACHINE,
            key.as_ptr(),
            name.as_ptr(),
            RRF_RT_REG_SZ,
            std::ptr::null_mut(),
            buffer.as_mut_ptr().cast(),
            &mut bytes,
        )
    };
    if status != 0 {
        return None;
    }
    let end = buffer.iter().position(|c| *c == 0).unwrap_or(buffer.len());
    (end > 0).then(|| PathBuf::from(OsString::from_wide(&buffer[..end])))
}

impl NavlibApi for Installed {
    fn create(&self, appname: &CStr, accessors: &[Accessor], options: &Options) -> Result<u64, c_long> {
        let mut handle = 0;
        let code = unsafe {
            (self.create)(
                &mut handle,
                appname.as_ptr(),
                accessors.as_ptr(),
                accessors.len(),
                options,
            )
        };
        if code == 0 {
            Ok(handle)
        } else {
            Err(code)
        }
    }

    fn write(&self, handle: u64, name: &CStr, value: &Value) -> c_long {
        unsafe { (self.write)(handle, name.as_ptr(), value) }
    }

    fn close(&self, handle: u64) -> c_long {
        unsafe { (self.close)(handle) }
    }
}

struct Window<'a> {
    app: &'a tauri::AppHandle,
    keep: &'a dyn Fn() -> bool,
    wait_ms: u32,
}

impl Host for Window<'_> {
    fn keep_going(&self) -> bool {
        (self.keep)()
    }

    fn wait(&mut self) {
        unsafe {
            MsgWaitForMultipleObjectsEx(0, std::ptr::null(), self.wait_ms, QS_ALLINPUT, MWMO_INPUTAVAILABLE);
            let mut message: MSG = std::mem::zeroed();
            for _ in 0..256 {
                if PeekMessageW(&mut message, std::ptr::null_mut(), 0, 0, PM_REMOVE) == 0 {
                    break;
                }
                TranslateMessage(&message);
                DispatchMessageW(&message);
            }
        }
    }

    fn connected(&mut self) {
        set_status(
            self.app,
            Status {
                connected: true,
                name: "3DxWare".into(),
                via: "navlib".into(),
            },
        );
    }

    fn disconnected(&mut self) {
        set_status(self.app, Status::default());
    }

    fn emit(&mut self, event: Event) {
        let _ = match event {
            Event::View(pose) => self.app.emit("navlib-view", pose),
            Event::Motion(moving) => self.app.emit("navlib-motion", moving),
            Event::Command(id) => self.app.emit("navlib-command", id),
            Event::Pivot(mark) => self.app.emit("navlib-pivot", mark),
        };
    }
}

/// Run the installed library on this thread until `keep` says stop. False when there is none or it will not connect.
pub fn run_installed(app: &tauri::AppHandle, keep: &dyn Fn() -> bool) -> bool {
    let Some(api) = Installed::load() else { return false };
    let var = |name| std::env::var(name).ok();
    let modes = Modes::parse(var(THREADS_VAR).as_deref(), var(FOCUS_VAR).as_deref());
    let wait_ms = if modes.multi_threaded {
        MULTI_THREADED_WAIT_MS
    } else {
        WAIT_MS
    };
    serve(&api, &MIRROR, modes, &mut Window { app, keep, wait_ms })
}
