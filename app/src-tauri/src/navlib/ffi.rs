//! The Navigation Library's C interface, declared by hand: the value, accessor and command-tree layouts, the calls
//! (`NavlibApi`), and the two callbacks the library reads and writes properties through.

use super::locked;
use super::mirror::{Answer, Command, Incoming, Mirror, Written};
use std::ffi::{c_char, c_long, CStr, CString};
use std::sync::Mutex;

pub const BOOL: i32 = 1;
pub const LONG: i32 = 2;
pub const DOUBLE: i32 = 4;
pub const POINT: i32 = 5;
pub const MATRIX: i32 = 7;
pub const STRING: i32 = 8;
pub const ACTION_TREE: i32 = 9;
pub const BOX: i32 = 11;
pub const FRUSTUM: i32 = 12;
pub const CSTR: i32 = 13;

/// `nlOptions_t`: the library shows no window of its own. Matrices stay column-major, as three.js keeps them.
pub const NO_UI: u32 = 4;

/// Result codes are a C runtime errno in the library's own facility; these are Windows' numbers.
pub const NO_DATA: c_long = 0x8004_0078_u32 as i32 as c_long;
pub const INVALID: c_long = 0x8004_0016_u32 as i32 as c_long;

const ACTION_SET_NODE: i32 = 0;
const ACTION_NODE: i32 = 2;
const MAX_TEXT: usize = 1024;

#[repr(C)]
#[derive(Clone, Copy)]
pub struct Text {
    pub p: *const u8,
    pub length: usize,
}

#[repr(C)]
#[derive(Clone, Copy)]
pub union Data {
    pub b: u32,
    pub l: c_long,
    pub d: f64,
    pub numbers: [f64; 16],
    pub text: Text,
    pub tree: *const ActionNode,
}

#[repr(C)]
#[derive(Clone, Copy)]
pub struct Value {
    pub kind: i32,
    pub data: Data,
}

impl Value {
    fn new(kind: i32, fill: impl FnOnce(&mut Data)) -> Self {
        let mut data = Data { numbers: [0.0; 16] };
        fill(&mut data);
        Self { kind, data }
    }

    fn numbers(kind: i32, values: &[f64]) -> Self {
        let mut numbers = [0.0; 16];
        numbers[..values.len()].copy_from_slice(values);
        Self {
            kind,
            data: Data { numbers },
        }
    }

    pub fn boolean(v: bool) -> Self {
        Self::new(BOOL, |d| d.b = v.into())
    }

    /// The value borrows `text`, which has to outlive the call it is passed to.
    pub fn text(text: &CStr) -> Self {
        Self::new(CSTR, |d| {
            d.text = Text {
                p: text.as_ptr().cast(),
                length: text.to_bytes_with_nul().len(),
            }
        })
    }

    pub fn tree(tree: &CommandTree) -> Self {
        Self::new(ACTION_TREE, |d| d.tree = tree.nodes.as_ptr())
    }
}

impl From<Answer> for Value {
    fn from(answer: Answer) -> Self {
        match answer {
            Answer::Bool(v) => Self::boolean(v),
            Answer::Number(v) => Self::new(DOUBLE, |d| d.d = v),
            Answer::Point(v) => Self::numbers(POINT, &v),
            Answer::Matrix(v) => Self::numbers(MATRIX, &v),
            Answer::Box(v) => Self::numbers(BOX, &v),
            Answer::Frustum(v) => Self::numbers(FRUSTUM, &v),
        }
    }
}

/// What the library wrote, or `None` for a kind this app takes nothing in.
///
/// # Safety
/// A text value has to point at `length` readable bytes.
unsafe fn incoming(value: &Value) -> Option<Incoming> {
    let data = &value.data;
    Some(match value.kind {
        BOOL => Incoming::Bool(data.b != 0),
        LONG => Incoming::Long(data.l),
        MATRIX => Incoming::Matrix(data.numbers),
        BOX => Incoming::Box(data.numbers[..6].try_into().ok()?),
        STRING | CSTR => {
            let Text { p, length } = data.text;
            if p.is_null() || length > MAX_TEXT {
                return None;
            }
            let bytes = std::slice::from_raw_parts(p, length);
            Incoming::Text(std::str::from_utf8(bytes).ok()?.trim_end_matches('\0').to_string())
        }
        _ => return None,
    })
}

pub type GetProperty = unsafe extern "C" fn(u64, *const c_char, *mut Value) -> c_long;
pub type SetProperty = unsafe extern "C" fn(u64, *const c_char, *const Value) -> c_long;

#[repr(C)]
#[derive(Clone, Copy)]
pub struct Accessor {
    pub name: *const c_char,
    pub get: Option<GetProperty>,
    pub set: Option<SetProperty>,
    pub param: u64,
}

#[repr(C)]
pub struct Options {
    pub size: u32,
    pub multi_threaded: u8,
    pub flags: u32,
}

/// The calls into the library; tests stand in for it.
pub trait NavlibApi {
    fn create(&self, appname: &CStr, accessors: &[Accessor], options: &Options) -> Result<u64, c_long>;
    fn write(&self, handle: u64, name: &CStr, value: &Value) -> c_long;
    fn close(&self, handle: u64) -> c_long;
}

const READS: [&CStr; 14] = [
    c"coordinateSystem",
    c"views.front",
    c"view.affine",
    c"view.perspective",
    c"view.fov",
    c"view.frustum",
    c"view.extents",
    c"view.rotatable",
    c"model.extents",
    c"model.unitsToMeters",
    c"selection.empty",
    c"selection.extents",
    c"pivot.position",
    c"pivot.user",
];
const WRITES: [&CStr; 7] = [
    c"view.affine",
    c"view.extents",
    c"motion",
    c"transaction",
    c"pivot.visible",
    c"commands.activeCommand",
    c"settings.changed",
];

/// One accessor per property, answered from `mirror`, which has to outlive the connection they are given to.
pub fn accessors(mirror: &Mutex<Mirror>) -> Vec<Accessor> {
    let param = mirror as *const Mutex<Mirror> as u64;
    let mut all: Vec<Accessor> = READS
        .iter()
        .map(|name| Accessor {
            name: name.as_ptr(),
            get: Some(get as GetProperty),
            set: None,
            param,
        })
        .collect();

    for name in WRITES {
        match all.iter_mut().find(|a| unsafe { CStr::from_ptr(a.name) } == name) {
            Some(a) => a.set = Some(set),
            None => all.push(Accessor {
                name: name.as_ptr(),
                get: None,
                set: Some(set),
                param,
            }),
        }
    }

    all
}

unsafe extern "C" fn get(param: u64, name: *const c_char, out: *mut Value) -> c_long {
    if param == 0 || name.is_null() || out.is_null() {
        return INVALID;
    }
    let Ok(name) = CStr::from_ptr(name).to_str() else {
        return INVALID;
    };
    let mirror = &*(param as *const Mutex<Mirror>);
    let answer = locked(mirror).read(name);
    match answer {
        Some(answer) => {
            out.write(answer.into());
            0
        }
        None => NO_DATA,
    }
}

unsafe extern "C" fn set(param: u64, name: *const c_char, value: *const Value) -> c_long {
    if param == 0 || name.is_null() || value.is_null() {
        return INVALID;
    }
    let Ok(name) = CStr::from_ptr(name).to_str() else {
        return INVALID;
    };
    let Some(value) = incoming(&*value) else { return INVALID };
    let mirror = &*(param as *const Mutex<Mirror>);
    let written = locked(mirror).write(name, value);
    match written {
        Written::Taken => 0,
        Written::NoData => NO_DATA,
        Written::Invalid => INVALID,
    }
}

/// `SiActionNodeEx_t`.
#[repr(C)]
pub struct ActionNode {
    pub size: u32,
    pub kind: i32,
    pub next: *const ActionNode,
    pub children: *const ActionNode,
    pub id: *const c_char,
    pub label: *const c_char,
    pub description: *const c_char,
}

/// The command set "SketchCraft" as the library reads it. Its nodes point into its own heap storage, so it has to be
/// kept as long as the connection.
pub struct CommandTree {
    _strings: Vec<CString>,
    nodes: Box<[ActionNode]>,
}

impl CommandTree {
    pub fn new(set: &CStr, commands: &[Command]) -> Self {
        let c_string = |s: &str| CString::new(s.replace('\0', "")).unwrap_or_default();
        let mut strings = vec![set.to_owned()];
        for command in commands {
            strings.push(c_string(&command.id));
            strings.push(c_string(&command.label));
        }

        let node = |kind, id: &CString, label: &CString| ActionNode {
            size: std::mem::size_of::<ActionNode>() as u32,
            kind,
            next: std::ptr::null(),
            children: std::ptr::null(),
            id: id.as_ptr(),
            label: label.as_ptr(),
            description: label.as_ptr(),
        };
        let mut nodes = vec![node(ACTION_SET_NODE, &strings[0], &strings[0])];
        nodes.extend(
            strings[1..]
                .as_chunks::<2>()
                .0
                .iter()
                .map(|[id, label]| node(ACTION_NODE, id, label)),
        );
        let mut nodes = nodes.into_boxed_slice();

        let base = nodes.as_mut_ptr();
        for i in 1..nodes.len().saturating_sub(1) {
            unsafe { (*base.add(i)).next = base.add(i + 1) };
        }
        if nodes.len() > 1 {
            unsafe { (*base).children = base.add(1) };
        }

        Self {
            _strings: strings,
            nodes,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::mem::{offset_of, size_of};

    #[test]
    fn layouts_match_the_library() {
        assert_eq!(size_of::<Value>(), 136);
        assert_eq!(offset_of!(Value, data), 8);
        assert_eq!(size_of::<Options>(), 12);
        assert_eq!(size_of::<Accessor>(), 32);
        assert_eq!(size_of::<ActionNode>(), 48);
    }

    #[test]
    fn a_text_value_counts_its_terminator() {
        let value = Value::text(c"SketchCraft");
        assert_eq!(unsafe { value.data.text.length }, 12);
    }

    #[test]
    fn the_command_tree_links_every_command_under_the_set() {
        let command = |id: &str, label: &str| Command {
            id: id.into(),
            label: label.into(),
        };
        let tree = CommandTree::new(
            c"SketchCraft",
            &[command("view.fit", "Zoom Extents"), command("view.top", "Top")],
        );
        let text = |p: *const c_char| unsafe { CStr::from_ptr(p) }.to_str().unwrap().to_string();

        let root = &tree.nodes[0];
        assert_eq!(
            (root.kind, text(root.id), root.next.is_null()),
            (ACTION_SET_NODE, "SketchCraft".into(), true)
        );
        let first = unsafe { &*root.children };
        assert_eq!(
            (first.kind, text(first.id), text(first.label)),
            (ACTION_NODE, "view.fit".into(), "Zoom Extents".into())
        );
        let second = unsafe { &*first.next };
        assert_eq!((text(second.id), second.next.is_null()), ("view.top".into(), true));
        assert!(CommandTree::new(c"SketchCraft", &[]).nodes[0].children.is_null());
    }
}
