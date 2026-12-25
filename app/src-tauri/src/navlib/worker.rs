//! One connection to the Navigation Library, on the thread that opened it: the library calls back on that thread while
//! it waits, and what the calls queued is passed on afterwards. The mirror is never locked across a call into the
//! library, because the library asks for properties from inside those calls.

use super::ffi::{accessors, Accessor, CommandTree, NavlibApi, Options, Value, NO_UI};
use super::locked;
use super::mirror::{Answer, Event, Mirror};
use std::ffi::CStr;
use std::sync::Mutex;

/// The name the driver keeps this app's settings under.
const APP_NAME: &CStr = c"SketchCraft";
const COMMAND_SET: &CStr = c"SketchCraft";

/// Set to "multi" to connect in the library's multithreaded mode; anything else is single-threaded.
pub const THREADS_VAR: &str = "SKETCHCRAFT_NAVLIB_THREADS";
/// Set to "off" to stay the library's active view when the window loses focus; anything else follows the focus.
pub const FOCUS_VAR: &str = "SKETCHCRAFT_NAVLIB_FOCUS";

/// The choices only a device can settle, so they can be changed without a rebuild.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct Modes {
    /// the library calls back from its own threads instead of through this thread's messages
    pub multi_threaded: bool,
    /// `active` and `focus` are written once at connect and not released on a focus change
    pub hold_active: bool,
}

impl Modes {
    /// From the values of `THREADS_VAR` and `FOCUS_VAR`, `None` when unset.
    pub fn parse(threads: Option<&str>, focus: Option<&str>) -> Self {
        let says = |value: Option<&str>, word: &str| value.is_some_and(|v| v.trim().eq_ignore_ascii_case(word));
        Self {
            multi_threaded: says(threads, "multi"),
            hold_active: says(focus, "off"),
        }
    }

    fn describe(&self) -> String {
        let threads = if self.multi_threaded { "multi" } else { "single" };
        let focus = if self.hold_active { "off" } else { "on" };
        format!("{THREADS_VAR}={threads} {FOCUS_VAR}={focus}")
    }
}

/// The app around the connection.
pub trait Host {
    fn keep_going(&self) -> bool;
    /// Let the library's messages in, returning when some arrived or after a short while.
    fn wait(&mut self);
    fn connected(&mut self);
    /// The connection has been closed.
    fn disconnected(&mut self);
    fn emit(&mut self, event: Event);
}

struct Connection<'a, A: NavlibApi> {
    api: &'a A,
    handle: u64,
    _accessors: Vec<Accessor>,
    trees: Vec<CommandTree>,
    hold_active: bool,
}

impl<A: NavlibApi> Connection<'_, A> {
    fn claim(&self, claimed: bool) {
        for name in [c"active", c"focus"] {
            let code = self.api.write(self.handle, name, &Value::boolean(claimed));
            let name = name.to_string_lossy();
            eprintln!("sketchcraft: 3D mouse {name}={claimed} returned {code}");
        }
    }
}

impl<A: NavlibApi> Drop for Connection<'_, A> {
    fn drop(&mut self) {
        self.claim(false);
        self.api.close(self.handle);
    }
}

/// Connect and serve until the host says stop. False when the library would not connect.
pub fn serve<A: NavlibApi>(api: &A, mirror: &Mutex<Mirror>, modes: Modes, host: &mut dyn Host) -> bool {
    let accessors = accessors(mirror);
    let options = Options {
        size: std::mem::size_of::<Options>() as u32,
        multi_threaded: modes.multi_threaded.into(),
        flags: NO_UI,
    };
    let Ok(handle) = api.create(APP_NAME, &accessors, &options) else {
        return false;
    };
    let mut connection = Connection {
        api,
        handle,
        _accessors: accessors,
        trees: Vec::new(),
        hold_active: modes.hold_active,
    };
    eprintln!("sketchcraft: 3D mouse connected through 3DxWare ({})", modes.describe());
    if modes.hold_active {
        connection.claim(true);
    }
    api.write(handle, c"pivot.user", &Value::boolean(true));

    locked(mirror).connect();
    host.connected();

    while host.keep_going() {
        connection.pass_on(mirror, host);
        host.wait();
        connection.pass_on(mirror, host);
    }

    locked(mirror).disconnect();
    connection.pass_on(mirror, host);
    drop(connection);
    host.disconnected();
    true
}

impl<A: NavlibApi> Connection<'_, A> {
    fn pass_on(&mut self, mirror: &Mutex<Mirror>, host: &mut dyn Host) {
        let outbox = locked(mirror).take();

        if let Some(focused) = outbox.focus.filter(|_| !self.hold_active) {
            self.claim(focused);
        }
        if let Some(commands) = outbox.commands {
            let tree = CommandTree::new(COMMAND_SET, &commands);
            self.api.write(self.handle, c"commands.tree", &Value::tree(&tree));
            self.api
                .write(self.handle, c"commands.activeSet", &Value::text(COMMAND_SET));
            self.trees.push(tree);
        }
        if let Some(pivot) = outbox.pivot {
            self.api
                .write(self.handle, c"pivot.position", &Value::from(Answer::Point(pivot)));
        }
        for event in outbox.events {
            host.emit(event);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::super::ffi::{Data, BOOL, CSTR, LONG, MATRIX, NO_DATA, POINT};
    use super::super::mirror::{Command, Projection, Snapshot, ViewPose};
    use super::*;
    use std::cell::RefCell;
    use std::ffi::c_long;
    use std::sync::Arc;

    #[derive(Default)]
    struct Fake {
        refuses: bool,
        accessors: RefCell<Vec<Accessor>>,
        writes: RefCell<Vec<(String, i32)>>,
        active: RefCell<Vec<bool>>,
        focus: RefCell<Vec<bool>>,
        multi_threaded: RefCell<u8>,
        closed: RefCell<bool>,
        /// when set, every write checks that this mirror is not locked
        watched: Option<Arc<Mutex<Mirror>>>,
        pivot_user: RefCell<Vec<bool>>,
        pivot_positions: RefCell<Vec<[f64; 3]>>,
    }

    impl NavlibApi for Fake {
        fn create(&self, appname: &CStr, accessors: &[Accessor], options: &Options) -> Result<u64, c_long> {
            assert_eq!(appname, c"SketchCraft");
            assert_eq!(options.flags, NO_UI);
            *self.multi_threaded.borrow_mut() = options.multi_threaded;
            if self.refuses {
                return Err(NO_DATA);
            }
            *self.accessors.borrow_mut() = accessors.to_vec();
            Ok(7)
        }
        fn write(&self, handle: u64, name: &CStr, value: &Value) -> c_long {
            assert_eq!(handle, 7);
            if let Some(mirror) = &self.watched {
                assert!(mirror.try_lock().is_ok(), "the mirror is locked across a write");
            }
            if name == c"pivot.user" {
                assert_eq!(value.kind, BOOL);
                self.pivot_user.borrow_mut().push(unsafe { value.data.b } != 0);
            }
            if name == c"pivot.position" {
                assert_eq!(value.kind, POINT);
                let n = unsafe { value.data.numbers };
                self.pivot_positions.borrow_mut().push([n[0], n[1], n[2]]);
            }
            if name == c"active" {
                assert_eq!(value.kind, BOOL);
                self.active.borrow_mut().push(unsafe { value.data.b } != 0);
            }
            if name == c"focus" {
                assert_eq!(value.kind, BOOL);
                self.focus.borrow_mut().push(unsafe { value.data.b } != 0);
            }
            self.writes
                .borrow_mut()
                .push((name.to_str().unwrap().into(), value.kind));
            0
        }
        fn close(&self, _: u64) -> c_long {
            *self.closed.borrow_mut() = true;
            0
        }
    }

    struct Library(Vec<Accessor>);
    unsafe impl Send for Library {}

    impl Library {
        fn accessor(&self, name: &CStr) -> Accessor {
            *self
                .0
                .iter()
                .find(|a| unsafe { CStr::from_ptr(a.name) } == name)
                .unwrap()
        }
        fn set(&self, name: &CStr, kind: i32, data: Data) -> c_long {
            let a = self.accessor(name);
            unsafe { a.set.unwrap()(a.param, a.name, &Value { kind, data }) }
        }
        fn get(&self, name: &CStr) -> (c_long, Value) {
            let a = self.accessor(name);
            let mut out = Value::boolean(false);
            let code = unsafe { a.get.unwrap()(a.param, a.name, &mut out) };
            (code, out)
        }
    }

    type Step<'a> = Box<dyn FnOnce(Library) + Send + 'a>;

    /// Runs one step per wait, each on another thread, as the library's own calls arrive.
    struct Script<'a> {
        fake: &'a Fake,
        steps: Vec<Step<'a>>,
        connected: bool,
        /// whether the library had been closed when the host heard of the disconnect
        disconnected: Option<bool>,
        events: Vec<Event>,
    }

    impl<'a> Script<'a> {
        fn new(fake: &'a Fake, steps: Vec<Step<'a>>) -> Self {
            Self {
                fake,
                steps,
                connected: false,
                disconnected: None,
                events: Vec::new(),
            }
        }
    }

    impl Host for Script<'_> {
        fn keep_going(&self) -> bool {
            !self.steps.is_empty()
        }
        fn wait(&mut self) {
            let step = self.steps.remove(0);
            let library = Library(self.fake.accessors.borrow().clone());
            std::thread::scope(|s| s.spawn(move || step(library)).join().unwrap());
        }
        fn connected(&mut self) {
            self.connected = true;
        }
        fn disconnected(&mut self) {
            self.disconnected = Some(*self.fake.closed.borrow());
        }
        fn emit(&mut self, event: Event) {
            self.events.push(event);
        }
    }

    fn snapshot() -> Snapshot {
        let bounds = super::super::mirror::Bounds {
            min: [0.0; 3],
            max: [1.0; 3],
        };
        let world = std::array::from_fn(|i| if i % 5 == 0 { 1.0 } else { 0.0 });
        Snapshot {
            world,
            projection: Projection::Persp {
                fov_y: 1.0,
                aspect: 1.0,
            },
            model_box: bounds,
            selection_box: None,
            pivot: [0.0; 3],
            can_rotate: true,
            motion_start: false,
        }
    }

    #[test]
    fn a_frame_from_the_library_reaches_the_page_once() {
        let mirror = Mutex::new(Mirror::new());
        locked(&mirror).set_snapshot(snapshot());
        let fake = Fake::default();
        let mut world = snapshot().world;
        world[12] = 3.0;
        let steps: Vec<Step> = vec![Box::new(move |library| {
            let (code, value) = library.get(c"view.affine");
            assert_eq!((code, value.kind), (0, MATRIX));
            assert_eq!(library.get(c"selection.extents").0, NO_DATA);
            assert_eq!(library.set(c"motion", BOOL, Data { b: 1 }), 0);
            assert_eq!(library.set(c"transaction", LONG, Data { l: 1 }), 0);
            assert_eq!(library.set(c"view.affine", MATRIX, Data { numbers: world }), 0);
            assert_eq!(library.set(c"transaction", LONG, Data { l: 0 }), 0);
            assert_eq!(library.set(c"motion", BOOL, Data { b: 0 }), 0);
            assert_eq!(library.set(c"motion", BOOL, Data { b: 0 }), 0);
        })];
        let mut host = Script::new(&fake, steps);

        assert!(serve(&fake, &mirror, Modes::default(), &mut host));

        assert!(host.connected);
        assert_eq!(
            host.events,
            vec![
                Event::Motion(true),
                Event::View(ViewPose {
                    world: Some(world),
                    extents: None
                }),
                Event::Motion(false)
            ]
        );
        assert!(*fake.closed.borrow());
    }

    #[test]
    fn focus_and_commands_are_written_and_a_key_runs_one() {
        let mirror = Mutex::new(Mirror::new());
        locked(&mirror).set_commands(vec![Command {
            id: "view.fit".into(),
            label: "Zoom Extents".into(),
        }]);
        let fake = Fake::default();
        let shared = &mirror;
        let steps: Vec<Step> = vec![
            Box::new(move |_| locked(shared).set_focus(false)),
            Box::new(|library| {
                let id = c"view.fit";
                let text = super::super::ffi::Text {
                    p: id.as_ptr().cast(),
                    length: id.to_bytes_with_nul().len(),
                };
                assert_eq!(library.set(c"commands.activeCommand", CSTR, Data { text }), 0);
            }),
        ];
        let mut host = Script::new(&fake, steps);

        assert!(serve(&fake, &mirror, Modes::default(), &mut host));

        assert_eq!(host.events, vec![Event::Command("view.fit".into())]);
        let writes = fake.writes.borrow();
        let names: Vec<&str> = writes.iter().map(|(n, _)| n.as_str()).collect();
        assert_eq!(
            names,
            [
                "pivot.user",
                "active",
                "focus",
                "commands.tree",
                "commands.activeSet",
                "active",
                "focus",
                "active",
                "focus"
            ]
        );
    }

    #[test]
    fn active_and_focus_follow_the_window_and_are_released_on_close() {
        let mirror = Mutex::new(Mirror::new());
        let fake = Fake::default();
        let shared = &mirror;
        let steps: Vec<Step> = vec![
            Box::new(move |_| locked(shared).set_focus(false)),
            Box::new(move |_| locked(shared).set_focus(true)),
        ];
        let mut host = Script::new(&fake, steps);

        serve(&fake, &mirror, Modes::default(), &mut host);

        assert_eq!(*fake.active.borrow(), [true, false, true, false]);
        assert_eq!(*fake.focus.borrow(), [true, false, true, false]);
    }

    #[test]
    fn the_pages_rotation_point_overrides_the_librarys_own() {
        let mirror = Arc::new(Mutex::new(Mirror::new()));
        locked(&mirror).set_snapshot(snapshot());
        let fake = Fake {
            watched: Some(mirror.clone()),
            ..Fake::default()
        };
        let shared = &mirror;
        let steps: Vec<Step> = vec![
            Box::new(|library| {
                let (code, value) = library.get(c"pivot.user");
                assert_eq!((code, value.kind, unsafe { value.data.b }), (0, BOOL, 1));
            }),
            Box::new(move |_| {
                locked(shared).set_snapshot(Snapshot {
                    pivot: [1.0, 2.0, 3.0],
                    ..snapshot()
                })
            }),
        ];
        let mut host = Script::new(&fake, steps);

        assert!(serve(&fake, &mirror, Modes::default(), &mut host));

        assert_eq!(*fake.pivot_user.borrow(), [true]);
        assert_eq!(*fake.pivot_positions.borrow(), [[0.0; 3], [1.0, 2.0, 3.0]]);

        serve(&fake, &mirror, Modes::default(), &mut Script::new(&fake, Vec::new()));

        assert_eq!(*fake.pivot_user.borrow(), [true, true]);
    }

    #[test]
    fn the_point_picked_as_a_motion_starts_outlasts_a_view_already_on_its_way() {
        let mirror = Mutex::new(Mirror::new());
        let fake = Fake::default();
        let shared = &mirror;
        let at = |x, motion_start| Snapshot {
            pivot: [x, 0.0, 0.0],
            motion_start,
            ..snapshot()
        };
        let steps: Vec<Step> = vec![
            Box::new(|library| {
                library.set(c"motion", BOOL, Data { b: 1 });
            }),
            Box::new(move |_| locked(shared).set_snapshot(at(1.0, false))),
            Box::new(move |_| locked(shared).set_snapshot(at(2.0, true))),
        ];
        let mut host = Script::new(&fake, steps);

        serve(&fake, &mirror, Modes::default(), &mut host);

        assert_eq!(fake.pivot_positions.borrow()[0], [2.0, 0.0, 0.0]);
        assert_eq!(host.events, vec![Event::Motion(true), Event::Motion(false)]);
    }

    #[test]
    fn a_motion_under_way_ends_when_the_connection_does() {
        let mirror = Mutex::new(Mirror::new());
        let fake = Fake::default();
        let steps: Vec<Step> = vec![Box::new(|library| {
            library.set(c"motion", BOOL, Data { b: 1 });
        })];
        let mut host = Script::new(&fake, steps);

        serve(&fake, &mirror, Modes::default(), &mut host);

        assert_eq!(host.events, vec![Event::Motion(true), Event::Motion(false)]);
    }

    #[test]
    fn the_host_hears_of_the_disconnect_after_the_library_is_closed() {
        let mirror = Mutex::new(Mirror::new());
        let fake = Fake::default();
        let mut host = Script::new(&fake, Vec::new());

        serve(&fake, &mirror, Modes::default(), &mut host);

        assert_eq!(host.disconnected, Some(true));
    }

    #[test]
    fn the_modes_are_read_from_the_variables() {
        let modes = |threads, focus| Modes::parse(threads, focus);
        assert_eq!(modes(None, None), Modes::default());
        assert_eq!(modes(Some("single"), Some("on")), Modes::default());
        assert_eq!(modes(Some("junk"), Some("")), Modes::default());
        assert_eq!(
            modes(Some("multi"), None),
            Modes {
                multi_threaded: true,
                hold_active: false
            }
        );
        assert_eq!(
            modes(None, Some("off")),
            Modes {
                multi_threaded: false,
                hold_active: true
            }
        );
        assert_eq!(
            modes(Some(" MULTI "), Some("Off")),
            Modes {
                multi_threaded: true,
                hold_active: true
            }
        );
    }

    #[test]
    fn multithreaded_and_held_active_reach_the_library() {
        let mirror = Mutex::new(Mirror::new());
        locked(&mirror).set_focus(false);
        let fake = Fake::default();
        let shared = &mirror;
        let steps: Vec<Step> = vec![
            Box::new(move |_| locked(shared).set_focus(true)),
            Box::new(move |_| locked(shared).set_focus(false)),
        ];
        let mut host = Script::new(&fake, steps);

        serve(&fake, &mirror, Modes::parse(Some("multi"), Some("off")), &mut host);

        assert_eq!(*fake.multi_threaded.borrow(), 1);
        assert_eq!(*fake.active.borrow(), [true, false], "held until the connection closes");
        assert_eq!(*fake.focus.borrow(), [true, false], "held until the connection closes");
    }

    #[test]
    fn a_refused_connection_leaves_the_device_to_the_reader() {
        let mirror = Mutex::new(Mirror::new());
        let fake = Fake {
            refuses: true,
            ..Fake::default()
        };
        let mut host = Script::new(&fake, Vec::new());

        assert!(!serve(&fake, &mirror, Modes::default(), &mut host));

        assert!(!host.connected && host.events.is_empty() && fake.writes.borrow().is_empty());
        assert_eq!(host.disconnected, None);
        assert!(!*fake.closed.borrow());
    }
}
