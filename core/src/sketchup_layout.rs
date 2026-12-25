//! SketchUp LayOut (`.layout`) import.
//!
//! A LayOut document is a ZIP package made from XML pages and image resources.
//! This reader reads the LayOut 1.0 XML directly: page linework becomes
//! editable SketchCraft edges, RTF text becomes editable annotations, linear
//! dimensions keep their displayed value, and placed pictures become textured
//! faces. Pages are laid out side by side in the Model view, and every page
//! also becomes a sheet in the Layout workspace showing the page at its own
//! size.

use std::collections::{BTreeMap, HashMap, HashSet};
use std::io::{Cursor, Read};

use anyhow::{bail, Context, Result};
use base64::Engine as _;
use glam::DVec3;
use quick_xml::{events::Event, Reader, XmlVersion};

use crate::drafting::EdgeDraft;
use crate::model::{Annotation, FaceUv, Id, Lookup, Material, Model, TexPlace, Texture};

const INCH: f64 = 0.0254;
/// The largest LayOut package the importer reads.
pub const MAX_LAYOUT_BYTES: u64 = 256 * 1024 * 1024;
const MAX_XML_BYTES: u64 = 64 * 1024 * 1024;
const MAX_IMAGE_BYTES: u64 = 32 * 1024 * 1024;
/// The total decoded image payload kept for one document. The pictures are
/// embedded as base64 in the model, so this also bounds their final size.
const MAX_TOTAL_IMAGE_BYTES: u64 = 256 * 1024 * 1024;
const MAX_INFLATED_BYTES: u64 = 512 * 1024 * 1024;
const MAX_ARCHIVE_ENTRIES: usize = 20_000;
/// Elements and attributes one XML file may have, and all the files read for one import together (each takes
/// memory of its own, however short it is written).
const MAX_XML_PARTS: usize = 2_000_000;
const MAX_XML_PARTS_IN_ALL: usize = 8_000_000;
const MAX_XML_DEPTH: usize = 128;
const MAX_PAGES: usize = 200;
const MAX_LAYERS: usize = 10_000;
const MAX_ENTITIES: usize = 500_000;
const MAX_EDGES: usize = 500_000;
const MAX_ANNOTATIONS: usize = 500_000;
const MAX_GROUPS: usize = 100_000;
const MAX_IMAGES: usize = 10_000;
/// The most a file's pictures may add to the model by being kept again for another size.
const MAX_PICTURE_COPIES: usize = 32 << 20;
const MAX_TEXT_CHARS: usize = 2_000_000;
/// How much RTF is read in all: one text can be placed many times over.
const MAX_RTF_BYTES: usize = 32 * 1024 * 1024;
const MAX_PATH_COMMANDS: usize = 1_000_000;
const MAX_PATH_VALUES: usize = 2_000_000;
/// The most corners one filled outline may have (curves count as the 16 lines they are drawn with).
const MAX_FILL_CORNERS: usize = 20_000;
/// A layer's, page's or group's name is kept to this many letters: one name can be used many times over.
const MAX_NAME: usize = 200;

/// What one `.layout` import made.
#[derive(Debug)]
pub struct LayoutResult {
    pub group: Id,
    pub pages: usize,
    pub page_names: Vec<String>,
    pub layers: usize,
    pub edges: usize,
    pub faces: usize,
    pub labels: usize,
    pub dimensions: usize,
    pub images: usize,
    pub fills: usize,
    pub skipped: usize,
    /// what `skipped` holds that this reader has no support for, by LayOut's own element name
    pub unsupported: BTreeMap<String, usize>,
    pub units: String,
    pub focus: [DVec3; 2],
}

#[derive(Clone, Debug, Default)]
struct XmlNode {
    /// The qualified name, for example `e:path`.
    name: String,
    attrs: Vec<(String, String)>,
    text: String,
    children: Vec<XmlNode>,
}

impl XmlNode {
    fn local(&self) -> &str {
        self.name.rsplit(':').next().unwrap_or(&self.name)
    }

    fn attr(&self, name: &str) -> Option<&str> {
        self.attrs
            .iter()
            .find(|(k, _)| k == name)
            .map(|(_, v)| v.as_str())
            .or_else(|| {
                if name.contains(':') {
                    None
                } else {
                    self.attrs
                        .iter()
                        .find(|(k, _)| k.rsplit(':').next().unwrap_or(k) == name)
                        .map(|(_, v)| v.as_str())
                }
            })
    }

    fn attr_f64(&self, name: &str) -> Option<f64> {
        self.attr(name)
            .and_then(|v| v.trim().parse::<f64>().ok())
            .filter(|v| v.is_finite())
    }

    fn attr_usize(&self, name: &str) -> Option<usize> {
        self.attr(name).and_then(|v| v.trim().parse().ok())
    }

    /// A 32-bit color. LayOut writes some ARGB values as signed decimal numbers.
    fn attr_u32(&self, name: &str) -> Option<u32> {
        self.attr(name).and_then(|v| {
            let n = v.trim().parse::<i64>().ok()?;
            Some(n as u32)
        })
    }

    fn attr_bool(&self, name: &str) -> Option<bool> {
        self.attr(name)
            .map(|v| matches!(v.trim(), "1" | "true" | "True"))
    }

    fn child(&self, local: &str) -> Option<&Self> {
        self.children.iter().find(|n| n.local() == local)
    }

    /// The elements of this kind, in order. Not one inside another of them: LayOut writes none, and what the outer one
    /// holds would be read again for each.
    fn descendants<'a>(&'a self, local: &str) -> Vec<&'a Self> {
        let mut out = Vec::new();
        for c in &self.children {
            if c.local() == local {
                out.push(c);
            } else {
                out.extend(c.descendants(local));
            }
        }
        out
    }

    fn all_descendants(&self) -> Vec<&Self> {
        let mut out = Vec::new();
        for c in &self.children {
            out.push(c);
            out.extend(c.all_descendants());
        }
        out
    }

    fn first_descendant(&self, local: &str) -> Option<&Self> {
        self.children.iter().find_map(|c| {
            if c.local() == local {
                Some(c)
            } else {
                c.first_descendant(local)
            }
        })
    }
}

/// What one import may still take: XML parts over all its files, and time. Everything an import does more of when the
/// file says so (an element placed many times, one page file used by many pages) is held to these.
struct Budget {
    parts: usize,
    until: crate::clock::Instant,
}

impl Budget {
    /// 20 s, plus 4 s for each megabyte, and never more than 2 minutes.
    fn new(bytes: usize) -> Self {
        let seconds = (20 + (bytes as u64 >> 20) * 4).min(120);
        Self {
            parts: MAX_XML_PARTS_IN_ALL,
            until: crate::clock::Instant::now() + std::time::Duration::from_secs(seconds),
        }
    }

    fn check_time(&self) -> Result<()> {
        crate::deadline::poll();
        in_time(self.until)
    }
}

fn in_time(until: crate::clock::Instant) -> Result<()> {
    if crate::clock::Instant::now() > until {
        return Err(too_slow());
    }
    Ok(())
}

fn too_slow() -> anyhow::Error {
    anyhow::anyhow!("that LayOut file takes too long to read: bring in fewer of its pages at a time")
}

/// A name from the file, kept short.
fn short_name(name: &str) -> String {
    name.chars().take(MAX_NAME).collect()
}

/// Read a small XML tree. LayOut's XML is regular enough that a tree is
/// clearer here than a streaming parser, and the node/depth caps keep a
/// hostile package bounded.
fn parse_xml(bytes: &[u8], budget: &mut Budget) -> Result<XmlNode> {
    if bytes.len() as u64 > MAX_XML_BYTES {
        bail!(
            "that LayOut XML file is more than {} MB",
            MAX_XML_BYTES >> 20
        );
    }
    let mut reader = Reader::from_reader(bytes);
    reader.config_mut().trim_text(false);
    let mut buf = Vec::new();
    let mut stack: Vec<XmlNode> = Vec::new();
    let mut root: Option<XmlNode> = None;
    let mut parts = 0usize;
    let mut events = 0u32;
    loop {
        events = events.wrapping_add(1);
        if events % 1024 == 0 {
            budget.check_time()?;
        }
        match reader
            .read_event_into(&mut buf)
            .context("reading the LayOut XML")?
        {
            Event::Start(e) => {
                count_part(&mut parts, budget)?;
                if stack.len() >= MAX_XML_DEPTH {
                    bail!("that LayOut XML file is nested too deeply");
                }
                let name = e.name().as_ref().to_string();
                let mut attrs = Vec::new();
                for a in e.attributes().with_checks(false) {
                    count_part(&mut parts, budget)?;
                    let a = a.context("reading a LayOut XML attribute")?;
                    let key = a.key.as_ref().to_string();
                    let value = a
                        .normalized_value(XmlVersion::Implicit1_0)
                        .context("reading a LayOut XML attribute")?
                        .into_owned();
                    attrs.push((key, value));
                }
                attrs.shrink_to_fit();
                stack.push(XmlNode {
                    name,
                    attrs,
                    ..Default::default()
                });
            }
            Event::Empty(e) => {
                count_part(&mut parts, budget)?;
                if stack.len() >= MAX_XML_DEPTH {
                    bail!("that LayOut XML file is nested too deeply");
                }
                let name = e.name().as_ref().to_string();
                let mut attrs = Vec::new();
                for a in e.attributes().with_checks(false) {
                    count_part(&mut parts, budget)?;
                    let a = a.context("reading a LayOut XML attribute")?;
                    let key = a.key.as_ref().to_string();
                    let value = a
                        .normalized_value(XmlVersion::Implicit1_0)
                        .context("reading a LayOut XML attribute")?
                        .into_owned();
                    attrs.push((key, value));
                }
                attrs.shrink_to_fit();
                let node = XmlNode {
                    name,
                    attrs,
                    ..Default::default()
                };
                if let Some(parent) = stack.last_mut() {
                    parent.children.push(node);
                } else if root.is_none() {
                    root = Some(node);
                }
            }
            Event::End(_) => {
                let mut node = stack
                    .pop()
                    .context("the LayOut XML has an unmatched closing tag")?;
                node.children.shrink_to_fit();
                node.text.shrink_to_fit();
                if let Some(parent) = stack.last_mut() {
                    parent.children.push(node);
                } else if root.is_none() {
                    root = Some(node);
                }
            }
            Event::Text(e) => {
                if let Some(parent) = stack.last_mut() {
                    parent.text.push_str(e.as_ref());
                }
            }
            Event::CData(e) => {
                if let Some(parent) = stack.last_mut() {
                    parent.text.push_str(e.as_ref());
                }
            }
            Event::GeneralRef(e) => {
                let text = if e.is_char_ref() {
                    e.resolve_char_ref()
                        .context("reading a LayOut XML character reference")?
                        .map(|c| c.to_string())
                        .unwrap_or_default()
                } else {
                    match e.as_ref() {
                        "lt" => "<".into(),
                        "gt" => ">".into(),
                        "amp" => "&".into(),
                        "apos" => "'".into(),
                        "quot" => "\"".into(),
                        other => bail!("that LayOut XML uses an unknown entity (&{other};)"),
                    }
                };
                if let Some(parent) = stack.last_mut() {
                    parent.text.push_str(&text);
                }
            }
            Event::Comment(_) | Event::Decl(_) | Event::PI(_) | Event::DocType(_) => {}
            Event::Eof => break,
        }
        buf.clear();
    }
    if !stack.is_empty() {
        bail!("the LayOut XML has an unmatched opening tag");
    }
    root.context("the LayOut XML is empty")
}

fn count_part(parts: &mut usize, budget: &mut Budget) -> Result<()> {
    *parts += 1;
    if *parts > MAX_XML_PARTS || budget.parts == 0 {
        bail!("that LayOut XML file has too many elements");
    }
    budget.parts -= 1;
    Ok(())
}

#[derive(Clone, Debug)]
struct LayerDef {
    id: String,
    name: String,
    shared: bool,
    visible: bool,
}

#[derive(Clone, Debug)]
struct PageDef {
    name: String,
    reference: String,
    show_master_layers: bool,
    /// `None` means the page did not list layer visibility (all visible).
    /// A shorter list than the document has layers is malformed: layers it
    /// does not mention stay hidden rather than being exposed by accident.
    visibility: Option<Vec<bool>>,
}

#[derive(Clone, Debug, Default)]
struct LayerContent<'a> {
    /// the elements themselves stay in the page's tree: one inside another is in here twice, but held once
    entities: HashMap<&'a str, &'a XmlNode>,
    instances: HashMap<&'a str, Vec<&'a str>>,
}

#[derive(Clone, Debug)]
struct AutoTextDef {
    name: String,
    kind: usize,
    value: String,
    reference: Option<String>,
}

#[derive(Clone, Debug)]
struct DocumentInfo<'a> {
    width: f64,
    height: f64,
    layers: Vec<LayerDef>,
    pages: Vec<PageDef>,
    auto_text: Vec<AutoTextDef>,
    entity_budget: usize,
    shared: LayerContent<'a>,
}

fn layer_content<'a>(root: &'a XmlNode, entity_budget: &mut usize) -> Result<LayerContent<'a>> {
    let Some(manager) = root.first_descendant("layerEntityManager") else {
        return Ok(LayerContent::default());
    };
    let mut out = LayerContent::default();
    if let Some(list) = manager.child("entityList") {
        // LayOut groups hold their children in the XML, while a layer instance refers to those children by id.
        // Keep every identified descendant so the references can find them; the page stays flat and editable.
        for node in list.all_descendants() {
            if let Some(id) = node.attr("id") {
                if *entity_budget >= MAX_ENTITIES {
                    bail!("that LayOut file has too many entities");
                }
                *entity_budget += 1;
                out.entities.insert(id, node);
            }
        }
    }
    if let Some(instances) = manager.first_descendant("layerInstanceManager") {
        for instance in instances.descendants("layerInstance") {
            let Some(definition) = instance
                .descendants("layerDefinition")
                .into_iter()
                .find(|n| n.attr("l:ref").is_some())
            else {
                continue;
            };
            let Some(layer) = definition.attr("l:ref") else {
                continue;
            };
            let mut refs = Vec::new();
            if let Some(list) = instance.first_descendant("entityList") {
                for e in &list.children {
                    if e.local() == "entity" {
                        if let Some(reference) = e.attr("l:ref") {
                            refs.push(reference);
                        }
                    }
                }
            }
            out.instances
                .entry(layer)
                .or_default()
                .extend(refs);
        }
    }
    Ok(out)
}

fn parse_document(root: &XmlNode) -> Result<DocumentInfo<'_>> {
    let page_info = root
        .first_descendant("pageInfo")
        .context("this LayOut file has no page information")?;
    let width = page_info
        .attr_f64("width")
        .filter(|v| *v > 0.0)
        .context("this LayOut file has no usable page width")?;
    let height = page_info
        .attr_f64("height")
        .filter(|v| *v > 0.0)
        .context("this LayOut file has no usable page height")?;
    let mut layers = Vec::new();
    if let Some(manager) = root.first_descendant("layerManager") {
        for layer in manager.descendants("layerDefinition") {
            let Some(id) = layer.attr("id") else { continue };
            let Some(name) = layer.attr("name") else {
                continue;
            };
            if layers.len() >= MAX_LAYERS {
                bail!("that LayOut file has too many layers");
            }
            layers.push(LayerDef {
                id: id.to_string(),
                name: short_name(name),
                shared: layer.attr_bool("shared").unwrap_or(false),
                visible: layer.attr_bool("visible").unwrap_or(true),
            });
        }
    }
    let mut pages = Vec::new();
    if let Some(manager) = root.first_descendant("pageManager") {
        for page in manager.descendants("pageRef") {
            let Some(reference) = page.attr("r:id") else {
                continue;
            };
            let visibility = page.first_descendant("layerVisibility").map(|n| {
                n.text
                    .split(',')
                    .take(MAX_LAYERS)
                    .map(|v| matches!(v.trim(), "1" | "true" | "True"))
                    .collect()
            });
            if pages.len() >= MAX_PAGES {
                bail!("that LayOut file has too many pages");
            }
            pages.push(PageDef {
                name: short_name(page.attr("name").unwrap_or("Page")),
                reference: reference.to_string(),
                show_master_layers: page.attr_bool("showMasterLayers").unwrap_or(true),
                visibility,
            });
        }
    }
    if pages.is_empty() {
        bail!("this LayOut file has no pages");
    }
    let mut auto_text = Vec::new();
    if let Some(manager) = root.first_descendant("autoTextManager") {
        for definition in manager.descendants("autoTextDefinition") {
            let Some(name) = definition.attr("name") else {
                continue;
            };
            // more than a whole document's text may be: never used
            if definition.attr("textValue").is_some_and(|v| v.len() > MAX_TEXT_CHARS) {
                continue;
            }
            auto_text.push(AutoTextDef {
                name: name.to_string(),
                kind: definition.attr_usize("type").unwrap_or(0),
                value: definition.attr("textValue").unwrap_or_default().to_string(),
                reference: definition
                    .attr("l:ref")
                    .or_else(|| definition.attr("ref"))
                    .map(str::to_string),
            });
        }
    }
    let mut entity_budget = 0usize;
    let shared = layer_content(root, &mut entity_budget)?;
    Ok(DocumentInfo {
        width,
        height,
        layers,
        pages,
        auto_text,
        entity_budget,
        shared,
    })
}

#[derive(Clone, Debug, Default)]
struct References {
    pages: HashMap<String, String>,
    images: HashMap<String, String>,
}

#[derive(Clone, Debug)]
struct LayoutImage {
    bytes: Vec<u8>,
    mime: &'static str,
}

fn parse_references(root: &XmlNode) -> References {
    let mut out = References::default();
    for node in &root.children {
        let Some(id) = node.attr("r:id") else {
            continue;
        };
        let Some(target) = node.attr("internalTarget") else {
            continue;
        };
        match node.local() {
            "pageFileReference" => {
                out.pages.insert(id.to_string(), target.to_string());
            }
            "imageFileReference" => {
                out.images.insert(id.to_string(), target.to_string());
            }
            _ => {}
        }
    }
    out
}

/// The values LayOut would put in its automatic text fields. Only the kinds
/// that can be resolved without the original SketchUp model are included.
fn auto_text_values(
    document: &DocumentInfo<'_>,
    page_index: usize,
    file_name: &str,
) -> HashMap<String, String> {
    let mut out = HashMap::new();
    for definition in &document.auto_text {
        let value = match definition.kind {
            0 => Some(file_name.to_string()), // FileName
            1 => document.pages.get(page_index).map(|p| p.name.clone()), // PageName
            2 => {
                // PageNumber normally points at a page reference.
                let number = definition
                    .reference
                    .as_deref()
                    .and_then(|reference| {
                        document.pages.iter().position(|p| p.reference == reference)
                    })
                    .unwrap_or(page_index);
                Some((number + 1).to_string())
            }
            3 => Some(definition.value.clone()), // user-defined text
            25 => Some(document.pages.len().to_string()), // PageCount
            _ => None,
        };
        if let Some(value) = value {
            out.insert(definition.name.clone(), value);
        }
    }
    out
}

/// Replace LayOut's `<FieldName>` markers with their current values. Unknown
/// markers stay visible rather than silently disappearing. None when that makes more text than a document may have.
fn replace_auto_text(text: &str, values: &HashMap<String, String>) -> Option<String> {
    if text.len() > MAX_TEXT_CHARS {
        return None;
    }
    let mut out = String::with_capacity(text.len());
    let mut rest = text;
    while let Some(start) = rest.find('<') {
        out.push_str(&rest[..start]);
        let after = &rest[start + 1..];
        let Some(end) = after.find('>') else {
            out.push_str(&rest[start..]);
            return Some(out);
        };
        let marker = &after[..end];
        if let Some(value) = values.get(marker) {
            if out.len() + value.len() > MAX_TEXT_CHARS {
                return None;
            }
            out.push_str(value);
            rest = &after[end + 1..];
        } else {
            out.push_str(&rest[start..start + end + 2]);
            rest = &after[end + 1..];
        }
    }
    out.push_str(rest);
    Some(out)
}

fn safe_target(target: &str, folder: &str) -> Result<String> {
    let target = target.replace('\\', "/");
    if !target.starts_with(&format!("{folder}/"))
        || target
            .split('/')
            .any(|part| part == ".." || part.is_empty())
    {
        bail!("that LayOut file points outside its {folder} folder");
    }
    Ok(target)
}

fn read_zip_entry(
    zip: &mut zip::ZipArchive<Cursor<&[u8]>>,
    inflated: &mut u64,
    name: &str,
    limit: u64,
) -> Result<Vec<u8>> {
    let file = zip
        .by_name(name)
        .with_context(|| format!("the LayOut file is missing {name}"))?;
    if file.size() > limit {
        bail!(
            "{name} is more than {} MB inside the LayOut file",
            limit >> 20
        );
    }
    if inflated.saturating_add(file.size()) > MAX_INFLATED_BYTES {
        bail!(
            "the LayOut file expands to more than {} MB",
            MAX_INFLATED_BYTES >> 20
        );
    }
    let mut out = Vec::with_capacity(file.size().min(limit) as usize);
    file.take(limit + 1)
        .read_to_end(&mut out)
        .with_context(|| format!("reading {name} from the LayOut file"))?;
    if out.len() as u64 > limit {
        bail!(
            "{name} is more than {} MB inside the LayOut file",
            limit >> 20
        );
    }
    *inflated += out.len() as u64;
    Ok(out)
}

#[derive(Clone, Copy, Debug, Default)]
struct Bounds {
    lo: Option<DVec3>,
    hi: Option<DVec3>,
}

impl Bounds {
    fn add(&mut self, p: DVec3) {
        self.lo = Some(self.lo.map_or(p, |q| q.min(p)));
        self.hi = Some(self.hi.map_or(p, |q| q.max(p)));
    }

    fn span(self) -> Option<[DVec3; 2]> {
        Some([self.lo?, self.hi?])
    }
}

#[derive(Clone, Copy, Debug)]
struct PathStyle {
    stroke: bool,
    fill: bool,
    stroke_color: u32,
    fill_color: u32,
    weight_mm: Option<f64>,
    dashed: bool,
}

/// LayOut's two-dimensional affine transform. Its XML uses row vectors:
/// `x' = m11*x + m12*y + tx`, `y' = m21*x + m22*y + ty`.
#[derive(Clone, Copy, Debug)]
struct Affine2 {
    m11: f64,
    m12: f64,
    m21: f64,
    m22: f64,
    tx: f64,
    ty: f64,
}

impl Default for Affine2 {
    fn default() -> Self {
        Self {
            m11: 1.0,
            m12: 0.0,
            m21: 0.0,
            m22: 1.0,
            tx: 0.0,
            ty: 0.0,
        }
    }
}

impl Affine2 {
    fn from_node(node: &XmlNode) -> Option<Self> {
        let transform = node.child("affineTransform")?;
        Some(Self {
            m11: transform.attr_f64("m11")?,
            m12: transform.attr_f64("m12")?,
            m21: transform.attr_f64("m21")?,
            m22: transform.attr_f64("m22")?,
            tx: transform.attr_f64("tx")?,
            ty: transform.attr_f64("ty")?,
        })
    }

    fn point(self, x: f64, y: f64) -> (f64, f64) {
        (
            self.m11 * x + self.m12 * y + self.tx,
            self.m21 * x + self.m22 * y + self.ty,
        )
    }

    /// Apply this transform, then `child`.
    fn then(self, child: Self) -> Self {
        Self {
            m11: self.m11 * child.m11 + self.m12 * child.m21,
            m12: self.m11 * child.m12 + self.m12 * child.m22,
            m21: self.m21 * child.m11 + self.m22 * child.m21,
            m22: self.m21 * child.m12 + self.m22 * child.m22,
            tx: self.m11 * child.tx + self.m12 * child.ty + self.tx,
            ty: self.m21 * child.tx + self.m22 * child.ty + self.ty,
        }
    }

    fn finite(self) -> bool {
        [self.m11, self.m12, self.m21, self.m22, self.tx, self.ty]
            .iter()
            .all(|v| v.is_finite())
    }
}

#[derive(Clone, Debug)]
struct FillContour {
    points: Vec<(f64, f64)>,
    area: f64,
}

#[derive(Clone, Debug)]
struct FillRegion {
    outer: usize,
    holes: Vec<usize>,
}

fn signed_area(points: &[(f64, f64)]) -> f64 {
    (0..points.len())
        .map(|i| {
            let a = points[i];
            let b = points[(i + 1) % points.len()];
            a.0 * b.1 - a.1 * b.0
        })
        .sum::<f64>()
        / 2.0
}

/// Whether a point is inside a closed contour. Points exactly on an edge are
/// not inside: they do not make a reliable parent for another contour.
fn point_in_contour(point: (f64, f64), contour: &[(f64, f64)]) -> bool {
    let mut inside = false;
    for i in 0..contour.len() {
        let a = contour[i];
        let b = contour[(i + 1) % contour.len()];
        if (a.1 > point.1) != (b.1 > point.1) {
            let x = (b.0 - a.0) * (point.1 - a.1) / (b.1 - a.1) + a.0;
            if point.0 < x {
                inside = !inside;
            }
        }
    }
    inside
}

fn contour_contains_contour(outer: &[(f64, f64)], inner: &[(f64, f64)]) -> bool {
    inner.iter().all(|&point| point_in_contour(point, outer))
}

/// Group a filled path's contours into faces. LayOut uses the non-zero winding
/// rule: a contour inside another with the opposite direction is a hole; an
/// island inside that hole starts a new filled face.
fn fill_regions(contours: &[FillContour]) -> Vec<FillRegion> {
    if contours.is_empty() {
        return Vec::new();
    }
    let vertices = contours.iter().map(|c| c.points.len()).sum::<usize>();
    // A path with thousands of independent contours is unusual. Keep the
    // containment search bounded; such a path keeps its separate fills.
    if contours.len() > 1_000 || vertices > 10_000 {
        return (0..contours.len())
            .map(|outer| FillRegion {
                outer,
                holes: Vec::new(),
            })
            .collect();
    }

    let mut parents = vec![None; contours.len()];
    let mut depths = vec![0usize; contours.len()];
    for i in 0..contours.len() {
        let inner = &contours[i].points;
        let inner_area = contours[i].area.abs();
        let inner_lo = inner
            .iter()
            .fold((f64::INFINITY, f64::INFINITY), |(x, y), p| {
                (x.min(p.0), y.min(p.1))
            });
        let inner_hi = inner
            .iter()
            .fold((f64::NEG_INFINITY, f64::NEG_INFINITY), |(x, y), p| {
                (x.max(p.0), y.max(p.1))
            });
        let mut parent = None;
        let mut parent_area = f64::INFINITY;
        for j in 0..contours.len() {
            if i == j || contours[j].area.abs() <= inner_area {
                continue;
            }
            let outer = &contours[j].points;
            let outer_lo = outer
                .iter()
                .fold((f64::INFINITY, f64::INFINITY), |(x, y), p| {
                    (x.min(p.0), y.min(p.1))
                });
            let outer_hi = outer
                .iter()
                .fold((f64::NEG_INFINITY, f64::NEG_INFINITY), |(x, y), p| {
                    (x.max(p.0), y.max(p.1))
                });
            if outer_lo.0 > inner_lo.0
                || outer_lo.1 > inner_lo.1
                || outer_hi.0 < inner_hi.0
                || outer_hi.1 < inner_hi.1
            {
                continue;
            }
            if contour_contains_contour(outer, inner) && contours[j].area.abs() < parent_area {
                parent = Some(j);
                parent_area = contours[j].area.abs();
            }
        }
        parents[i] = parent;
    }

    let mut by_area: Vec<usize> = (0..contours.len()).collect();
    by_area.sort_by(|&a, &b| contours[b].area.abs().total_cmp(&contours[a].area.abs()));
    for i in by_area {
        depths[i] = parents[i].map_or(0, |p| depths[p] + 1);
    }

    let mut order: Vec<usize> = (0..contours.len()).collect();
    order.sort_by_key(|&i| depths[i]);
    let sign = |area: f64| if area >= 0.0 { 1i32 } else { -1i32 };
    let mut winding = vec![0i32; contours.len()];
    let mut region_for = vec![None; contours.len()];
    let mut regions: Vec<FillRegion> = Vec::new();
    for i in order {
        let Some(parent) = parents[i] else {
            winding[i] = sign(contours[i].area);
            let region = regions.len();
            regions.push(FillRegion {
                outer: i,
                holes: Vec::new(),
            });
            region_for[i] = Some(region);
            continue;
        };
        winding[i] = winding[parent] + sign(contours[i].area);
        if winding[parent] != 0 && winding[i] == 0 {
            // The winding count reaches zero: this contour is a hole in the
            // filled region around it.
            if let Some(region) = region_for[parent] {
                regions[region].holes.push(i);
            }
            region_for[i] = None;
        } else if winding[parent] == 0 && winding[i] != 0 {
            // An island starts inside a hole and begins a new filled region.
            let region = regions.len();
            regions.push(FillRegion {
                outer: i,
                holes: Vec::new(),
            });
            region_for[i] = Some(region);
        } else {
            // The winding stayed non-zero, so this contour did not change the
            // filled area. It may still contain a later hole.
            region_for[i] = region_for[parent];
        }
    }
    regions
}

#[derive(Default)]
struct Stats {
    edges: usize,
    faces: usize,
    labels: usize,
    dimensions: usize,
    images: usize,
    fills: usize,
    groups: usize,
    skipped: usize,
    text_chars: usize,
    rtf_read: usize,
    /// points, edges and faces by where they are, so each new one isn't compared with all of them
    look: Lookup,
    /// the materials made for each picture, one for each size it is placed at
    pictures: HashMap<String, Vec<String>>,
    /// how many bytes of pictures the model holds again for another size
    picture_copies: usize,
}

struct Importer<'a> {
    model: &'a mut Model,
    page_height: f64,
    page_x: f64,
    origin: DVec3,
    stats: Stats,
    bounds: Bounds,
    images: &'a mut HashMap<String, LayoutImage>,
    auto_text: &'a HashMap<String, String>,
    /// what the pages hold that this reader can't bring in, by element name
    unsupported: &'a mut BTreeMap<String, usize>,
    /// the sheet of the page being read: its text goes on the page as editable paper text
    sheet: Option<Id>,
    /// the page's text items, in reading order
    texts: Vec<crate::drafting::Text>,
    until: crate::clock::Instant,
}

impl Importer<'_> {
    fn point(&self, x: f64, y: f64) -> DVec3 {
        DVec3::new(
            self.origin.x + (self.page_x + x) * INCH,
            self.origin.y + (self.page_height - y) * INCH,
            self.origin.z,
        )
    }

    /// Between one step of the work and the next: an error once the import has taken too long or made too much.
    fn check(&self) -> Result<()> {
        crate::deadline::poll();
        in_time(self.until)?;
        if self.model.vertices.len() + self.model.edges.len() + self.model.faces.len()
            > crate::model::MAX_ENTITIES
        {
            bail!("that LayOut file has more in it than a model can hold: bring in fewer of its pages at a time");
        }
        Ok(())
    }

    /// The material of a package picture shown `w` by `h` metres, and whether it is of that size. A picture is kept once
    /// for each size it is placed at, until the copies come to `MAX_PICTURE_COPIES`; after that the first one serves.
    fn picture_material(&mut self, target: &str, reference: &str, w: f64, h: f64) -> Option<(String, bool)> {
        let made = self.stats.pictures.get(target).cloned().unwrap_or_default();
        let near = |a: f64, b: f64| (a - b).abs() <= 1e-4 * a.max(b);
        let size = |name: &String| self.model.materials.get(name).and_then(|m| m.texture.as_ref()).map(|t| (t.width, t.height));
        if let Some(name) = made.iter().find(|n| size(n).is_some_and(|(a, b)| near(a, w) && near(b, h))) {
            return Some((name.clone(), true));
        }
        let data = match made.first() {
            Some(first) => {
                let data = &self.model.materials.get(first)?.texture.as_ref()?.data;
                if self.stats.picture_copies + data.len() > MAX_PICTURE_COPIES {
                    return Some((first.clone(), false));
                }
                self.stats.picture_copies += data.len();
                data.clone()
            }
            // the picture moves into the model, so it isn't held twice
            None => {
                let image = self.images.remove(target)?;
                format!("data:{};base64,{}", image.mime, base64::engine::general_purpose::STANDARD.encode(&image.bytes))
            }
        };
        let name = format!("LayOut image {} {}", short_name(reference.trim_start_matches("id")), self.model.new_id());
        let texture = Texture { data, width: w, height: h, project: None, origin: None };
        self.model.materials.insert(name.clone(), Material { color: [1.0, 1.0, 1.0], texture: Some(texture), ..Default::default() });
        self.stats.pictures.entry(target.to_string()).or_default().push(name.clone());
        Some((name, true))
    }

    fn vertex(&mut self, p: DVec3) -> Result<Id> {
        let group = self.model.active_group;
        self.model.vertex_with(p, group, &mut self.stats.look)
    }

    fn polygon(&mut self, points: &[DVec3]) -> Result<Id> {
        let face = self.model.add_polygon_with(points, &mut self.stats.look);
        // a face beside it was cut: what was found before no longer holds
        if self.stats.look.stale {
            self.stats.look = Lookup::with_faces();
        }
        face
    }

    fn add_edge(&mut self, a: DVec3, b: DVec3, draft: Option<EdgeDraft>) -> Result<()> {
        if self.stats.edges >= MAX_EDGES {
            self.stats.skipped += 1;
            return Ok(());
        }
        if a.distance(b) < 1e-9 {
            return Ok(());
        }
        if self.stats.edges % 256 == 0 {
            self.check()?;
        }
        self.bounds.add(a);
        self.bounds.add(b);
        let va = self.vertex(a)?;
        let vb = self.vertex(b)?;
        if va == vb {
            return Ok(());
        }
        let existing = self.model.find_edge_with(va, vb, &mut self.stats.look);
        let id = existing.unwrap_or_else(|| self.model.edge_with(va, vb, &mut self.stats.look));
        if let Some(draft) = draft {
            if let Some(edge) = self.model.edges.get_mut(&id) {
                edge.draft = Some(Box::new(draft));
                edge.soft = false;
            }
        }
        if existing.is_none() {
            self.stats.edges += 1;
        }
        Ok(())
    }

    /// The words an RTF text shows. None when there is too much of it.
    fn words(&mut self, rtf: &str) -> Option<String> {
        self.stats.rtf_read = self.stats.rtf_read.saturating_add(rtf.len());
        if self.stats.rtf_read > MAX_RTF_BYTES {
            return None;
        }
        replace_auto_text(&plain_rtf(rtf), self.auto_text)
    }

    /// Whether there was room for it.
    fn add_text(&mut self, at: DVec3, text: &str) -> bool {
        if text.trim().is_empty() {
            return false;
        }
        if self.stats.labels >= MAX_ANNOTATIONS {
            self.stats.skipped += 1;
            return false;
        }
        let text = text.trim();
        if self.stats.text_chars.saturating_add(text.len()) > MAX_TEXT_CHARS {
            self.stats.skipped += 1;
            return false;
        }
        self.stats.text_chars += text.len();
        self.bounds.add(at);
        let id = self.model.new_id();
        self.model.annotations.push(Annotation::Text {
            id,
            at,
            text: text.to_string(),
            leader: None,
        });
        self.stats.labels += 1;
        true
    }

    fn path_style(node: &XmlNode) -> PathStyle {
        let Some(graphic) = node.first_descendant("graphicEntity") else {
            return PathStyle {
                stroke: true,
                fill: false,
                stroke_color: 0xff00_0000,
                fill_color: 0xff00_0000,
                weight_mm: None,
                dashed: false,
            };
        };
        let stroke = graphic.attr_bool("shouldStroke").unwrap_or(true);
        let fill_color = graphic.attr_u32("fillColor");
        let fill = graphic
            .attr_bool("shouldFill")
            .unwrap_or(fill_color.is_some() || !stroke);
        // LayOut stores line weights in points; SketchCraft keeps drawing-sheet weights in millimetres.
        let weight_mm = graphic
            .attr_f64("strokeWidth")
            .map(|w| (w * 25.4 / 72.0).clamp(0.05, 2.0));
        let dashed = graphic
            .attr("strokeDashPattern")
            .is_some_and(|v| !matches!(v.trim(), "0" | ""));
        PathStyle {
            stroke,
            fill,
            stroke_color: graphic.attr_u32("strokeColor").unwrap_or(0xff00_0000),
            fill_color: fill_color.unwrap_or(0xff00_0000),
            weight_mm,
            dashed,
        }
    }

    fn edge_draft(style: PathStyle) -> EdgeDraft {
        let line = if style.dashed { "dashed" } else { "solid" };
        EdgeDraft {
            weight_mm: style.weight_mm,
            line: Some(line.into()),
            color: Some(argb_hex(style.stroke_color)),
            ..Default::default()
        }
    }

    /// The faces a shape just became: itself, and its other pieces when it crosses shapes made before it (those pieces
    /// have no material yet). `first_new` is the model's next id from before it was made.
    fn new_pieces(&self, face: Id, first_new: Id) -> Vec<Id> {
        let more = self.model.faces.range(first_new..).filter(|(id, f)| **id != face && f.material.is_none()).map(|(id, _)| *id);
        std::iter::once(face).chain(more).collect()
    }

    /// Hide the new edges of a shape's `pieces` that LayOut doesn't draw: all of them when it has no stroke, else those
    /// where shapes made before it cut it, which aren't on its own outlines `drawn`.
    fn soften_new_edges(&mut self, pieces: &[Id], first_new: Id, drawn: &[Vec<DVec3>]) -> Result<()> {
        let on_outline = |p: DVec3| {
            drawn.iter().flat_map(|r| r.iter().zip(r.iter().cycle().skip(1))).any(|(a, b)| {
                let d = *b - *a;
                let t = if d.length_squared() > 0.0 { ((p - *a).dot(d) / d.length_squared()).clamp(0.0, 1.0) } else { 0.0 };
                (*a + d * t).distance(p) < 1e-6
            })
        };
        // a shape in one piece has no edges but its outline
        if !drawn.is_empty() && pieces.len() < 2 {
            return Ok(());
        }
        for piece in pieces {
            self.check()?;
            let Some(face) = self.model.faces.get(piece) else { continue };
            let loops: Vec<Vec<DVec3>> = face.loops().map(|l| self.model.pts(l)).collect();
            for l in &loops {
                for (a, b) in l.iter().zip(l.iter().cycle().skip(1)) {
                    if !drawn.is_empty() && on_outline((*a + *b) / 2.0) {
                        continue;
                    }
                    let (Ok(va), Ok(vb)) = (self.vertex(*a), self.vertex(*b)) else { continue };
                    let Some(id) = self.model.find_edge_with(va, vb, &mut self.stats.look).filter(|id| *id >= first_new) else { continue };
                    if let Some(edge) = self.model.edges.get_mut(&id) {
                        edge.soft = true;
                    }
                }
            }
        }
        Ok(())
    }

    fn render_path(&mut self, node: &XmlNode, transform: Affine2) -> Result<()> {
        let transform = transform.then(Affine2::from_node(node).unwrap_or_default());
        if !transform.finite() {
            self.stats.skipped += 1;
            return Ok(());
        }
        let Some(elements) = node.child("elements").map(|n| n.text.as_str()) else {
            self.stats.skipped += 1;
            return Ok(());
        };
        let Some(points) = node.child("points2f").map(|n| n.text.as_str()) else {
            self.stats.skipped += 1;
            return Ok(());
        };
        let mut commands = Vec::new();
        for value in elements.split(',') {
            if commands.len() >= MAX_PATH_COMMANDS {
                self.stats.skipped += 1;
                return Ok(());
            }
            let Ok(command) = value.trim().parse::<i32>() else {
                self.stats.skipped += 1;
                return Ok(());
            };
            commands.push(command);
        }
        let mut numbers = Vec::new();
        for value in points.split(',') {
            if numbers.len() >= MAX_PATH_VALUES {
                self.stats.skipped += 1;
                return Ok(());
            }
            let Ok(number) = value.trim().parse::<f64>() else {
                self.stats.skipped += 1;
                return Ok(());
            };
            if !number.is_finite() {
                self.stats.skipped += 1;
                return Ok(());
            }
            numbers.push(number);
        }
        if numbers.len() % 2 != 0 {
            self.stats.skipped += 1;
            return Ok(());
        }
        let points: Vec<(f64, f64)> = numbers
            .chunks_exact(2)
            .map(|p| transform.point(p[0], p[1]))
            .collect();
        if points.iter().any(|p| !p.0.is_finite() || !p.1.is_finite()) {
            self.stats.skipped += 1;
            return Ok(());
        }
        let mut needed = 0usize;
        for command in &commands {
            needed += match command {
                0 | 1 | 10 => 1,
                2 => 3,
                3 => 0,
                _ => {
                    self.stats.skipped += 1;
                    return Ok(());
                }
            };
            if needed > points.len() {
                self.stats.skipped += 1;
                return Ok(());
            }
        }
        let style = Self::path_style(node);
        if !style.stroke && !style.fill {
            return Ok(());
        }
        let draft = style.stroke.then(|| Self::edge_draft(style));
        let mut at = 0usize;
        let mut current: Option<(f64, f64)> = None;
        let mut start: Option<(f64, f64)> = None;
        let mut contour: Vec<(f64, f64)> = Vec::new();
        let mut contours: Vec<Vec<(f64, f64)>> = Vec::new();
        for command in commands {
            crate::deadline::poll();
            match command {
                0 => {
                    let Some(&p) = points.get(at) else { break };
                    at += 1;
                    if contour.len() > 1 {
                        contours.push(std::mem::take(&mut contour));
                    } else {
                        contour.clear();
                    }
                    current = Some(p);
                    start = Some(p);
                    contour.push(p);
                }
                1 | 10 => {
                    let Some(&p) = points.get(at) else { break };
                    at += 1;
                    let Some(q) = current else {
                        current = Some(p);
                        start = Some(p);
                        contour.push(p);
                        continue;
                    };
                    if style.stroke {
                        self.add_edge(self.point(q.0, q.1), self.point(p.0, p.1), draft.clone())?;
                    }
                    contour.push(p);
                    current = Some(p);
                }
                2 => {
                    if at + 3 > points.len() {
                        break;
                    }
                    let c1 = points[at];
                    let c2 = points[at + 1];
                    let end = points[at + 2];
                    at += 3;
                    let Some(q) = current else {
                        current = Some(end);
                        start = Some(end);
                        contour.push(end);
                        continue;
                    };
                    let p0 = q;
                    let mut previous = p0;
                    for i in 1..=16 {
                        let t = i as f64 / 16.0;
                        let u = 1.0 - t;
                        let p = (
                            p0.0 * (u * u * u)
                                + c1.0 * (3.0 * u * u * t)
                                + c2.0 * (3.0 * u * t * t)
                                + end.0 * (t * t * t),
                            p0.1 * (u * u * u)
                                + c1.1 * (3.0 * u * u * t)
                                + c2.1 * (3.0 * u * t * t)
                                + end.1 * (t * t * t),
                        );
                        if style.stroke {
                            self.add_edge(
                                self.point(previous.0, previous.1),
                                self.point(p.0, p.1),
                                draft.clone(),
                            )?;
                        }
                        contour.push(p);
                        previous = p;
                    }
                    current = Some(end);
                }
                3 => {
                    if let (Some(q), Some(s)) = (current, start) {
                        if style.stroke {
                            self.add_edge(
                                self.point(q.0, q.1),
                                self.point(s.0, s.1),
                                draft.clone(),
                            )?;
                        }
                        contour.push(s);
                    }
                    if contour.len() > 1 {
                        contours.push(std::mem::take(&mut contour));
                    } else {
                        contour.clear();
                    }
                    current = start;
                }
                _ => {
                    self.stats.skipped += 1;
                    break;
                }
            }
        }
        if contour.len() > 1 {
            contours.push(contour);
        }
        if !style.fill {
            return Ok(());
        }
        self.add_fill(contours, &style)?;
        Ok(())
    }

    /// A filled shape becomes a face in the model: its outline, its colour, and the holes cut out of it.
    fn add_fill(&mut self, contours: Vec<Vec<(f64, f64)>>, style: &PathStyle) -> Result<()> {
        let (rgb, alpha) = argb_rgb(style.fill_color);
        if alpha <= 0.0 {
            return Ok(());
        }
        let material = fill_material(self.model, rgb, alpha);

        let mut fill_contours = Vec::new();
        for mut contour in contours {
            contour.dedup_by(|a, b| (a.0 - b.0).abs() < 1e-9 && (a.1 - b.1).abs() < 1e-9);
            if contour.len() > 1 {
                let first = contour[0];
                let last = *contour.last().unwrap();
                if (first.0 - last.0).abs() < 1e-9 && (first.1 - last.1).abs() < 1e-9 {
                    contour.pop();
                }
            }
            if contour.len() < 3 {
                continue;
            }
            if contour.len() > MAX_FILL_CORNERS {
                self.stats.skipped += 1;
                continue;
            }
            let area = signed_area(&contour);
            if !area.is_finite() || area.abs() < 1e-12 {
                continue;
            }
            fill_contours.push(FillContour {
                points: contour,
                area,
            });
        }
        for region in fill_regions(&fill_contours) {
            self.check()?;
            if self.stats.faces >= MAX_ENTITIES {
                self.stats.skipped += 1;
                continue;
            }
            let outer = &fill_contours[region.outer].points;
            let mut points: Vec<DVec3> = outer.iter().map(|p| self.point(p.0, p.1)).collect();
            let area = (0..points.len())
                .map(|i| {
                    let a = points[i];
                    let b = points[(i + 1) % points.len()];
                    a.x * b.y - a.y * b.x
                })
                .sum::<f64>();
            if area < 0.0 {
                points.reverse();
            }
            let first_new = self.model.next_id;
            let Ok(face) = self.polygon(&points) else {
                self.stats.skipped += 1;
                continue;
            };
            let pieces = self.new_pieces(face, first_new);
            let mut drawn = if style.stroke { vec![points.clone()] } else { Vec::new() };
            for hole_index in region.holes {
                let hole = &fill_contours[hole_index].points;
                let mut hole_points: Vec<DVec3> =
                    hole.iter().map(|p| self.point(p.0, p.1)).collect();
                let hole_area = (0..hole_points.len())
                    .map(|i| {
                        let a = hole_points[i];
                        let b = hole_points[(i + 1) % hole_points.len()];
                        a.x * b.y - a.y * b.x
                    })
                    .sum::<f64>();
                // Face holes run clockwise about the face's normal.
                if hole_area > 0.0 {
                    hole_points.reverse();
                }
                if hole_points.len() < 3 {
                    continue;
                }
                let ring: Vec<Id> = hole_points
                    .iter()
                    .map(|point| self.vertex(*point))
                    .collect::<Result<_>>()?;
                for pair in ring.windows(2) {
                    self.model.edge_with(pair[0], pair[1], &mut self.stats.look);
                }
                if let (Some(&first), Some(&last)) = (ring.first(), ring.last()) {
                    self.model.edge_with(last, first, &mut self.stats.look);
                }
                // in the piece it lies in, when shapes made before cut this one apart
                let flat = |p: &DVec3| p.truncate();
                let owner = if pieces.len() == 1 {
                    Some(face)
                } else {
                    pieces.iter().copied().find(|id| {
                        let outer: Vec<_> = self.model.faces.get(id).map(|f| self.model.pts(&f.outer)).unwrap_or_default().iter().map(flat).collect();
                        hole_points.iter().all(|p| crate::geom::inside_or_on(flat(p), &outer))
                    })
                };
                if style.stroke {
                    drawn.push(hole_points);
                }
                if let Some(face) = owner.and_then(|id| self.model.faces.get_mut(&id)) {
                    face.holes.push(ring);
                }
            }
            for piece in &pieces {
                if let Some(face) = self.model.faces.get_mut(piece) {
                    face.material = Some(material.clone());
                }
            }
            self.soften_new_edges(&pieces, first_new, &drawn)?;
            for p in &points {
                self.bounds.add(*p);
            }
            self.stats.faces += 1;
            self.stats.fills += 1;
        }
        Ok(())
    }

    /// A LayOut rectangle: its outline as edges, its colour as a face.
    fn render_rectangle(&mut self, node: &XmlNode, transform: Affine2) -> Result<()> {
        let transform = transform.then(Affine2::from_node(node).unwrap_or_default());
        if !transform.finite() {
            self.stats.skipped += 1;
            return Ok(());
        }
        let Some(rect) = node.first_descendant("rectangleBase") else {
            self.stats.skipped += 1;
            return Ok(());
        };
        let x = rect.attr_f64("x").unwrap_or(0.0);
        let y = rect.attr_f64("y").unwrap_or(0.0);
        let w = rect.attr_f64("width").unwrap_or(0.0);
        let h = rect.attr_f64("height").unwrap_or(0.0);
        if !w.is_finite() || !h.is_finite() || w <= 0.0 || h <= 0.0 {
            self.stats.skipped += 1;
            return Ok(());
        }
        let placement = transform.then(Affine2::from_node(rect).unwrap_or_default());
        if !placement.finite() {
            self.stats.skipped += 1;
            return Ok(());
        }
        let corners = [
            (x, y),
            (x + w, y),
            (x + w, y + h),
            (x, y + h),
        ];
        let mut points = Vec::with_capacity(4);
        for (px, py) in corners {
            let p = placement.point(px, py);
            if !p.0.is_finite() || !p.1.is_finite() {
                self.stats.skipped += 1;
                return Ok(());
            }
            points.push(p);
        }
        let style = Self::path_style(node);
        if !style.stroke && !style.fill {
            return Ok(());
        }
        if style.stroke {
            let draft = Self::edge_draft(style);
            for i in 0..4 {
                let a = points[i];
                let b = points[(i + 1) % 4];
                self.add_edge(self.point(a.0, a.1), self.point(b.0, b.1), Some(draft.clone()))?;
            }
        }
        if style.fill {
            self.add_fill(vec![points], &style)?;
        }
        Ok(())
    }

    /// Put text at the transformed centre of each line in a LayOut rectangle.
    /// SketchCraft text itself cannot rotate, so a rotated label stays
    /// horizontal but keeps the position it has in the sheet.
    fn add_text_rect(&mut self, rect: &XmlNode, transform: Affine2, text: &str, size_pt: Option<f64>) -> Result<()> {
        let x = rect.attr_f64("x").unwrap_or(0.0);
        let y = rect.attr_f64("y").unwrap_or(0.0);
        let w = rect.attr_f64("width").unwrap_or(0.0);
        let h = rect.attr_f64("height").unwrap_or(0.0);
        let placement = transform.then(Affine2::from_node(rect).unwrap_or_default());
        if !placement.finite() {
            self.stats.skipped += 1;
            return Ok(());
        }
        let lines: Vec<&str> = text
            .lines()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .collect();
        let line_h = (h / lines.len().max(1) as f64).max(0.08);
        let mut kept = Vec::new();
        for (i, line) in lines.iter().enumerate() {
            if i % 256 == 0 {
                self.check()?;
            }
            let (px, py) = placement.point(x + w / 2.0, y + line_h * (i as f64 + 0.5));
            if !px.is_finite() || !py.is_finite() {
                self.stats.skipped += 1;
                continue;
            }
            let at = self.point(px, py);
            if self.add_text(at, line) {
                kept.push(*line);
            }
        }
        // the page says what the model says, no more
        self.add_sheet_text(rect, &placement, &kept, size_pt);
        Ok(())
    }

    /// The same text on the page as editable paper text: the sheet shows the page as it was drawn, its labels and
    /// dimension values included.
    fn add_sheet_text(
        &mut self,
        rect: &XmlNode,
        placement: &Affine2,
        lines: &[&str],
        size_pt: Option<f64>,
    ) {
        let Some(sheet) = self.sheet else { return };
        if lines.is_empty() {
            return;
        }
        let x = rect.attr_f64("x").unwrap_or(0.0);
        let y = rect.attr_f64("y").unwrap_or(0.0);
        let w = rect.attr_f64("width").unwrap_or(0.0);
        let h = rect.attr_f64("height").unwrap_or(0.0);
        let (tx, ty) = placement.point(x, y);
        if !tx.is_finite() || !ty.is_finite() {
            return;
        }
        // the letters' height: the text's own size, or what its box leaves for a line
        let cap_mm = match size_pt {
            Some(pt) if pt.is_finite() && pt > 0.0 => (pt * 25.4 / 72.0 * 0.73).clamp(0.5, 200.0),
            _ => {
                let line_h = (h / lines.len().max(1) as f64).max(0.08);
                (line_h * 25.4 * 0.58).clamp(0.5, 200.0)
            }
        };
        // the first line's baseline: the top of the box, plus the line's rise
        let at_mm = [tx * 25.4, ty * 25.4 + cap_mm * 1.1];
        let width_mm = (w * 25.4).clamp(1.0, 3000.0);
        self.texts.push(crate::drafting::Text {
            sheet,
            z: 0,
            at_mm,
            box_mm: Some([width_mm, 0.0]),
            paragraphs: lines.iter().map(|s| s.to_string()).collect(),
            align: crate::drafting::Align::Left,
            height_mm: Some(cap_mm),
            style: None,
            leader: None,
            made_by: String::new(),
            extra: crate::drafting::Extra::new(),
        });
    }

    fn render_dimension(&mut self, node: &XmlNode, transform: Affine2) -> Result<()> {
        let transform = transform.then(Affine2::from_node(node).unwrap_or_default());
        if !transform.finite() {
            self.stats.skipped += 1;
            return Ok(());
        }
        for child in &node.children {
            if matches!(
                child.local(),
                "extensionLine1" | "extensionLine2" | "dimensionLine" | "leaderLine"
            ) {
                self.render_path(child, transform)?;
            }
        }
        let start = node.first_descendant("startConnectionPoint").and_then(|n| {
            let p = transform.point(n.attr_f64("x")?, n.attr_f64("y")?);
            (p.0.is_finite() && p.1.is_finite()).then_some(p)
        });
        let end = node.first_descendant("endConnectionPoint").and_then(|n| {
            let p = transform.point(n.attr_f64("x")?, n.attr_f64("y")?);
            (p.0.is_finite() && p.1.is_finite()).then_some(p)
        });
        let text_node = node.first_descendant("dimensionText");
        let rtf = text_node
            .and_then(|n| n.child("rtfTextRep"))
            .map(|n| n.text.as_str())
            .unwrap_or("");
        let Some(mut text) = self.words(rtf) else {
            self.stats.skipped += 1;
            return Ok(());
        };
        let automatic = text.trim() == "<>" || text.trim().is_empty();
        if automatic {
            if let (Some(a), Some(b)) = (start, end) {
                text = dimension_value(node, a, b);
            }
        }
        if let Some(dimension_text) = text_node {
            if let Some(rect) = dimension_text.first_descendant("rectangleBase") {
                let size = text_node
                    .and_then(|n| n.child("rtfTextRep"))
                    .and_then(|n| rtf_font_size(&n.text));
                self.add_text_rect(rect, transform, &text, size)?;
            }
        }
        self.stats.dimensions += 1;
        Ok(())
    }

    fn render_text(&mut self, node: &XmlNode, transform: Affine2) -> Result<()> {
        let rtf = node
            .child("rtfTextRep")
            .map(|n| n.text.as_str())
            .unwrap_or("");
        let Some(text) = self.words(rtf) else {
            self.stats.skipped += 1;
            return Ok(());
        };
        let Some(rect) = node.first_descendant("rectangleBase") else {
            self.stats.skipped += 1;
            return Ok(());
        };
        let transform = transform.then(Affine2::from_node(node).unwrap_or_default());
        if !transform.finite() {
            self.stats.skipped += 1;
            return Ok(());
        }
        self.add_text_rect(rect, transform, &text, rtf_font_size(rtf))?;
        Ok(())
    }

    fn render_image(&mut self, node: &XmlNode, references: &References, transform: Affine2) -> Result<()> {
        let Some(reference) = node
            .first_descendant("imageFileReference")
            .and_then(|n| n.attr("r:id"))
        else {
            self.stats.skipped += 1;
            return Ok(());
        };
        let Some(target) = references.images.get(reference) else {
            self.stats.skipped += 1;
            return Ok(());
        };
        let Ok(target) = safe_target(target, "ref") else {
            self.stats.skipped += 1;
            return Ok(());
        };
        if !self.images.contains_key(&target) && !self.stats.pictures.contains_key(&target) {
            self.stats.skipped += 1;
            return Ok(());
        }
        let Some(rect) = node.first_descendant("rectangleBase") else {
            self.stats.skipped += 1;
            return Ok(());
        };
        let x = rect.attr_f64("x").unwrap_or(0.0);
        let y = rect.attr_f64("y").unwrap_or(0.0);
        let w = rect.attr_f64("width").unwrap_or(0.0);
        let h = rect.attr_f64("height").unwrap_or(0.0);
        let mut corners = [(x, y), (x + w, y), (x + w, y + h), (x, y + h)];
        let transform = transform
            .then(Affine2::from_node(node).unwrap_or_default())
            .then(Affine2::from_node(rect).unwrap_or_default());
        if !transform.finite() {
            self.stats.skipped += 1;
            return Ok(());
        }
        for p in &mut corners {
            let (px, py) = *p;
            *p = transform.point(px, py);
        }
        if corners.iter().any(|p| !p.0.is_finite() || !p.1.is_finite()) {
            self.stats.skipped += 1;
            return Ok(());
        }
        let mut points: Vec<DVec3> = corners.iter().map(|p| self.point(p.0, p.1)).collect();
        // the corners run from the top left; v runs up the picture
        let mut uv = [[0.0f32, 1.0], [1.0, 1.0], [1.0, 0.0], [0.0, 0.0]];
        let area = (0..4)
            .map(|i| {
                let a = points[i];
                let b = points[(i + 1) % 4];
                a.x * b.y - a.y * b.x
            })
            .sum::<f64>();
        if area < 0.0 {
            points.reverse();
            uv.reverse();
        }
        if self.stats.images >= MAX_IMAGES || self.stats.faces >= MAX_ENTITIES {
            self.stats.skipped += 1;
            return Ok(());
        }
        let first_new = self.model.next_id;
        let Ok(face) = self.polygon(&points) else {
            self.stats.skipped += 1;
            return Ok(());
        };
        let pieces = self.new_pieces(face, first_new);
        self.soften_new_edges(&pieces, first_new, &[])?;
        let [w, h] = [(0, 1), (0, 3)].map(|(a, b)| {
            let (a, b): (usize, usize) = (a, b);
            (corners[b].0 - corners[a].0).hypot(corners[b].1 - corners[a].1).max(1e-6) * INCH
        });
        let Some((material, sized)) = self.picture_material(&target, reference, w, h) else {
            return Ok(());
        };
        // per corner, and as a place on the face too: a shape drawn across the picture later cuts the face, which drops
        // what its corners held but not this
        let at = corners.map(|p| self.point(p.0, p.1));
        let (u, v) = ((at[1] - at[0]).normalize_or_zero(), (at[0] - at[3]).normalize_or_zero());
        let square = u != DVec3::ZERO && v != DVec3::ZERO && u.dot(v).abs() < 1e-4;
        let place = (sized && square).then(|| TexPlace {
            material: material.clone(),
            u: u.to_array(),
            v: v.to_array(),
            origin: at[3].to_array(),
        });
        for piece in &pieces {
            if let Some(face) = self.model.faces.get_mut(piece) {
                face.material = Some(material.clone());
                face.tex = place.clone();
                face.uv = (pieces.len() == 1 && face.outer.len() == 4).then(|| FaceUv {
                    outer: uv.to_vec(),
                    holes: Vec::new(),
                });
            }
        }
        for p in &points {
            self.bounds.add(*p);
        }
        self.stats.faces += 1;
        self.stats.images += 1;
        Ok(())
    }

    fn render_entity(&mut self, node: &XmlNode, references: &References, transform: Affine2) -> Result<()> {
        self.check()?;
        if node.attr_bool("hidden") == Some(true) || node.attr_bool("visible") == Some(false) {
            return Ok(());
        }
        match node.local() {
            "path" => self.render_path(node, transform)?,
            "rectangle" => self.render_rectangle(node, transform)?,
            "rtfText" => self.render_text(node, transform)?,
            "linearDimension" => self.render_dimension(node, transform)?,
            "image" => self.render_image(node, references, transform)?,
            "group" => {
                if self.stats.groups >= MAX_GROUPS {
                    self.stats.skipped += 1;
                    return Ok(());
                }
                let transform = transform.then(Affine2::from_node(node).unwrap_or_default());
                if !transform.finite() {
                    self.stats.skipped += 1;
                    return Ok(());
                }
                let parent = self.model.active_group;
                let name = node
                    .attr("name")
                    .filter(|n| !n.trim().is_empty())
                    .unwrap_or("Group");
                self.model.begin_group(short_name(name));
                self.stats.groups += 1;
                for child in &node.children {
                    if matches!(
                        child.local(),
                        "path" | "rectangle" | "group" | "rtfText" | "linearDimension" | "image"
                    ) {
                        self.render_entity(child, references, transform)?;
                    }
                }
                self.model.active_group = parent;
            }
            other => {
                self.stats.skipped += 1;
                // the name is the file's own text: kept short and plain, and only so many of them
                let name: String = other.chars().filter(char::is_ascii_alphanumeric).take(40).collect();
                if self.unsupported.len() < 20 || self.unsupported.contains_key(&name) {
                    *self.unsupported.entry(name).or_default() += 1;
                }
            }
        }
        Ok(())
    }
}

/// The material of a fill: its colour, and its opacity as a material of its own. A material the model already has is
/// used only when it looks exactly like that; it is never changed (other faces wear it).
fn fill_material(model: &mut Model, rgb: [f32; 3], alpha: f32) -> String {
    let hex = argb_hex(rgb.iter().fold(0, |v, c| (v << 8) | (c * 255.0).round() as u32));
    let base = if alpha < 1.0 { format!("{hex} {}%", (alpha * 100.0).round()) } else { hex };
    let wanted = Material { color: rgb, opacity: alpha, ..Default::default() };
    let same = |m: &Material| {
        m.texture.is_none()
            && (m.opacity - alpha).abs() < 1e-3
            && m.color.iter().zip(rgb).all(|(a, b)| (a - b).abs() < 2e-3)
    };
    let mut name = base.clone();
    let mut n = 2;
    while model.materials.get(&name).is_some_and(|m| !same(m)) {
        name = format!("{base} ({n})");
        n += 1;
    }
    model.materials.entry(name.clone()).or_insert(wanted);
    name
}

fn image_mime(bytes: &[u8]) -> Option<&'static str> {
    if bytes.starts_with(&[0x89, b'P', b'N', b'G', 0x0d, 0x0a, 0x1a, 0x0a]) {
        Some("image/png")
    } else if bytes.starts_with(&[0xff, 0xd8, 0xff]) {
        Some("image/jpeg")
    } else if bytes.starts_with(b"GIF8") {
        Some("image/gif")
    } else if bytes.starts_with(b"BM") {
        Some("image/bmp")
    } else if bytes.starts_with(b"II\x2a\x00") || bytes.starts_with(b"MM\x00\x2a") {
        Some("image/tiff")
    } else {
        None
    }
}

/// Check that a package image is really a picture SketchCraft can decode, and
/// name its media type from the verified format rather than its filename.
fn validated_image(bytes: &[u8]) -> Result<LayoutImage> {
    let mime = image_mime(bytes).context("that isn't a PNG, JPEG, GIF, BMP or TIFF picture")?;
    let image =
        crate::safety::decode_image(bytes, None).context("that picture could not be decoded")?;
    if matches!(mime, "image/png" | "image/jpeg") {
        return Ok(LayoutImage {
            bytes: bytes.to_vec(),
            mime,
        });
    }
    // The viewport reads PNG and JPEG data URLs. Keep other supported raster
    // formats by converting the still picture to PNG instead of dropping it.
    let mut png = Vec::new();
    image
        .write_to(&mut Cursor::new(&mut png), image::ImageFormat::Png)
        .context("that picture could not be converted to PNG")?;
    if png.len() as u64 > MAX_IMAGE_BYTES {
        bail!(
            "that converted picture is more than {} MB",
            MAX_IMAGE_BYTES >> 20
        );
    }
    Ok(LayoutImage {
        bytes: png,
        mime: "image/png",
    })
}

fn argb_hex(value: u32) -> String {
    let r = (value >> 16) & 0xff;
    let g = (value >> 8) & 0xff;
    let b = value & 0xff;
    format!("#{r:02x}{g:02x}{b:02x}")
}

fn argb_rgb(value: u32) -> ([f32; 3], f32) {
    let a = (value >> 24) & 0xff;
    let r = ((value >> 16) & 0xff) as f32 / 255.0;
    let g = ((value >> 8) & 0xff) as f32 / 255.0;
    let b = (value & 0xff) as f32 / 255.0;
    ([r, g, b], a as f32 / 255.0)
}

fn dimension_value(node: &XmlNode, start: (f64, f64), end: (f64, f64)) -> String {
    let paper = ((end.0 - start.0).powi(2) + (end.1 - start.1).powi(2)).sqrt();
    let scale = node
        .attr_f64("scale")
        .filter(|v| v.is_finite() && *v > 0.0)
        .unwrap_or(1.0);
    let model_inches = paper / scale;
    let units = node
        .first_descendant("unitsInfo")
        .and_then(|n| n.attr_usize("unit"))
        .unwrap_or(0);
    let precision = node
        .first_descendant("unitsInfo")
        .and_then(|n| n.attr_usize("precision"))
        .unwrap_or(1)
        .min(6);
    let (value, unit) = match units {
        0 => (model_inches, "in"),
        1 => (model_inches / 12.0, "ft"),
        2 => (model_inches * 25.4, "mm"),
        3 => (model_inches * 2.54, "cm"),
        4 => (model_inches * 0.0254, "m"),
        _ => (model_inches * 25.4, "mm"),
    };
    format!("{value:.precision$} {unit}")
}

/// The text's size in points: the first font size in the RTF (`\fs` is in half-points). None when it says none.
fn rtf_font_size(raw: &str) -> Option<f64> {
    let mut rest = raw;
    while let Some(i) = rest.find("\\fs") {
        let after = &rest[i + 3..];
        let digits: String = after.chars().take_while(|c| c.is_ascii_digit()).collect();
        if !digits.is_empty() {
            let half = digits.parse::<f64>().ok()?;
            return Some((half / 2.0).clamp(0.5, 400.0));
        }
        rest = after;
    }
    None
}

/// Read enough RTF to keep its visible words. Formatting, font tables and
/// other destinations are ignored; paragraphs become newlines.
fn plain_rtf(raw: &str) -> String {
    #[derive(Clone, Copy)]
    struct Group {
        skip: bool,
        /// how many characters after a `\u` stand in for it in readers without Unicode (`\uc`)
        fallback: usize,
    }
    const TOP: Group = Group { skip: false, fallback: 1 };
    let mut groups = vec![TOP];
    // groups nested past the limit: their closing braces must not close an outer one
    let mut deeper = 0usize;
    let mut out = String::new();
    let mut chars = raw.chars().peekable();
    // fallback characters still to leave out, and the first half of a character written as two `\u`
    let mut stand_ins = 0usize;
    let mut high: Option<u32> = None;
    while let Some(c) = chars.next() {
        let Group { skip, fallback } = groups.last().copied().unwrap_or(TOP);
        match c {
            '{' => {
                stand_ins = 0;
                if groups.len() < 128 {
                    groups.push(Group { skip, fallback });
                } else {
                    deeper += 1;
                }
            }
            '}' => {
                stand_ins = 0;
                if deeper > 0 {
                    deeper -= 1;
                } else if groups.len() > 1 {
                    groups.pop();
                }
            }
            // a line break in the file itself is not text
            '\r' | '\n' => {}
            '\\' => {
                let Some(next) = chars.next() else { break };
                if next.is_ascii_alphabetic() {
                    let mut word = String::from(next);
                    while let Some(c) = chars.next_if(|c| c.is_ascii_alphabetic()) {
                        word.push(c);
                    }
                    let mut digits = String::new();
                    if chars.next_if_eq(&'-').is_some() {
                        digits.push('-');
                    }
                    while let Some(c) = chars.next_if(|c| c.is_ascii_digit()) {
                        digits.push(c);
                    }
                    let parameter: Option<i64> = digits.parse().ok();
                    chars.next_if_eq(&' ');
                    if word != "u" {
                        stand_ins = 0;
                    }
                    match word.as_str() {
                        "par" | "line" if !skip => out.push('\n'),
                        "tab" if !skip => out.push('\t'),
                        "uc" => {
                            if let Some(g) = groups.last_mut() {
                                g.fallback = parameter.unwrap_or(1).clamp(0, 64) as usize;
                            }
                        }
                        "u" => {
                            // a signed 16-bit number: characters past 32767 are written negative
                            let unit = (parameter.unwrap_or(0) & 0xffff) as u32;
                            stand_ins = fallback;
                            let code = match (high.take(), unit) {
                                (_, 0xd800..=0xdbff) => {
                                    high = Some(unit);
                                    None
                                }
                                (Some(h), 0xdc00..=0xdfff) => {
                                    Some(0x10000 + ((h - 0xd800) << 10) + (unit - 0xdc00))
                                }
                                _ => Some(unit),
                            };
                            if let Some(c) = code.and_then(char::from_u32).filter(|_| !skip) {
                                out.push(c);
                            }
                        }
                        "fonttbl" | "colortbl" | "stylesheet" | "info" | "pict" | "listtable"
                        | "rsidtbl" | "generator" => {
                            if let Some(g) = groups.last_mut() {
                                g.skip = true;
                            }
                        }
                        _ => {}
                    }
                    continue;
                }
                let text = match next {
                    '\'' => {
                        let hex: String = chars.by_ref().take(2).collect();
                        u8::from_str_radix(&hex, 16).ok().map(cp1252)
                    }
                    '*' => {
                        if let Some(g) = groups.last_mut() {
                            g.skip = true;
                        }
                        None
                    }
                    // an escaped line break is a paragraph (how macOS writes them)
                    '\r' => {
                        chars.next_if_eq(&'\n');
                        Some('\n')
                    }
                    '~' => Some('\u{a0}'),
                    '_' => Some('-'),
                    // an optional hyphen
                    '-' => None,
                    other => Some(other),
                };
                let Some(c) = text else { continue };
                if stand_ins > 0 {
                    stand_ins -= 1;
                } else if !skip {
                    out.push(c);
                }
            }
            _ if stand_ins > 0 => stand_ins -= 1,
            c => {
                if !skip {
                    out.push(c);
                }
            }
        }
    }
    out.lines()
        .map(str::trim)
        .collect::<Vec<_>>()
        .join("\n")
        .trim()
        .to_string()
}

fn cp1252(byte: u8) -> char {
    const HIGH: [char; 32] = [
        '\u{20ac}', '\u{81}', '\u{201a}', '\u{0192}', '\u{201e}', '\u{2026}', '\u{2020}',
        '\u{2021}', '\u{02c6}', '\u{2030}', '\u{0160}', '\u{2039}', '\u{0152}', '\u{8d}',
        '\u{017d}', '\u{8f}', '\u{90}', '\u{2018}', '\u{2019}', '\u{201c}', '\u{201d}', '\u{2022}',
        '\u{2013}', '\u{2014}', '\u{02dc}', '\u{2122}', '\u{0161}', '\u{203a}', '\u{0153}',
        '\u{9d}', '\u{017e}', '\u{0178}',
    ];
    if (0x80..=0x9f).contains(&byte) {
        HIGH[(byte - 0x80) as usize]
    } else {
        byte as char
    }
}

/// Import a SketchUp LayOut document into the model.
pub fn import(
    model: &mut Model,
    bytes: &[u8],
    name: &str,
    page: Option<usize>,
    at: DVec3,
) -> Result<LayoutResult> {
    if bytes.len() as u64 > MAX_LAYOUT_BYTES {
        bail!(
            "that LayOut file is more than {} MB",
            MAX_LAYOUT_BYTES >> 20
        );
    }
    let mut budget = Budget::new(bytes.len());
    // the steps that cut one face out of another look at the model's own clock
    let before = model.deadline;
    model.deadline = Some(before.map_or(budget.until, |b| b.min(budget.until)));
    let until = budget.until;
    let left = until.saturating_duration_since(crate::clock::Instant::now());
    // ... and the tight loops under them (`deadline::poll`) at the thread's: those unwind when it passes, which ends the
    // import here. What was done so far is put back by the engine, as after any error.
    let made = if cfg!(panic = "unwind") {
        let outer = crate::deadline::current();
        let run = std::panic::AssertUnwindSafe(|| crate::deadline::scope(left, || import_within(model, bytes, name, page, at, &mut budget)));
        match std::panic::catch_unwind(run) {
            Ok(made) => made,
            // (the time of the command it is part of, when that ends first, is the engine's to say)
            Err(p) if crate::deadline::is_exceeded(&*p) && outer.is_none_or(|o| o > until) => Err(too_slow()),
            Err(p) => std::panic::resume_unwind(p),
        }
    } else {
        import_within(model, bytes, name, page, at, &mut budget)
    };
    model.deadline = before;
    made
}

fn import_within(
    model: &mut Model,
    bytes: &[u8],
    name: &str,
    page: Option<usize>,
    at: DVec3,
    budget: &mut Budget,
) -> Result<LayoutResult> {
    let mut zip = zip::ZipArchive::new(Cursor::new(bytes))
        .context("that isn't a SketchUp LayOut file (it isn't a ZIP package)")?;
    if zip.len() > MAX_ARCHIVE_ENTRIES {
        bail!("that LayOut file has too many entries");
    }
    let mut names = HashSet::new();
    for i in 0..zip.len() {
        let file = zip.by_index_raw(i).context("reading the LayOut archive")?;
        let name = String::from_utf8_lossy(file.name_raw()).into_owned();
        if !names.insert(name.clone()) {
            bail!("that LayOut file lists {name} twice");
        }
    }
    let mut inflated = 0u64;
    let document_bytes = read_zip_entry(&mut zip, &mut inflated, "document.xml", MAX_XML_BYTES)?;
    let references_bytes =
        read_zip_entry(&mut zip, &mut inflated, "references.xml", MAX_XML_BYTES)?;
    let document_root = parse_xml(&document_bytes, budget)?;
    drop(document_bytes);
    let references = parse_references(&parse_xml(&references_bytes, budget)?);
    drop(references_bytes);
    let mut document = parse_document(&document_root)?;

    let selected: Vec<(usize, PageDef)> = if let Some(number) = page {
        if number == 0 || number > document.pages.len() {
            bail!(
                "that LayOut file has {} pages; page {number} doesn't exist",
                document.pages.len()
            );
        }
        vec![(number - 1, document.pages[number - 1].clone())]
    } else {
        document.pages.iter().cloned().enumerate().collect()
    };

    // Every page's file is there before the model is changed; each is read when its turn comes and let go again, so a
    // document of many pages takes the memory of one.
    let mut page_files = Vec::new();
    for (_, page_def) in &selected {
        let target = references.pages.get(&page_def.reference).with_context(|| {
            format!(
                "this LayOut file has no file for its {} page",
                page_def.name
            )
        })?;
        let target = safe_target(target, "pages")?;
        if zip.index_for_name(&target).is_none() {
            bail!("the LayOut file is missing {target}");
        }
        page_files.push(target);
    }
    let mut image_bytes = HashMap::new();
    let mut seen_images = HashSet::new();
    let mut total_image_bytes = 0u64;
    for target in references.images.values() {
        if seen_images.len() >= MAX_IMAGES {
            break;
        }
        let Ok(target) = safe_target(target, "ref") else {
            continue;
        };
        if !seen_images.insert(target.clone()) {
            continue;
        }
        budget.check_time()?;
        match read_zip_entry(&mut zip, &mut inflated, &target, MAX_IMAGE_BYTES) {
            Ok(bytes) => match validated_image(&bytes) {
                Ok(image) => {
                    total_image_bytes = total_image_bytes.saturating_add(image.bytes.len() as u64);
                    if total_image_bytes > MAX_TOTAL_IMAGE_BYTES {
                        bail!(
                            "the LayOut file's pictures add up to more than {} MB",
                            MAX_TOTAL_IMAGE_BYTES >> 20
                        );
                    }
                    image_bytes.insert(target.clone(), image);
                }
                Err(e) => {
                    crate::safety::note_skipped(&target, &e.to_string());
                }
            },
            Err(e) => {
                crate::safety::note_skipped(&target, &e.to_string());
            }
        }
    }

    let previous_group = model.active_group;
    let mut stats = Stats {
        groups: 1,
        look: Lookup::with_faces(),
        ..Default::default()
    };
    let mut placed = 0usize;
    let outer = model.begin_group(name.to_string());
    let mut bounds = Bounds::default();
    let mut page_names = Vec::new();
    let mut unsupported = BTreeMap::new();
    // after the sheets the model already has
    let first_order = model.sheets.values().map(|s| s.order).max().map_or(0, |o| o.saturating_add(1));
    let mut layers_used = 0usize;
    let gap = 0.05;
    for (layout_index, ((document_index, page_def), page_file)) in
        selected.iter().zip(&page_files).enumerate()
    {
        budget.check_time()?;
        let page_bytes = read_zip_entry(&mut zip, &mut inflated, page_file, MAX_XML_BYTES)?;
        let page_root = parse_xml(&page_bytes, budget)?;
        drop(page_bytes);
        let page_content = layer_content(&page_root, &mut document.entity_budget)?;
        if stats.groups >= MAX_GROUPS {
            bail!("that LayOut file has too many groups");
        }
        stats.groups += 1;
        let page_group = model.begin_group(page_def.name.clone());
        page_names.push(page_def.name.clone());
        // the page as a sheet of its own: the Layout workspace shows the document's pages
        let sheet_id = new_page_sheet(
            model,
            &page_def.name,
            document.width,
            document.height,
            first_order.saturating_add(layout_index as i32),
        )?;
        let mut page_texts: Vec<crate::drafting::Text> = Vec::new();
        let auto_text = auto_text_values(&document, *document_index, name);
        for (layer_index, layer) in document.layers.iter().enumerate() {
            let page_visible = page_def.visibility.as_ref().map_or(true, |visibility| {
                visibility.get(layer_index).copied().unwrap_or(false)
            });
            if !layer.visible || !page_visible {
                continue;
            }
            let (content, instances) = if layer.shared {
                if !page_def.show_master_layers {
                    continue;
                }
                (&document.shared, &document.shared.instances)
            } else {
                (&page_content, &page_content.instances)
            };
            let Some(refs) = instances.get(layer.id.as_str()) else {
                continue;
            };
            if refs.is_empty() {
                continue;
            }
            layers_used += 1;
            if stats.groups >= MAX_GROUPS {
                bail!("that LayOut file has too many groups");
            }
            stats.groups += 1;
            let layer_group = model.begin_group(layer.name.clone());
            model.set_tag(&[layer_group], Some(layer.name.clone())).ok();
            for reference in refs {
                placed += 1;
                if placed > MAX_ENTITIES {
                    bail!("that LayOut file places too many entities");
                }
                let Some(&entity) = content.entities.get(reference) else {
                    stats.skipped += 1;
                    continue;
                };
                let mut importer = Importer {
                    model,
                    page_height: document.height,
                    page_x: layout_index as f64 * (document.width + gap / INCH),
                    origin: at,
                    stats: std::mem::take(&mut stats),
                    bounds: std::mem::take(&mut bounds),
                    images: &mut image_bytes,
                    auto_text: &auto_text,
                    unsupported: &mut unsupported,
                    sheet: Some(sheet_id),
                    texts: std::mem::take(&mut page_texts),
                    until: budget.until,
                };
                importer.render_entity(entity, &references, Affine2::default())?;
                stats = std::mem::take(&mut importer.stats);
                bounds = std::mem::take(&mut importer.bounds);
                page_texts = std::mem::take(&mut importer.texts);
            }
            model.active_group = Some(page_group);
        }
        model.active_group = Some(outer);
        // the page's labels and dimension values, as editable paper text on the sheet
        for text in page_texts {
            let id = model.new_id();
            model.sheet_items.insert(
                id,
                std::sync::Arc::new(crate::drafting::SheetItem::Known(
                    crate::drafting::ItemKind::Text(text),
                )),
            );
        }
        // the sheet shows the page at its own size
        add_page_viewport(
            model,
            sheet_id,
            document.width,
            document.height,
            at,
            layout_index as f64 * (document.width + gap / INCH),
        )?;
    }
    model.active_group = previous_group;
    if stats.edges == 0 && stats.faces == 0 && stats.labels == 0 {
        if !unsupported.is_empty() {
            let what: Vec<String> = unsupported.iter().map(|(k, n)| format!("{n} {k}")).collect();
            bail!("that LayOut file has nothing SketchCraft can bring in yet: its pages hold only {}{}", what.join(", "), if unsupported.contains_key("sketchUpModel") { ". SketchUp model views in LayOut are not read; open the .skp itself instead" } else { "" });
        }
        bail!("that LayOut file has no editable page content");
    }
    let focus = bounds.span().unwrap_or([at, at]);
    Ok(LayoutResult {
        group: outer,
        pages: selected.len(),
        page_names,
        layers: layers_used,
        edges: stats.edges,
        faces: stats.faces,
        labels: stats.labels,
        dimensions: stats.dimensions,
        images: stats.images,
        fills: stats.fills,
        skipped: stats.skipped,
        unsupported,
        units: "mm".into(),
        focus,
    })
}

/// One LayOut page as a sheet of its own: a saved page in the Layout workspace, showing the page at its own size.
/// The page's line work is already in the model at its own size (an inch of LayOut paper is an inch of model), so
/// the sheet shows it 1:1, pinned to the middle of the page.
fn new_page_sheet(
    model: &mut Model,
    name: &str,
    width_in: f64,
    height_in: f64,
    order: i32,
) -> Result<Id> {
    let w_mm = width_in * 25.4;
    let h_mm = height_in * 25.4;
    if !w_mm.is_finite()
        || !h_mm.is_finite()
        || w_mm <= 0.0
        || h_mm <= 0.0
        || w_mm > 3000.0
        || h_mm > 3000.0
    {
        bail!("that LayOut page has no size");
    }
    let paper_name = crate::draft::paper::name_of_size(w_mm, h_mm)
        .map(|n| n.to_string())
        .unwrap_or_else(|| format!("{}x{}", w_mm.round(), h_mm.round()));
    let sheet_id = model.new_id();
    model.sheets.insert(
        sheet_id,
        crate::drafting::Sheet {
            name: name.to_string(),
            number: String::new(),
            paper: crate::drafting::Paper {
                w_mm,
                h_mm,
                name: paper_name,
                extra: crate::drafting::Extra::new(),
            },
            order,
            title_block: None,
            fields: std::collections::BTreeMap::new(),
            issued: Vec::new(),
            // the page brings its own border and title block
            extra: [(crate::drafting::PLAIN_SHEET.to_string(), serde_json::Value::Bool(true))].into_iter().collect(),
        },
    );
    Ok(sheet_id)
}

/// The window on the model that shows one LayOut page: the page's own size, pinned to the middle of the page.
fn add_page_viewport(
    model: &mut Model,
    sheet: Id,
    width_in: f64,
    height_in: f64,
    at: DVec3,
    page_x_in: f64,
) -> Result<()> {
    let w_mm = width_in * 25.4;
    let h_mm = height_in * 25.4;
    // the middle of the page, in model metres
    let centre = DVec3::new(
        at.x + (page_x_in + width_in / 2.0) * INCH,
        at.y + height_in / 2.0 * INCH,
        at.z,
    );
    let viewport_id = model.new_id();
    model.sheet_items.insert(
        viewport_id,
        std::sync::Arc::new(crate::drafting::SheetItem::Known(
            crate::drafting::ItemKind::Viewport(crate::drafting::Viewport {
                sheet,
                z: 0,
                rect_mm: [0.0, 0.0, w_mm, h_mm],
                crop: None,
                anchor: [centre.x, centre.y, centre.z],
                rotation: 0.0,
                // the page is at its own size: one paper millimetre is one model millimetre
                scale: 1.0,
                view: crate::drafting::ViewKind::View3d {
                    // straight down, with a hair off the vertical so the projection has a right way
                    eye: [centre.x, centre.y - 0.0001, centre.z + 1.0],
                    target: [centre.x, centre.y, centre.z],
                    fov: 40.0,
                    parallel: true,
                    extra: crate::drafting::Extra::new(),
                },
                tags: std::collections::BTreeMap::new(),
                opacity: 1.0,
                render: crate::drafting::RenderMode::Vector,
                scene: None,
                label: String::new(),
                made_by: String::new(),
                home: None,
                // the page's fills and pictures are drawn too, not only its lines
                extra: [(crate::drafting::PAGE_ART.to_string(), serde_json::Value::Bool(true))].into_iter().collect(),
            }),
        )),
    );
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use std::io::Write;
    use zip::write::SimpleFileOptions;

    fn package_files(files: &[(&str, Vec<u8>)]) -> Vec<u8> {
        let mut zip = zip::ZipWriter::new(Cursor::new(Vec::new()));
        let options = SimpleFileOptions::default();
        for (name, bytes) in files {
            zip.start_file(*name, options).unwrap();
            zip.write_all(bytes).unwrap();
        }
        zip.finish().unwrap().into_inner()
    }

    fn package(document: &str, references: &str, pages: &[(&str, &str)]) -> Vec<u8> {
        let mut files = vec![
            ("document.xml", document.as_bytes().to_vec()),
            ("references.xml", references.as_bytes().to_vec()),
        ];
        files.extend(
            pages
                .iter()
                .map(|(name, text)| (*name, text.as_bytes().to_vec())),
        );
        package_files(&files)
    }

    fn tiny_png() -> Vec<u8> {
        use base64::Engine as _;
        base64::engine::general_purpose::STANDARD
            .decode("iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAFklEQVR4nGP8z8DAwMDAxMDAwMDAAAANHQEDasKb6QAAAABJRU5ErkJggg==")
            .unwrap()
    }

    fn archive() -> Vec<u8> {
        let document = r#"<?xml version="1.0"?>
<ld:layoutDocument xmlns:ld="http://sketchup.google.com/schemas/layout/1.0/layoutdocument" xmlns:l="http://sketchup.google.com/schemas/layout/1.0/layout" xmlns:r="http://sketchup.google.com/schemas/layout/1.0/references" xmlns:e="http://sketchup.google.com/schemas/layout/1.0/entities">
  <ld:pageInfo width="11" height="8.5"/>
  <ld:layerManager><ld:layerDefinition id="id1" name="Default" visible="1" shared="0"/></ld:layerManager>
  <ld:autoTextManager><ld:autoTextDefinition name="ClientName" type="3" textValue="Ada Lovelace"/></ld:autoTextManager>
  <ld:pageManager><ld:pageRef r:id="id2" id="id7" name="Plan" showMasterLayers="1"><r:layerVisibility>1</r:layerVisibility></ld:pageRef></ld:pageManager>
</ld:layoutDocument>"#;
        let references = r#"<references xmlns:r="http://sketchup.google.com/schemas/layout/1.0/references"><r:pageFileReference r:id="id2" internalTarget="pages/page2.xml"/></references>"#;
        let page = r#"<page xmlns:l="http://sketchup.google.com/schemas/layout/1.0/layout" xmlns:ld="http://sketchup.google.com/schemas/layout/1.0/layoutdocument" xmlns:r="http://sketchup.google.com/schemas/layout/1.0/references" xmlns:e="http://sketchup.google.com/schemas/layout/1.0/entities">
  <layerEntityManager><entityList>
    <e:path id="id10"><e:graphicEntity shouldStroke="1" strokeWidth="0.5"/><e:elements>0,1</e:elements><e:points2f>1,2,3,4</e:points2f></e:path>
    <e:path id="id12"><e:graphicEntity shouldStroke="1" shouldFill="1" fillColor="4278190081" strokeWidth="0.5"/><e:elements>0,1,1,3</e:elements><e:points2f>5,6,7,6,5,8</e:points2f></e:path>
    <e:rtfText id="id11"><e:placedFileReference><e:rectangleBase x="1" y="1" width="2" height="0.5"/></e:placedFileReference><e:rtfTextRep>{\rtf1\ansi &lt;ClientName&gt;\par World\par}</e:rtfTextRep></e:rtfText>
  </entityList><layerInstanceManager><ld:layerInstance><ld:layerDefinition l:ref="id1"/><ld:entityList><e:entity l:ref="id10"/><e:entity l:ref="id12"/><e:entity l:ref="id11"/></ld:entityList></ld:layerInstance></layerInstanceManager></layerEntityManager>
</page>"#;
        package(document, references, &[("pages/page2.xml", page)])
    }

    #[test]
    fn opposite_winding_contours_make_a_hole() {
        let outer = FillContour {
            points: vec![(1.0, 1.0), (5.0, 1.0), (5.0, 5.0), (1.0, 5.0)],
            area: signed_area(&[(1.0, 1.0), (5.0, 1.0), (5.0, 5.0), (1.0, 5.0)]),
        };
        let inner = FillContour {
            points: vec![(2.0, 2.0), (2.0, 4.0), (4.0, 4.0), (4.0, 2.0)],
            area: signed_area(&[(2.0, 2.0), (2.0, 4.0), (4.0, 4.0), (4.0, 2.0)]),
        };
        let regions = fill_regions(&[outer, inner]);
        assert_eq!(regions.len(), 1);
        assert_eq!(regions[0].outer, 0);
        assert_eq!(regions[0].holes, vec![1]);
    }

    #[test]
    fn rtf_keeps_words_and_paragraphs() {
        let text = plain_rtf(r#"{\rtf1\ansi{\fonttbl{\f0 Arial;}}\fs18 Hello\par World\par}"#);
        assert_eq!(text, "Hello\nWorld");
    }

    #[test]
    fn imports_a_layout_page_as_editable_content() {
        let mut model = Model::default();
        let result = import(&mut model, &archive(), "Plan.layout", None, DVec3::ZERO).unwrap();
        assert_eq!(result.pages, 1);
        assert_eq!(result.edges, 4);
        assert_eq!(result.faces, 1);
        assert_eq!(result.fills, 1);
        assert_eq!(result.labels, 2);
        assert_eq!(model.annotations.len(), 2);
        assert!(
            matches!(&model.annotations[0], crate::model::Annotation::Text { text, .. } if text == "Ada Lovelace")
        );
        assert!(
            matches!(&model.annotations[1], crate::model::Annotation::Text { text, .. } if text == "World")
        );
        assert_eq!(model.groups.len(), 3);
    }

    #[test]
    fn fill_only_paths_make_faces_without_visible_outlines() {
        let document = r#"<ld:layoutDocument xmlns:ld="http://sketchup.google.com/schemas/layout/1.0/layoutdocument" xmlns:l="http://sketchup.google.com/schemas/layout/1.0/layout" xmlns:r="http://sketchup.google.com/schemas/layout/1.0/references"><ld:pageInfo width="11" height="8.5"/><ld:layerManager><ld:layerDefinition id="id1" name="Default" visible="1" shared="0"/></ld:layerManager><ld:pageManager><ld:pageRef r:id="id2" id="id7" name="Plan" showMasterLayers="1"><r:layerVisibility>1</r:layerVisibility></ld:pageRef></ld:pageManager></ld:layoutDocument>"#;
        let references = r#"<references xmlns:r="http://sketchup.google.com/schemas/layout/1.0/references"><r:pageFileReference r:id="id2" internalTarget="pages/page2.xml"/></references>"#;
        let page = r#"<page xmlns:l="http://sketchup.google.com/schemas/layout/1.0/layout" xmlns:ld="http://sketchup.google.com/schemas/layout/1.0/layoutdocument" xmlns:r="http://sketchup.google.com/schemas/layout/1.0/references" xmlns:e="http://sketchup.google.com/schemas/layout/1.0/entities"><layerEntityManager><entityList><e:path id="id10"><e:graphicEntity shouldStroke="0" shouldFill="1" fillColor="4284769634"/><e:elements>0,1,1,3</e:elements><e:points2f>1,1,3,1,1,3</e:points2f></e:path></entityList><layerInstanceManager><ld:layerInstance><ld:layerDefinition l:ref="id1"/><ld:entityList><e:entity l:ref="id10"/></ld:entityList></ld:layerInstance></layerInstanceManager></layerEntityManager></page>"#;
        let mut model = Model::default();
        let result = import(
            &mut model,
            &package(document, references, &[("pages/page2.xml", page)]),
            "Plan.layout",
            None,
            DVec3::ZERO,
        )
        .unwrap();
        assert_eq!(result.faces, 1);
        assert_eq!(result.fills, 1);
        assert_eq!(model.edges.len(), 3);
        assert!(model.edges.values().all(|edge| edge.soft));
        let face = model.faces.values().next().unwrap();
        assert_eq!(face.material.as_deref(), Some("#646562"));
    }

    #[test]
    fn a_rectangle_becomes_its_outline_and_its_colour() {
        let document = r#"<ld:layoutDocument xmlns:ld="http://sketchup.google.com/schemas/layout/1.0/layoutdocument" xmlns:l="http://sketchup.google.com/schemas/layout/1.0/layout" xmlns:r="http://sketchup.google.com/schemas/layout/1.0/references"><ld:pageInfo width="11" height="8.5"/><ld:layerManager><ld:layerDefinition id="id1" name="Default" visible="1" shared="0"/></ld:layerManager><ld:pageManager><ld:pageRef r:id="id2" id="id7" name="Plan" showMasterLayers="1"><r:layerVisibility>1</r:layerVisibility></ld:pageRef></ld:pageManager></ld:layoutDocument>"#;
        let references = r#"<references xmlns:r="http://sketchup.google.com/schemas/layout/1.0/references"><r:pageFileReference r:id="id2" internalTarget="pages/page2.xml"/></references>"#;
        let page = r#"<page xmlns:l="http://sketchup.google.com/schemas/layout/1.0/layout" xmlns:ld="http://sketchup.google.com/schemas/layout/1.0/layoutdocument" xmlns:r="http://sketchup.google.com/schemas/layout/1.0/references" xmlns:e="http://sketchup.google.com/schemas/layout/1.0/entities"><layerEntityManager><entityList><e:rectangle id="id10" shape="0" rounding="0"><e:rectangleBase x="1" y="2" width="2" height="1"><e:graphicEntity shouldFill="1" fillColor="4284769634" strokeWidth="0.5"/></e:rectangleBase></e:rectangle></entityList><layerInstanceManager><ld:layerInstance><ld:layerDefinition l:ref="id1"/><ld:entityList><e:entity l:ref="id10"/></ld:entityList></ld:layerInstance></layerInstanceManager></layerEntityManager></page>"#;
        let mut model = Model::default();
        let result = import(
            &mut model,
            &package(document, references, &[("pages/page2.xml", page)]),
            "Plan.layout",
            None,
            DVec3::ZERO,
        )
        .unwrap();
        assert_eq!(result.skipped, 0);
        assert_eq!(result.faces, 1);
        assert_eq!(result.fills, 1);
        // the outline is four edges, at the rectangle's own place on the page
        assert_eq!(model.edges.len(), 4);
        let face = model.faces.values().next().unwrap();
        assert_eq!(face.material.as_deref(), Some("#646562"));
        let (lo, hi) = model.world_bounds().unwrap();
        assert!((lo.x - 0.0254).abs() < 1e-6 && (hi.x - 0.0762).abs() < 1e-6);
    }

    #[test]
    fn transformed_text_keeps_its_page_position() {
        let document = r#"<ld:layoutDocument xmlns:ld="http://sketchup.google.com/schemas/layout/1.0/layoutdocument" xmlns:l="http://sketchup.google.com/schemas/layout/1.0/layout" xmlns:r="http://sketchup.google.com/schemas/layout/1.0/references"><ld:pageInfo width="11" height="8.5"/><ld:layerManager><ld:layerDefinition id="id1" name="Default" visible="1" shared="0"/></ld:layerManager><ld:pageManager><ld:pageRef r:id="id2" id="id7" name="Plan" showMasterLayers="1"><r:layerVisibility>1</r:layerVisibility></ld:pageRef></ld:pageManager></ld:layoutDocument>"#;
        let references = r#"<references xmlns:r="http://sketchup.google.com/schemas/layout/1.0/references"><r:pageFileReference r:id="id2" internalTarget="pages/page2.xml"/></references>"#;
        let page = r#"<page xmlns:l="http://sketchup.google.com/schemas/layout/1.0/layout" xmlns:ld="http://sketchup.google.com/schemas/layout/1.0/layoutdocument" xmlns:r="http://sketchup.google.com/schemas/layout/1.0/references" xmlns:e="http://sketchup.google.com/schemas/layout/1.0/entities"><layerEntityManager><entityList><e:rtfText id="id10"><e:placedFileReference><e:rectangleBase x="10" y="2" width="2" height="1"><e:affineTransform m11="0" m12="1" m21="-1" m22="0" tx="10" ty="12"/></e:rectangleBase></e:placedFileReference><e:rtfTextRep>{\rtf1\ansi Rotated\par}</e:rtfTextRep></e:rtfText></entityList><layerInstanceManager><ld:layerInstance><ld:layerDefinition l:ref="id1"/><ld:entityList><e:entity l:ref="id10"/></ld:entityList></ld:layerInstance></layerInstanceManager></layerEntityManager></page>"#;
        let mut model = Model::default();
        import(
            &mut model,
            &package(document, references, &[("pages/page2.xml", page)]),
            "Plan.layout",
            None,
            DVec3::ZERO,
        )
        .unwrap();
        let crate::model::Annotation::Text { at, .. } = &model.annotations[0] else {
            panic!("expected text")
        };
        assert!((at.x - 12.5 * INCH).abs() < 1e-9, "x was {}", at.x);
        assert!((at.y - 7.5 * INCH).abs() < 1e-9, "y was {}", at.y);
    }

    #[test]
    fn page_selection_and_layer_visibility_are_honoured() {
        let document = r#"<ld:layoutDocument xmlns:ld="http://sketchup.google.com/schemas/layout/1.0/layoutdocument" xmlns:l="http://sketchup.google.com/schemas/layout/1.0/layout" xmlns:r="http://sketchup.google.com/schemas/layout/1.0/references"><ld:pageInfo width="11" height="8.5"/><ld:layerManager><ld:layerDefinition id="id1" name="Hidden" visible="1" shared="0"/><ld:layerDefinition id="id2" name="Visible" visible="1" shared="0"/></ld:layerManager><ld:pageManager><ld:pageRef r:id="id3" id="id7" name="First" showMasterLayers="1"><r:layerVisibility>1,1</r:layerVisibility></ld:pageRef><ld:pageRef r:id="id4" id="id8" name="Second" showMasterLayers="1"><r:layerVisibility>0,1</r:layerVisibility></ld:pageRef></ld:pageManager></ld:layoutDocument>"#;
        let references = r#"<references xmlns:r="http://sketchup.google.com/schemas/layout/1.0/references"><r:pageFileReference r:id="id3" internalTarget="pages/first.xml"/><r:pageFileReference r:id="id4" internalTarget="pages/second.xml"/></references>"#;
        let first = r#"<page xmlns:l="http://sketchup.google.com/schemas/layout/1.0/layout" xmlns:ld="http://sketchup.google.com/schemas/layout/1.0/layoutdocument" xmlns:r="http://sketchup.google.com/schemas/layout/1.0/references" xmlns:e="http://sketchup.google.com/schemas/layout/1.0/entities"><layerEntityManager><entityList><e:path id="id10"><e:graphicEntity shouldStroke="1"/><e:elements>0,1</e:elements><e:points2f>1,1,2,1</e:points2f></e:path></entityList><layerInstanceManager><ld:layerInstance><ld:layerDefinition l:ref="id1"/><ld:entityList><e:entity l:ref="id10"/></ld:entityList></ld:layerInstance></layerInstanceManager></layerEntityManager></page>"#;
        let second = r#"<page xmlns:l="http://sketchup.google.com/schemas/layout/1.0/layout" xmlns:ld="http://sketchup.google.com/schemas/layout/1.0/layoutdocument" xmlns:r="http://sketchup.google.com/schemas/layout/1.0/references" xmlns:e="http://sketchup.google.com/schemas/layout/1.0/entities"><layerEntityManager><entityList><e:path id="id11"><e:graphicEntity shouldStroke="1"/><e:elements>0,1</e:elements><e:points2f>3,1,4,1</e:points2f></e:path></entityList><layerInstanceManager><ld:layerInstance><ld:layerDefinition l:ref="id1"/><ld:entityList><e:entity l:ref="id11"/></ld:entityList></ld:layerInstance><ld:layerInstance><ld:layerDefinition l:ref="id2"/><ld:entityList><e:entity l:ref="id11"/></ld:entityList></ld:layerInstance></layerInstanceManager></layerEntityManager></page>"#;
        let bytes = package(
            document,
            references,
            &[("pages/first.xml", first), ("pages/second.xml", second)],
        );
        let mut model = Model::default();
        let result = import(&mut model, &bytes, "Plan.layout", Some(2), DVec3::ZERO).unwrap();
        assert_eq!(result.pages, 1);
        assert_eq!(result.page_names, vec!["Second"]);
        assert_eq!(result.layers, 1);
        assert_eq!(result.edges, 1);
        assert!(model.tags.contains_key("Visible"));
        assert!(!model.tags.contains_key("Hidden"));
    }

    #[test]
    fn dimensions_keep_their_layout_measurement() {
        let document = r#"<ld:layoutDocument xmlns:ld="http://sketchup.google.com/schemas/layout/1.0/layoutdocument" xmlns:l="http://sketchup.google.com/schemas/layout/1.0/layout" xmlns:r="http://sketchup.google.com/schemas/layout/1.0/references"><ld:pageInfo width="11" height="8.5"/><ld:layerManager><ld:layerDefinition id="id1" name="Default" visible="1" shared="0"/></ld:layerManager><ld:pageManager><ld:pageRef r:id="id2" id="id7" name="Plan" showMasterLayers="1"><r:layerVisibility>1</r:layerVisibility></ld:pageRef></ld:pageManager></ld:layoutDocument>"#;
        let references = r#"<references xmlns:r="http://sketchup.google.com/schemas/layout/1.0/references"><r:pageFileReference r:id="id2" internalTarget="pages/page2.xml"/></references>"#;
        let page = r#"<page xmlns:l="http://sketchup.google.com/schemas/layout/1.0/layout" xmlns:ld="http://sketchup.google.com/schemas/layout/1.0/layoutdocument" xmlns:r="http://sketchup.google.com/schemas/layout/1.0/references" xmlns:e="http://sketchup.google.com/schemas/layout/1.0/entities"><layerEntityManager><entityList><e:linearDimension id="id10" scale="0.01"><ld:unitsInfo unit="3" precision="1"/><e:dimensionText id="id11"><e:placedFileReference><e:rectangleBase x="1" y="1" width="2" height="0.5"/></e:placedFileReference><e:rtfTextRep>{\rtf1\ansi &lt;&gt;\par}</e:rtfTextRep></e:dimensionText><ld:startConnectionPoint x="0" y="0"/><ld:endConnectionPoint x="10" y="0"/></e:linearDimension></entityList><layerInstanceManager><ld:layerInstance><ld:layerDefinition l:ref="id1"/><ld:entityList><e:entity l:ref="id10"/></ld:entityList></ld:layerInstance></layerInstanceManager></layerEntityManager></page>"#;
        let mut model = Model::default();
        let result = import(
            &mut model,
            &package(document, references, &[("pages/page2.xml", page)]),
            "Plan.layout",
            None,
            DVec3::ZERO,
        )
        .unwrap();
        assert_eq!(result.dimensions, 1);
        assert!(
            matches!(&model.annotations[0], crate::model::Annotation::Text { text, .. } if text == "2540.0 cm")
        );
    }

    #[test]
    fn pictures_become_textured_faces() {
        let document = r#"<ld:layoutDocument xmlns:ld="http://sketchup.google.com/schemas/layout/1.0/layoutdocument" xmlns:l="http://sketchup.google.com/schemas/layout/1.0/layout" xmlns:r="http://sketchup.google.com/schemas/layout/1.0/references"><ld:pageInfo width="11" height="8.5"/><ld:layerManager><ld:layerDefinition id="id1" name="Default" visible="1" shared="0"/></ld:layerManager><ld:pageManager><ld:pageRef r:id="id2" id="id7" name="Plan" showMasterLayers="1"><r:layerVisibility>1</r:layerVisibility></ld:pageRef></ld:pageManager></ld:layoutDocument>"#;
        let references = r#"<references xmlns:r="http://sketchup.google.com/schemas/layout/1.0/references"><r:pageFileReference r:id="id2" internalTarget="pages/page2.xml"/><r:imageFileReference r:id="id9" internalTarget="ref/picture.png"/></references>"#;
        let page = r#"<page xmlns:l="http://sketchup.google.com/schemas/layout/1.0/layout" xmlns:ld="http://sketchup.google.com/schemas/layout/1.0/layoutdocument" xmlns:r="http://sketchup.google.com/schemas/layout/1.0/references" xmlns:e="http://sketchup.google.com/schemas/layout/1.0/entities"><layerEntityManager><entityList><e:image id="id10"><e:placedFileReference><e:rectangleBase x="1" y="1" width="4" height="3"/></e:placedFileReference><r:imageFileReference r:id="id9"/></e:image></entityList><layerInstanceManager><ld:layerInstance><ld:layerDefinition l:ref="id1"/><ld:entityList><e:entity l:ref="id10"/></ld:entityList></ld:layerInstance></layerInstanceManager></layerEntityManager></page>"#;
        let files = vec![
            ("document.xml", document.as_bytes().to_vec()),
            ("references.xml", references.as_bytes().to_vec()),
            ("pages/page2.xml", page.as_bytes().to_vec()),
            ("ref/picture.png", tiny_png()),
        ];
        let mut model = Model::default();
        let result = import(
            &mut model,
            &package_files(&files),
            "Plan.layout",
            None,
            DVec3::ZERO,
        )
        .unwrap();
        assert_eq!(result.images, 1);
        assert_eq!(result.faces, 1);
        let face = model.faces.values().next().unwrap();
        let material = model
            .materials
            .get(face.material.as_ref().unwrap())
            .unwrap();
        assert!(material
            .texture
            .as_ref()
            .unwrap()
            .data
            .starts_with("data:image/png;base64,"));
    }

    #[test]
    fn a_filled_path_keeps_its_hole() {
        let document = r#"<ld:layoutDocument xmlns:ld="http://sketchup.google.com/schemas/layout/1.0/layoutdocument" xmlns:l="http://sketchup.google.com/schemas/layout/1.0/layout" xmlns:r="http://sketchup.google.com/schemas/layout/1.0/references"><ld:pageInfo width="11" height="8.5"/><ld:layerManager><ld:layerDefinition id="id1" name="Default" visible="1" shared="0"/></ld:layerManager><ld:pageManager><ld:pageRef r:id="id2" id="id7" name="Plan" showMasterLayers="1"><r:layerVisibility>1</r:layerVisibility></ld:pageRef></ld:pageManager></ld:layoutDocument>"#;
        let references = r#"<references xmlns:r="http://sketchup.google.com/schemas/layout/1.0/references"><r:pageFileReference r:id="id2" internalTarget="pages/page2.xml"/></references>"#;
        let page = r#"<page xmlns:l="http://sketchup.google.com/schemas/layout/1.0/layout" xmlns:ld="http://sketchup.google.com/schemas/layout/1.0/layoutdocument" xmlns:r="http://sketchup.google.com/schemas/layout/1.0/references" xmlns:e="http://sketchup.google.com/schemas/layout/1.0/entities"><layerEntityManager><entityList><e:path id="id10"><e:graphicEntity shouldStroke="0" shouldFill="1" fillColor="4278190081"/><e:elements>0,1,1,1,3,0,1,1,1,3</e:elements><e:points2f>1,1,5,1,5,5,1,5,2,2,2,4,4,4,4,2</e:points2f></e:path></entityList><layerInstanceManager><ld:layerInstance><ld:layerDefinition l:ref="id1"/><ld:entityList><e:entity l:ref="id10"/></ld:entityList></ld:layerInstance></layerInstanceManager></layerEntityManager></page>"#;
        let mut model = Model::default();
        let result = import(
            &mut model,
            &package(document, references, &[("pages/page2.xml", page)]),
            "Plan.layout",
            None,
            DVec3::ZERO,
        )
        .unwrap();
        assert_eq!(result.faces, 1);
        assert_eq!(result.fills, 1);
        let face = model.faces.values().next().unwrap();
        assert_eq!(face.holes.len(), 1);
        assert_eq!(model.edges.len(), 8);
        assert!(model.edges.values().all(|edge| edge.soft));
        let hole = model.pts(&face.holes[0]);
        let area = (0..hole.len())
            .map(|i| {
                let a = hole[i];
                let b = hole[(i + 1) % hole.len()];
                a.x * b.y - a.y * b.x
            })
            .sum::<f64>();
        assert!(
            area < 0.0,
            "the hole must run clockwise about the face normal"
        );
    }

    #[test]
    fn a_dimension_can_use_auto_text() {
        let document = r#"<ld:layoutDocument xmlns:ld="http://sketchup.google.com/schemas/layout/1.0/layoutdocument" xmlns:l="http://sketchup.google.com/schemas/layout/1.0/layout" xmlns:r="http://sketchup.google.com/schemas/layout/1.0/references"><ld:pageInfo width="11" height="8.5"/><ld:layerManager><ld:layerDefinition id="id1" name="Default" visible="1" shared="0"/></ld:layerManager><ld:autoTextManager><ld:autoTextDefinition name="ClientName" type="3" textValue="Ada Lovelace"/></ld:autoTextManager><ld:pageManager><ld:pageRef r:id="id2" id="id7" name="Plan" showMasterLayers="1"><r:layerVisibility>1</r:layerVisibility></ld:pageRef></ld:pageManager></ld:layoutDocument>"#;
        let references = r#"<references xmlns:r="http://sketchup.google.com/schemas/layout/1.0/references"><r:pageFileReference r:id="id2" internalTarget="pages/page2.xml"/></references>"#;
        let page = r#"<page xmlns:l="http://sketchup.google.com/schemas/layout/1.0/layout" xmlns:ld="http://sketchup.google.com/schemas/layout/1.0/layoutdocument" xmlns:r="http://sketchup.google.com/schemas/layout/1.0/references" xmlns:e="http://sketchup.google.com/schemas/layout/1.0/entities"><layerEntityManager><entityList><e:linearDimension id="id10"><ld:unitsInfo unit="3" precision="1"/><e:dimensionText id="id11"><e:placedFileReference><e:rectangleBase x="1" y="1" width="2" height="0.5"/></e:placedFileReference><e:rtfTextRep>{\rtf1\ansi &lt;ClientName&gt;\par}</e:rtfTextRep></e:dimensionText><ld:startConnectionPoint x="0" y="0"/><ld:endConnectionPoint x="10" y="0"/></e:linearDimension></entityList><layerInstanceManager><ld:layerInstance><ld:layerDefinition l:ref="id1"/><ld:entityList><e:entity l:ref="id10"/></ld:entityList></ld:layerInstance></layerInstanceManager></layerEntityManager></page>"#;
        let mut model = Model::default();
        let result = import(
            &mut model,
            &package(document, references, &[("pages/page2.xml", page)]),
            "Plan.layout",
            None,
            DVec3::ZERO,
        )
        .unwrap();
        assert_eq!(result.dimensions, 1);
        assert!(
            matches!(&model.annotations[0], crate::model::Annotation::Text { text, .. } if text == "Ada Lovelace")
        );
    }

    #[test]
    fn an_invalid_picture_is_left_out() {
        let document = r#"<ld:layoutDocument xmlns:ld="http://sketchup.google.com/schemas/layout/1.0/layoutdocument" xmlns:l="http://sketchup.google.com/schemas/layout/1.0/layout" xmlns:r="http://sketchup.google.com/schemas/layout/1.0/references"><ld:pageInfo width="11" height="8.5"/><ld:layerManager><ld:layerDefinition id="id1" name="Default" visible="1" shared="0"/></ld:layerManager><ld:pageManager><ld:pageRef r:id="id2" id="id7" name="Plan" showMasterLayers="1"><r:layerVisibility>1</r:layerVisibility></ld:pageRef></ld:pageManager></ld:layoutDocument>"#;
        let references = r#"<references xmlns:r="http://sketchup.google.com/schemas/layout/1.0/references"><r:pageFileReference r:id="id2" internalTarget="pages/page2.xml"/><r:imageFileReference r:id="id9" internalTarget="ref/picture.png"/></references>"#;
        let page = r#"<page xmlns:l="http://sketchup.google.com/schemas/layout/1.0/layout" xmlns:ld="http://sketchup.google.com/schemas/layout/1.0/layoutdocument" xmlns:r="http://sketchup.google.com/schemas/layout/1.0/references" xmlns:e="http://sketchup.google.com/schemas/layout/1.0/entities"><layerEntityManager><entityList><e:path id="id10"><e:graphicEntity shouldStroke="1"/><e:elements>0,1</e:elements><e:points2f>1,1,2,1</e:points2f></e:path><e:image id="id11"><e:placedFileReference><e:rectangleBase x="1" y="1" width="4" height="3"/></e:placedFileReference><r:imageFileReference r:id="id9"/></e:image></entityList><layerInstanceManager><ld:layerInstance><ld:layerDefinition l:ref="id1"/><ld:entityList><e:entity l:ref="id10"/><e:entity l:ref="id11"/></ld:entityList></ld:layerInstance></layerInstanceManager></layerEntityManager></page>"#;
        let files = vec![
            ("document.xml", document.as_bytes().to_vec()),
            ("references.xml", references.as_bytes().to_vec()),
            ("pages/page2.xml", page.as_bytes().to_vec()),
            ("ref/picture.png", b"not a picture".to_vec()),
        ];
        let mut model = Model::default();
        let result = import(
            &mut model,
            &package_files(&files),
            "Plan.layout",
            None,
            DVec3::ZERO,
        )
        .unwrap();
        assert_eq!(result.images, 0);
        assert_eq!(result.faces, 0);
        assert_eq!(result.skipped, 1);
        assert!(!model
            .materials
            .values()
            .any(|material| material.texture.is_some()));
    }

    #[test]
    fn a_short_layer_visibility_list_hides_the_layers_it_does_not_name() {
        let document = r#"<ld:layoutDocument xmlns:ld="http://sketchup.google.com/schemas/layout/1.0/layoutdocument" xmlns:l="http://sketchup.google.com/schemas/layout/1.0/layout" xmlns:r="http://sketchup.google.com/schemas/layout/1.0/references"><ld:pageInfo width="11" height="8.5"/><ld:layerManager><ld:layerDefinition id="id1" name="Shown" visible="1" shared="0"/><ld:layerDefinition id="id2" name="Hidden" visible="1" shared="0"/></ld:layerManager><ld:pageManager><ld:pageRef r:id="id3" id="id7" name="Plan" showMasterLayers="1"><r:layerVisibility>1</r:layerVisibility></ld:pageRef></ld:pageManager></ld:layoutDocument>"#;
        let references = r#"<references xmlns:r="http://sketchup.google.com/schemas/layout/1.0/references"><r:pageFileReference r:id="id3" internalTarget="pages/page2.xml"/></references>"#;
        let page = r#"<page xmlns:l="http://sketchup.google.com/schemas/layout/1.0/layout" xmlns:ld="http://sketchup.google.com/schemas/layout/1.0/layoutdocument" xmlns:r="http://sketchup.google.com/schemas/layout/1.0/references" xmlns:e="http://sketchup.google.com/schemas/layout/1.0/entities"><layerEntityManager><entityList><e:path id="id10"><e:graphicEntity shouldStroke="1"/><e:elements>0,1</e:elements><e:points2f>1,1,2,1</e:points2f></e:path></entityList><layerInstanceManager><ld:layerInstance><ld:layerDefinition l:ref="id1"/><ld:entityList><e:entity l:ref="id10"/></ld:entityList></ld:layerInstance><ld:layerInstance><ld:layerDefinition l:ref="id2"/><ld:entityList><e:entity l:ref="id10"/></ld:entityList></ld:layerInstance></layerInstanceManager></layerEntityManager></page>"#;
        let mut model = Model::default();
        let result = import(
            &mut model,
            &package(document, references, &[("pages/page2.xml", page)]),
            "Plan.layout",
            None,
            DVec3::ZERO,
        )
        .unwrap();
        assert_eq!(result.layers, 1);
        assert_eq!(result.edges, 1);
        assert!(model.tags.contains_key("Shown"));
        assert!(!model.tags.contains_key("Hidden"));
    }

    #[test]
    fn page_targets_cannot_escape_the_layout_package() {
        let document = r#"<ld:layoutDocument xmlns:ld="http://sketchup.google.com/schemas/layout/1.0/layoutdocument" xmlns:l="http://sketchup.google.com/schemas/layout/1.0/layout" xmlns:r="http://sketchup.google.com/schemas/layout/1.0/references"><ld:pageInfo width="11" height="8.5"/><ld:layerManager><ld:layerDefinition id="id1" name="Default" visible="1" shared="0"/></ld:layerManager><ld:pageManager><ld:pageRef r:id="id2" id="id7" name="Plan" showMasterLayers="1"/></ld:pageManager></ld:layoutDocument>"#;
        let references = r#"<references xmlns:r="http://sketchup.google.com/schemas/layout/1.0/references"><r:pageFileReference r:id="id2" internalTarget="../outside.xml"/></references>"#;
        let mut model = Model::default();
        let err = import(
            &mut model,
            &package(document, references, &[]),
            "Plan.layout",
            None,
            DVec3::ZERO,
        )
        .unwrap_err();
        assert!(err.to_string().contains("outside its pages folder"));
    }

    #[test]
    fn opening_a_layout_replaces_the_model_only_after_it_imports() {
        use base64::Engine as _;
        let mut engine = crate::commands::Engine::new();
        let line = engine.exec_json(r#"{"cmd":"line","points":[[0,0,0],[1,0,0]]}"#);
        assert_eq!(line["ok"], true);
        assert_eq!(engine.model.edges.len(), 1);
        let bad = engine.exec_json(&json!({"cmd":"import_layout", "data": base64::engine::general_purpose::STANDARD.encode(b"not a zip"), "replace": true}).to_string());
        assert_eq!(bad["ok"], false);
        assert_eq!(engine.model.edges.len(), 1);
        let good = engine.exec_json(&json!({"cmd":"import_layout", "data": base64::engine::general_purpose::STANDARD.encode(archive()), "replace": true}).to_string());
        assert_eq!(good["ok"], true);
        assert_eq!(engine.model.edges.len(), 4);
        assert_eq!(engine.model.annotations.len(), 2);
        // opening a document starts a new model: Undo must not bring the old one back
        let undo = engine.exec_json(r#"{"cmd":"undo"}"#);
        assert_eq!(undo["ok"], false);
        assert_eq!(engine.model.edges.len(), 4);
    }

    #[test]
    fn a_page_becomes_a_sheet_that_shows_the_page() {
        let document = r#"<ld:layoutDocument xmlns:ld="http://sketchup.google.com/schemas/layout/1.0/layoutdocument" xmlns:l="http://sketchup.google.com/schemas/layout/1.0/layout" xmlns:r="http://sketchup.google.com/schemas/layout/1.0/references"><ld:pageInfo width="11" height="8.5"/><ld:layerManager><ld:layerDefinition id="id1" name="Default" visible="1" shared="0"/></ld:layerManager><ld:pageManager><ld:pageRef r:id="id2" id="id7" name="Plan" showMasterLayers="1"><r:layerVisibility>1</r:layerVisibility></ld:pageRef></ld:pageManager></ld:layoutDocument>"#;
        let references = r#"<references xmlns:r="http://sketchup.google.com/schemas/layout/1.0/references"><r:pageFileReference r:id="id2" internalTarget="pages/page2.xml"/></references>"#;
        let page = r#"<page xmlns:l="http://sketchup.google.com/schemas/layout/1.0/layout" xmlns:ld="http://sketchup.google.com/schemas/layout/1.0/layoutdocument" xmlns:r="http://sketchup.google.com/schemas/layout/1.0/references" xmlns:e="http://sketchup.google.com/schemas/layout/1.0/entities"><layerEntityManager><entityList><e:path id="id10"><e:graphicEntity shouldStroke="1"/><e:elements>0,1</e:elements><e:points2f>1,1,2,1</e:points2f></e:path><e:rtfText id="id12"><e:placedFileReference><e:rectangleBase x="2" y="3" width="4" height="0.5"/></e:placedFileReference><e:rtfTextRep>{\rtf1\fs24 Hello\par}</e:rtfTextRep></e:rtfText></entityList><layerInstanceManager><ld:layerInstance><ld:layerDefinition l:ref="id1"/><ld:entityList><e:entity l:ref="id10"/><e:entity l:ref="id12"/></ld:entityList></ld:layerInstance></layerInstanceManager></layerEntityManager></page>"#;
        let mut model = Model::default();
        let result = import(
            &mut model,
            &package(document, references, &[("pages/page2.xml", page)]),
            "Plan.layout",
            None,
            DVec3::ZERO,
        )
        .unwrap();
        assert_eq!(result.pages, 1);
        // the page is a sheet of its own, of the page's own size
        assert_eq!(model.sheets.len(), 1);
        let (sheet_id, sheet) = model.sheets.iter().next().unwrap();
        assert_eq!(sheet.name, "Plan");
        assert!((sheet.paper.w_mm - 279.4).abs() < 0.01);
        assert!((sheet.paper.h_mm - 215.9).abs() < 0.01);
        // with a window on the model showing the page at its own size
        let viewports: Vec<_> = model
            .sheet_items
            .values()
            .filter_map(|i| match &**i {
                crate::drafting::SheetItem::Known(crate::drafting::ItemKind::Viewport(v)) => {
                    Some(v)
                }
                _ => None,
            })
            .collect();
        assert_eq!(viewports.len(), 1);
        let viewport = viewports[0];
        assert_eq!(viewport.sheet, *sheet_id);
        assert_eq!(viewport.scale, 1.0);
        assert!((viewport.rect_mm[2] - 279.4).abs() < 0.01);
        // the middle of an 11 x 8.5 inch page, in metres
        assert!((viewport.anchor[0] - 0.1397).abs() < 0.001);
        assert!((viewport.anchor[1] - 0.10795).abs() < 0.001);
        // and the page's text is editable paper text on that sheet
        let texts: Vec<_> = model
            .sheet_items
            .values()
            .filter_map(|i| match &**i {
                crate::drafting::SheetItem::Known(crate::drafting::ItemKind::Text(t)) => Some(t),
                _ => None,
            })
            .collect();
        assert_eq!(texts.len(), 1);
        assert_eq!(texts[0].paragraphs, vec!["Hello".to_string()]);
        assert_eq!(texts[0].sheet, *sheet_id);
        // the label is at the text's own place on the page (2 inches from the left, 3 from the top)
        assert!((texts[0].at_mm[0] - 50.8).abs() < 0.5);
        assert!((texts[0].at_mm[1] - 76.2).abs() < 4.0);
    }

    #[test]
    fn an_agent_cannot_replace_the_model_with_a_layout() {
        use base64::Engine as _;
        let mut engine = crate::commands::Engine::new();
        engine.exec_json(r#"{"cmd":"line","points":[[0,0,0],[1,0,0]]}"#);
        let caller = crate::policy::Caller::Mcp(crate::policy::Workspace::anywhere());
        let reply = engine.exec_json_as(
            &caller,
            &json!({"cmd":"import_layout", "data": base64::engine::general_purpose::STANDARD.encode(archive()), "replace": true}).to_string(),
        );
        assert_eq!(reply["ok"], false);
        assert_eq!(engine.model.edges.len(), 1);
    }
}
