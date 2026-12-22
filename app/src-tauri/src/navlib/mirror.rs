//! What the Navigation Library is told and what it writes back. The library asks from inside its own calls and cannot
//! wait for the page, so the answers come from the last snapshot the page sent; its writes change that copy at once
//! and queue events for the page. Pure: no DLL, no window.
//!
//! The coordinates: SketchCraft is Z-up and in metres; the library is right-handed, Y-up, looking down -Z. Matrices
//! are 16 numbers, column-major like three.js's `Matrix4.elements`; a camera's is camera-to-world (right, up, back,
//! position).

use serde::{Deserialize, Serialize};
use std::ffi::c_long;

/// Takes SketchCraft's world into the library's: our up (+Z) is its up (+Y).
const COORDINATE_SYSTEM: [f64; 16] = [
    1.0, 0.0, 0.0, 0.0, 0.0, 0.0, -1.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 0.0, 0.0, 1.0,
];
/// The front view's camera: looking along +Y with +Z up.
const FRONT_VIEW: [f64; 16] = [
    1.0, 0.0, 0.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, -1.0, 0.0, 0.0, 0.0, 0.0, 0.0, 1.0,
];
const METRES_PER_UNIT: f64 = 1.0;

#[derive(Clone, Copy, Debug, PartialEq, Deserialize, Serialize)]
pub struct Bounds {
    pub min: [f64; 3],
    pub max: [f64; 3],
}

impl Bounds {
    fn numbers(&self) -> [f64; 6] {
        [
            self.min[0],
            self.min[1],
            self.min[2],
            self.max[0],
            self.max[1],
            self.max[2],
        ]
    }

    fn from_numbers(n: [f64; 6]) -> Self {
        Self {
            min: [n[0], n[1], n[2]],
            max: [n[3], n[4], n[5]],
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Deserialize)]
#[serde(tag = "kind", rename_all = "lowercase")]
pub enum Projection {
    Persp {
        /// the vertical field of view, in radians
        #[serde(rename = "fovY")]
        fov_y: f64,
        aspect: f64,
    },
    /// the parallel view's box, in the camera's own coordinates
    Ortho { min: [f64; 3], max: [f64; 3] },
}

/// What the view shows, as the page sends it.
#[derive(Clone, Debug, PartialEq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Snapshot {
    pub world: [f64; 16],
    pub projection: Projection,
    pub model_box: Bounds,
    pub selection_box: Option<Bounds>,
    pub pivot: [f64; 3],
    pub can_rotate: bool,
    /// the page's answer to a motion's start, with the rotation point it picked for it
    #[serde(default)]
    pub motion_start: bool,
}

impl Snapshot {
    fn pivot_distance(&self) -> f64 {
        let eye = &self.world[12..15];
        let square: f64 = self.pivot.iter().zip(eye).map(|(p, e)| (p - e) * (p - e)).sum();
        square.sqrt().max(1e-3)
    }

    /// left, right, bottom, top, near, far
    fn frustum(&self) -> Option<[f64; 6]> {
        let Projection::Persp { fov_y, aspect } = self.projection else {
            return None;
        };
        let distance = self.pivot_distance();
        let near = distance * 0.001;
        let top = near * (fov_y * 0.5).tan();
        Some([-top * aspect, top * aspect, -top, top, near, distance * 1000.0])
    }
}

/// A command a 3D mouse key may run: the page's action id and the name shown in the driver's settings.
#[derive(Clone, Debug, PartialEq, Deserialize)]
pub struct Command {
    pub id: String,
    pub label: String,
}

/// A property the library asked for.
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Answer {
    Bool(bool),
    Number(f64),
    Point([f64; 3]),
    Matrix([f64; 16]),
    Box([f64; 6]),
    Frustum([f64; 6]),
}

/// A property the library wrote.
#[derive(Clone, Debug, PartialEq)]
pub enum Incoming {
    Bool(bool),
    Long(c_long),
    Matrix([f64; 16]),
    Box([f64; 6]),
    Text(String),
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Written {
    Taken,
    NoData,
    Invalid,
}

/// The camera as the library left it after one frame; only what it wrote is there.
#[derive(Clone, Copy, Debug, Default, PartialEq, Serialize)]
pub struct ViewPose {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub world: Option<[f64; 16]>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub extents: Option<Bounds>,
}

#[derive(Clone, Copy, Debug, PartialEq, Serialize)]
pub struct PivotMark {
    pub visible: bool,
    pub position: [f64; 3],
}

#[derive(Clone, Debug, PartialEq)]
pub enum Event {
    View(ViewPose),
    Motion(bool),
    Command(String),
    Pivot(PivotMark),
}

/// What the connection has to do next.
#[derive(Debug, Default)]
pub struct Outbox {
    pub events: Vec<Event>,
    pub focus: Option<bool>,
    pub commands: Option<Vec<Command>>,
    pub pivot: Option<[f64; 3]>,
}

pub struct Mirror {
    snapshot: Option<Snapshot>,
    moving: bool,
    in_transaction: bool,
    /// written since the last `navlib-view`
    unsent: ViewPose,
    /// written since the motion began: a snapshot the page took before it applied them must not undo them
    driven_world: bool,
    driven_extents: bool,
    focused: bool,
    focus_changed: bool,
    commands: Vec<Command>,
    commands_changed: bool,
    /// the rotation point the library was last given
    sent_pivot: Option<[f64; 3]>,
    /// a motion began and the page has not yet sent the rotation point it picked for it
    awaiting_pivot: bool,
    /// that point, to be passed on although the motion is under way
    motion_pivot: Option<[f64; 3]>,
    events: Vec<Event>,
}

impl Mirror {
    pub const fn new() -> Self {
        Self {
            snapshot: None,
            moving: false,
            in_transaction: false,
            unsent: ViewPose {
                world: None,
                extents: None,
            },
            driven_world: false,
            driven_extents: false,
            focused: true,
            focus_changed: false,
            commands: Vec::new(),
            commands_changed: false,
            sent_pivot: None,
            awaiting_pivot: false,
            motion_pivot: None,
            events: Vec::new(),
        }
    }

    pub fn set_snapshot(&mut self, mut next: Snapshot) {
        if let (true, Some(last)) = (self.moving, &self.snapshot) {
            if self.driven_world {
                next.world = last.world;
            }
            if self.driven_extents
                && matches!(next.projection, Projection::Ortho { .. })
                && matches!(last.projection, Projection::Ortho { .. })
            {
                next.projection = last.projection;
            }
        }
        if next.motion_start && std::mem::take(&mut self.awaiting_pivot) {
            self.motion_pivot = Some(next.pivot);
        }
        self.snapshot = Some(next);
    }

    pub fn set_commands(&mut self, commands: Vec<Command>) {
        self.commands = commands;
        self.commands_changed = true;
    }

    pub fn set_focus(&mut self, focused: bool) {
        self.focus_changed |= self.focused != focused;
        self.focused = focused;
    }

    /// A new connection has to be told everything again.
    pub fn connect(&mut self) {
        self.focus_changed = true;
        self.commands_changed = !self.commands.is_empty();
        self.sent_pivot = None;
    }

    /// The connection is gone: a motion under way ends.
    pub fn disconnect(&mut self) {
        self.in_transaction = false;
        self.unsent = ViewPose::default();
        self.set_motion(false);
    }

    pub fn take(&mut self) -> Outbox {
        Outbox {
            pivot: self.take_pivot(),
            events: std::mem::take(&mut self.events),
            focus: std::mem::take(&mut self.focus_changed).then_some(self.focused),
            commands: std::mem::take(&mut self.commands_changed).then(|| self.commands.clone()),
        }
    }

    /// The rotation point, when the library has to be given a new one: between motions, or once as a motion starts.
    fn take_pivot(&mut self) -> Option<[f64; 3]> {
        let between_motions = || self.snapshot.as_ref().filter(|_| !self.moving).map(|s| s.pivot);
        let pivot = self.motion_pivot.take().or_else(between_motions)?;
        if self.sent_pivot == Some(pivot) {
            return None;
        }
        self.sent_pivot = Some(pivot);
        Some(pivot)
    }

    /// `None` is "no data": nothing is known yet, or the property does not apply to this view.
    pub fn read(&self, name: &str) -> Option<Answer> {
        match name {
            "coordinateSystem" => return Some(Answer::Matrix(COORDINATE_SYSTEM)),
            "views.front" => return Some(Answer::Matrix(FRONT_VIEW)),
            "model.unitsToMeters" => return Some(Answer::Number(METRES_PER_UNIT)),
            _ => {}
        }
        let s = self.snapshot.as_ref()?;
        Some(match name {
            "view.affine" => Answer::Matrix(s.world),
            "view.perspective" => Answer::Bool(matches!(s.projection, Projection::Persp { .. })),
            "view.fov" => match s.projection {
                Projection::Persp { fov_y, .. } => Answer::Number(fov_y),
                Projection::Ortho { .. } => return None,
            },
            "view.frustum" => Answer::Frustum(s.frustum()?),
            "view.extents" => match s.projection {
                Projection::Ortho { min, max } => Answer::Box(Bounds { min, max }.numbers()),
                Projection::Persp { .. } => return None,
            },
            "view.rotatable" => Answer::Bool(s.can_rotate),
            "model.extents" => Answer::Box(s.model_box.numbers()),
            "selection.empty" => Answer::Bool(s.selection_box.is_none()),
            "selection.extents" => Answer::Box(s.selection_box?.numbers()),
            "pivot.position" => Answer::Point(s.pivot),
            "pivot.user" => Answer::Bool(true),
            _ => return None,
        })
    }

    pub fn write(&mut self, name: &str, value: Incoming) -> Written {
        match (name, value) {
            ("view.affine", Incoming::Matrix(world)) => return self.write_world(world),
            ("view.extents", Incoming::Box(extents)) => return self.write_extents(extents),
            ("motion", Incoming::Bool(moving)) => self.set_motion(moving),
            ("transaction", Incoming::Long(number)) => {
                self.in_transaction = number != 0;
                self.send_view();
            }
            ("pivot.visible", Incoming::Bool(visible)) => {
                let Some(s) = &self.snapshot else {
                    return Written::NoData;
                };
                self.events.push(Event::Pivot(PivotMark {
                    visible,
                    position: s.pivot,
                }));
            }
            ("commands.activeCommand", Incoming::Text(id)) => {
                if self.commands.iter().any(|c| c.id == id) {
                    self.events.push(Event::Command(id));
                }
            }
            ("settings.changed", Incoming::Long(_)) => {}
            _ => return Written::Invalid,
        }
        Written::Taken
    }

    fn write_world(&mut self, world: [f64; 16]) -> Written {
        if !world.iter().all(|v| v.is_finite()) {
            return Written::Invalid;
        }
        let Some(s) = &mut self.snapshot else {
            return Written::NoData;
        };
        s.world = world;
        self.unsent.world = Some(world);
        self.driven_world = self.moving;
        self.send_view();
        Written::Taken
    }

    fn write_extents(&mut self, extents: [f64; 6]) -> Written {
        if !extents.iter().all(|v| v.is_finite()) {
            return Written::Invalid;
        }
        let Some(s) = &mut self.snapshot else {
            return Written::NoData;
        };
        if !matches!(s.projection, Projection::Ortho { .. }) {
            return Written::NoData;
        }
        let bounds = Bounds::from_numbers(extents);
        s.projection = Projection::Ortho {
            min: bounds.min,
            max: bounds.max,
        };
        self.unsent.extents = Some(bounds);
        self.driven_extents = self.moving;
        self.send_view();
        Written::Taken
    }

    fn set_motion(&mut self, moving: bool) {
        if self.moving == moving {
            return;
        }
        self.moving = moving;
        self.awaiting_pivot = moving;
        self.motion_pivot = None;
        self.driven_world = false;
        self.driven_extents = false;
        self.events.push(Event::Motion(moving));
    }

    /// One `navlib-view` for everything written, once no transaction holds it back.
    fn send_view(&mut self) {
        if self.in_transaction || self.unsent == ViewPose::default() {
            return;
        }
        let pose = std::mem::take(&mut self.unsent);
        self.events.push(Event::View(pose));
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn persp() -> Snapshot {
        let mut world = FRONT_VIEW;
        world[13] = -10.0;
        Snapshot {
            world,
            projection: Projection::Persp {
                fov_y: std::f64::consts::FRAC_PI_2,
                aspect: 2.0,
            },
            model_box: Bounds {
                min: [-1.0, -2.0, -3.0],
                max: [1.0, 2.0, 3.0],
            },
            selection_box: None,
            pivot: [0.0, 0.0, 0.0],
            can_rotate: true,
            motion_start: false,
        }
    }

    fn ortho() -> Snapshot {
        Snapshot {
            projection: Projection::Ortho {
                min: [-4.0, -3.0, -100.0],
                max: [4.0, 3.0, -0.1],
            },
            ..persp()
        }
    }

    fn with(snapshot: Snapshot) -> Mirror {
        let mut m = Mirror::new();
        m.set_snapshot(snapshot);
        m
    }

    /// column-major a * b
    fn times(a: &[f64; 16], b: &[f64; 16]) -> [f64; 16] {
        std::array::from_fn(|i| (0..4).map(|k| a[k * 4 + i % 4] * b[i / 4 * 4 + k]).sum())
    }

    #[test]
    fn answers_every_property_from_the_snapshot() {
        let m = with(persp());
        assert_eq!(m.read("view.affine"), Some(Answer::Matrix(persp().world)));
        assert_eq!(m.read("view.perspective"), Some(Answer::Bool(true)));
        assert_eq!(m.read("view.fov"), Some(Answer::Number(std::f64::consts::FRAC_PI_2)));
        assert_eq!(m.read("view.extents"), None);
        assert_eq!(m.read("view.rotatable"), Some(Answer::Bool(true)));
        assert_eq!(
            m.read("model.extents"),
            Some(Answer::Box([-1.0, -2.0, -3.0, 1.0, 2.0, 3.0]))
        );
        assert_eq!(m.read("model.unitsToMeters"), Some(Answer::Number(1.0)));
        assert_eq!(m.read("selection.empty"), Some(Answer::Bool(true)));
        assert_eq!(m.read("selection.extents"), None);
        assert_eq!(m.read("pivot.position"), Some(Answer::Point([0.0; 3])));
        assert_eq!(m.read("pivot.user"), Some(Answer::Bool(true)));
        assert_eq!(m.read("hit.lookat"), None);
        assert_eq!(m.read("view.target"), None);
        let Some(Answer::Frustum([left, right, bottom, top, near, far])) = m.read("view.frustum") else {
            panic!("no frustum")
        };
        assert!((top - near).abs() < 1e-12 && (right - 2.0 * top).abs() < 1e-12);
        assert_eq!((left, bottom, near, far), (-right, -top, 0.01, 10_000.0));

        let selected = Snapshot {
            selection_box: Some(Bounds {
                min: [0.0; 3],
                max: [1.0; 3],
            }),
            ..ortho()
        };
        let m = with(selected);
        assert_eq!(m.read("view.perspective"), Some(Answer::Bool(false)));
        assert_eq!(
            m.read("view.extents"),
            Some(Answer::Box([-4.0, -3.0, -100.0, 4.0, 3.0, -0.1]))
        );
        assert_eq!(m.read("view.fov"), None);
        assert_eq!(m.read("view.frustum"), None);
        assert_eq!(m.read("selection.empty"), Some(Answer::Bool(false)));
        assert_eq!(
            m.read("selection.extents"),
            Some(Answer::Box([0.0, 0.0, 0.0, 1.0, 1.0, 1.0]))
        );
    }

    #[test]
    fn before_the_first_snapshot_only_the_conventions_are_known() {
        let m = Mirror::new();
        assert!(m.read("coordinateSystem").is_some());
        assert!(m.read("views.front").is_some());
        assert_eq!(m.read("view.affine"), None);
        assert_eq!(m.read("model.extents"), None);
        assert_eq!(m.read("pivot.user"), None);
    }

    #[test]
    fn the_z_up_coordinate_system_takes_the_front_view_to_the_librarys_own_camera() {
        let identity: [f64; 16] = std::array::from_fn(|i| if i % 5 == 0 { 1.0 } else { 0.0 });
        assert_eq!(times(&COORDINATE_SYSTEM, &FRONT_VIEW), identity);
        let mut up = [0.0; 16];
        up[2] = 1.0;
        let turned = times(&COORDINATE_SYSTEM, &up);
        assert_eq!(&turned[..3], &[0.0, 1.0, 0.0]);
    }

    #[test]
    fn a_transaction_holds_the_view_back_until_it_ends() {
        let mut m = with(ortho());
        let mut world = ortho().world;
        world[12] = 5.0;
        assert_eq!(m.write("transaction", Incoming::Long(1)), Written::Taken);
        assert_eq!(m.write("view.affine", Incoming::Matrix(world)), Written::Taken);
        assert_eq!(
            m.write("view.extents", Incoming::Box([-2.0, -1.5, -100.0, 2.0, 1.5, -0.1])),
            Written::Taken
        );
        assert!(m.take().events.is_empty());
        assert_eq!(m.read("view.affine"), Some(Answer::Matrix(world)));
        m.write("transaction", Incoming::Long(0));
        let extents = Bounds {
            min: [-2.0, -1.5, -100.0],
            max: [2.0, 1.5, -0.1],
        };
        assert_eq!(
            m.take().events,
            vec![Event::View(ViewPose {
                world: Some(world),
                extents: Some(extents)
            })]
        );
        m.write("transaction", Incoming::Long(2));
        m.write("transaction", Incoming::Long(0));
        assert!(m.take().events.is_empty(), "nothing written, nothing sent");
    }

    #[test]
    fn a_stale_snapshot_does_not_undo_the_motion() {
        let mut m = with(persp());
        let mut world = persp().world;
        world[12] = 5.0;
        m.write("motion", Incoming::Bool(true));
        m.write("view.affine", Incoming::Matrix(world));
        m.set_snapshot(persp());
        assert_eq!(m.read("view.affine"), Some(Answer::Matrix(world)));
        m.write("motion", Incoming::Bool(false));
        m.set_snapshot(persp());
        assert_eq!(m.read("view.affine"), Some(Answer::Matrix(persp().world)));
    }

    #[test]
    fn the_rotation_point_is_passed_on_between_motions_and_as_one_starts() {
        let at = |x| Snapshot {
            pivot: [x, 0.0, 0.0],
            ..persp()
        };
        let mut m = Mirror::new();
        assert_eq!(m.take().pivot, None);

        m.set_snapshot(at(1.0));
        assert_eq!(m.take().pivot, Some([1.0, 0.0, 0.0]));
        m.set_snapshot(at(1.0));
        assert_eq!(m.take().pivot, None, "unchanged");

        m.write("motion", Incoming::Bool(true));
        assert_eq!(m.take().pivot, None);
        m.set_snapshot(at(9.0));
        assert_eq!(m.take().pivot, None, "already on its way when the motion started");
        m.set_snapshot(Snapshot {
            motion_start: true,
            ..at(2.0)
        });
        m.set_snapshot(at(8.0));
        assert_eq!(m.take().pivot, Some([2.0, 0.0, 0.0]), "picked as the motion started");
        m.set_snapshot(at(3.0));
        assert_eq!(m.take().pivot, None, "held while moving");

        m.write("motion", Incoming::Bool(false));
        assert_eq!(m.take().pivot, Some([3.0, 0.0, 0.0]));

        m.connect();
        assert_eq!(m.take().pivot, Some([3.0, 0.0, 0.0]), "a new connection is told again");
    }

    #[test]
    fn writes_that_make_no_sense_are_refused() {
        let mut m = Mirror::new();
        assert_eq!(m.write("view.affine", Incoming::Matrix([0.0; 16])), Written::NoData);
        m.set_snapshot(persp());
        assert_eq!(
            m.write("view.affine", Incoming::Matrix([f64::NAN; 16])),
            Written::Invalid
        );
        assert_eq!(m.write("view.extents", Incoming::Box([0.0; 6])), Written::NoData);
        assert_eq!(m.write("motion", Incoming::Long(1)), Written::Invalid);
        assert_eq!(m.write("view.target", Incoming::Bool(true)), Written::Invalid);
        assert!(m.take().events.is_empty());
    }

    #[test]
    fn only_known_commands_and_pivot_changes_reach_the_page() {
        let mut m = with(persp());
        m.set_commands(vec![Command {
            id: "view.fit".into(),
            label: "Zoom Extents".into(),
        }]);
        for id in ["view.fit", "", "file.delete"] {
            m.write("commands.activeCommand", Incoming::Text(id.into()));
        }
        m.write("pivot.visible", Incoming::Bool(true));
        assert_eq!(
            m.take().events,
            vec![
                Event::Command("view.fit".into()),
                Event::Pivot(PivotMark {
                    visible: true,
                    position: [0.0; 3]
                })
            ]
        );
    }

    #[test]
    fn a_snapshot_reads_the_pages_field_names() {
        let s: Snapshot = serde_json::from_value(serde_json::json!({
            "world": persp().world,
            "projection": { "kind": "persp", "fovY": 1.0, "aspect": 1.5 },
            "modelBox": { "min": [0, 0, 0], "max": [1, 1, 1] },
            "selectionBox": null,
            "pivot": [1, 2, 3],
            "canRotate": false,
        }))
        .unwrap();
        assert_eq!(
            s.projection,
            Projection::Persp {
                fov_y: 1.0,
                aspect: 1.5
            }
        );
        assert!(!s.can_rotate && s.selection_box.is_none());
    }
}
