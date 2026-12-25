//! Import legacy SketchUp files (.skp from SketchUp 6-8 era, the "SketchUp
//! Model" MFC CArchive container). Clean-room: the layout below was worked
//! out from sample files, for interoperability. Nothing here comes from
//! SketchUp's code. Files from SketchUp 2013 on use a different layout and
//! are read by `skp_vff`; `parse` hands them over.
//!
//! The stream is MFC CArchive object serialization:
//!   new class : FFFF, schema u16, name length u16, ASCII name (takes a map index;
//!               its first object takes the next)
//!   new object of a known class : (0x8000 | class index) u16
//!   reference to an earlier object : its index as u16 (0 = null)
//!   big indices : 7FFF, then a u32 (high bit = class index)
//!
//! Records this importer understands (sizes in bytes; doubles are inches):
//!   CVertex   2, then x y z
//!   (Every drawing element's 12-byte header: byte 4 bit 0 = hidden in SketchUp, byte 10 = its tag.)
//!   CEdge     12-byte entity header (byte 8 = soft), start vertex, end vertex, curve
//!   CCurve    3, then a u32 edge count (the edges point at the curve)
//!   CArcCurve 3, u32 segment count, then 14 doubles (center, normal, axes, angles)
//!   CFace     12-byte header (bytes 2..4 = material ref), plane (4 doubles),
//!             u32 loop count, loops, then a u16 back-material ref
//!   CLoop     4, then edge uses until a null
//!   CEdgeUse  u16, edge, u8 reversed, u16 loop ref
//!   CComponentInstance / CGroup  12-byte header, definition ref, 13 doubles
//!             (three basis rows, origin, scale), name
//!
//! Each component definition stores its entities as [u32 definition index + 1]
//! [u16 0][u32 count][objects]; the model's own entities are a bare
//! [u32 count][objects] near the end of the file. Materials sit in a table
//! near the start: name, type, RGBA.

use crate::geom;
use crate::model::{Annotation, Definition, Edge, Face, Id, Instance, Model};
use anyhow::{bail, Result};
use glam::{DMat4, DVec3, DVec4};
use std::collections::{BTreeMap, HashMap, HashSet};

const INCH: f64 = 0.0254;
/// The most dimensions one list may give (a damaged file can't flood the model with annotations).
const MAX_DIMS: usize = 10_000;
/// The bit of a drawing element's flags that says SketchUp hides it (a placement, face or edge), in either format.
pub(crate) const HIDDEN_FLAG: u64 = 1;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
enum Kind {
    Vertex,
    Edge,
    Face,
    Loop,
    EdgeUse,
    Curve,
    ArcCurve,
    Instance,
    ConstructionPoint,
    /// a guide line (CConstructionLine): read so the list goes on, not placed
    ConstructionLine,
    /// a section plane (CSectionPlane): read so the list goes on, not placed
    SectionPlane,
    /// the dictionaries an entity may carry (named attribute sets)
    AttrContainer,
    AttrNamed,
    /// a textured face's mapping, also kept in the container
    AttrTexCoords,
    /// a linear dimension (CDimensionLinear) and the font it names (CSkFont)
    DimLinear,
    /// a text label (CText): read so the list goes on, not placed
    Text,
    Font,
    /// a class we don't decode (dimension, text...): the list parser skips it
    Unknown,
}

fn kind_of(name: &str) -> Option<Kind> {
    Some(match name {
        "CVertex" => Kind::Vertex,
        "CEdge" => Kind::Edge,
        "CFace" => Kind::Face,
        "CLoop" => Kind::Loop,
        "CEdgeUse" => Kind::EdgeUse,
        "CCurve" => Kind::Curve,
        "CArcCurve" => Kind::ArcCurve,
        // an Image is a placement of a definition that holds the picture's face, laid out like a component
        "CComponentInstance" | "CGroup" | "CImage" => Kind::Instance,
        "CConstructionPoint" => Kind::ConstructionPoint,
        "CConstructionLine" => Kind::ConstructionLine,
        "CSectionPlane" => Kind::SectionPlane,
        "CAttributeContainer" => Kind::AttrContainer,
        "CAttributeNamed" => Kind::AttrNamed,
        "CFaceTextureCoords" => Kind::AttrTexCoords,
        "CDimensionLinear" => Kind::DimLinear,
        "CText" => Kind::Text,
        "CSkFont" => Kind::Font,
        _ => Kind::Unknown,
    })
}

#[derive(Clone, Copy, Debug)]
enum Slot {
    Null,
    Ref(u32),
    New(u32),
}

impl Slot {
    fn index(self) -> Option<u32> {
        match self {
            Slot::Ref(i) | Slot::New(i) => Some(i),
            Slot::Null => None,
        }
    }
}

#[derive(Clone, Debug)]
enum Obj {
    Vertex(DVec3),
    Edge { a: Slot, b: Slot, soft: bool, hidden: bool, layer: u32 },
    Face { loops: Vec<Slot>, material: u32, back: u32, layer: u32, hidden: bool, normal: DVec3, tex: Option<Box<TexRec>> },
    Loop { uses: Vec<Slot> },
    EdgeUse { edge: Slot, reversed: bool, loop_ref: u32 },
    Curve,
    /// a section plane: its cutting plane as (a, b, c, d) in inches, so that a·x + b·y + c·z + d = 0
    Section { plane: [f64; 4] },
    Instance { def: Slot, m: [f64; 13], material: u32, layer: u32, hidden: bool },
    Font,
    /// a text label: found and read, not placed (`screen`: fixed to the window, not to the model)
    /// a label: on the screen, or pointing at `anchor` (a point, or a vertex by object index) with its words `leader` away
    Text { screen: bool, text: String, anchor: DimEnd, path: Vec<u32>, leader: DVec3 },
    /// a linear dimension: where each end is, the text typed over the measured one (usually empty), and the
    /// direction and distance it is drawn offset from the measured points (inches)
    /// `paths`: for each end, the placements down to the definition its point is in (outermost first; empty: this list)
    Dim { ends: [DimEnd; 2], paths: [Vec<u32>; 2], text: String, dir: DVec3, dist: f64, layer: u32 },
}

/// One end of a dimension: a vertex of the model (by object index), or a free point.
#[derive(Clone, Copy, Debug)]
enum DimEnd {
    Vertex(u32),
    Free(DVec3),
}

#[derive(Debug)]
struct Fail;

struct Reader<'a> {
    d: &'a [u8],
    p: usize,
    counter: u32,
    classes: HashMap<u32, Kind>,
    names: HashMap<u32, String>,
    objects: HashMap<u32, Obj>,
    depth: usize,
    /// SketchUp 2017 and later: every entity carries an id after its attribute slot
    newf: bool,
    /// SketchUp 7 and earlier: a placement ends at its name, without the 16-byte GUID later versions add (#188)
    old: bool,
    /// While parse_items reads an item: what the item added to `classes` and
    /// `objects` (the key and what it replaced), so a failed item is rewound
    /// instead of every item paying for a copy of both maps
    log: bool,
    jc: Vec<(u32, Option<Kind>)>,
    jo: Vec<(u32, Option<Obj>)>,
    /// the texture placement the last attribute container held (a face's, read in its header)
    tex: Option<Box<TexRec>>,
}

type R<T> = std::result::Result<T, Fail>;

impl<'a> Reader<'a> {
    fn put_class(&mut self, k: u32, kind: Kind) {
        let old = self.classes.insert(k, kind);
        if self.log {
            self.jc.push((k, old));
        }
    }
    /// Undoes everything logged since the last `mark`.
    fn rewind(&mut self) {
        for (k, old) in self.jc.drain(..).rev() {
            match old {
                Some(v) => self.classes.insert(k, v),
                None => self.classes.remove(&k),
            };
        }
        for (k, old) in self.jo.drain(..).rev() {
            match old {
                Some(v) => self.objects.insert(k, v),
                None => self.objects.remove(&k),
            };
        }
    }
    fn need(&self, n: usize) -> R<()> {
        if self.p + n > self.d.len() { Err(Fail) } else { Ok(()) }
    }
    fn u8(&mut self) -> R<u8> {
        self.need(1)?;
        self.p += 1;
        Ok(self.d[self.p - 1])
    }
    fn u16(&mut self) -> R<u16> {
        self.need(2)?;
        let v = u16::from_le_bytes([self.d[self.p], self.d[self.p + 1]]);
        self.p += 2;
        Ok(v)
    }
    fn u32(&mut self) -> R<u32> {
        self.need(4)?;
        let v = u32::from_le_bytes(self.d[self.p..self.p + 4].try_into().unwrap());
        self.p += 4;
        Ok(v)
    }
    fn f64(&mut self) -> R<f64> {
        self.need(8)?;
        let v = f64::from_le_bytes(self.d[self.p..self.p + 8].try_into().unwrap());
        self.p += 8;
        Ok(v)
    }
    fn skip(&mut self, n: usize) -> R<()> {
        self.need(n)?;
        self.p += n;
        Ok(())
    }
    fn cstring(&mut self) -> R<String> {
        self.need(3)?;
        if &self.d[self.p..self.p + 3] != b"\xff\xfe\xff" {
            return Err(Fail);
        }
        self.p += 3;
        let mut n = self.u8()? as usize;
        if n == 0xFF {
            n = self.u16()? as usize;
        }
        self.need(n * 2)?;
        let units: Vec<u16> = self.d[self.p..self.p + n * 2].chunks(2).map(|c| u16::from_le_bytes([c[0], c[1]])).collect();
        self.p += n * 2;
        Ok(String::from_utf16_lossy(&units))
    }

    /// An entity's start: its attribute container slot (usually null; when a
    /// dictionary hangs off the entity it is stored here, in line), then, from
    /// SketchUp 2017 on, an id: a mask byte saying which of the id's four
    /// bytes are not zero (0 = id 0, 3 = the low two), then just those bytes.
    fn head(&mut self) -> R<()> {
        self.attrs()?;
        self.id_field()
    }

    /// What the 10 bytes of a drawing element's header (right at the cursor) say besides its material: whether
    /// SketchUp hides it (bit 0 of byte 2, the one flag the files here never set, so read by elimination: byte 6 is the
    /// soft edge, bytes 3 and 4 are always 1), and its tag, a map index (byte 8; 0: the default; see `layers`).
    fn element_flags(&self) -> (bool, u32) {
        let hidden = self.d[self.p + 2] & HIDDEN_FLAG as u8 != 0;
        (hidden, u16::from_le_bytes([self.d[self.p + 8], self.d[self.p + 9]]) as u32)
    }

    fn id_field(&mut self) -> R<()> {
        if self.newf {
            let t = self.u8()?;
            if t > 0x0f {
                return Err(Fail);
            }
            self.skip(t.count_ones() as usize)?;
        }
        Ok(())
    }

    /// Reads a tag in a slot that holds attribute objects. Some(kind) for a new
    /// object (declaring its class first when the tag says so; the class and the
    /// object each take a map index), None for null and back references.
    fn new_attr_object(&mut self, allowed: &[Kind]) -> R<Option<Kind>> {
        let tag = self.u16()?;
        let (class, declared) = match tag {
            0 => return Ok(None),
            0x7FFF => {
                let big = self.u32()?;
                if big & 0x8000_0000 == 0 {
                    return Ok(None);
                }
                (big & 0x7FFF_FFFF, None)
            }
            0xFFFF => {
                let _schema = self.u16()?;
                let n = self.u16()? as usize;
                if n == 0 || n > 64 {
                    return Err(Fail);
                }
                self.need(n)?;
                let name = String::from_utf8_lossy(&self.d[self.p..self.p + n]).to_string();
                self.p += n;
                let Some(k) = kind_of(&name).filter(|k| allowed.contains(k)) else { return Err(Fail) };
                let ci = self.counter;
                self.counter += 1;
                (ci, Some(k))
            }
            t if t & 0x8000 != 0 => ((t & 0x7FFF) as u32, None),
            _ => return Ok(None),
        };
        // a class declared outside the list: the slot can only hold these kinds,
        // and the usual one is the first
        let kind = declared.or_else(|| self.classes.get(&class).copied()).unwrap_or(allowed[allowed.len() - 1]);
        if !allowed.contains(&kind) {
            return Err(Fail);
        }
        self.put_class(class, kind);
        self.counter += 1;
        Ok(Some(kind))
    }

    /// One value of a named attribute set, its type byte already read: 0 nil (no value), 4 a 32-bit integer, 6 a double,
    /// 7 a flag byte, 10 a string, 11 an array (a u32 count, then that many values, each with its own type
    /// byte; a Bezier curve's control points are stored this way), 12 a length (a double) and 17 a point or vector
    /// (3 doubles).
    fn attr_value(&mut self, t: u8, depth: usize) -> R<()> {
        match t {
            // nil: no value (a framing plugin's "layer" in a 2017 file, #187)
            0 => Ok(()),
            4 => self.skip(4),
            6 => self.skip(8),
            // a length (a double): a framing plugin's "height" in a 2017 file (#187)
            12 => self.skip(8),
            7 => self.skip(1),
            10 => self.cstring().map(|_| ()),
            17 => self.skip(24),
            11 if depth < 4 => {
                let n = self.u32()? as usize;
                // every element is at least its type byte and a byte of value
                if n > (self.d.len() - self.p) / 2 {
                    return Err(Fail);
                }
                for _ in 0..n {
                    let et = self.u8()?;
                    self.attr_value(et, depth + 1)?;
                }
                Ok(())
            }
            _ => Err(Fail),
        }
    }

    fn attrs(&mut self) -> R<()> {
        if self.new_attr_object(&[Kind::AttrContainer])?.is_none() {
            return Ok(());
        }
        // the container is an entity itself: a null slot and an id
        self.skip(2)?;
        self.id_field()?;
        for _ in 0..100_000 {
            let Some(kind) = self.new_attr_object(&[Kind::AttrTexCoords, Kind::AttrNamed])? else { return Ok(()) };
            self.skip(2)?;
            self.id_field()?;
            self.skip(4)?;
            if kind == Kind::AttrTexCoords {
                // a face's texture placement (see `TexRec`): 24 doubles of mapping, then for the front and the back a
                // list of 4-double pins (a count each), then 8 bytes
                let mut m = [0.0f64; 24];
                for v in &mut m {
                    *v = self.f64()?;
                }
                let mut pins = vec![];
                for side in 0..2 {
                    let n = self.u32()? as usize;
                    if n > 4096 {
                        return Err(Fail);
                    }
                    for _ in 0..n {
                        let pin = [self.f64()?, self.f64()?, self.f64()?, self.f64()?];
                        if side == 0 {
                            pins.push(pin);
                        }
                    }
                }
                self.skip(8)?;
                self.tex = m.iter().all(|v| v.is_finite() && v.abs() < 1e9).then(|| Box::new(TexRec { m, pins }));
                continue;
            }
            // a named set: its name, [key, type, value]... up to an empty key, a u32
            self.cstring()?;
            for _ in 0..1_000_000 {
                if self.cstring()?.is_empty() {
                    break;
                }
                let t = self.u8()?;
                self.attr_value(t, 0)?;
            }
            self.skip(4)?;
        }
        Err(Fail)
    }

    fn obj(&mut self) -> R<Slot> {
        if self.depth > 400 || (self.counter & 1023 == 1023 && out_of_time()) {
            return Err(Fail);
        }
        let tag = self.u16()?;
        let class = match tag {
            0 => return Ok(Slot::Null),
            0x7FFF => {
                let big = self.u32()?;
                if big & 0x8000_0000 == 0 {
                    return Ok(Slot::Ref(big));
                }
                big & 0x7FFF_FFFF
            }
            0xFFFF => {
                let _schema = self.u16()?;
                let n = self.u16()? as usize;
                if n == 0 || n > 64 {
                    return Err(Fail);
                }
                self.need(n)?;
                let name = String::from_utf8_lossy(&self.d[self.p..self.p + n]).to_string();
                self.p += n;
                let ci = self.counter;
                self.counter += 1;
                let Some(k) = kind_of(&name) else { return Err(Fail) };
                if !name.bytes().all(|c| c.is_ascii_alphanumeric() || c == b'#') {
                    return Err(Fail);
                }
                self.put_class(ci, k);
                self.names.insert(ci, name);
                ci
            }
            t if t & 0x8000 != 0 => (t & 0x7FFF) as u32,
            t => return Ok(Slot::Ref(t as u32)),
        };
        let Some(&kind) = self.classes.get(&class) else { return Err(Fail) };
        let oi = self.counter;
        self.counter += 1;
        self.depth += 1;
        let body = self.body(kind);
        self.depth -= 1;
        let body = body?;
        if self.log {
            self.jo.push((oi, self.objects.get(&oi).cloned()));
        }
        self.objects.insert(oi, body);
        Ok(Slot::New(oi))
    }

    fn body(&mut self, kind: Kind) -> R<Obj> {
        Ok(match kind {
            Kind::Vertex => {
                self.head()?;
                let p = DVec3::new(self.f64()?, self.f64()?, self.f64()?);
                let ok = |v: f64| v.is_finite() && v.abs() < 1e7 && (v == 0.0 || v.abs() > 1e-300);
                if !(ok(p.x) && ok(p.y) && ok(p.z)) {
                    return Err(Fail);
                }
                Obj::Vertex(p)
            }
            Kind::Edge => {
                self.head()?;
                self.need(10)?;
                let soft = self.d[self.p + 6] != 0;
                let (hidden, layer) = self.element_flags();
                self.skip(10)?;
                let a = self.obj()?;
                let b = self.obj()?;
                let _curve = self.obj()?;
                Obj::Edge { a, b, soft, hidden, layer }
            }
            Kind::Curve => {
                self.head()?;
                self.skip(1)?;
                self.u32()?;
                Obj::Curve
            }
            Kind::ArcCurve => {
                self.head()?;
                self.skip(5 + 14 * 8)?;
                Obj::Curve
            }
            Kind::Face => {
                self.tex = None;
                self.head()?;
                let tex = self.tex.take();
                self.need(10)?;
                let material = u16::from_le_bytes([self.d[self.p], self.d[self.p + 1]]) as u32;
                // the drawing element's tag: a u16 map index at byte 8 (0: the default; see `layers`)
                let (hidden, layer) = self.element_flags();
                self.skip(10)?;
                let normal = DVec3::new(self.f64()?, self.f64()?, self.f64()?);
                let _d = self.f64()?;
                if !(normal.is_finite() && (normal.length() - 1.0).abs() < 1e-3) {
                    return Err(Fail);
                }
                let n = self.u32()?;
                if n == 0 || n > 10_000 {
                    return Err(Fail);
                }
                let mut loops = Vec::new();
                for _ in 0..n {
                    loops.push(self.obj()?);
                }
                let back = self.u16()? as u32; // back material
                Obj::Face { loops, material, back, layer, hidden, normal, tex }
            }
            Kind::Loop => {
                self.head()?;
                self.skip(2)?;
                let mut uses = Vec::new();
                loop {
                    match self.obj()? {
                        Slot::Null => break,
                        s => uses.push(s),
                    }
                    if uses.len() > 100_000 {
                        return Err(Fail);
                    }
                }
                Obj::Loop { uses }
            }
            Kind::EdgeUse => {
                self.head()?;
                let edge = self.obj()?;
                let reversed = self.u8()? != 0;
                // a plain reference: a u16, or 0x7FFF and a u32 once there are 32767+ objects
                let loop_ref = self.plain_ref()?;
                Obj::EdgeUse { edge, reversed, loop_ref }
            }
            Kind::ConstructionPoint => {
                self.head()?;
                self.skip(10 + 48 + 1)?;
                Obj::Curve
            }
            Kind::ConstructionLine => {
                // entity header, 10 bytes, a point and a direction (3 doubles each), the two ends it runs to (2
                // doubles, about +-1e30 when it is endless), 4 bytes; checked on a SketchUp 6 file (#200)
                self.head()?;
                self.skip(10 + 64 + 4)?;
                Obj::Curve
            }
            Kind::SectionPlane => {
                // entity header, 10 bytes, the plane (a, b, c, d); checked on a 2017 file (#187)
                self.head()?;
                self.skip(10)?;
                let mut plane = [0.0; 4];
                for x in &mut plane {
                    *x = self.coord()?;
                }
                Obj::Section { plane }
            }
            Kind::Font => {
                self.head()?;
                self.cstring()?;
                // size and style: 15 bytes
                self.skip(15)?;
                Obj::Font
            }
            Kind::Text => self.text_label()?,
            Kind::DimLinear => {
                let start = self.p;
                let r = self.dim_linear();
                if r.is_err() && std::env::var_os("SKP_DEBUG").is_some() {
                    eprintln!("  dimension at {start:#x} failed at {:#x}", self.p);
                }
                r?
            }
            Kind::Unknown | Kind::AttrContainer | Kind::AttrNamed | Kind::AttrTexCoords => return Err(Fail),
            Kind::Instance => {
                self.head()?;
                // the drawing-element header, as a face's: its material first (a u16 map index, 0 for none), which
                // the faces inside left at the default take (SketchUp's paint on a whole group or component)
                self.need(10)?;
                let material = u16::from_le_bytes([self.d[self.p], self.d[self.p + 1]]) as u32;
                let (hidden, layer) = self.element_flags();
                self.skip(10)?;
                let def = self.obj()?;
                let mut m = [0.0; 13];
                for v in &mut m {
                    *v = self.f64()?;
                    if !v.is_finite() {
                        return Err(Fail);
                    }
                }
                self.cstring()?;
                if !self.old {
                    self.skip(16)?; // its GUID
                }
                Obj::Instance { def, m, material, layer, hidden }
            }
        })
    }

    /// CText (worked out from a SketchUp 2016 file and SketchUp 6's `screentext.skp` from testup-2): entity
    /// header, 10 bytes, the font (an object or a reference), two doubles (where a screen text sits on the screen,
    /// as fractions of the window; zero otherwise), an end like a dimension's (u32 kind, u32 4, a point, a vertex
    /// reference, 10 bytes), six doubles, a short stretch of counts and flags, the text (a string) and a few zero
    /// bytes. Kind 0 is screen text (fixed to the window: no point in the model, the end and the first three
    /// doubles are zero); 1, 2 and 5 are seen on labels with a leader. Labels are read, not placed: no sample file
    /// of ours shows which of the points is the leader's tip and which the text's (see #59).
    fn text_label(&mut self) -> R<Obj> {
        self.head()?;
        self.skip(10)?;
        match self.obj()? {
            Slot::New(i) | Slot::Ref(i) if i == 0 || matches!(self.objects.get(&i), Some(Obj::Font) | None) => {}
            Slot::Null => {}
            _ => return Err(Fail),
        }
        let (sx, sy) = (self.f64()?, self.f64()?);
        let kind = self.u32()?;
        if kind > 16 || self.u32()? != 4 {
            return Err(Fail);
        }
        // what the label points at: a point, or (the point left at zero) a vertex; then where the words sit from it
        // (inches) and three more doubles (a direction; checked on SketchUp 6's shed, #200)
        let point = DVec3::new(self.f64()?, self.f64()?, self.f64()?);
        let vertex = self.plain_ref()?;
        let path = self.end_path()?;
        let mut six = [0.0; 6];
        for v in &mut six {
            *v = self.coord()?;
        }
        let anchor = if point == DVec3::ZERO && vertex != 0 { DimEnd::Vertex(vertex) } else { DimEnd::Free(point) };
        let leader = DVec3::new(six[0], six[1], six[2]);
        // the counts and flags before the text vary; the text starts at the first string marker
        let end = (self.p + 40).min(self.d.len());
        let at = (self.p..end).find(|&i| self.d.get(i..i + 3) == Some(b"\xff\xfe\xff")).ok_or(Fail)?;
        self.p = at;
        let mut text = self.cstring()?;
        if text.chars().count() > 2000 {
            text = text.chars().take(2000).collect();
        }
        // a screen text is placed by its spot on the screen
        let screen = kind == 0 && sx.is_finite() && sy.is_finite();
        // the closing zero bytes
        for _ in 0..5 {
            if self.d.get(self.p) != Some(&0) {
                break;
            }
            self.p += 1;
        }
        Ok(Obj::Text { screen, text, anchor, path, leader })
    }

    /// What follows an annotation end's first slot (the vertex or edge it sits on): a second slot, then two
    /// instance paths, each a u32 count and the component instances it goes through (objects or references). All
    /// empty in SketchUp 7 files (10 bytes: a null and two zero counts); a 2017 file fills them in when the end sits
    /// on something inside a component, and writes a path's instances out in full the first time one comes up
    /// (#187).
    /// Returns the placements of the first path that has any (outermost first), by object index: the end's point
    /// is in the innermost one's definition.
    fn end_path(&mut self) -> R<Vec<u32>> {
        match self.obj()? {
            Slot::New(i) if !matches!(self.objects.get(&i), Some(Obj::Vertex(_) | Obj::Edge { .. })) => return Err(Fail),
            _ => {}
        }
        let mut path = Vec::new();
        for _ in 0..2 {
            let n = self.u32()?;
            if n > 64 {
                return Err(Fail);
            }
            let mut this = Vec::new();
            for _ in 0..n {
                match self.obj()? {
                    Slot::Null => return Err(Fail),
                    Slot::New(i) if !matches!(self.objects.get(&i), Some(Obj::Instance { .. })) => return Err(Fail),
                    Slot::New(i) | Slot::Ref(i) => this.push(i),
                }
            }
            if path.is_empty() {
                path = this;
            }
        }
        Ok(path)
    }

    /// A plain reference: a u16, or 0x7FFF and a u32 once there are 32767+ objects.
    fn plain_ref(&mut self) -> R<u32> {
        Ok(match self.u16()? {
            0x7FFF => self.u32()? & 0x7FFF_FFFF,
            r => r as u32,
        })
    }

    /// A finite coordinate of a sane size (inches).
    fn coord(&mut self) -> R<f64> {
        let v = self.f64()?;
        if v.is_finite() && v.abs() < 1e7 { Ok(v) } else { Err(Fail) }
    }

    /// CDimensionLinear (worked out from SketchUp 7 files):
    ///   entity header, 10 bytes, the typed text (a string; empty = show the measured length), the font (an object
    ///   or a reference), a zero byte, u32 3,
    ///   two ends [u32 kind (2; 4 also seen), u32 4, a point (3 doubles, zero when attached), a vertex reference (u16, or 0x7FFF and a u32 in big files), the instance path to it (see `end_path`; 10 bytes when empty)],
    ///   six doubles (the offset direction, then the plane's), u32 2, the offset distance (a double),
    ///   a double (zero in SketchUp 7 files, 0 or ±1 in 2017 ones), u32 3 (or 1).
    fn dim_linear(&mut self) -> R<Obj> {
        self.head()?;
        self.need(10)?;
        let layer = u16::from_le_bytes([self.d[self.p + 8], self.d[self.p + 9]]) as u32;
        self.skip(10)?;
        let mut text = self.cstring()?;
        if text.len() > 2000 {
            text = text.chars().take(2000).collect();
        }
        match self.obj()? {
            Slot::New(i) | Slot::Ref(i) if i == 0 || matches!(self.objects.get(&i), Some(Obj::Font) | None) => {}
            Slot::Null => {}
            _ => return Err(Fail),
        }
        self.skip(1)?;
        // 3, or 1 on some dimensions of a 2017 file (#187)
        if !matches!(self.u32()?, 1 | 3) {
            return Err(Fail);
        }
        let mut ends = [DimEnd::Free(DVec3::ZERO); 2];
        let mut paths: [Vec<u32>; 2] = [Vec::new(), Vec::new()];
        for (e, path) in ends.iter_mut().zip(paths.iter_mut()) {
            // the end's kind: 2 in SketchUp 7 files, 4 on some ends in a 2017 one (#187), as a label's
            if self.u32()? > 16 {
                return Err(Fail);
            }
            self.u32()?;
            let p = DVec3::new(self.coord()?, self.coord()?, self.coord()?);
            // what it sits on, a vertex (or an edge, kind 4): a reference, nothing, or (the first time the file
            // comes to it, #187) the vertex or edge itself. An end on an edge isn't placed (`DimEnd::Vertex` of an
            // edge doesn't resolve): the dimension counts as skipped.
            let v = match self.obj()? {
                Slot::Null => 0,
                Slot::Ref(i) => i,
                Slot::New(i) if matches!(self.objects.get(&i), Some(Obj::Vertex(_) | Obj::Edge { .. })) => i,
                Slot::New(_) => return Err(Fail),
            };
            *path = self.end_path()?;
            *e = if v == 0 { DimEnd::Free(p) } else { DimEnd::Vertex(v) };
        }
        let mut f = [0.0; 6];
        for v in &mut f {
            *v = self.coord()?;
        }
        self.u32()?; // 1 or 2
        let dist = self.coord()?;
        // a double (0, 1 or -1 in a 2017 file), then the closing 1 or 3 (#187); read before as zero padding and a 3
        let closing = |at: usize| self.d.get(at..at + 4).is_some_and(|b| matches!(u32::from_le_bytes([b[0], b[1], b[2], b[3]]), 1 | 3));
        if closing(self.p + 8) && self.coord().is_ok() {
            self.u32()?;
            return Ok(Obj::Dim { ends, paths, text, dir: DVec3::new(f[0], f[1], f[2]), dist, layer });
        }
        for _ in 0..16 {
            if self.d.get(self.p) == Some(&3) {
                break;
            }
            if self.u8()? != 0 {
                return Err(Fail);
            }
        }
        if self.u32()? != 3 {
            return Err(Fail);
        }
        Ok(Obj::Dim { ends, paths, text, dir: DVec3::new(f[0], f[1], f[2]), dist, layer })
    }

    fn kind(&self, s: Slot) -> Option<&Obj> {
        s.index().and_then(|i| self.objects.get(&i))
    }

    /// Whether anything read refers back to an object by index (a vertex, edge, loop...); placements' references to
    /// their definitions don't count, they point outside the list. A list without any reads the same from every
    /// starting index.
    fn refers_back(&self) -> bool {
        self.objects.values().any(|o| match o {
            Obj::Edge { a, b, .. } => matches!(a, Slot::Ref(_)) || matches!(b, Slot::Ref(_)),
            Obj::EdgeUse { .. } => true,
            Obj::Face { loops, .. } => loops.iter().any(|l| matches!(l, Slot::Ref(_))),
            Obj::Loop { uses } => uses.iter().any(|u| matches!(u, Slot::Ref(_))),
            _ => false,
        })
    }

    /// None if any reference points at the wrong kind of object; otherwise
    /// (resolved references, faces + instances).
    fn validate(&self) -> Option<(usize, usize)> {
        let mut good = 0;
        let mut items = 0;
        let mut check = |s: Slot, want: fn(&Obj) -> bool| -> bool {
            match s {
                Slot::Ref(i) => match self.objects.get(&i) {
                    Some(o) if want(o) => {
                        good += 1;
                        true
                    }
                    _ => false,
                },
                _ => true,
            }
        };
        for o in self.objects.values() {
            match o {
                Obj::Edge { a, b, .. } => {
                    if !check(*a, |o| matches!(o, Obj::Vertex(_))) || !check(*b, |o| matches!(o, Obj::Vertex(_))) {
                        return None;
                    }
                    // a loose line counts as something drawn when both its ends are vertices this list read
                    // (a group of only lines, #187): otherwise its list is passed over and the scan walks
                    // through its bytes, where a double's tail can look like another list's header
                    let vertex = |s: &Slot| s.index().is_some_and(|i| matches!(self.objects.get(&i), Some(Obj::Vertex(_))));
                    if vertex(a) && vertex(b) {
                        items += 1;
                    }
                }
                Obj::EdgeUse { edge, loop_ref, .. } => {
                    if !check(*edge, |o| matches!(o, Obj::Edge { .. })) || !check(Slot::Ref(*loop_ref), |o| matches!(o, Obj::Loop { .. })) {
                        return None;
                    }
                }
                Obj::Face { loops, .. } => {
                    items += 1;
                    for l in loops {
                        if !check(*l, |o| matches!(o, Obj::Loop { .. })) {
                            return None;
                        }
                    }
                }
                Obj::Instance { .. } | Obj::Dim { .. } | Obj::Text { .. } => items += 1,
                _ => {}
            }
        }
        Some((good, items))
    }
}

/// A component definition's (or the model's) entities, resolved to points.
#[derive(Default, Debug, Clone)]
pub struct Entities {
    pub faces: Vec<SkpFace>,
    pub lines: Vec<SkpLine>,
    pub instances: Vec<(u32, DMat4)>,
    /// each placement's own material (the same order as `instances`; 0 or missing: none)
    pub instance_materials: Vec<u32>,
    /// each placement's tag, by map index (the same order; 0 or missing: the default)
    pub instance_layers: Vec<u32>,
    /// each placement hidden in SketchUp (the same order; missing: shown)
    pub instance_hidden: Vec<bool>,
    /// each placement's own id in the file (the same order; 0 or missing: unknown), which scenes name to hide it
    pub instance_ids: Vec<u32>,
    /// dimensions (inches)
    pub dims: Vec<SkpDim>,
    /// dimension records the file had that couldn't be placed (an end on a vertex that isn't in this list)
    pub dims_skipped: usize,
    /// text labels the file had (read, not placed; at most `MAX_DIMS`)
    pub texts: Vec<SkpText>,
    /// section planes in this context, each as (a, b, c, d) in inches (a·x + b·y + c·z + d = 0)
    pub sections: Vec<[f64; 4]>,
    /// for each of `sections`, its id in the file (the scenes name the planes they cut with by it; 0: none) and its name.
    /// Both empty in classic files, where the reader doesn't find them.
    pub section_ids: Vec<u32>,
    pub section_names: Vec<String>,
}

/// A text label as the file has it. Not placed in the model (see `Reader::text_label`).
#[derive(Debug, Clone)]
pub struct SkpText {
    /// screen text: fixed to the window, with no point in the model
    pub screen: bool,
    pub text: String,
    /// what a label points at (inches), when the file says
    pub at: Option<DVec3>,
    /// where its words sit from that point (inches)
    pub leader: DVec3,
}

/// A linear dimension as the file has it: the two points it measures, and where its line is drawn.
#[derive(Debug, Clone)]
pub struct SkpDim {
    pub a: DVec3,
    pub b: DVec3,
    /// the drawn line's offset from the points
    pub offset: DVec3,
    /// text typed over the measured length (empty: none)
    pub text: String,
    /// its tag, by map index (0: the default)
    pub layer: u32,
}

/// Where a face's picture sits (the face's CAttributeTexCoords). The first 9 doubles map a point of the picture, in
/// inches, to the face's plane, (a, b) in inches along SketchUp's axes for that plane (`texture_axes`):
/// [a, b, w] = u * m[0..3] + v * m[3..6] + m[6..9], a and b divided by w (`texture_map` goes back the other way). (The rest of the record: the back's mapping,
/// and Position Texture's pins, the corners of one tile, which the mapping already holds.) Worked out from SketchUp 6
/// and 8 furniture (#201): with these axes a plank's grain runs along the board on 89 of 98 of them.
#[derive(Debug, Clone)]
pub struct TexRec {
    pub m: [f64; 24],
    /// the front's pins (Position Texture's): each [x, y, z, ?] in inches, in the face's definition
    pub pins: Vec<[f64; 4]>,
}

/// A line as the file has it: its ends (inches), whether it is soft, whether SketchUp hides it, and its tag (by map
/// index; 0: the default).
#[derive(Debug, Clone)]
pub struct SkpLine {
    pub a: DVec3,
    pub b: DVec3,
    pub soft: bool,
    pub hidden: bool,
    pub layer: u32,
}

#[derive(Debug, Clone, Default)]
pub struct SkpFace {
    pub outer: Vec<DVec3>,
    pub holes: Vec<Vec<DVec3>>,
    pub material: u32,
    /// the material of the face's back (0: none). SketchCraft's faces have one material, so a face painted only on its
    /// back wears that (#345: the shed's glass, gravel and ivy)
    pub back: u32,
    /// the face's front, as the file gives it
    pub normal: DVec3,
    /// where the picture sits on the front (the file's 2D mapping; None: SketchUp's default place). See `texture_map`.
    pub map: Option<[f64; 9]>,
    /// the file's whole texture record (mapping and pins), when it has one
    pub tex: Option<Box<TexRec>>,
    /// its tag, by map index (0: the default)
    pub layer: u32,
    /// hidden in SketchUp: it comes across hidden, not left out (Unhide All shows it)
    pub hidden: bool,
}

#[derive(Debug, Default)]
pub struct SkpFile {
    pub version: String,
    pub definitions: BTreeMap<u32, (String, Entities)>,
    pub roots: Vec<Entities>,
    pub materials: HashMap<u32, (String, [f32; 3])>,
    /// images of textured materials (modern files)
    pub textures: HashMap<u32, crate::skp_vff::Texture>,
    /// the materials that hold a picture (whether or not it could be read)
    pub textured: HashSet<u32>,
    /// the opacity of materials SketchUp makes see-through (glass), by map index; the rest are opaque
    pub alphas: HashMap<u32, f32>,
    /// the names of the file's tags (layers), where the reader finds them
    pub tags: Vec<String>,
    /// the tags drawing elements name, by map index: (name, hidden in SketchUp). Empty when the reader couldn't number
    /// them; the default tag (Layer0) isn't in it.
    pub layers: HashMap<u32, (String, bool)>,
    /// where SketchUp's view stood when the file was saved (`camera`)
    pub camera: Option<SkpCamera>,
    /// the file's scenes (pages), in tab order
    pub scenes: Vec<SkpScene>,
}

/// One SketchUp scene: its name and camera, and the tags (by `layers` key) it hides, when it remembers tag visibility.
#[derive(Debug, Clone, Default)]
pub struct SkpScene {
    pub name: String,
    pub camera: Option<SkpCamera>,
    pub hidden_tags: Option<Vec<u32>>,
    /// the placements (groups and components, by their id in the file) it hides, when it remembers hidden geometry
    pub hidden_placements: Option<Vec<u32>>,
    /// the section planes (by their id in the file) it cuts with, when it remembers them
    pub cuts: Option<Vec<u32>>,
}

/// SketchUp's camera as the file keeps it (inches): the view it opens on.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct SkpCamera {
    pub eye: DVec3,
    pub target: DVec3,
    pub up: DVec3,
    /// the field of view, degrees (SketchUp's, up and down the view)
    pub fov: f64,
    pub perspective: bool,
}

/// The most scenes a file brings in.
const MAX_SCENES: usize = 200;

/// The file's scenes as saved views (name, camera and, where the scene remembers them, the tags it shows and the
/// groups and components it hides, and the section plane it cuts with). A scene
/// with no camera is left out; a name already taken gets a number. `cuts`: the model's own section planes by their id in
/// the file, each as [origin, normal]. Returns how many came in, how many of those
/// remembered tag visibility in the file but came without it (past the size budget), how many hide something out of
/// reach, and how many cut with a plane inside a group or component.
fn add_scenes(m: &mut Model, file: &SkpFile, placements: &HashMap<u32, Id>, cuts: &HashMap<u32, [f64; 6]>, at: DVec3) -> (usize, usize, usize, usize) {
    let mut n = 0;
    let mut untagged = 0;
    let mut partly_hidden = 0;
    let mut cutting_parts = 0;
    // what one scene's copy of the tag table weighs, worked out before any copy is made; scenes share a budget, so many
    // scenes of many tags (or very long tag names) can't grow without bound: a scene past it keeps its camera and its tags
    // are left as they are
    let per_scene: usize = file.layers.values().map(|(tag, _)| tag.len() + 48).sum();
    let mut spent = 0usize;
    let started = crate::clock::Instant::now();
    for sc in file.scenes.iter().take(MAX_SCENES) {
        // the command's own limit (an agent's), then this step's: scenes come in a few seconds or not at all
        crate::deadline::poll();
        if !person_file() && started.elapsed() > SCENES_MOST {
            break;
        }
        let Some(c) = sc.camera else { continue };
        let mut name = shown_name(&sc.name, 200);
        if name.is_empty() {
            name = format!("Scene {}", n + 1);
        }
        let base = name.clone();
        let mut k = 2;
        while m.views.iter().any(|v| v.name == name) {
            name = format!("{base} ({k})");
            k += 1;
        }
        let tags = match &sc.hidden_tags {
            Some(hidden) if spent + per_scene <= MAX_SCENE_TAG_BYTES => {
                spent += per_scene;
                // only the ids that are tags count, looked up in a set (a list of ids that match nothing costs a look each)
                let hidden: HashSet<u32> = hidden.iter().copied().filter(|id| file.layers.contains_key(id)).collect();
                Some(file.layers.iter().map(|(id, (tag, _))| (tag.clone(), !hidden.contains(id))).collect::<BTreeMap<String, bool>>())
            }
            Some(_) => {
                untagged += 1;
                None
            }
            None => None,
        };
        // the placements it hides, as the groups and components they became (the scenes' lists share the budget too:
        // one past it leaves what is hidden as it is)
        let hidden = match &sc.hidden_placements {
            Some(ids) => {
                let found: Vec<Id> = ids.iter().filter_map(|id| placements.get(id).copied()).collect();
                partly_hidden += (found.len() < ids.len()) as usize;
                let weight = found.len() * std::mem::size_of::<Id>();
                (spent + weight <= MAX_SCENE_TAG_BYTES).then(|| {
                    spent += weight;
                    found
                })
            }
            None => None,
        };
        // the plane it cuts the model with (#830). One inside a group or component cuts only that in SketchUp, and would cut
        // everything here, so such a scene comes in uncut and is counted
        let named = sc.cuts.as_deref().unwrap_or_default();
        let section = named.iter().find_map(|id| cuts.get(id).copied());
        cutting_parts += named.iter().any(|id| !cuts.contains_key(id)) as usize;
        m.views.push(crate::model::View { name, eye: (at + c.eye * INCH).to_array(), target: (at + c.target * INCH).to_array(), fov: c.fov, photo: None, style: Some(serde_json::json!({"parallel": !c.perspective})), tags, hidden, section, only: None, axes: None, sun: None, active_tag: None });
        n += 1;
    }
    (n, untagged, partly_hidden, cutting_parts)
}

/// All the scenes' copies of the tag table together may weigh this much (bytes of names and bookkeeping).
const MAX_SCENE_TAG_BYTES: usize = 8 << 20;
/// How long adding the scenes may take.
const SCENES_MOST: std::time::Duration = std::time::Duration::from_secs(5);

/// The file's camera: the first CCamera after its class header (the model's own view; scenes keep theirs later).
/// Its body is the eye, the target and the up direction (9 doubles, inches), two doubles, a perspective flag (a byte)
/// and the field of view (a double), read from SketchUp 6, 7 and 8 and 2017 files (#343).
fn camera(d: &[u8]) -> Option<SkpCamera> {
    let at = class_headers(d).into_iter().find(|(_, n)| n == "CCamera")?.0;
    let body = at + 6 + "CCamera".len();
    let f = |k: usize| -> Option<f64> { Some(f64::from_le_bytes(d.get(body + k..body + k + 8)?.try_into().ok()?)) };
    let v = |k: usize| -> Option<DVec3> { Some(DVec3::new(f(k)?, f(k + 8)?, f(k + 16)?)) };
    let (eye, target, up) = (v(0)?, v(24)?, v(48)?);
    let fov = f(89)?;
    let perspective = *d.get(body + 88)? == 1;
    let sane = |p: DVec3| p.is_finite() && p.abs().max_element() < 1e7;
    let ok = sane(eye) && sane(target) && eye.distance(target) > 1e-6 && up.is_finite() && (up.length() - 1.0).abs() < 1e-3 && (1.0..=170.0).contains(&fov);
    ok.then_some(SkpCamera { eye, target, up, fov, perspective })
}

/// A placement's transform as the file stores it: the basis as three rows (checked on a 2016 file: read as columns, a
/// rotated part's corners touch its neighbours' 57 times in 4,538, as rows 1,066 times; glam takes columns, the same
/// fix #71 made in the modern reader), then the translation and a scale.
fn placement_matrix(m: &[f64; 13]) -> DMat4 {
    DMat4::from_cols(
        DVec4::new(m[0], m[3], m[6], 0.0),
        DVec4::new(m[1], m[4], m[7], 0.0),
        DVec4::new(m[2], m[5], m[8], 0.0),
        DVec4::new(m[9], m[10], m[11], if m[12].abs() > 1e-12 { m[12] } else { 1.0 }),
    )
}

/// Where a point given in the innermost definition of `path` (placements by object index, outermost first) sits in
/// the list the path starts from; None when a step isn't a placement this reader knows.
fn through(r: &Reader, path: &[u32], p: DVec3) -> Option<DVec3> {
    let mut t = DMat4::IDENTITY;
    for i in path {
        match r.objects.get(i) {
            Some(Obj::Instance { m, .. }) => t *= placement_matrix(m),
            _ => return None,
        }
    }
    Some(t.transform_point3(p))
}

/// A SketchUp section plane — (a, b, c, d) in inches, the cut where a·x + b·y + c·z + d = 0 — as a world point on the
/// plane and its (un-normalised) normal, placed like the rest of the model (`at`, inches → metres).
fn section_from_plane(plane: [f64; 4], at: DVec3) -> (DVec3, DVec3) {
    let n = DVec3::new(plane[0], plane[1], plane[2]);
    let len2 = n.length_squared();
    let origin = if len2 > 1e-12 { n * (-plane[3] / len2) } else { DVec3::ZERO };
    (at + origin * INCH, n)
}

/// A name from the file as it may be shown: at most `most` characters, without control characters or the invisible ones
/// that reorder or hide text (the joiners stay: Persian, Hindi and emoji are written with them). Empty when nothing is left
/// to see. Only the start is read: a name of millions of unseen characters, shared by hundreds of planes, took seconds.
fn shown_name(name: &str, most: usize) -> String {
    let unseen = |c: &char| c.is_control() || matches!(c, '\u{ad}' | '\u{34f}' | '\u{61c}' | '\u{115f}' | '\u{1160}' | '\u{180e}' | '\u{3164}' | '\u{e0000}'..='\u{e007f}' | '\u{200b}' | '\u{200e}' | '\u{200f}' | '\u{2028}'..='\u{202e}' | '\u{2060}'..='\u{206f}' | '\u{feff}');
    let name: String = name.chars().take(most * 4).filter(|c| !unseen(c)).take(most).collect();
    let name = name.trim();
    if name.chars().all(|c| c.is_whitespace() || matches!(c, '\u{200c}' | '\u{200d}')) { String::new() } else { name.to_string() }
}

/// The longest component, tag or material name an import keeps, in characters.
const MAX_NAME: usize = 200;

/// Cut the names that are copied onto every placement, group and face, or listed in the report, to `MAX_NAME`, before any copy is made: a component
/// with a name of 65,000 characters placed 40,000 times would be gigabytes, from a file of a few MB.
fn cap_names(file: &mut SkpFile) {
    let names = file.definitions.values_mut().map(|(n, _)| n).chain(file.layers.values_mut().map(|(n, _)| n)).chain(file.materials.values_mut().map(|(n, _)| n)).chain(&mut file.tags).chain([&mut file.version]);
    for n in names {
        if let Some((end, _)) = n.char_indices().nth(MAX_NAME) {
            n.truncate(end);
            n.shrink_to_fit();
        }
    }
}

/// Whether a plane's point is somewhere a model can hold (past `MAX_COORD` the engine would refuse the whole import).
fn in_reach(p: DVec3) -> bool {
    p.is_finite() && p.abs().max_element() < crate::model::MAX_COORD
}

/// What an imported section plane is called: its name in the file, or "Section n". `within`: the part it was in.
fn section_name(m: &Model, named: Option<&String>, within: Option<&str>) -> String {
    let name = named.map(|n| shown_name(n, 60)).unwrap_or_default();
    let name = if name.is_empty() { format!("Section {}", m.sections.len() + 1) } else { name };
    match within {
        Some(w) => format!("{name} ({w})"),
        None => name,
    }
}

/// The same plane once its component is placed by `t` (metres). The normal goes by the inverse transpose, so a stretched,
/// skewed or mirrored placement keeps the plane and the side it cuts. None when the placement flattens it.
fn placed_section(plane: [f64; 4], t: DMat4) -> Option<(DVec3, DVec3)> {
    let (origin, normal) = section_from_plane(plane, DVec3::ZERO);
    let n = (glam::DMat3::from_mat4(t).inverse().transpose() * normal).normalize_or_zero();
    let origin = t.transform_point3(origin);
    (n.length() > 0.5 && n.is_finite() && in_reach(origin)).then_some((origin, n))
}

/// The most section planes an import brings in from inside groups and components (one in a component placed a thousand
/// times is a thousand planes), the most placements it looks through for them, and the most planes it looks at there (each
/// is compared with those already in, so a small file placing a component full of planes thousands of times could take minutes).
const MAX_NESTED_SECTIONS: usize = 200;
const MAX_SECTION_VISITS: usize = 200_000;
const MAX_SECTION_LOOKS: usize = 200_000;
/// The most of the model's own section planes an import brings in: a file of a few MB can hold a million.
const MAX_OWN_SECTIONS: usize = 200;

/// The section planes inside the file's groups and components, one for each place SketchUp shows them (#831). Planes that
/// coincide, with each other or with one of the model's own, are one: SketchCraft's cut the whole model, so a second would
/// do nothing (the house of #803 has each of its ten twice, in the model and in a group).
struct NestedSections<'f> {
    file: &'f SkpFile,
    /// the definitions with a section plane somewhere inside, each with the placements in it that hold one: nothing else
    /// needs a look
    holding: HashMap<u32, Vec<&'f (u32, DMat4)>>,
    /// the model's own planes (at most `MAX_OWN_SECTIONS`): a point and the normal
    own: Vec<(DVec3, DVec3)>,
    /// (what it was in, a point on it, its normal, its name in the file)
    found: Vec<(String, DVec3, DVec3, Option<&'f String>)>,
    left_out: usize,
    visits: usize,
    looks: usize,
    /// the definitions being walked, outermost first: a loop in a damaged file ends there
    path: Vec<u32>,
}

impl<'f> NestedSections<'f> {
    fn new(file: &'f SkpFile) -> Self {
        let mut placed_in: HashMap<u32, Vec<u32>> = HashMap::new();
        for (key, (_, e)) in &file.definitions {
            for child in e.instances.iter().map(|(c, _)| *c).collect::<HashSet<u32>>() {
                placed_in.entry(child).or_default().push(*key);
            }
        }
        let mut next: Vec<u32> = file.definitions.iter().filter(|(_, (_, e))| !e.sections.is_empty()).map(|(k, _)| *k).collect();
        let mut holding: HashSet<u32> = next.iter().copied().collect();
        while let Some(k) = next.pop() {
            for &p in placed_in.get(&k).into_iter().flatten() {
                if holding.insert(p) {
                    next.push(p);
                }
            }
        }
        let kids = |k: &u32| file.definitions.get(k).map_or(Vec::new(), |(_, e)| e.instances.iter().filter(|(c, _)| holding.contains(c)).collect());
        let holding = holding.iter().map(|k| (*k, kids(k))).collect();
        NestedSections { file, holding, own: Vec::new(), found: Vec::new(), left_out: 0, visits: 0, looks: 0, path: Vec::new() }
    }

    /// The planes in one placement of `key` at `t` (metres), and in the placements inside it.
    fn walk(&mut self, key: u32, t: DMat4) {
        if !self.holding.contains_key(&key) || self.visits >= MAX_SECTION_VISITS || self.path.len() >= MAX_NESTING || self.path.contains(&key) {
            return;
        }
        crate::deadline::poll();
        self.visits += 1;
        let file = self.file;
        let Some((label, ents)) = file.definitions.get(&key) else { return };
        for (i, plane) in ents.sections.iter().enumerate() {
            // full, or enough looked at: the rest are only counted (among them any that coincide with one already in)
            if self.found.len() >= MAX_NESTED_SECTIONS || self.looks >= MAX_SECTION_LOOKS {
                self.left_out += ents.sections.len() - i;
                break;
            }
            self.looks += 1;
            let Some((origin, normal)) = placed_section(*plane, t) else { continue };
            if self.own.iter().map(|(o, n)| (o, n)).chain(self.found.iter().map(|(_, o, n, _)| (o, n))).any(|(o, n)| n.dot(normal) > 1.0 - 1e-9 && (origin - *o).dot(normal).abs() < 1e-6) {
                continue;
            }
            let within = if label.starts_with("Group#") { String::new() } else { shown_name(label, 60) };
            let within = if within.is_empty() { "Group".to_string() } else { within };
            self.found.push((within, origin, normal, ents.section_names.get(i)));
        }
        self.path.push(key);
        let s = DMat4::from_scale(DVec3::splat(INCH));
        let kids = self.holding.remove(&key).unwrap_or_default();
        for (child, ct) in &kids {
            if self.visits >= MAX_SECTION_VISITS {
                break;
            }
            self.walk(*child, t * s * *ct * s.inverse());
        }
        self.holding.insert(key, kids);
        self.path.pop();
    }
}

fn resolve(r: &Reader, items: &[Slot]) -> Entities {
    let mut out = Entities::default();
    let point = |s: Slot| -> Option<DVec3> {
        match r.kind(s)? {
            Obj::Vertex(p) => Some(*p),
            _ => None,
        }
    };
    let mut face_edges: HashSet<u32> = HashSet::new();
    let mut seen: HashSet<u32> = HashSet::new();
    for it in items {
        let Some(idx) = it.index() else { continue };
        if !seen.insert(idx) {
            continue;
        }
        match r.objects.get(&idx) {
            Some(Obj::Face { loops, material, back, layer, hidden, normal, tex }) => {
                let mut rings = Vec::new();
                for l in loops {
                    let Some(Obj::Loop { uses }) = r.kind(*l) else { continue };
                    let mut ring = Vec::new();
                    for u in uses {
                        let Some(Obj::EdgeUse { edge, reversed, .. }) = r.kind(*u) else { continue };
                        let Some(Obj::Edge { a, b, .. }) = r.kind(*edge) else { continue };
                        if let Some(e) = edge.index() {
                            face_edges.insert(e);
                        }
                        let (Some(pa), Some(pb)) = (point(*a), point(*b)) else { continue };
                        ring.push(if *reversed { pb } else { pa });
                    }
                    if ring.len() >= 3 {
                        rings.push(ring);
                    }
                }
                if !rings.is_empty() {
                    let mut outer = rings.remove(0);
                    if geom::newell(&outer).dot(*normal) < 0.0 {
                        outer.reverse();
                    }
                    let map = tex.as_ref().map(|t| {
                        let mut m = [0.0; 9];
                        m.copy_from_slice(&t.m[..9]);
                        m
                    });
                    out.faces.push(SkpFace { outer, holes: rings, material: *material, back: *back, layer: *layer, hidden: *hidden, normal: *normal, map, tex: tex.clone() });
                }
            }
            Some(Obj::Text { screen, text, anchor, path, leader }) => {
                if out.texts.len() < MAX_DIMS {
                    // a label with a leader: the point it points at (a vertex of this list's geometry, or a free point)
                    let at = match anchor {
                        DimEnd::Free(p) => (*p != DVec3::ZERO).then_some(*p),
                        DimEnd::Vertex(v) => match r.objects.get(v) {
                            Some(Obj::Vertex(p)) => Some(*p),
                            _ => None,
                        },
                    };
                    // a point inside a component: through the placements down to it
                    let at = at.and_then(|p| through(r, path, p)).filter(|_| !*screen && leader.is_finite());
                    out.texts.push(SkpText { screen: *screen, text: text.clone(), at, leader: *leader });
                }
            }
            Some(Obj::Dim { ends, paths, text, dir, dist, layer }) => {
                // an end on something inside a component is in that component's own space: through the placements
                // down to it, or the dimension lands beside the model (a 2017 site plan's, #187)
                let at = |e: &DimEnd, path: &[u32]| {
                    let p = match e {
                        DimEnd::Free(p) => Some(*p),
                        DimEnd::Vertex(v) => match r.objects.get(v) {
                            Some(Obj::Vertex(p)) => Some(*p),
                            _ => None,
                        },
                    }?;
                    through(r, path, p)
                };
                match (at(&ends[0], &paths[0]), at(&ends[1], &paths[1])) {
                    (Some(a), Some(b)) if out.dims.len() < MAX_DIMS => {
                        let d = if dir.length() > 1e-9 { dir.normalize() } else { DVec3::ZERO };
                        out.dims.push(SkpDim { a, b, offset: d * *dist, text: text.clone(), layer: *layer });
                    }
                    _ => out.dims_skipped += 1,
                }
            }
            Some(Obj::Instance { def, m, material, layer, hidden }) => {
                if let Some(d) = def.index() {
                    let t = placement_matrix(m);
                    out.instances.push((d, t));
                    out.instance_materials.push(*material);
                    out.instance_layers.push(*layer);
                    out.instance_hidden.push(*hidden);
                }
            }
            Some(Obj::Section { plane }) => out.sections.push(*plane),
            _ => {}
        }
    }
    // loose lines: edges listed directly that no face uses (and a face's own that SketchUp hides)
    for it in items {
        if let Some(idx) = it.index() {
            if let Some(Obj::Edge { a, b, soft, hidden, layer }) = r.objects.get(&idx) {
                if face_edges.contains(&idx) && !*hidden {
                    continue;
                }
                if let (Some(pa), Some(pb)) = (point(*a), point(*b)) {
                    out.lines.push(SkpLine { a: pa, b: pb, soft: *soft, hidden: *hidden, layer: *layer });
                }
            }
        }
    }
    out
}

/// Learn class indices that were declared outside any entity list, from how
/// the stream uses them (the first edge's second vertex; the first edge use's
/// loop reference).
fn learn(d: &[u8], newf: bool) -> HashMap<u32, Kind> {
    // bytes the 2017+ id field adds after an entity's attribute slot
    let idlen = |at: usize| -> usize {
        if !newf {
            return 0;
        }
        match d.get(at) {
            Some(0) | None => 1,
            Some(t) => 1 + t.count_ones() as usize,
        }
    };
    let mut known = HashMap::new();
    let headers = class_headers(d);
    if let Some(&(off, _)) = headers.iter().find(|(_, n)| n == "CVertex") {
        let after = off + 6 + 7 + 2 + idlen(off + 6 + 7 + 2) + 24;
        if after + 2 <= d.len() {
            let tag = u16::from_le_bytes([d[after], d[after + 1]]);
            if tag & 0x8000 != 0 && tag != 0xFFFF {
                let v = (tag & 0x7FFF) as u32;
                known.insert(v, Kind::Vertex);
                if v >= 2 {
                    known.insert(v - 2, Kind::Edge);
                }
            }
        }
    }
    if let Some(&(off, _)) = headers.iter().find(|(_, n)| n == "CEdgeUse") {
        let body = off + 6 + 8 + idlen(off + 6 + 8 + 2);
        if body + 7 <= d.len() {
            let e = u16::from_le_bytes([d[body + 2], d[body + 3]]);
            if e & 0x8000 == 0 && e != 0 {
                let l = u16::from_le_bytes([d[body + 5], d[body + 6]]) as u32;
                if l >= 3 {
                    let f = l - 3;
                    known.insert(f, Kind::Face);
                    known.insert(f + 2, Kind::Loop);
                    known.insert(f + 4, Kind::EdgeUse);
                }
            }
        }
    }
    known
}

/// Where a 2017+ definition header's id sits when something other than the
/// plain 2 bytes separates it from the entity count at `i`: the count is
/// preceded by zero padding, an empty text (ff fe ff 00) and a flag byte,
/// and before that comes the u32 id.
fn def_header_id(d: &[u8], i: usize) -> Option<u32> {
    let mut s = i;
    while s > 0 && i - s < 64 && d[s - 1] == 0 {
        s -= 1;
    }
    // the zeros include the text's length byte; the text starts 3 bytes before
    if s < 9 || &d[s - 3..s] != b"\xff\xfe\xff" {
        return None;
    }
    let at = s - 3 - 1 - 4;
    let x = u32::from_le_bytes(d[at..at + 4].try_into().ok()?);
    (x > 0 && x < 0x7FFF_FFFF).then_some(x)
}

fn class_headers(d: &[u8]) -> Vec<(usize, String)> {
    let mut out = Vec::new();
    let mut i = 0;
    while i + 8 < d.len() {
        if d[i] == 0xFF && d[i + 1] == 0xFF {
            let n = u16::from_le_bytes([d[i + 4], d[i + 5]]) as usize;
            if (3..=40).contains(&n) && i + 6 + n <= d.len() && d[i + 6] == b'C' && d[i + 6..i + 6 + n].iter().all(|c| c.is_ascii_alphanumeric() || *c == b'#') {
                out.push((i, String::from_utf8_lossy(&d[i + 6..i + 6 + n]).to_string()));
                i += 6 + n;
                continue;
            }
        }
        i += 1;
    }
    out
}

/// The picture of a textured material in a classic file: where its bytes are, and the size (inches) SketchUp keeps
/// for it (the width and height one tile covers).
#[derive(Clone, Copy, Debug)]
struct RawTexture {
    at: usize,
    len: usize,
    width: f64,
    height: f64,
}

fn picture_magic(d: &[u8], at: usize) -> bool {
    // JPEG, PNG, BMP, GIF, and TIFF (either byte order; SketchUp 6's own materials, such as its asphalt shingles, #200)
    d.get(at..at + 4).is_some_and(|m| m.starts_with(b"\xff\xd8\xff") || m == b"\x89PNG" || m.starts_with(b"BM") || m.starts_with(b"GIF8") || m == b"MM\x00*" || m == b"II*\x00")
}

/// The picture a textured material holds, from where its kind (u16) ends at `p`: a few bytes (an object tag), then
/// [u32 format][u32 length][the picture's own bytes, JPEG, PNG...], then a 4-byte count, the tile's width and height as
/// doubles (inches) and the picture's original file name (a text). The bytes must start like a picture and fit the file.
fn material_texture(d: &[u8], p: usize) -> Option<RawTexture> {
    let at = (p + 8..p.saturating_add(24)).find(|&i| picture_magic(d, i))?;
    let len = u32::from_le_bytes(d.get(at - 4..at)?.try_into().ok()?) as usize;
    let fmt = u32::from_le_bytes(d.get(at - 8..at - 4)?.try_into().ok()?);
    if len < 16 || len > d.len() - at || !(1..=16).contains(&fmt) {
        return None;
    }
    let end = at + len;
    // the file name's text follows the two doubles
    let name = (end..end.saturating_add(48).min(d.len().saturating_sub(4))).find(|&i| &d[i..i + 3] == b"\xff\xfe\xff");
    let Some(name) = name.filter(|n| *n >= end + 16) else { return Some(RawTexture { at, len, width: 39.37, height: 39.37 }) };
    let f = |o: usize| f64::from_le_bytes(d[o..o + 8].try_into().unwrap());
    let (width, height) = (f(name - 16), f(name - 8));
    // a size SketchUp could hold: a hair to a few kilometres; anything else is not read as one
    let sane = |v: f64| v.is_finite() && v > 0.001 && v < 1e6;
    if !(sane(width) && sane(height)) {
        return Some(RawTexture { at, len, width: 39.37, height: 39.37 });
    }
    Some(RawTexture { at, len, width, height })
}

/// A textured material that holds no picture of its own names an earlier material's picture object (its map index, a
/// u16, within a few bytes of the kind), then gives its own tile size and the file name like the others.
fn shared_texture(d: &[u8], p: usize, images: &HashMap<u32, RawTexture>) -> Option<RawTexture> {
    let which = (p..p.saturating_add(4)).find_map(|i| {
        let v = u16::from_le_bytes(d.get(i..i + 2)?.try_into().ok()?) as u32;
        images.contains_key(&v).then_some(v)
    })?;
    let mut t = images[&which];
    let name = (p + 16..p.saturating_add(48).min(d.len().saturating_sub(4))).find(|&i| &d[i..i + 3] == b"\xff\xfe\xff")?;
    let f = |o: usize| f64::from_le_bytes(d[o..o + 8].try_into().unwrap());
    let (w, h) = (f(name - 16), f(name - 8));
    if w.is_finite() && h.is_finite() && w > 0.001 && h > 0.001 && w < 1e6 && h < 1e6 {
        (t.width, t.height) = (w, h);
    }
    Some(t)
}

/// A textured material's average color, from after its picture's file name: [R G B A].
fn average_color(d: &[u8], t: &RawTexture) -> Option<[f32; 3]> {
    let from = t.at + t.len;
    let i = (from..from.saturating_add(48).min(d.len().saturating_sub(4))).find(|&i| &d[i..i + 3] == b"\xff\xfe\xff")?;
    let n = *d.get(i + 3)? as usize;
    if n == 0xFF {
        return None;
    }
    let c = d.get(i + 4 + 2 * n..i + 4 + 2 * n + 3)?;
    Some([c[0] as f32 / 255.0, c[1] as f32 / 255.0, c[2] as f32 / 255.0])
}

/// The start (the tag) of the next object of a class after `from` and before `limit`: with the class's tag known, that
/// tag followed by something that reads as an object's start (attributes, an id, a name); until then, a tag followed by
/// no attributes and a name.
fn next_record(d: &[u8], from: usize, limit: usize, tag: Option<u16>, newf: bool, count: u32) -> Option<usize> {
    (from..limit).find(|&i| {
        if d[i + 1] & 0x80 == 0 || d[i + 1] == 0xFF {
            return false;
        }
        match tag {
            Some(t) => {
                if u16::from_le_bytes([d[i], d[i + 1]]) != t {
                    return false;
                }
                let mut probe = Reader { d, p: i + 2, counter: count + 1, classes: HashMap::new(), names: HashMap::new(), objects: HashMap::new(), depth: 0, newf, old: false, log: false, jc: Vec::new(), jo: Vec::new(), tex: None };
                probe.head().is_ok() && probe.cstring().is_ok()
            }
            None => {
                if d[i + 2] != 0 || d[i + 3] != 0 {
                    return false;
                }
                if !newf {
                    return &d[i + 4..i + 7] == b"\xff\xfe\xff";
                }
                let m = d[i + 4];
                m <= 0x0f && d[i + 5 + m.count_ones() as usize..].starts_with(b"\xff\xfe\xff")
            }
        }
    })
}

/// The tags (layers) of a classic file, by name: the objects of the CLayer class, one after another.
/// Each tag: its name, the map index drawing elements name it by (the CLayer class's index, from the tag the second
/// one is written with, plus its place; checked on a 2017 file, #187, where all 1,303 tagged placements name one), and
/// whether SketchUp hides it (the byte after the name: 1, on its "dimensions" and "cut" tags).
fn layer_names(d: &[u8], newf: bool) -> (Vec<String>, HashMap<u32, (String, bool)>) {
    let headers = class_headers(d);
    let Some(&(hoff, _)) = headers.iter().find(|(_, n)| n == "CLayer") else { return (Vec::new(), HashMap::new()) };
    let (mut names, mut p, mut count, mut tag) = (Vec::new(), hoff + 6 + 6, 2u32, None::<u16>);
    let mut found: Vec<(u32, String, bool)> = Vec::new();
    for _ in 0..4096 {
        let mut r = Reader { d, p, counter: count, classes: HashMap::new(), names: HashMap::new(), objects: HashMap::new(), depth: 0, newf, old: false, log: false, jc: Vec::new(), jo: Vec::new(), tex: None };
        if r.head().is_err() {
            break;
        }
        let Ok(name) = r.cstring() else { break };
        found.push((count, name.clone(), d.get(r.p) == Some(&1)));
        names.push(name);
        count = r.counter + 1;
        let from = r.p;
        // the class's objects end where another class is declared
        let ends = headers.iter().map(|h| h.0).find(|h| *h >= from).unwrap_or(usize::MAX);
        let limit = (from + 4096).min(d.len().saturating_sub(12)).min(ends);
        let Some(next) = next_record(d, from, limit, tag, newf, count).filter(|n| *n > p) else { break };
        tag.get_or_insert(u16::from_le_bytes([d[next], d[next + 1]]));
        p = next + 2;
    }
    let numbered = match tag {
        Some(t) => found.into_iter().filter(|(_, n, _)| n != "Layer0").map(|(c, n, h)| (((t & 0x7FFF) as u32) + c - 1, (n, h))).collect(),
        None => HashMap::new(),
    };
    (names, numbered)
}

/// Materials: each is [tag][attributes (usually none), from 2017 an id][name][u16 type][RGBA]...; textured ones
/// (type != 0) hold their picture there instead (see `material_texture`). Every object takes a map index, so a material's
/// is counted: from the CMaterial class's own index, one for each material, one for each attribute object a material
/// carries, and one for a picture of its own. The class index comes from the tag the second material uses; a file with
/// one material keeps it under `u32::MAX` (its index is the one the faces name).
fn materials(d: &[u8], newf: bool) -> (HashMap<u32, (String, [f32; 3])>, HashMap<u32, RawTexture>, HashSet<u32>, HashMap<u32, f32>) {
    let mut out = HashMap::new();
    let mut textured: HashSet<u32> = HashSet::new();
    let mut pics: HashMap<u32, RawTexture> = HashMap::new();
    let mut alphas: HashMap<u32, f32> = HashMap::new();
    let headers = class_headers(d);
    let Some(&(hoff, _)) = headers.iter().find(|(_, n)| n == "CMaterial") else { return (out, pics, textured, HashMap::new()) };
    // (index relative to the class declaration, name, color, picture of its own or shared, textured, opacity)
    let mut found: Vec<(u32, String, [f32; 3], Option<(RawTexture, bool)>, bool, Option<f32>)> = Vec::new();
    // the picture objects of materials seen, by relative index, for ones that share
    let mut images: HashMap<u32, RawTexture> = HashMap::new();
    let mut p = hoff + 6 + 9;
    let mut count: u32 = 1; // the class declaration was index 0: the first material is 1
    let mut tag: Option<u16> = None;
    for _ in 0..4096 {
        let rel = count;
        count += 1;
        let mut r = Reader { d, p, counter: count, classes: HashMap::new(), names: HashMap::new(), objects: HashMap::new(), depth: 0, newf, old: false, log: false, jc: Vec::new(), jo: Vec::new(), tex: None };
        if r.head().is_err() {
            break;
        }
        let Ok(name) = r.cstring() else { break };
        let Ok(kind) = r.u16() else { break };
        count = r.counter; // the attribute objects it carried
        // a shared picture names an earlier one by its absolute index: known once the class index is
        let abs = |rel: u32| tag.map(|t| (t & 0x7FFF) as u32 + rel);
        let shared_in: HashMap<u32, RawTexture> = images.iter().filter_map(|(k, v)| abs(*k).map(|a| (a, *v))).collect();
        let own = if kind != 0 { material_texture(d, r.p) } else { None };
        let pic = match own {
            Some(t) => Some((t, true)),
            None if kind != 0 => shared_texture(d, r.p, &shared_in).map(|t| (t, false)),
            None => None,
        };
        let rgb = if kind == 0 && r.need(4).is_ok() {
            [d[r.p] as f32 / 255.0, d[r.p + 1] as f32 / 255.0, d[r.p + 2] as f32 / 255.0]
        } else {
            // textured: the picture's average color, else a neutral wood tone
            pic.as_ref().and_then(|(t, _)| average_color(d, t)).unwrap_or([0.72, 0.62, 0.48])
        };
        if let Some((t, true)) = pic {
            images.insert(count, t);
        }
        // the picture object of its own takes an index (so does one that could not be read: it is still there)
        if kind != 0 && matches!(pic, Some((_, true)) | None) {
            count += 1;
        }
        // opacity: a plain material keeps it 16 bytes after its color, a textured one after its picture's file name
        let alpha = if kind == 0 {
            material_alpha(d, r.p + 16)
        } else {
            let from = match pic {
                Some((t, true)) => t.at + t.len + 16,
                _ => r.p + 16,
            };
            (from..from.saturating_add(48).min(d.len().saturating_sub(4)))
                .find(|&i| &d[i..i + 3] == b"\xff\xfe\xff")
                .and_then(|i| match *d.get(i + 3)? as usize {
                    0xFF => None,
                    n => material_alpha(d, i + 4 + 2 * n + 21),
                })
        };
        found.push((rel, name, rgb, pic, kind != 0, alpha));
        // the next material: skip forward (past the picture, whose bytes could look like anything) to its tag. Once a
        // second material has shown the tag every material uses, that tag followed by something that reads as a
        // material's start is the next one; until then, a tag followed by no attributes and a name.
        let from = match pic {
            Some((t, true)) => t.at + t.len,
            _ => r.p,
        };
        // the next class's first object comes with its declaration: the materials end where another class begins
        let ends = headers.iter().map(|h| h.0).find(|h| *h >= from).unwrap_or(usize::MAX);
        let limit = (from + 400_000).min(d.len().saturating_sub(12)).min(ends);
        let next = next_record(d, from, limit, tag, newf, count);
        let Some(next) = next.filter(|n| *n > p) else { break };
        tag.get_or_insert(u16::from_le_bytes([d[next], d[next + 1]]));
        p = next + 2;
    }
    match tag {
        Some(t) => {
            let c = (t & 0x7FFF) as u32;
            for (rel, name, rgb, pic, has_picture, alpha) in found {
                out.insert(c + rel, (name, rgb));
                if let Some(a) = alpha {
                    alphas.insert(c + rel, a);
                }
                if has_picture {
                    textured.insert(c + rel);
                }
                if let Some((t, _)) = pic {
                    pics.insert(c + rel, t);
                }
            }
        }
        // one material: its index is learned from the faces
        None => {
            if let Some((_, name, rgb, pic, has_picture, alpha)) = found.into_iter().next() {
                out.insert(u32::MAX, (name, rgb));
                if let Some(a) = alpha {
                    alphas.insert(u32::MAX, a);
                }
                if has_picture {
                    textured.insert(u32::MAX);
                }
                if let Some((t, true)) = pic {
                    pics.insert(u32::MAX, t);
                }
            }
        }
    }
    (out, pics, textured, alphas)
}

/// A material's opacity: a double (0 to 1) at `at`, used only when the byte after it says SketchUp uses it (otherwise
/// the double is a leftover 0.5 or 1). Read from a 2016 file's glass (#345: 0.48) and a 2017 file's tinted glass (#347).
fn material_alpha(d: &[u8], at: usize) -> Option<f32> {
    let v = f64::from_le_bytes(d.get(at..at + 8)?.try_into().ok()?);
    (*d.get(at + 8)? == 1 && v.is_finite() && (0.0..1.0).contains(&v)).then_some(v as f32)
}

/// Parse up to `n` list items with no skipping; returns how many parsed and
/// whether the references so far are consistent. Cheap: wrong guesses of the
/// starting index fail within a few bytes.
fn parse_prefix(mut r: Reader, n: usize) -> (usize, Option<usize>) {
    if gave_up() {
        return (0, None);
    }
    let mut k = 0;
    while k < n {
        if r.obj().is_err() || (k % 256 == 255 && out_of_time()) {
            break;
        }
        k += 1;
    }
    PROBED.with(|w| w.set(w.get() + k + 1 + 3 * r.objects.len()));
    (k, r.validate().map(|(good, _)| good))
}

thread_local! {
    /// items read by the trial parses that look for where a list starts (all lists together)
    static PROBED: std::cell::Cell<usize> = const { std::cell::Cell::new(0) };
    static PROBE_LIMIT: std::cell::Cell<usize> = const { std::cell::Cell::new(usize::MAX) };
}

/// Real files need up to about a tenth of an item per byte of trial parsing
/// and under a hundred look-aheads; a damaged one sends the search through
/// every byte and every counter, so it is cut off at a generous multiple of
/// that (a few tens of milliseconds) instead of at the deadline.
fn gave_up() -> bool {
    PROBED.with(|w| w.get()) > PROBE_LIMIT.with(|l| l.get()) || WORK.with(|w| w.get()) > MAX_LOOK_AHEAD
}

// How long one file may take: a damaged file sends the look-ahead searching
// everywhere, so the whole parse has a deadline (real files take well under a second).
thread_local! {
    static DEADLINE: std::cell::Cell<Option<crate::clock::Instant>> = const { std::cell::Cell::new(None) };
}

/// The look-ahead attempts one file may make in all (real files use under a
/// hundred; a damaged file would otherwise try millions and look hung).
const MAX_LOOK_AHEAD: usize = 4_000;

thread_local! {
    /// look-ahead attempts made so far in this parse (all lists together)
    static WORK: std::cell::Cell<usize> = const { std::cell::Cell::new(0) };
}

thread_local! {
    /// set while the person imports a file they picked themselves: it may be far bigger (#549), so the size and time
    /// limits are the person's; an agent's or a plugin's import (and the library's) keeps the tighter ones
    static PERSON_FILE: std::cell::Cell<bool> = const { std::cell::Cell::new(false) };
}

/// Whether the file being read is one the person picked themselves (see `import_person_file`).
pub(crate) fn person_file() -> bool {
    PERSON_FILE.with(|p| p.get())
}

/// `import` for a file the person picked themselves: the larger limits a big SketchUp model needs (#549).
pub fn import_person_file(m: &mut Model, d: &[u8], at: DVec3, name: &str) -> Result<ImportSummary> {
    with_person_file(true, || import(m, d, at, name))
}

/// `import` (or `import_person_file`, by `person`) for a file whose bytes the caller hands over: they are let go once
/// the file is read, so the model is built without the whole file still held beside it (a big one is hundreds of MB; #580).
pub fn import_owned(m: &mut Model, d: Vec<u8>, at: DVec3, name: &str, person: bool) -> Result<ImportSummary> {
    with_person_file(person, || {
        let file = parse(&d)?;
        drop(d);
        import_parsed(m, file, at, name)
    })
}

/// Runs `f` with the person's limits on or off, and off again after, however `f` ends.
fn with_person_file<T>(person: bool, f: impl FnOnce() -> T) -> T {
    struct Reset;
    impl Drop for Reset {
        fn drop(&mut self) {
            PERSON_FILE.with(|p| p.set(false));
        }
    }
    PERSON_FILE.with(|p| p.set(person));
    let _reset = Reset;
    f()
}

pub(crate) fn out_of_time() -> bool {
    DEADLINE.with(|d| d.get().is_some_and(|t| crate::clock::Instant::now() > t))
}

/// Parse `n` list items. When an item can't be decoded (a dimension, a text
/// label...), look ahead for a plausible next item where the rest of the list
/// parses cleanly, allowing for the object indices the skipped item used.
fn parse_items<'a>(mut r: Reader<'a>, n: usize, budget: usize, tries: &mut usize) -> Option<(Reader<'a>, Vec<Slot>)> {
    let mut items = Vec::with_capacity(n.min(1 << 20));
    for k in 0..n {
        if out_of_time() || (budget < 4 && gave_up()) {
            return None;
        }
        if budget < 4 {
            // a trial parse of the rest of a list after a look-ahead
            PROBED.with(|w| w.set(w.get() + 1));
        }
        let start = r.p;
        let counter = r.counter;
        r.log = true;
        r.jc.clear();
        r.jo.clear();
        match r.obj() {
            Ok(s) => items.push(s),
            Err(_) => {
                r.rewind();
                let (classes, objects) = (&r.classes, &r.objects);
                if std::env::var_os("SKP_DEBUG").is_some() && budget == 4 {
                    eprintln!("  item {k}/{n} at {start:#x} undecodable (counter {counter:#x}); looking ahead");
                }
                if budget == 0 {
                    return None;
                }
                let rest = n - k - 1;
                let d = r.d;
                let newf = r.newf;
                let old = r.old;
                let limit = (start + 32 * 1024).min(d.len().saturating_sub(2));
                // a plausible item start: a new object of a class we decode, or a
                // reference to an edge, face or instance we already have
                let plausible = |q: usize| -> bool {
                    let t = u16::from_le_bytes([d[q], d[q + 1]]);
                    if t == 0xFFFF {
                        let nl = d.get(q + 4..q + 6).map(|b| u16::from_le_bytes([b[0], b[1]]) as usize).unwrap_or(0);
                        return d.get(q + 6..q + 6 + nl).map_or(false, |nm| matches!(nm, b"CEdge" | b"CFace" | b"CComponentInstance" | b"CGroup" | b"CImage" | b"CConstructionPoint"));
                    }
                    if t & 0x8000 != 0 {
                        return matches!(classes.get(&((t & 0x7FFF) as u32)), Some(Kind::Edge | Kind::Face | Kind::Instance | Kind::ConstructionPoint));
                    }
                    matches!(objects.get(&(t as u32)), Some(Obj::Edge { .. } | Obj::Face { .. } | Obj::Instance { .. }))
                };
                for q in start + 2..limit {
                    if !plausible(q) {
                        continue;
                    }
                    // the skipped stretch may hold several items (two dimensions in
                    // a row) and declare a few classes of its own
                    for skipped in 0..=rest.min(5) {
                        for extra in 1..=16u32 {
                            *tries += 1;
                            let work = WORK.with(|w| {
                                w.set(w.get() + 1);
                                w.get()
                            });
                            if *tries > 60_000 || work > MAX_LOOK_AHEAD || (*tries % 64 == 0 && out_of_time()) {
                                return None;
                            }
                            let want = rest - skipped;
                            let fresh = || Reader { d, p: q, counter: counter + extra, classes: classes.clone(), names: HashMap::new(), objects: objects.clone(), depth: 0, newf, old, log: false, jc: Vec::new(), jo: Vec::new(), tex: None };
                            // cheap check first: the next few items must parse on their own
                            let (k2, ok) = parse_prefix(fresh(), want.min(4));
                            if ok.is_none() || k2 < want.min(4) {
                                continue;
                            }
                            if let Some((t2, more)) = parse_items(fresh(), want, budget - 1, tries) {
                                if t2.validate().is_some() {
                                    items.extend(std::iter::repeat(Slot::Null).take(skipped + 1));
                                    items.extend(more);
                                    return Some((t2, items));
                                }
                            }
                        }
                    }
                }
                return None;
            }
        }
    }
    Some((r, items))
}

pub fn parse(d: &[u8]) -> Result<SkpFile> {
    if d.len() < 40 || &d[0..4] != b"\xff\xfe\xff\x0e" {
        bail!("not a SketchUp file");
    }
    let head: Vec<u16> = d[4..4 + 28].chunks(2).map(|c| u16::from_le_bytes([c[0], c[1]])).collect();
    if String::from_utf16_lossy(&head) != "SketchUp Model" {
        bail!("not a SketchUp file");
    }
    let mut file = SkpFile { camera: camera(d), ..Default::default() };
    let mut r = Reader { d, p: 0x20, counter: 0, classes: HashMap::new(), names: HashMap::new(), objects: HashMap::new(), depth: 0, newf: false, old: false, log: false, jc: Vec::new(), jo: Vec::new(), tex: None };
    file.version = r.cstring().unwrap_or_default();
    let major: u32 = file.version.trim_start_matches('{').split('.').next().and_then(|v| v.parse().ok()).unwrap_or(0);
    let newf = major >= 17;
    // a placement carries a 16-byte GUID after its name only from SketchUp 2013 (13) on; 6, 7 and 8 have none (#201)
    let old = major <= 12;
    // How long the whole read may take, either kind of file: 4 s, plus 4 s per megabyte, never more than 30 s, or
    // 10 minutes for a file the person picked (a 170 MB model can't be read in 30 s, #549).
    let most = if person_file() { 600_000 } else { 30_000 };
    let allowed = std::time::Duration::from_millis((4000 + (d.len() as u64 * 4000 >> 20)).min(most));
    let deadline = crate::clock::Instant::now() + allowed;
    DEADLINE.with(|c| c.set(Some(deadline)));
    WORK.with(|w| w.set(0));
    PROBED.with(|w| w.set(0));
    PROBE_LIMIT.with(|l| l.set(300_000 + 4 * d.len()));
    struct Clear;
    impl Drop for Clear {
        fn drop(&mut self) {
            DEADLINE.with(|c| c.set(None));
        }
    }
    let _clear = Clear;
    // 2021 and later wrap the model in a ZIP; up to 2020 it is the classic
    // binary layout this reader handles (checked on 2013-2016 files)
    if crate::skp_vff::zip_start(d).is_some() {
        return crate::skp_vff::parse(d, file.version);
    }

    let mut known = learn(d, newf);
    let (mats, mut pics, textured, alphas) = materials(d, newf);
    file.materials = mats;
    file.alphas = alphas;
    file.textured = textured;
    (file.tags, file.layers) = layer_names(d, newf);
    let geometry_tag = |known: &HashMap<u32, Kind>, t: u16, i: usize| -> bool {
        if t == 0xFFFF {
            let n = d.get(i + 4..i + 6).map(|b| u16::from_le_bytes([b[0], b[1]]) as usize).unwrap_or(0);
            return d.get(i + 6..i + 6 + n).map_or(false, |name| matches!(name, b"CEdge" | b"CFace" | b"CComponentInstance" | b"CGroup" | b"CImage"));
        }
        t & 0x8000 != 0 && matches!(known.get(&((t & 0x7FFF) as u32)), Some(Kind::Edge | Kind::Face | Kind::Instance))
    };

    let new_reader = |known: &HashMap<u32, Kind>, at: usize, base: u32| Reader { d, p: at, counter: base, classes: known.clone(), names: HashMap::new(), objects: HashMap::new(), depth: 0, newf, old, log: false, jc: Vec::new(), jo: Vec::new(), tex: None };
    // Pick the starting index from the cleanly-parsing prefix, then parse fully
    // (skipping undecodable items) with that one.
    let try_bases = |known: &HashMap<u32, Kind>, at: usize, n: u32, bases: &mut dyn Iterator<Item = u32>| -> Option<(Reader, Vec<Slot>, usize, u32)> {
        // every item takes at least two bytes (a short reference): a count the rest of the file can't hold is
        // a number read from the middle of something else (a double's high bytes, a long reference), #187
        if n as usize > d.len().saturating_sub(at) / 2 {
            return None;
        }
        let mut best: Option<(usize, usize, u32)> = None; // (items parsed, good refs, base)
        for base in bases {
            if gave_up() {
                return None;
            }
            let (k, good) = parse_prefix(new_reader(known, at, base), n as usize);
            let Some(good) = good else { continue };
            if k == 0 {
                continue;
            }
            let better = best.map_or(true, |(bk, bg, _)| (k, good) > (bk, bg));
            if better {
                best = Some((k, good, base));
                if k == n as usize && good > 0 {
                    break;
                }
                // the whole list reads but nothing in it refers back (only placements of definitions, #188): every
                // other starting index reads it the same way, so searching on would only spend the file's budget
                if k == n as usize && good == 0 {
                    let mut r = new_reader(known, at, base);
                    if (0..n).all(|_| r.obj().is_ok()) && !r.refers_back() {
                        break;
                    }
                }
            }
        }
        let (bk, bg, base) = best?;
        if std::env::var_os("SKP_DEBUG").is_some() && n > 50 {
            eprintln!("list @{at:#x} n={n}: best base {base:#x} parses {bk} items cleanly ({bg} refs)");
        }
        let mut tries = 0;
        let (r, items) = parse_items(new_reader(known, at, base), n as usize, 4, &mut tries)?;
        let (good, count) = r.validate()?;
        if count == 0 {
            return None;
        }
        Some((r, items, good, base))
    };

    let mut i = 0usize;
    let mut last_counter = 1u32;
    // per definition: the object count when the previous list ended (its own object comes after)
    let mut floors: HashMap<u32, u32> = HashMap::new();
    // lists with no definition header the reader knows: the model's own is the last one in the file; a 2017 file's
    // definitions whose header carries more than the reader expects come out this way too, before it (#187)
    let mut unheaded: Vec<(Entities, u32, u32)> = Vec::new();
    while i + 12 < d.len() {
        if gave_up() {
            break;
        }
        if out_of_time() {
            bail!("this SketchUp file looks damaged: SketchCraft stopped reading it after {} s", allowed.as_secs());
        }
        // a component definition's list: [u32 def][u16 0][u32 n][object]
        let x = u32::from_le_bytes(d[i..i + 4].try_into().unwrap());
        let z = u16::from_le_bytes([d[i + 4], d[i + 5]]);
        let n = u32::from_le_bytes(d[i + 6..i + 10].try_into().unwrap());
        let t = u16::from_le_bytes([d[i + 10], d[i + 11]]);
        if z == 0 && (1..=2_000_000).contains(&n) && x > 0 && x < 0x7FFF_FFFF && geometry_tag(&known, t, i + 10) {
            if let Some((r, items, _, _)) = try_bases(&known, i + 10, n, &mut [x + 1, x + 2, x + 3].into_iter()) {
                for (k, v) in &r.classes {
                    known.insert(*k, *v);
                }
                let floor = last_counter;
                last_counter = last_counter.max(r.counter);
                if std::env::var_os("SKP_DEBUG").is_some() {
                    eprintln!("def list @{i:#x} def={x:#x} n={n} end={:#x} counter={:#x}", r.p, r.counter);
                }
                let ents = resolve(&r, &items);
                let name = (r.p..(r.p + 48).min(d.len().saturating_sub(4)))
                    .find(|&k| &d[k..k + 3] == b"\xff\xfe\xff")
                    .and_then(|k| {
                        let mut nr = Reader { d, p: k, counter: 0, classes: HashMap::new(), names: HashMap::new(), objects: HashMap::new(), depth: 0, newf, old, log: false, jc: Vec::new(), jo: Vec::new(), tex: None };
                        nr.cstring().ok()
                    })
                    .unwrap_or_default();
                // X is one past the definition's own object index
                file.definitions.insert(x - 1, (name, ents));
                floors.insert(x - 1, floor);
                i = r.p;
                continue;
            }
        }
        // 2017+: a definition's header may carry more between its id and its
        // count (a flag, a text, padding): [u32 x][u8][text][zeros][u32 n][object]
        if newf && (1..=2_000_000).contains(&x) {
            if let Some(xd) = def_header_id(d, i) {
                let t = u16::from_le_bytes([d[i + 4], d[i + 5]]);
                if geometry_tag(&known, t, i + 4) {
                    if let Some((r, items, _, _)) = try_bases(&known, i + 4, x, &mut [xd + 1, xd + 2, xd + 3].into_iter()) {
                        for (k, v) in &r.classes {
                            known.insert(*k, *v);
                        }
                        let floor = last_counter;
                        last_counter = last_counter.max(r.counter);
                        let ents = resolve(&r, &items);
                        file.definitions.insert(xd - 1, (String::new(), ents));
                        floors.insert(xd - 1, floor);
                        i = r.p;
                        continue;
                    }
                }
            }
        }
        // the model's own list: [u32 n][object], counter unknown: search upward
        let n0 = x;
        let t0 = u16::from_le_bytes([d[i + 4], d[i + 5]]);
        // the model's own list may start with an annotation (it lists them in the order they were drawn): its
        // first item then declares the dimension's or text's class (#187)
        let opens_with_note = || {
            let nl = d.get(i + 8..i + 10).map_or(0, |b| u16::from_le_bytes([b[0], b[1]]) as usize);
            t0 == 0xFFFF && d.get(i + 10..i + 10 + nl).is_some_and(|nm| matches!(nm, b"CDimensionLinear" | b"CText"))
        };
        if (1..=2_000_000).contains(&n0) && (geometry_tag(&known, t0, i + 4) || opens_with_note()) && i > 0x100 {
            if let Some((r, items, _, base)) = try_bases(&known, i + 4, n0, &mut (last_counter..last_counter.saturating_add(8192))) {
                for (k, v) in &r.classes {
                    known.insert(*k, *v);
                }
                let floor = last_counter;
                last_counter = last_counter.max(r.counter);
                if std::env::var_os("SKP_DEBUG").is_some() {
                    eprintln!("root list @{i:#x} n={n0} end={:#x} counter={:#x} base={base:#x}", r.p, r.counter);
                }
                unheaded.push((resolve(&r, &items), base, floor));
                i = r.p;
                continue;
            }
        }
        i += 1;
    }
    // the last list is the model's own; the ones before it are definitions (placed by where they start, as the others
    // are: their own object comes just before their list); one nothing places is a component SketchUp keeps unused
    let mut maybe_defs: Vec<u32> = Vec::new();
    if let Some((own, _, _)) = unheaded.pop() {
        for (ents, base, floor) in unheaded.drain(..) {
            let key = base.saturating_sub(1);
            if key == 0 || file.definitions.contains_key(&key) {
                file.roots.push(ents);
                continue;
            }
            file.definitions.insert(key, (String::new(), ents));
            floors.insert(key, floor);
            maybe_defs.push(key);
        }
        file.roots.push(own);
    }
    if gave_up() {
        bail!("this SketchUp file looks damaged: SketchCraft couldn't make sense of its contents");
    }
    if file.definitions.is_empty() && file.roots.is_empty() {
        // a model with no geometry at all may still hold annotations (SketchUp's own `screentext.skp` is one screen
        // text): its own list then starts by declaring the annotation's class. Only looked for when nothing else was
        // found, so a definition's list that starts with a text can never be taken for the model's own.
        let annotation_tag = |i: usize| -> bool {
            let n = d.get(i + 4..i + 6).map(|b| u16::from_le_bytes([b[0], b[1]]) as usize).unwrap_or(0);
            d.get(i..i + 2) == Some(&[0xFF, 0xFF]) && d.get(i + 6..i + 6 + n).is_some_and(|name| matches!(name, b"CText" | b"CDimensionLinear"))
        };
        let mut i = 0x100;
        while i + 12 < d.len() && file.roots.len() < 16 && !gave_up() && !out_of_time() {
            let n = u32::from_le_bytes(d[i..i + 4].try_into().unwrap());
            if (1..=10_000).contains(&n) && annotation_tag(i + 4) {
                if let Some((r, items, _, _)) = try_bases(&known, i + 4, n, &mut (1..8192)) {
                    file.roots.push(resolve(&r, &items));
                    i = r.p.max(i + 1);
                    continue;
                }
            }
            i += 1;
        }
    }
    if file.definitions.is_empty() && file.roots.is_empty() {
        bail!("no geometry found in this SketchUp file");
    }
    // A placement names its definition's object index. The list header only says
    // where the definition's entities start, which is further on when the
    // definition carries attribute dictionaries (their objects take indices
    // too). The definition's own object comes after the previous list ended, so
    // a reference means the first definition whose list starts at or after it,
    // as long as the reference isn't before that point.
    let keys: Vec<u32> = file.definitions.keys().copied().collect();
    if std::env::var_os("SKP_DEBUG").is_some() {
        eprintln!("definition keys {keys:x?}");
        for (k, (_, e)) in &file.definitions {
            eprintln!("  def {k:#x} (floor {:#x}): {} faces, places {:x?}", floors.get(k).copied().unwrap_or(0), e.faces.len(), e.instances.iter().map(|i| i.0).collect::<Vec<_>>());
        }
        for e in &file.roots {
            eprintln!("  root: {} faces, places {:x?}", e.faces.len(), e.instances.iter().map(|i| i.0).collect::<Vec<_>>());
        }
    }
    let fix = |d: u32| -> u32 {
        match keys.iter().copied().find(|k| *k >= d) {
            Some(k) if floors.get(&k).map_or(true, |f| d >= *f) => k,
            _ => d,
        }
    };
    for (_, ents) in file.definitions.values_mut() {
        for (d, _) in &mut ents.instances {
            *d = fix(*d);
        }
    }
    for ents in &mut file.roots {
        for (d, _) in &mut ents.instances {
            *d = fix(*d);
        }
    }
    {
        let placed: HashSet<u32> = file.definitions.values().map(|d| &d.1).chain(file.roots.iter()).flat_map(|e| e.instances.iter().map(|(d, _)| *d)).collect();
        for k in maybe_defs {
            if !placed.contains(&k) {
                // nothing places it: a component SketchUp keeps in the file unused (its "In Model" list), not drawn
                file.definitions.remove(&k);
            }
        }
    }
    // a lone material has no second one to learn its map index from: it is the one the faces name, if they name one
    if let Some(lone) = file.materials.remove(&u32::MAX) {
        let mut named: Vec<u32> = file.roots.iter().chain(file.definitions.values().map(|d| &d.1)).flat_map(|e| e.faces.iter().map(|f| f.material)).filter(|m| *m != 0).collect();
        named.sort_unstable();
        named.dedup();
        let tex = pics.remove(&u32::MAX);
        let was_textured = file.textured.remove(&u32::MAX);
        let alpha = file.alphas.remove(&u32::MAX);
        if let [only] = named[..] {
            file.materials.insert(only, lone);
            if let Some(a) = alpha {
                file.alphas.insert(only, a);
            }
            if was_textured {
                file.textured.insert(only);
            }
            if let Some(t) = tex {
                pics.insert(only, t);
            }
        }
    }
    // the pictures of textured materials, decoded within the same limits as a 2021+ file's
    let (mut pictures, mut pixels) = (0usize, 0u64);
    let mut ids: Vec<u32> = pics.keys().copied().collect();
    ids.sort_unstable();
    for id in ids {
        if out_of_time() {
            bail!("this SketchUp file took too long to read, so it was not imported");
        }
        let t = &pics[&id];
        let name = file.materials.get(&id).map_or("", |m| m.0.as_str()).to_string();
        let Some(bytes) = d.get(t.at..t.at + t.len) else { continue };
        if let Some((data, _)) = crate::skp_vff::decode_picture(bytes, &name, &mut pictures, &mut pixels) {
            // one tile covers the width and height SketchUp keeps for the picture (inches)
            file.textures.insert(id, crate::skp_vff::Texture { data, tile: t.width * INCH, aspect: t.height / t.width });
        }
    }
    Ok(file)
}

/// Build a SketchCraft model fragment: every definition becomes a component,
/// the model's own entities go into a group, instances keep their transforms.
pub fn import(m: &mut Model, d: &[u8], at: DVec3, name: &str) -> Result<ImportSummary> {
    import_parsed(m, parse(d)?, at, name)
}

/// What `import` does once the file is read.
fn import_parsed(m: &mut Model, mut file: SkpFile, at: DVec3, name: &str) -> Result<ImportSummary> {
    cap_names(&mut file);
    let mut summary = ImportSummary { version: file.version.clone(), ..Default::default() };
    let mut dims_skipped = 0usize;
    let mut texts = 0usize;
    let mut screen_notes: Vec<String> = Vec::new();
    let s = DMat4::from_scale(DVec3::splat(INCH));
    let s_inv = DMat4::from_scale(DVec3::splat(1.0 / INCH));
    // every tag the file has, with SketchUp's visibility, even one nothing is drawn on
    let mut tags: Vec<_> = file.layers.values().collect();
    tags.sort();
    for (name, hidden) in tags {
        m.tags.entry(name.clone()).or_insert(!*hidden);
    }

    // How SketchUp's structure comes across (#201). A group (a definition SketchUp names "Group#n") and a component
    // that only holds other placements become SketchCraft groups, nested as in the file, so every part inside can be
    // opened and edited (SketchCraft opens one component at a time, not one inside another); the other components stay
    // components, placed in those groups. Paint on a group or a placement goes onto the faces inside left at the default
    // (a component painted differently in different places gets a copy for each paint).
    let mut b = Build { file: &file, defs: HashMap::new(), needs: HashMap::new(), faces: 0, placed: 0, groups: 0, made: 0, left_out: 0, welds: HashMap::new(), path: Vec::new(), placements: HashMap::new() };
    // the model's own entities
    let gid = m.begin_group(name.to_string());
    let base = DMat4::from_translation(at);
    let mut placed = 0;
    let mut root_faces = 0;
    let mut attach_budget = ATTACH_WORK;
    let mut imported_sections: Vec<Id> = Vec::new();
    let mut nested = NestedSections::new(&file);
    // the model's own section planes by their id in the file, for the scenes that cut with them
    let mut cuts: HashMap<u32, [f64; 6]> = HashMap::new();
    for root in &file.roots {
        let before = b.faces;
        b.fill_into(m, root, gid, base, None);
        let n = b.faces - before;
        b.faces = before;
        root_faces += n;
        summary.faces += n;
        let to_world = |p: DVec3| at + p * INCH;
        // section planes: bring them across as real, named section planes (#803) — they were being dropped. Those inside
        // groups and components follow, once everything is placed (#831).
        for (i, &plane) in root.sections.iter().enumerate() {
            let (origin, normal) = section_from_plane(plane, at);
            if imported_sections.len() >= MAX_OWN_SECTIONS {
                nested.left_out += root.sections.len() - i;
                break;
            }
            // a normal too long to measure comes out as nothing
            let normal = normal.normalize_or_zero();
            if normal.length() < 0.5 || !in_reach(origin) {
                nested.left_out += 1;
            } else {
                let id = m.new_id();
                let name = section_name(m, root.section_names.get(i), None);
                let (o, n) = (origin.to_array(), normal.to_array());
                m.sections.push(crate::model::SectionPlane { id, name, origin: o, normal: n });
                if let Some(&sid) = root.section_ids.get(i).filter(|s| **s != 0) {
                    cuts.insert(sid, [o[0], o[1], o[2], n[0], n[1], n[2]]);
                }
                imported_sections.push(id);
                nested.own.push((origin, normal));
                summary.sections += 1;
            }
        }
        summary.skipped_annotations += root.dims_skipped;
        dims_skipped += root.dims_skipped;
        for t in &root.texts {
            let words: String = t.text.chars().take(2000).collect();
            // a label with a leader: its words where SketchUp shows them, the leader to the point it marks (#200)
            if let Some(p) = t.at {
                let (tip, words_at) = (to_world(p), to_world(p + t.leader));
                if tip.is_finite() && words_at.is_finite() && !words.trim().is_empty() {
                    let id = m.new_id();
                    m.annotations.push(Annotation::Text { id, at: words_at, text: words, leader: (t.leader.length() > 1e-9).then_some(tip) });
                    summary.labels += 1;
                    continue;
                }
            }
            // screen text (pinned to SketchUp's window): set above the model once it is all in, below
            if t.screen {
                summary.screen_texts += 1;
                if !words.trim().is_empty() {
                    screen_notes.push(words);
                }
                continue;
            }
            summary.skipped_annotations += 1;
            texts += 1;
            if summary.skipped_labels.len() < MAX_LISTED_LABELS {
                summary.skipped_labels.push(t.text.chars().take(200).collect());
            }
        }
        // what one attempt to attach an end costs (a walk over the vertices, then the edges)
        let cost = 2 * geometry_size(m) + 1;
        for dim in &root.dims {
            // a dimension on a tag SketchUp hides (a set of construction dimensions, say) is left out: SketchCraft's
            // dimensions carry no tag, so it would show
            if file.layers.get(&dim.layer).is_some_and(|(_, hidden)| *hidden) {
                summary.hidden_dimensions += 1;
                continue;
            }
            let (a, b, off) = (to_world(dim.a), to_world(dim.b), dim.offset * INCH);
            if !(a.is_finite() && b.is_finite() && off.is_finite()) {
                continue;
            }
            // each end attaches to the geometry it sits on (a vertex, else a point along an edge), so the
            // dimension follows edits; an end with nothing there, or past the work budget, keeps its point
            let mut attach = |p: DVec3| -> Option<crate::drafting::Anchor> {
                if attach_budget < cost {
                    return None;
                }
                attach_budget -= cost;
                m.anchor_near(p, ATTACH_TOL)
            };
            let anchors = [attach(a), attach(b)];
            if anchors.iter().all(Option::is_some) {
                summary.dimensions_attached += 1;
            } else {
                summary.dimensions_unattached += 1;
            }
            let id = m.new_id();
            m.annotations.push(Annotation::Dimension { id, a, b, offset: off, anchors: Box::new(anchors), plane: None, gap: None, over: None });
            summary.dimensions += 1;
            if !dim.text.is_empty() {
                let id = m.new_id();
                m.annotations.push(Annotation::Text { id, at: (a + b) * 0.5 + off, text: dim.text.clone(), leader: None });
                summary.labels += 1;
            }
        }
        for (i, (child, t)) in root.instances.iter().enumerate() {
            let own = root.instance_materials.get(i).copied().filter(|k| file.materials.contains_key(k));
            b.place(m, *child, base * s * *t * s_inv, gid, own, root.instance_layers.get(i).copied().unwrap_or(0), root.instance_hidden.get(i).copied().unwrap_or(false), root.instance_ids.get(i).copied().unwrap_or(0), 0);
            nested.walk(*child, base * s * *t * s_inv);
        }
    }
    placed += b.placed;
    m.active_group = None;
    // when the model itself has a single section plane, cut with it, as SketchUp would; with several, leave the choice to the
    // person (which scene cuts with which is #811), so the model doesn't come in cut by an arbitrary one.
    if let [only] = imported_sections[..] {
        m.active_sections = vec![only];
    }
    if placed == 0 && root_faces == 0 {
        // nothing in the model's own list draws (no list found, or only loose
        // lines): show every definition that nothing else places
        let used: HashSet<u32> = file.definitions.values().flat_map(|(_, e)| e.instances.iter().map(|(d, _)| *d)).collect();
        let before = b.placed;
        for &key in file.definitions.keys().filter(|k| !used.contains(k)) {
            b.place(m, key, base, gid, None, 0, false, 0, 0);
            nested.walk(key, base);
        }
        placed += b.placed - before;
    }
    // Section planes inside groups and components. In SketchUp one of these cuts only what it is in; SketchCraft's cut the
    // whole model, so they come in switched off, for the person to turn on.
    for (within, origin, normal, named) in nested.found {
        let id = m.new_id();
        let name = section_name(m, named, Some(&within));
        m.sections.push(crate::model::SectionPlane { id, name, origin: origin.to_array(), normal: normal.to_array() });
        summary.sections += 1;
    }
    summary.sections_left_out = nested.left_out;
    summary.faces += b.faces;
    summary.parts_left_out = b.left_out;
    // screen texts: SketchUp pins them to its window, SketchCraft has no such place, so they stand above the model's
    // back left corner, one over the other, where they can be read and moved
    if !screen_notes.is_empty() {
        // a model with nothing in it: at the import point
        let (lo, hi) = m.world_bounds().unwrap_or((at, at));
        for (i, words) in screen_notes.into_iter().enumerate() {
            let id = m.new_id();
            m.annotations.push(Annotation::Text { id, at: DVec3::new(lo.x, hi.y, hi.z + 0.3 + 0.3 * i as f64), text: words, leader: None });
            summary.labels += 1;
        }
    }
    summary.openings_cut = cut_glued_openings(m);
    summary.camera = file.camera.map(|c| ((at + c.eye * INCH).to_array(), (at + c.target * INCH).to_array(), c.fov));
    (summary.scenes, summary.scenes_without_tags, summary.scenes_hiding_parts, summary.scenes_cutting_parts) = add_scenes(m, &file, &b.placements, &cuts, at);
    summary.report = build_report(&file, &summary, dims_skipped, texts);
    // drop definitions nothing uses (SketchUp keeps unused ones in the file)
    summary.components = m.definitions.len();
    summary.placed = placed;
    summary.group = gid;
    Ok(summary)
}

/// SketchUp's "cut opening" components glued to a face (a bench dog hole, a socket): SketchUp shows the face with the
/// component's outline cut out of it, so the hole can be seen into (#344). A component whose base is an open ring (see
/// `openings::open_rim`) sitting flat on a face in the same group or component has that ring cut out of the face, as
/// the Line tool would: the face keeps its paint and texture, and the component brings the hole's sides. Returns how
/// many openings were cut. (The file's own "cuts opening" flag isn't read: the ring and the face say the same.)
fn cut_glued_openings(m: &mut Model) -> usize {
    let rims: HashMap<Id, Vec<DVec3>> = m.definitions.iter().filter_map(|(&id, d)| crate::openings::open_rim(&d.model).map(|r| (id, r))).collect();
    if rims.is_empty() {
        return 0;
    }
    let mut cut = cut_rims_in(m, &rims);
    let inside: Vec<Id> = m.definitions.iter().filter(|(_, d)| d.model.instances.values().any(|i| rims.contains_key(&i.def))).map(|(&id, _)| id).collect();
    for id in inside {
        let mut inner: Model = (*m.definitions[&id].model).clone();
        let n = cut_rims_in(&mut inner, &rims);
        if n > 0 {
            cut += n;
            if let Some(d) = m.definitions.get_mut(&id) {
                d.model = std::sync::Arc::new(inner);
            }
        }
    }
    cut
}

/// The most "cut opening" components one import cuts holes for.
const MAX_OPENINGS: usize = 5_000;

/// The most candidate faces the openings of one model may look at in all (see `cut_rims_in`); the rest stay uncut.
const MAX_OPENING_WORK: usize = 20_000_000;

/// `cut_glued_openings` in one model (the import's, or a component's own).
fn cut_rims_in(m: &mut Model, rims: &HashMap<Id, Vec<DVec3>>) -> usize {
    // every opening is a look at the faces of its group, so a file placing very many can't make the import run for
    // minutes: past the cap the rest stay as they are (their component still draws the hole's sides)
    let jobs: Vec<(Vec<DVec3>, Option<Id>)> = m.instances.values().filter_map(|i| rims.get(&i.def).map(|r| (r.iter().map(|p| i.transform.transform_point3(*p)).collect(), i.parent))).take(MAX_OPENINGS).collect();
    let mut cut = 0;
    // faces and points by place, so one opening looks at what is near it, not at every face of its group; a cut face
    // changes what the index knows, so it starts over then
    let mut look = crate::model::Lookup::with_faces();
    // candidate faces looked at in all: the cap on openings bounds their number, this bounds the work they make
    let mut work = 0usize;
    for (ring, group) in jobs {
        crate::deadline::poll();
        if work > MAX_OPENING_WORK {
            break;
        }
        let n = geom::newell(&ring).normalize_or_zero();
        if n == DVec3::ZERO {
            continue;
        }
        let w = n.dot(ring[0]);
        if ring.iter().any(|p| (n.dot(*p) - w).abs() > 1e-5) {
            continue;
        }
        let mid = geom::centroid(&ring);
        // the face it sits on: in the same group, in the ring's plane, holding the ring's middle
        let near = look.faces_near(m, mid, mid).unwrap_or_default();
        work += near.len() + 1;
        let host = near.into_iter().find(|&id| m.faces.get(&id).is_some_and(|f| f.group == group && !f.outer.is_empty() && m.normal(id).dot(n).abs() > 1.0 - 1e-6 && (n.dot(m.p(f.outer[0])) - w).abs() < 1e-5 && m.contains(id, mid)));
        let Some(host) = host else { continue };
        // drawn as a face inside the host, the ring cuts a hole in it; the piece inside goes (its edges stay, the hole's)
        let keep = m.active_group;
        m.active_group = group;
        let made = m.add_polygon_with(&ring, &mut look);
        m.active_group = keep;
        if look.stale {
            look = crate::model::Lookup::with_faces();
        }
        if let Ok(inner) = made {
            if inner != host && m.faces.get(&host).is_some_and(|f| !f.holes.is_empty()) {
                m.faces.remove(&inner);
                cut += 1;
            }
        }
    }
    cut
}

/// The most faces an import may make in groups and component copies (a group SketchUp copied many times is a copy of
/// its geometry each time, and a component painted differently in different places a copy per paint); past it, groups
/// come across as components (placed, not copied) and a component keeps one copy whatever it is painted.
const MAX_UNFOLDED_FACES: usize = 300_000;
/// The most groups an import may unfold: groups that only hold groups make no faces, so faces alone don't bound them
/// (a 593-byte file of six levels, ten each, made a million; hardening for 0.3.12). Past it, components, as above.
const MAX_UNFOLDED_GROUPS: usize = 20_000;
/// The most groups and placements an import makes in the model: past the groups' budget their parts are placed one by
/// one, and a file can list millions of them (twenty thousand groups of a hundred each). The rest are left out, and the
/// import report says how many.
const MAX_PLACEMENTS: usize = 200_000;
/// How deep placements may nest (a damaged file could loop).
const MAX_NESTING: usize = 64;

/// Turns the file's definitions and placements into components and groups (see `import`).
struct Build<'f> {
    file: &'f SkpFile,
    /// components made so far: (the file's definition, the paint its default faces take) -> component
    defs: HashMap<(u32, Option<u32>), Id>,
    /// whether a definition has faces left at the default anywhere inside (so a placement's paint matters)
    needs: HashMap<u32, bool>,
    /// faces made in components and unfolded groups
    faces: usize,
    /// the model's own placements (a group unfolded or a component placed, at the top: what `placed` reports)
    placed: usize,
    /// groups unfolded so far (see `MAX_UNFOLDED_GROUPS`)
    groups: usize,
    /// groups and placements made in the model so far, and those left out past `MAX_PLACEMENTS`
    made: usize,
    left_out: usize,
    /// what the import has put in each group (see `Weld`)
    welds: HashMap<Id, Weld>,
    /// the definitions being unfolded, outermost first: one met again is a loop in the file, and is not unfolded again
    path: Vec<u32>,
    /// the group or component made for each placement (by its id in the file), for the scenes that hide placements
    placements: HashMap<u32, Id>,
}

impl Build<'_> {
    /// A tag the file names (by map index), recorded on `m` with SketchUp's visibility; None for the default tag.
    fn tag(&self, m: &mut Model, layer: u32) -> Option<String> {
        let (name, hidden) = self.file.layers.get(&layer)?;
        m.tags.entry(name.clone()).or_insert(!*hidden);
        Some(name.clone())
    }

    /// A list's untagged faces (with its loose lines), and its faces on each tag: SketchCraft tags groups and
    /// components, not faces, so faces drawn on a tag come across in a group of their own carrying it.
    fn split(&self, e: &Entities) -> (Entities, Vec<(u32, Entities)>) {
        let mut plain = Entities::default();
        let mut tagged: BTreeMap<u32, Entities> = BTreeMap::new();
        for l in &e.lines {
            if self.file.layers.contains_key(&l.layer) {
                tagged.entry(l.layer).or_default().lines.push(l.clone());
            } else {
                plain.lines.push(l.clone());
            }
        }
        for f in &e.faces {
            if self.file.layers.contains_key(&f.layer) {
                tagged.entry(f.layer).or_default().faces.push(f.clone());
            } else {
                plain.faces.push(f.clone());
            }
        }
        (plain, tagged.into_iter().collect())
    }

    /// Fill a list's faces into `m` (inside `parent`, at `t`): the untagged ones in `parent` itself, the tagged ones in
    /// a group per tag inside it.
    fn fill_into(&mut self, m: &mut Model, e: &Entities, parent: Id, t: DMat4, paint: Option<u32>) {
        let file = self.file;
        let (plain, tagged) = self.split(e);
        let mut tmp = Model::default();
        self.faces += fill(&mut tmp, &plain, file, paint);
        merge_into(m, &tmp, parent, t, self.welds.entry(parent).or_default());
        for (layer, ents) in tagged {
            let Some(name) = self.tag(m, layer) else { continue };
            let gid = m.new_id();
            m.groups.insert(gid, crate::model::Group { name: name.clone(), parent: Some(parent), tag: Some(name), ..Default::default() });
            let mut tmp = Model::default();
            self.faces += fill(&mut tmp, &ents, file, paint);
            merge_into(m, &tmp, gid, t, self.welds.entry(gid).or_default());
        }
    }

    /// A group: SketchUp's own groups, and components that hold only other placements (wrappers such as a whole bed)
    fn is_group(&self, key: u32) -> bool {
        self.file.definitions.get(&key).is_some_and(|(n, e)| n.starts_with("Group#") || (e.faces.is_empty() && !e.instances.is_empty()))
    }

    fn needs_paint(&mut self, key: u32, depth: usize) -> bool {
        if let Some(&n) = self.needs.get(&key) {
            return n;
        }
        self.needs.insert(key, false); // a loop in a damaged file ends here
        let Some((_, e)) = self.file.definitions.get(&key) else { return false };
        let mats = &self.file.materials;
        let mut n = e.faces.iter().any(|f| !mats.contains_key(&f.material) && !mats.contains_key(&f.back));
        if !n && depth < MAX_NESTING {
            let kids: Vec<u32> = e.instances.iter().enumerate().filter(|(i, _)| !e.instance_materials.get(*i).is_some_and(|k| mats.contains_key(k))).map(|(_, (c, _))| *c).collect();
            n = kids.into_iter().any(|c| self.needs_paint(c, depth + 1));
        }
        self.needs.insert(key, n);
        n
    }

    /// The component for a definition with the faces left at the default painted `paint`.
    fn component(&mut self, m: &mut Model, key: u32, paint: Option<u32>, depth: usize) -> Option<Id> {
        crate::deadline::poll();
        // a copy per paint only while the import is within its budget; past it, the one copy there is (or an unpainted one)
        let paint = paint.filter(|_| self.needs_paint(key, depth)).filter(|p| self.faces < MAX_UNFOLDED_FACES || self.defs.contains_key(&(key, Some(*p))));
        if let Some(&id) = self.defs.get(&(key, paint)) {
            return Some(id);
        }
        let file = self.file;
        let (label, ents) = file.definitions.get(&key)?;
        let id = m.new_id();
        self.defs.insert((key, paint), id);
        let label = if label.is_empty() { format!("Component {}", self.defs.len()) } else { label.clone() };
        m.definitions.insert(id, Definition { name: label, model: Default::default(), attrs: Default::default(), source: None, cuts: false, face_me: false, cut: None });
        let mut dm = Model::default();
        let (plain, tagged) = self.split(ents);
        self.faces += fill(&mut dm, &plain, file, paint);
        for (layer, part) in tagged {
            let Some(name) = self.tag(&mut dm, layer) else { continue };
            let gid = dm.begin_group(name.clone());
            dm.groups.get_mut(&gid).unwrap().tag = Some(name);
            self.faces += fill(&mut dm, &part, file, paint);
            dm.active_group = None;
        }
        if depth < MAX_NESTING {
            for (i, (child, t)) in ents.instances.iter().enumerate() {
                let own = ents.instance_materials.get(i).copied().filter(|k| file.materials.contains_key(k)).or(paint);
                if let Some(cid) = self.component(m, *child, own, depth + 1) {
                    let tag = self.tag(&mut dm, ents.instance_layers.get(i).copied().unwrap_or(0));
                    let iid = dm.new_id();
                    let s = DMat4::from_scale(DVec3::splat(INCH));
                    dm.instances.insert(iid, Instance { parent: None, def: cid, name: "part".into(), transform: s * *t * s.inverse(), tag, hidden: ents.instance_hidden.get(i).copied().unwrap_or(false), attrs: Default::default() });
                }
            }
        }
        for (k, v) in &dm.tags {
            m.tags.entry(k.clone()).or_insert(*v);
        }
        // materials live on the document too, so the app can show their images
        for (k, mat) in &dm.materials {
            m.materials.entry(k.clone()).or_insert(mat.clone());
        }
        m.definitions.get_mut(&id).unwrap().model = std::sync::Arc::new(dm);
        Some(id)
    }

    /// Remember what a placement became, so a scene that hides it by its id in the file can find it (0: no id).
    fn note_placement(&mut self, entity: u32, id: Id) {
        if entity != 0 {
            self.placements.insert(entity, id);
        }
    }

    /// A placement of `key` at `t` (metres, in the model) inside group `parent`: a group unfolded there, or a component
    /// placed there.
    fn place(&mut self, m: &mut Model, key: u32, t: DMat4, parent: Id, paint: Option<u32>, layer: u32, hidden: bool, entity: u32, depth: usize) {
        crate::deadline::poll();
        if self.made >= MAX_PLACEMENTS {
            self.left_out += 1;
            return;
        }
        self.made += 1;
        let file = self.file;
        let Some((label, ents)) = file.definitions.get(&key) else { return };
        let tag = self.tag(m, layer);
        let unfold = self.is_group(key) && depth < MAX_NESTING && self.faces < MAX_UNFOLDED_FACES && self.groups < MAX_UNFOLDED_GROUPS && !self.path.contains(&key);
        if unfold {
            self.groups += 1;
            self.path.push(key);
            let gid = m.new_id();
            let name = if label.starts_with("Group#") || label.is_empty() { "Group".to_string() } else { label.clone() };
            // the group keeps the placement's axes, as SketchUp's do (editing it draws on them)
            let (o, x, y) = (t.w_axis.truncate(), t.x_axis.truncate().normalize_or_zero(), t.y_axis.truncate().normalize_or_zero());
            let axes = (x.length() > 0.5 && y.length() > 0.5 && x.dot(y).abs() < 1e-6).then(|| [o.to_array(), x.to_array(), y.to_array()]);
            m.groups.insert(gid, crate::model::Group { name, parent: Some(parent), axes, tag, hidden, ..Default::default() });
            self.note_placement(entity, gid);
            self.placed += (depth == 0) as usize;
            self.fill_into(m, ents, gid, t, paint);
            let s = DMat4::from_scale(DVec3::splat(INCH));
            for (i, (child, ct)) in ents.instances.iter().enumerate() {
                let own = ents.instance_materials.get(i).copied().filter(|k| file.materials.contains_key(k)).or(paint);
                self.place(m, *child, t * s * *ct * s.inverse(), gid, own, ents.instance_layers.get(i).copied().unwrap_or(0), ents.instance_hidden.get(i).copied().unwrap_or(false), ents.instance_ids.get(i).copied().unwrap_or(0), depth + 1);
            }
            self.path.pop();
            return;
        }
        if let Some(cid) = self.component(m, key, paint, depth) {
            let iid = m.new_id();
            let name = if label.is_empty() { "part".to_string() } else { label.clone() };
            m.instances.insert(iid, Instance { parent: Some(parent), def: cid, name, transform: t, tag, hidden, attrs: Default::default() });
            self.note_placement(entity, iid);
            self.placed += (depth == 0) as usize;
        }
    }
}

#[derive(Debug, Default)]
pub struct ImportSummary {
    pub version: String,
    pub faces: usize,
    pub components: usize,
    pub placed: usize,
    pub group: Id,
    /// dimensions and text labels made from the file's annotations
    pub dimensions: usize,
    pub labels: usize,
    /// annotation records found but not imported (not attached to anything we read; text labels)
    pub skipped_annotations: usize,
    /// imported dimensions with both ends attached to the imported geometry, and the rest (an end on nothing within
    /// `ATTACH_TOL`, or past the work budget), which keep fixed points
    pub dimensions_attached: usize,
    pub dimensions_unattached: usize,
    /// of the skipped annotations, screen texts (fixed to the window, so with no place in the model)
    pub screen_texts: usize,
    /// dimensions left out because SketchUp hides their tag
    pub hidden_dimensions: usize,
    /// placed parts left out past the most one import makes (`MAX_PLACEMENTS`)
    pub parts_left_out: usize,
    /// openings cut where a hole-shaped component sits on a face (`cut_glued_openings`)
    pub openings_cut: usize,
    /// the view the file was saved with, placed like the model (metres): eye, target, field of view (degrees)
    pub camera: Option<([f64; 3], [f64; 3], f64)>,
    /// section planes brought across (the model's own, when it has just one, is made active, so a saved cut comes in cut)
    pub sections: usize,
    /// section planes left out: past the most one import makes (`MAX_OWN_SECTIONS`, `MAX_NESTED_SECTIONS`), or not usable
    pub sections_left_out: usize,
    /// the file's scenes that came across as saved views
    pub scenes: usize,
    /// of those, the ones whose tag visibility was left out (the file's scenes share a size budget for it; #580)
    pub scenes_without_tags: usize,
    /// of those, the ones that hide something SketchCraft can't hide in a scene: a part inside a shared component
    pub scenes_hiding_parts: usize,
    /// of those, the ones that cut with a section plane inside a group or component, which come in uncut
    pub scenes_cutting_parts: usize,
    /// the words of the text labels left out (the first `MAX_LISTED_LABELS`), so they can be added by hand
    pub skipped_labels: Vec<String>,
    /// what came across and what did not, for the person to read (the app's report after an import)
    pub report: ImportReport,
}

/// What an import brought across (counts) and what it left out, each with the reason. The faces, components, placed
/// parts, dimensions and labels are in `ImportSummary` itself; this holds the rest and the list of what was left out.
#[derive(Debug, Default, Clone)]
pub struct ImportReport {
    /// loose lines (edges no face uses)
    pub lines: usize,
    /// materials found in the file, and how many of them hold a picture, and how many of those pictures came across
    pub materials: usize,
    pub textured_materials: usize,
    pub textures: usize,
    pub skipped: Vec<ReportSkip>,
}

/// One kind of thing the import left out (or only half brought across).
#[derive(Debug, Clone, PartialEq)]
pub struct ReportSkip {
    /// what it is, in a few words ("text labels")
    pub what: String,
    /// how many (none: the file has some but they can't be counted)
    pub count: Option<usize>,
    /// why
    pub why: String,
    /// names or words from the file, a few of them (data from the file, not ours)
    pub items: Vec<String>,
}

/// The report for an import: counts, and one entry for each kind of thing left out (see `ReportSkip`).
fn build_report(file: &SkpFile, s: &ImportSummary, dims_skipped: usize, texts: usize) -> ImportReport {
    let ents = || file.roots.iter().chain(file.definitions.values().map(|d| &d.1));
    let mut r = ImportReport {
        lines: ents().map(|e| e.lines.len()).sum(),
        materials: file.materials.len(),
        textured_materials: file.textured.len(),
        textures: file.textures.len(),
        skipped: Vec::new(),
    };
    let mut skip = |what: &str, count: Option<usize>, why: &str, items: Vec<String>| {
        // whatever the file's words are, the report stays one a person (or an agent) can read
        let items = items.iter().take(MAX_LISTED_LABELS).map(|i| i.chars().take(MAX_LISTED_CHARS).collect()).collect();
        r.skipped.push(ReportSkip { what: what.into(), count, why: why.into(), items })
    };
    // pictures that could not be read: each kept its material's color
    let mut lost: Vec<String> = file.textured.iter().filter(|k| !file.textures.contains_key(k)).filter_map(|k| file.materials.get(k).map(|m| m.0.clone())).collect();
    lost.sort();
    if !lost.is_empty() {
        let said = crate::safety::peek_skipped();
        let items = if said.is_empty() { lost.clone() } else { said };
        skip("textures", Some(lost.len()), "the picture is missing, too big or can't be read, so the material keeps its color", items);
    }
    let labels = texts;
    if labels > 0 {
        skip("text labels", Some(labels), "SketchUp text isn't placed in the model yet; the words are listed so you can add them by hand", s.skipped_labels.clone());
    }
    if s.screen_texts > 0 {
        skip("screen texts", Some(s.screen_texts), "SketchUp pins them to its window; they are set above the model as labels instead", Vec::new());
    }
    if dims_skipped > 0 {
        skip("dimensions", Some(dims_skipped), "an end sits on geometry that wasn't read, so they can't be placed", Vec::new());
    }
    if s.scenes_hiding_parts > 0 {
        skip("scene hidden parts", Some(s.scenes_hiding_parts), "these scenes hide parts that sit inside a component shared by several placements; SketchCraft hides whole groups and components per scene, so those parts stay shown", Vec::new());
    }
    if s.scenes_cutting_parts > 0 {
        skip("scene section cuts", Some(s.scenes_cutting_parts), "these scenes cut only one group or component; a section plane here cuts the whole model, so those cuts are left off", Vec::new());
    }
    if s.scenes_without_tags > 0 {
        skip("scene tag visibility", Some(s.scenes_without_tags), "the file has so many tags and scenes that these scenes came in with their cameras but not which tags they show; showing them leaves your tags as they are", Vec::new());
    }
    if s.parts_left_out > 0 {
        skip("placed parts", Some(s.parts_left_out), "the file places more parts than one import brings in; the first ones came across", Vec::new());
    }
    if s.sections_left_out > 0 {
        skip("section planes", Some(s.sections_left_out), "one import brings in at most 200 of the model's own and 200 from inside groups and components, and none that is damaged or impossibly far away", Vec::new());
    }
    if s.hidden_dimensions > 0 {
        skip("dimensions on hidden tags", Some(s.hidden_dimensions), "SketchUp hides their tags; SketchCraft's dimensions can't be tagged, so they are left out rather than shown", Vec::new());
    }
    if s.dimensions_unattached > 0 {
        skip("dimension ends", Some(s.dimensions_unattached), "they sit on nothing that came across, so those dimensions keep fixed points and don't follow edits", Vec::new());
    }
    // the default tag is always there; any other one is the person's
    let tags: Vec<String> = file.tags.iter().filter(|t| !t.is_empty() && t.as_str() != "Layer0").cloned().collect();
    if !tags.is_empty() && file.layers.is_empty() {
        skip("tags", Some(tags.len()), "SketchUp tags (layers) aren't imported yet, so everything lands untagged", tags.into_iter().take(MAX_LISTED_LABELS).collect());
    }
    r
}

/// How near (metres) a dimension's end must be to a vertex or an edge to attach to it: SketchUp's own tolerance,
/// a thousandth of an inch.
pub const ATTACH_TOL: f64 = 0.001 * INCH;
/// The most work (vertices and edges looked at) attaching one file's dimensions may take; the ends past it stay free.
const ATTACH_WORK: usize = 50_000_000;
/// Skipped labels listed by their words in the summary.
const MAX_LISTED_LABELS: usize = 50;
/// The most characters of each thing listed in the report.
const MAX_LISTED_CHARS: usize = 2_000;

/// About how many vertices and edges `Model::anchor_near` looks at: the model's own and each placed definition's.
fn geometry_size(m: &Model) -> usize {
    let own = m.vertices.len() + m.edges.len();
    m.instances.values().fold(own, |n, i| n.saturating_add(m.definitions.get(&i.def).map_or(0, |d| d.model.vertices.len() + d.model.edges.len())))
}

/// Add faces and loose lines (inches -> meters) to a model, in bulk. `inherit`: the material a face left at the default
/// takes (the paint on the group or component it is in, SketchUp's way), laid out on SketchUp's default axes.
fn fill(m: &mut Model, e: &Entities, file: &SkpFile, inherit: Option<u32>) -> usize {
    // the material each face shows, and whether it is the face's own (with the face's own texture mapping)
    // SketchCraft's faces have one material; SketchUp's have a front and a back (siding outside, plywood inside is one
    // wall painted both ways, #345). A face painted on one side wears that; one painted on both wears the side that
    // faces away from the middle of the part it is in (the outside of a shed, a roof, a window's glass). The back's own
    // mapping isn't read: it lies in SketchUp's default place. A face with two different materials keeps both: the
    // front on its front and the back on `back_material`.
    let (sum, count) = e.faces.iter().flat_map(|f| f.outer.iter()).fold((DVec3::ZERO, 0usize), |(s, n), p| (s + *p, n + 1));
    let middle = if count > 0 { sum / count as f64 } else { DVec3::ZERO };
    let outward = |f: &SkpFace| {
        let c = f.outer.iter().fold(DVec3::ZERO, |s, p| s + *p) / f.outer.len().max(1) as f64;
        f.normal.dot(c - middle) >= 0.0
    };
    let shown = |f: &SkpFace| {
        let (front, back) = (file.materials.contains_key(&f.material), file.materials.contains_key(&f.back));
        if front && (!back || f.material == f.back || outward(f)) {
            (Some(f.material), true)
        } else if back {
            (Some(f.back), false)
        } else {
            (inherit.filter(|k| file.materials.contains_key(k)), false)
        }
    };
    // a face painted differently on its two sides keeps the side that faces away from the middle as its look (above) and
    // the other as its back material
    let back_of = |f: &SkpFace| {
        let both = file.materials.contains_key(&f.material) && file.materials.contains_key(&f.back) && f.material != f.back;
        both.then(|| if outward(f) { f.back } else { f.material })
    };
    let mut keys: HashMap<u32, String> = HashMap::new();
    for f in &e.faces {
        for mat in [shown(f).0, back_of(f)].into_iter().flatten() {
            if keys.contains_key(&mat) {
                continue;
            }
            if let Some((name, rgb)) = file.materials.get(&mat) {
                let key = format!("skp:{name}");
                let texture = file.textures.get(&mat).map(|t| crate::model::Texture { data: t.data.clone(), width: t.tile, height: t.tile * t.aspect, project: None, origin: None });
                m.materials.entry(key.clone()).or_insert(crate::model::Material { color: *rgb, texture, opacity: file.alphas.get(&mat).copied().unwrap_or(1.0), ..Default::default() });
                keys.insert(mat, key);
            }
        }
    }
    let group = m.active_group;
    let mut mesh = crate::mesh::Mesh::new(m, group);
    let mut unplaced = 0usize;
    for f in &e.faces {
        let outer: Vec<DVec3> = f.outer.iter().map(|p| *p * INCH).collect();
        let holes: Vec<Vec<DVec3>> = f.holes.iter().map(|h| h.iter().map(|p| *p * INCH).collect()).collect();
        // a textured face keeps its picture's place at each corner, in its own definition's space, so the picture turns
        // and moves with every placement of the component (SketchUp's axes and the face's own mapping, `texture_map`)
        let (mat, own) = shown(f);
        let key = mat.and_then(|k| keys.get(&k).cloned());
        mesh.back = back_of(f).and_then(|k| keys.get(&k).cloned());
        match mat.and_then(|k| file.textures.get(&k)).map(|t| (t.tile, t.tile * t.aspect)) {
            Some(tile) => {
                let map = texture_map(f.normal, if own { f.map } else { None }, tile);
                // one odd size or mapping (a picture tile a few microns wide) would put an absurd number in the model
                // and refuse the whole file: that face keeps its material and loses only its picture's placement
                if outer.iter().chain(holes.iter().flatten()).all(|p| map(*p).iter().all(|u| crate::model::sane32(*u))) {
                    mesh.face_with(&outer, &holes, key, Some(&map), f.hidden);
                } else {
                    unplaced += 1;
                    mesh.face_with(&outer, &holes, key, None, f.hidden);
                }
            }
            None => mesh.face_with(&outer, &holes, key, None, f.hidden),
        }
    }
    for l in &e.lines {
        mesh.line_flagged(l.a * INCH, l.b * INCH, l.soft, l.hidden);
    }
    if unplaced > 0 {
        crate::safety::note_skipped(&format!("the picture on {unplaced} face{}", if unplaced == 1 { "" } else { "s" }), "had a size or placement too extreme to use, so the face keeps its material without the picture");
    }
    mesh.finish().0
}

/// The axes SketchUp lays a face's picture along by default (and its mapping's (a, b) are measured on): on a face
/// that looks up or down, red and green; on any other, level along the face (blue x the normal) and up it.
pub fn texture_axes(n: DVec3) -> (DVec3, DVec3) {
    let n = n.normalize_or_zero();
    if n.z.abs() > 0.999 {
        return (DVec3::X, DVec3::Y);
    }
    let u = DVec3::Z.cross(n).normalize();
    (u, n.cross(u))
}

/// Where a point (metres, in the face's own definition) lands on the picture, in tiles: SketchUp's axes for the face's
/// plane, then its mapping when the file gives one (in inches; see `TexRec`), over the tile's size (metres).
///
/// The file's mapping takes a point of the picture to the face, so a point of the face goes back through its inverse
/// (#343). Read the other way, the picture sat shifted: on the Rustic Pine Bed 96 of 101 mapped faces crossed a tile's
/// edge (and its white seam), inverted 18, as SketchUp shows them.
pub fn texture_map(normal: DVec3, map: Option<[f64; 9]>, tile: (f64, f64)) -> impl Fn(DVec3) -> [f32; 2] {
    let (u_ax, v_ax) = texture_axes(normal);
    let m = map
        .and_then(|m| {
            let a = glam::DMat3::from_cols_array(&m);
            let d = a.determinant();
            (d.is_finite() && d.abs() > 1e-12).then(|| a.inverse().to_cols_array())
        })
        .unwrap_or([1.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 1.0]);
    let (w, h) = (tile.0.max(1e-9), tile.1.max(1e-9));
    move |p: DVec3| {
        let (a, b) = (p.dot(u_ax) / INCH, p.dot(v_ax) / INCH);
        let q = a * m[2] + b * m[5] + m[8];
        let q = if q.abs() > 1e-9 { q } else { 1.0 };
        let u = (a * m[0] + b * m[3] + m[6]) / q;
        let v = (a * m[1] + b * m[4] + m[7]) / q;
        [(u * INCH / w) as f32, (v * INCH / h) as f32]
    }
}

/// Copy a model's geometry into `m` under group `gid`, transformed.
/// The vertices and edges an import has put in one group, by place and by ends: what `vertex_in` and `edge` would find,
/// without going over the whole model for each one (an import of 20,000 faces took 30 s that way; #187 hardening).
#[derive(Default)]
struct Weld {
    vertices: HashMap<[i64; 3], Id>,
    edges: HashMap<(Id, Id), Id>,
}

impl Weld {
    fn vertex(&mut self, m: &mut Model, p: DVec3, gid: Id) -> Id {
        let key = (p / crate::model::WELD).round().to_array().map(|x| x as i64);
        *self.vertices.entry(key).or_insert_with(|| {
            let id = m.new_id();
            m.vertices.insert(id, crate::model::Vertex { p, group: Some(gid) });
            id
        })
    }

    fn edge(&mut self, m: &mut Model, a: Id, b: Id, gid: Id) -> Id {
        *self.edges.entry((a.min(b), a.max(b))).or_insert_with(|| {
            let id = m.new_id();
            m.edges.insert(id, Edge { a, b, group: Some(gid), ..Default::default() });
            id
        })
    }
}

/// Copy a model's geometry into `m` under group `gid`, transformed. `weld`: what this import has put in `gid` so far.
fn merge_into(m: &mut Model, src: &Model, gid: Id, t: DMat4, weld: &mut Weld) {
    let mut map: HashMap<Id, Id> = HashMap::new();
    for (&k, v) in &src.vertices {
        crate::deadline::poll();
        map.insert(k, weld.vertex(m, t.transform_point3(v.p), gid));
    }
    for e in src.edges.values() {
        let id = weld.edge(m, map[&e.a], map[&e.b], gid);
        let ne: &mut Edge = m.edges.get_mut(&id).unwrap();
        ne.soft = e.soft;
        ne.hidden |= e.hidden;
    }
    for (k, mat) in &src.materials {
        m.materials.entry(k.clone()).or_insert(mat.clone());
    }
    // a mirroring placement (a left leg copied from a right one) turns faces inside out: their loops are reversed back
    let mirrored = t.determinant() < 0.0;
    let ring = |r: &Vec<Id>| -> Vec<Id> {
        let mut v: Vec<Id> = r.iter().map(|v| map[v]).collect();
        if mirrored {
            v.reverse();
        }
        v
    };
    let corners = |r: &Vec<[f32; 2]>| -> Vec<[f32; 2]> {
        let mut v = r.clone();
        if mirrored {
            v.reverse();
        }
        v
    };
    for f in src.faces.values() {
        let face = Face {
            outer: ring(&f.outer),
            holes: f.holes.iter().map(ring).collect(),
            material: f.material.clone(),
            back_material: f.back_material.clone(),
            group: Some(gid),
            hidden: f.hidden,
            tex: None,
            uv: f.uv.as_ref().map(|u| crate::model::FaceUv { outer: corners(&u.outer), holes: u.holes.iter().map(corners).collect() }),
            vcol: None,
            uv2: None,
        };
        // its edges (the source listed them; any it didn't are made), then the face, as `insert_face` does
        for l in face.loops().cloned().collect::<Vec<_>>() {
            for i in 0..l.len() {
                weld.edge(m, l[i], l[(i + 1) % l.len()], gid);
            }
        }
        let id = m.new_id();
        m.faces.insert(id, face);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn section_plane_becomes_a_point_and_normal() {
        // the plane z = 60 inches (0*x + 0*y + 1*z - 60 = 0), imported at the origin, is a cut at z = 60 in -> metres
        let (origin, normal) = section_from_plane([0.0, 0.0, 1.0, -60.0], DVec3::ZERO);
        assert!((origin - DVec3::new(0.0, 0.0, 60.0 * INCH)).length() < 1e-9, "{origin:?}");
        assert!((normal.normalize() - DVec3::Z).length() < 1e-9, "{normal:?}");
        // and placed with an offset
        let (origin, _) = section_from_plane([1.0, 0.0, 0.0, 0.0], DVec3::new(1.0, 2.0, 3.0));
        assert!((origin - DVec3::new(1.0, 2.0, 3.0)).length() < 1e-9, "{origin:?}");
    }

    /// A file whose model places `placements`, with these definitions: (key, name, section planes, placements).
    fn sections_file(roots: Entities, defs: Vec<(u32, &str, Vec<[f64; 4]>, Vec<(u32, DMat4)>)>) -> SkpFile {
        let mut f = SkpFile { roots: vec![roots], ..Default::default() };
        for (key, name, sections, instances) in defs {
            f.definitions.insert(key, (name.into(), Entities { sections, instances, ..Default::default() }));
        }
        f
    }
    fn inches(x: f64, y: f64, z: f64) -> DMat4 {
        DMat4::from_translation(DVec3::new(x, y, z))
    }
    /// how far (signed, metres) `p` is from the plane
    fn off(s: &crate::model::SectionPlane, p: DVec3) -> f64 {
        (p - DVec3::from(s.origin)).dot(DVec3::from(s.normal))
    }

    /// A section plane inside a component inside a group lands where SketchUp shows it, once for each placement, and is
    /// switched off (#831).
    #[test]
    fn section_planes_inside_components_are_placed_with_them() {
        // z = 10 in the cabinet, 5 up in the group, which stands 100 along x and is placed again 40 higher
        let f = sections_file(
            Entities { instances: vec![(2, inches(100.0, 0.0, 0.0)), (2, inches(0.0, 0.0, 40.0))], ..Default::default() },
            vec![(1, "Cabinet", vec![[0.0, 0.0, 1.0, -10.0]], vec![]), (2, "Group#1", vec![], vec![(1, inches(0.0, 0.0, 5.0))])],
        );
        let mut m = Model::default();
        let at = DVec3::new(1.0, 2.0, 3.0);
        let s = import_parsed(&mut m, f, at, "x").unwrap();
        assert_eq!((s.sections, s.sections_left_out, m.sections.len()), (2, 0, 2));
        assert!(m.active_sections.is_empty(), "a component's own cut must not cut the whole model");
        assert_eq!(m.sections[0].name, "Section 1 (Cabinet)");
        for (sec, z) in m.sections.iter().zip([15.0, 55.0]) {
            assert!(off(sec, at + DVec3::Z * z * INCH).abs() < 1e-9, "{sec:?}");
            assert!((DVec3::from(sec.normal) - DVec3::Z).length() < 1e-9, "{sec:?}");
        }
    }

    /// Turned, stretched and mirrored placements: points on the plane stay on it, and points in front stay in front.
    #[test]
    fn a_nested_section_plane_follows_a_turned_stretched_or_mirrored_placement() {
        let plane = [1.0, 2.0, 0.5, -30.0];
        let (origin, n) = section_from_plane(plane, DVec3::ZERO);
        let n = n.normalize();
        for t in [
            DMat4::from_rotation_z(0.7) * DMat4::from_rotation_x(1.1),
            DMat4::from_scale(DVec3::new(3.0, 0.5, 1.0)),
            inches(9.0, 8.0, 7.0) * DMat4::from_scale(DVec3::new(-1.0, 1.0, 1.0)),
        ] {
            let f = sections_file(Entities { instances: vec![(1, t)], ..Default::default() }, vec![(1, "Part", vec![plane], vec![])]);
            let mut m = Model::default();
            import_parsed(&mut m, f, DVec3::ZERO, "x").unwrap();
            // `t` is in inches: the same map on metres
            let to = |p: DVec3| t.transform_point3(p / INCH) * INCH;
            let side = n.any_orthonormal_vector();
            assert!(off(&m.sections[0], to(origin)).abs() < 1e-9 && off(&m.sections[0], to(origin + side)).abs() < 1e-9, "on the plane");
            assert!(off(&m.sections[0], to(origin + n)) > 0.0, "the same side");
        }
        // a placement squashed flat has no plane to give
        assert!(placed_section(plane, DMat4::from_scale(DVec3::new(1.0, 1.0, 0.0))).is_none());
    }

    /// The model's own single plane still cuts on opening when a component has one too.
    #[test]
    fn the_models_own_section_plane_stays_the_active_one() {
        let f = sections_file(
            Entities { sections: vec![[0.0, 0.0, 1.0, -60.0]], instances: vec![(1, DMat4::IDENTITY)], ..Default::default() },
            vec![(1, "Part", vec![[1.0, 0.0, 0.0, 0.0]], vec![])],
        );
        let mut m = Model::default();
        assert_eq!(import_parsed(&mut m, f, DVec3::ZERO, "x").unwrap().sections, 2);
        assert_eq!(m.active_sections, vec![m.sections[0].id]);
        assert_eq!(m.sections[0].name, "Section 1");
    }

    /// A component's plane that lies on the model's own is not a second one; the same plane facing the other way is.
    #[test]
    fn a_nested_section_plane_on_the_models_own_is_not_doubled() {
        let f = sections_file(
            Entities { sections: vec![[0.0, 0.0, 1.0, -60.0]], instances: vec![(1, inches(0.0, 0.0, 50.0))], ..Default::default() },
            vec![(1, "Part", vec![[0.0, 0.0, 2.0, -20.0], [0.0, 0.0, -1.0, 10.0]], vec![])],
        );
        let mut m = Model::default();
        assert_eq!(import_parsed(&mut m, f, DVec3::new(0.0, 0.0, 7.0), "x").unwrap().sections, 2);
        assert_eq!(m.sections[1].normal, [0.0, 0.0, -1.0]);
        assert_eq!(m.active_sections, vec![m.sections[0].id]);
    }

    /// Planes that coincide come in once, the rest stop at a limit the report tells of, and a loop or a file that fans out
    /// ends.
    #[test]
    fn nested_section_planes_are_bounded() {
        let part = || (1, "Part", vec![[0.0, 0.0, 1.0, 0.0]], vec![]);
        // a floor of 500 at one height: one plane
        let row = Entities { instances: (0..500).map(|i| (1, inches(i as f64, 0.0, 0.0))).collect(), ..Default::default() };
        assert_eq!(import_parsed(&mut Model::default(), sections_file(row, vec![part()]), DVec3::ZERO, "x").unwrap().sections, 1);
        // a stack of 500
        let stack = Entities { instances: (0..500).map(|i| (1, inches(0.0, 0.0, i as f64))).collect(), ..Default::default() };
        let s = import_parsed(&mut Model::default(), sections_file(stack, vec![part()]), DVec3::ZERO, "x").unwrap();
        assert_eq!((s.sections, s.sections_left_out), (MAX_NESTED_SECTIONS, 500 - MAX_NESTED_SECTIONS));
        assert!(s.report.skipped.iter().any(|k| k.what == "section planes" && k.count == Some(300)));
        // a component that holds itself, and twelve levels of ten each (a million million placements)
        let mut defs = vec![(1, "Loop", vec![[0.0, 0.0, 1.0, 0.0]], vec![(1, inches(0.0, 0.0, 1.0))])];
        defs.extend((2..14).map(|k| (k, "Fan", vec![], (0..10).map(|i| (k - 1, inches(0.0, 0.0, i as f64))).collect())));
        let f = sections_file(Entities { instances: vec![(13, DMat4::IDENTITY)], ..Default::default() }, defs);
        let t = std::time::Instant::now();
        let mut n = NestedSections::new(&f);
        n.walk(13, DMat4::IDENTITY);
        assert!(n.found.len() <= MAX_NESTED_SECTIONS && n.visits <= MAX_SECTION_VISITS);
        assert!(t.elapsed().as_secs() < 5, "{:?}", t.elapsed());
    }

    /// A small file can't make the search long: thousands of planes in a component placed thousands of times (it was 22 s
    /// for 78 KB), whether they differ or all coincide; nor bring in thousands of the model's own; and one impossibly far
    /// away is left out, not the whole file refused (0.3.25 security round 1).
    #[test]
    fn section_plane_work_is_bounded() {
        for same in [false, true] {
            let planes = (0..10_000).map(|i| [0.0, 0.0, 1.0, if same { 0.0 } else { -(i as f64) }]).collect();
            let f = sections_file(Entities { instances: (0..5_000).map(|i| (1, inches(i as f64, 0.0, 0.0))).collect(), ..Default::default() }, vec![(1, "Part", planes, vec![])]);
            let mut n = NestedSections::new(&f);
            let t = std::time::Instant::now();
            for (key, at) in &f.roots[0].instances {
                n.walk(*key, *at);
            }
            assert!(n.looks <= MAX_SECTION_LOOKS && n.left_out > 1_000_000, "{} {}", n.looks, n.left_out);
            assert!(t.elapsed().as_secs() < 5, "{:?}", t.elapsed());
        }
        let far = |d: f64| [0.0, 0.0, 1.0, d];
        let mut m = Model::default();
        let s = import_parsed(&mut m, sections_file(Entities { sections: vec![far(1e300), [1e200, 0.0, 0.0, 0.0], [0.0; 4], far(-5.0)], ..Default::default() }, vec![]), DVec3::ZERO, "x").unwrap();
        assert_eq!((m.sections.len(), s.sections_left_out), (1, 3));
        assert_eq!(m.sections[0].normal, [0.0, 0.0, 1.0]);
        assert!(m.check_sane().is_ok());
        let mut m = Model::default();
        let s = import_parsed(&mut m, sections_file(Entities { sections: (0..5_000).map(|i| far(-(i as f64))).collect(), ..Default::default() }, vec![]), DVec3::ZERO, "x").unwrap();
        assert_eq!((m.sections.len(), s.sections_left_out), (MAX_OWN_SECTIONS, 5_000 - MAX_OWN_SECTIONS));
    }

    /// Names are copied onto every placement, group and face, so a long one is cut before that (0.3.25 security round 3).
    #[test]
    fn long_names_are_cut_before_they_are_copied() {
        let long = |c: &str| c.repeat(60_000);
        let mut f = sections_file(Entities { instances: (0..2_000).map(|i| (1, inches(i as f64, 0.0, 0.0))).collect(), instance_layers: vec![7; 2_000], ..Default::default() }, vec![]);
        let square = [[0.0, 0.0], [10.0, 0.0], [10.0, 10.0], [0.0, 10.0]].map(|[x, y]| DVec3::new(x, y, 0.0)).to_vec();
        let face = SkpFace { outer: square, material: 3, normal: DVec3::Z, ..Default::default() };
        f.definitions.insert(1, (long("é"), Entities { faces: vec![face], ..Default::default() }));
        f.layers.insert(7, (long("t"), false));
        f.materials.insert(3, (long("m"), [1.0, 0.0, 0.0]));
        let mut m = Model::default();
        import_parsed(&mut m, f, DVec3::ZERO, "x").unwrap();
        assert_eq!(m.instances.len(), 2_000);
        assert!(m.instances.values().all(|i| i.name.chars().count() == MAX_NAME && i.tag.as_ref().is_some_and(|t| t.len() == MAX_NAME)));
        // a material's key is its name after "skp:"
        assert!(m.tags.keys().chain(m.materials.keys()).all(|k| k.trim_start_matches("skp:").len() <= MAX_NAME));
        assert!(m.size_estimate() < 5_000_000, "{}", m.size_estimate());
        // tags the reader couldn't number are listed in the report, and so is the file's version
        let f = SkpFile { tags: (0..60).map(|i| format!("{i}{}", long("t"))).collect(), version: long("v"), roots: vec![Entities::default()], ..Default::default() };
        let s = import_parsed(&mut Model::default(), f, DVec3::ZERO, "x").unwrap();
        let tags = s.report.skipped.iter().find(|k| k.what == "tags").unwrap();
        assert_eq!((tags.count, tags.items.len()), (Some(60), MAX_LISTED_LABELS));
        assert!(tags.items.iter().all(|t| t.len() == MAX_NAME) && s.version.len() == MAX_NAME);
    }

    #[test]
    fn section_names_from_a_file_are_fit_to_show() {
        let m = Model::default();
        let named = |n: &str| shown_name(n, 60);
        assert_eq!(named(" Garage\u{0}\n\u{202e}cut\u{200b} "), "Garagecut");
        assert_eq!(named("\u{202e}\u{200d}\t"), "");
        assert_eq!(section_name(&m, Some(&"\u{3164}".to_string()), None), "Section 1");
        assert_eq!(named("نمای\u{200c}شرقی"), "نمای\u{200c}شرقی");
        assert_eq!(named(&"x".repeat(500)).len(), 60);
        // a name of 20 million unseen characters, for as many planes as come in
        let long = "\n".repeat(20_000_000);
        let t = std::time::Instant::now();
        assert!((0..400).all(|_| named(&long).is_empty()));
        assert!(t.elapsed().as_secs() < 5, "{:?}", t.elapsed());
    }

    /// The whole import, against the house model from #803, when its path is in SKP_ASHLING. Confirms section planes
    /// come across and one is made active (they were being dropped). Off in CI; a local check with the real file.
    #[test]
    fn ashling_imports_its_section_plane() {
        let Some(path) = std::env::var_os("SKP_ASHLING") else { return };
        let data = std::fs::read(path).expect("read the SKP");
        let mut m = Model::default();
        let summary = import(&mut m, &data, DVec3::ZERO, "Ashling").expect("import");
        // the file has ten named section planes; they must all come across (they were being dropped)
        // (each is in the file twice, the second in a group: once here, #831)
        assert_eq!(summary.sections, 10);
        assert_eq!(m.sections.len(), summary.sections);
        // the scenes that cut with one say which (#830): 17 of the 32
        assert_eq!(m.views.iter().filter(|v| v.section.is_some()).count(), 17);
        for (scene, plane) in [("Basement plan", Some("Section 2")), ("Main Floor plan", Some("Section 1")), ("Garage section", Some("Section 7")), ("Site plan", None)] {
            let v = m.views.iter().find(|v| v.name == scene).unwrap().clone();
            let mut m = m.clone();
            m.apply_view(&v);
            let on: Vec<&str> = m.sections.iter().filter(|s| m.active_sections.contains(&s.id)).map(|s| s.name.as_str()).collect();
            assert_eq!(on, plane.into_iter().collect::<Vec<_>>(), "{scene}");
            assert_eq!(m.sections.len(), 10, "{scene}: the plane there is, not another");
        }
        // with several, none is forced active (that's the person's/scene's choice, #811)
        assert!(m.active_sections.is_empty(), "several sections shouldn't auto-activate");
    }

    /// Unfolding many groups copies their faces into the model: linear (it was quadratic, each new point and edge
    /// looked for across the whole model: 20,000 faces took 30 s). Hardening for 0.3.12.
    #[test]
    fn merging_many_faces_into_a_group_is_linear() {
        let mut src = Model::default();
        let mut mesh = crate::mesh::Mesh::new(&mut src, None);
        for i in 0..20_000 {
            let (x, y) = ((i % 200) as f64, (i / 200) as f64);
            mesh.face(&[DVec3::new(x, y, 0.0), DVec3::new(x + 1.0, y, 0.0), DVec3::new(x + 1.0, y + 1.0, 0.0), DVec3::new(x, y + 1.0, 0.0)], &[], None);
        }
        mesh.finish();
        let mut m = Model::default();
        let gid = m.begin_group("g".into());
        let started = crate::clock::Instant::now();
        merge_into(&mut m, &src, gid, DMat4::IDENTITY, &mut Weld::default());
        assert_eq!(m.faces.len(), 20_000);
        // shared corners and edges stay shared, as `vertex_in` and `edge` would have kept them
        assert_eq!(m.vertices.len(), src.vertices.len());
        assert_eq!(m.edges.len(), src.edges.len());
        assert!(started.elapsed().as_secs() < 5, "{:?}", started.elapsed());
    }

    /// Cutting the openings of a file with many "hole" components on a big flat group costs the work of the openings that
    /// are there, not (openings x faces of the group): a thousand openings among twenty thousand other faces took
    /// half a minute. Hardening for 0.3.13.
    #[test]
    fn many_openings_on_a_big_group_are_cut_quickly() {
        // a hole's mouth: a tube open at the bottom (z = 0) and the top, 10 cm square
        let mut tube = Model::default();
        let (a, b) = (0.0, 0.1);
        for (p, q) in [((a, a), (b, a)), ((b, a), (b, b)), ((b, b), (a, b)), ((a, b), (a, a))] {
            tube.add_polygon(&[DVec3::new(p.0, p.1, 0.0), DVec3::new(q.0, q.1, 0.0), DVec3::new(q.0, q.1, 0.1), DVec3::new(p.0, p.1, 0.1)]).unwrap();
        }
        assert!(crate::openings::open_rim(&tube).is_some());
        let mut m = Model::default();
        let mut look = crate::model::Lookup::with_faces();
        // filler far above, then the big face the holes sit on (added last)
        for i in 0..20_000 {
            let (x, y) = ((i % 141) as f64, (i / 141) as f64);
            m.add_polygon_with(&[DVec3::new(x, y, 50.0), DVec3::new(x + 0.5, y, 50.0), DVec3::new(x, y + 0.5, 50.0)], &mut look).unwrap();
        }
        m.add_polygon_with(&[DVec3::new(0.0, 0.0, 0.0), DVec3::new(20.0, 0.0, 0.0), DVec3::new(20.0, 20.0, 0.0), DVec3::new(0.0, 20.0, 0.0)], &mut look).unwrap();
        let def = m.new_id();
        m.definitions.insert(def, crate::model::Definition { name: "hole".into(), model: std::sync::Arc::new(tube), ..Default::default() });
        for k in 0..1000 {
            let at = DVec3::new((k % 32) as f64 * 0.5 + 0.2, (k / 32) as f64 * 0.5 + 0.2, 0.0);
            let id = m.new_id();
            m.instances.insert(id, crate::model::Instance { def, name: String::new(), transform: DMat4::from_translation(at), tag: None, hidden: false, attrs: Default::default(), parent: None });
        }
        let started = crate::clock::Instant::now();
        let cut = cut_glued_openings(&mut m);
        assert_eq!(cut, 1000);
        assert!(started.elapsed().as_secs() < 6, "{:?}", started.elapsed());
    }

    fn text(s: &str) -> Vec<u8> {
        let mut v = vec![0xff, 0xfe, 0xff, s.chars().count() as u8];
        v.extend(s.encode_utf16().flat_map(|u| u.to_le_bytes()));
        v
    }

    fn png() -> Vec<u8> {
        let mut out = std::io::Cursor::new(Vec::new());
        image::RgbImage::from_pixel(4, 2, image::Rgb([200, 30, 30])).write_to(&mut out, image::ImageFormat::Png).unwrap();
        out.into_inner()
    }

    /// A 2017+ material table the way SketchUp 2020 writes one: a textured material with its picture, a plain one, one that
    /// shares the first's picture, then the next class (which ends the table).
    fn table(picture: &[u8]) -> Vec<u8> {
        let mut d = b"\xff\xff\x0c\x00\x09\x00CMaterial".to_vec();
        // 1: no attributes, id (mask 3: two bytes), name, kind 1, the picture object (tag 0x8003, format, length, bytes)
        d.extend([0, 0, 3, 0x47, 0x40]);
        d.extend(text("Brick"));
        d.extend([1, 0, 0, 0, 3, 0x80, 1, 0, 0, 0]);
        d.extend((picture.len() as u32).to_le_bytes());
        d.extend(picture);
        // the 4 bytes after it, the tile (12 x 6 inches), the picture's file name, then its average color
        d.extend([0x1e, 0, 0, 0]);
        d.extend(12f64.to_le_bytes());
        d.extend(6f64.to_le_bytes());
        d.extend(text("C:\\brick.png"));
        d.extend([10, 20, 30, 255, 0, 10, 20, 30, 255]);
        // 2: tag for class 5, a plain color
        d.extend([5, 0x80, 0, 0, 3, 0x48, 0x40]);
        d.extend(text("Plain"));
        d.extend([0, 0, 100, 150, 200, 255]);
        d.extend([0; 20]);
        // 3: textured, sharing material 1's picture (object 7: class 5, material 6, its picture 7), its own tile size
        d.extend([5, 0x80, 0, 0, 3, 0x49, 0x40]);
        d.extend(text("Again"));
        d.extend([1, 0, 0, 0, 7, 0]);
        d.extend(24f64.to_le_bytes());
        d.extend(12f64.to_le_bytes());
        d.extend(text("C:\\brick.png"));
        d.extend([10, 20, 30, 255]);
        d.extend([0; 20]);
        d.extend(b"\xff\xff\x02\x00\x06\x00CLayer");
        d.extend([0; 40]);
        d
    }

    #[test]
    fn a_materials_opacity_counts_only_when_the_file_says_it_is_used() {
        let mut d = vec![0u8; 4];
        d.extend(0.4f64.to_le_bytes());
        d.push(1);
        assert_eq!(material_alpha(&d, 4), Some(0.4));
        // the same double with the flag off is a leftover (0.5 sits there in every opaque material)
        d[12] = 0;
        assert_eq!(material_alpha(&d, 4), None);
        // fully opaque, or out of range, or cut short: opaque
        d[12] = 1;
        d[4..12].copy_from_slice(&1.0f64.to_le_bytes());
        assert_eq!(material_alpha(&d, 4), None);
        d[4..12].copy_from_slice(&f64::NAN.to_le_bytes());
        assert_eq!(material_alpha(&d, 4), None);
        assert_eq!(material_alpha(&d, 8), None);
    }

    #[test]
    fn a_2017_material_table_gives_names_colors_pictures_and_sizes() {
        let pic = png();
        let d = table(&pic);
        let (mats, pics, textured, _) = materials(&d, true);
        // class 5: the first material is 6, its picture 7, the plain one 8, the one sharing a picture 9
        let mut keys: Vec<_> = mats.keys().copied().collect();
        keys.sort_unstable();
        assert_eq!(keys, [6, 8, 9]);
        let mut tx: Vec<_> = textured.into_iter().collect();
        tx.sort_unstable();
        assert_eq!(tx, [6, 9]);
        assert_eq!(mats[&6].0, "Brick");
        assert_eq!(mats[&8].0, "Plain");
        assert_eq!(mats[&9].0, "Again");
        assert_eq!(mats[&8].1, [100.0 / 255.0, 150.0 / 255.0, 200.0 / 255.0]);
        // a textured material's color is the picture's average, stored after its file name
        assert_eq!(mats[&6].1, [10.0 / 255.0, 20.0 / 255.0, 30.0 / 255.0]);
        let t = pics[&6];
        assert_eq!(&d[t.at..t.at + t.len], &pic[..]);
        assert_eq!((t.width, t.height), (12.0, 6.0));
        // the sharing one has the same picture and its own size
        assert_eq!((pics[&9].at, pics[&9].len, pics[&9].width, pics[&9].height), (t.at, t.len, 24.0, 12.0));
        assert!(!pics.contains_key(&8));
    }

    #[test]
    fn a_damaged_material_table_gives_less_not_a_panic() {
        let pic = png();
        let d = table(&pic);
        for cut in (0..d.len()).step_by(3) {
            let _ = materials(&d[..cut], true);
            let _ = materials(&d[..cut], false);
        }
        // a picture length longer than the file, and one that is a plain lie about a size
        let mut bad = d.clone();
        let at = bad.windows(4).position(|w| w == [0x89, b'P', b'N', b'G']).unwrap();
        bad[at - 4..at].copy_from_slice(&u32::MAX.to_le_bytes());
        let (mats, pics, ..) = materials(&bad, true);
        assert!(pics.is_empty() || mats.len() >= pics.len());
        let mut wild = d.clone();
        let w = wild.windows(8).position(|w| w == 12f64.to_le_bytes()).unwrap();
        wild[w..w + 8].copy_from_slice(&f64::NAN.to_le_bytes());
        let (_, pics, ..) = materials(&wild, true);
        // a size that is not a number falls back to a metre, the picture still comes
        assert_eq!((pics[&6].width, pics[&6].height), (39.37, 39.37));
    }

    fn scenes_file(tags: usize, name_len: usize, scenes: usize, hidden_ids: usize) -> SkpFile {
        let mut f = SkpFile::default();
        for t in 0..tags {
            f.layers.insert(t as u32 + 1, (format!("{t:0>w$}", w = name_len), false));
        }
        let cam = SkpCamera { eye: DVec3::new(10.0, 10.0, 10.0), target: DVec3::ZERO, up: DVec3::Z, fov: 35.0, perspective: true };
        for i in 0..scenes {
            let hidden = (0..hidden_ids as u32).map(|k| 1_000_000 + k).chain([1, 2]).collect();
            f.scenes.push(SkpScene { name: format!("s{i}"), camera: Some(cam), hidden_tags: Some(hidden), hidden_placements: None, cuts: None });
        }
        f
    }

    /// Many scenes of many tags with long names don't each copy the whole tag table: what the views hold stays bounded.
    /// Hardening for 0.3.17.
    #[test]
    fn scenes_share_a_bounded_tag_budget() {
        let f = scenes_file(1000, 8000, 200, 0);
        let mut m = Model::default();
        let t = std::time::Instant::now();
        let (came, untagged, ..) = add_scenes(&mut m, &f, &HashMap::new(), &HashMap::new(), DVec3::ZERO);
        assert_eq!(came, 200);
        // the scenes past the budget are counted, so the import can say so (#580)
        assert_eq!(untagged, m.views.iter().filter(|v| v.tags.is_none()).count());
        assert!(untagged > 0);
        assert!(t.elapsed().as_secs() < 5);
        let held: usize = m.views.iter().filter_map(|v| v.tags.as_ref()).map(|t| t.keys().map(|k| k.len()).sum::<usize>()).sum();
        assert!(held <= MAX_SCENE_TAG_BYTES, "{held}");
        // a normal file keeps every scene's tags
        let f = scenes_file(40, 12, 50, 3);
        let mut m = Model::default();
        assert_eq!(add_scenes(&mut m, &f, &HashMap::new(), &HashMap::new(), DVec3::ZERO), (50, 0, 0, 0));
        assert!(m.views.iter().all(|v| v.tags.as_ref().is_some_and(|t| t.len() == 40)));
    }

    /// A scene's hidden placements come in as the groups and components they became; one it can't reach (a part inside
    /// a shared component) is counted so the import can say so (#600).
    #[test]
    fn scene_hidden_placements_are_mapped_and_the_unreachable_counted() {
        let mut f = scenes_file(2, 4, 2, 0);
        f.scenes[0].hidden_placements = Some(vec![7, 8]);
        f.scenes[1].hidden_placements = Some(vec![7]);
        let mut m = Model::default();
        let placed: HashMap<u32, Id> = [(7, 70)].into();
        assert_eq!(add_scenes(&mut m, &f, &placed, &HashMap::new(), DVec3::ZERO), (2, 0, 1, 0));
        assert_eq!(m.views[0].hidden, Some(vec![70]));
        assert_eq!(m.views[1].hidden, Some(vec![70]));
    }

    /// Each scene looks its hidden ids up in a set: a long list of ids that match nothing is quick.
    #[test]
    fn long_hidden_lists_are_quick() {
        let f = scenes_file(10_000, 8, 200, 400_000);
        let mut m = Model::default();
        let t = std::time::Instant::now();
        add_scenes(&mut m, &f, &HashMap::new(), &HashMap::new(), DVec3::ZERO);
        assert!(t.elapsed().as_secs() < 20, "{:?}", t.elapsed());
    }

    /// The command's own time limit is looked at while the scenes come in.
    #[test]
    fn scenes_stop_at_the_command_deadline() {
        let f = scenes_file(10, 5, 20, 0);
        let mut m = Model::default();
        crate::deadline::adopt(Some(crate::clock::Instant::now()));
        let r = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| add_scenes(&mut m, &f, &HashMap::new(), &HashMap::new(), DVec3::ZERO)));
        crate::deadline::adopt(None);
        assert!(r.is_err(), "ran past the limit");
    }
}
