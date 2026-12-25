//! What an agent may change when it is asked from the AI panel, checked by the engine after every call and never left to
//! the agent: with something pinned, only that; otherwise anything, except that deleting what was there before it
//! started needs the person's yes. A call that goes further is taken back whole.

use crate::history::{patch_between, Patch};
use crate::model::Model;
use crate::nesting;
use crate::Id;
use serde::Serialize;
use std::collections::{BTreeMap, BTreeSet};

/// The limits of one run (`sketchcraft mcp --only 12,15`, `--ask-deletes`, `--record FILE`).
#[derive(Default)]
pub struct Limits {
    /// the pinned groups and placements; empty: the whole model
    pub only: Vec<Id>,
    /// deleting something that was in the model when the run began is refused, so the agent has to ask
    pub ask_deletes: bool,
    /// ... except these, which the person said yes to (`--may-delete 28,31`)
    pub may_delete: Vec<Id>,
    /// ... and these without an id, by a refusal's `key` (`--may-delete-also loose,scene:1f0c`)
    pub may_delete_also: Vec<String>,
    /// where each call's changes are written down, for "Undo this" (one JSON line per call)
    pub record: Option<std::path::PathBuf>,
}

/// Something a call changed that it should have left alone.
#[derive(Clone, Debug, PartialEq, Eq, PartialOrd, Ord, Serialize)]
pub struct Thing {
    /// "object" (a group or a placement), "loose", "copies" (of a shared component), "material" or "setting"
    pub kind: &'static str,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub id: Option<Id>,
    pub name: String,
    /// what a yes to deleting it is given by, when there is no id
    #[serde(skip_serializing_if = "Option::is_none")]
    pub key: Option<String>,
}

/// The pinned things with everything inside them.
fn inside(m: &Model, only: &[Id]) -> BTreeSet<Id> {
    let mut all = m.subtrees(only);
    all.extend(m.instances.iter().filter(|(_, i)| i.parent.is_some_and(|p| all.contains(&p))).map(|(id, _)| *id).collect::<Vec<_>>());
    all
}

/// The top-level thing `id` belongs to, as the person sees it.
fn object(m: &Model, id: Id) -> Thing {
    let mut at = m.instances.get(&id).and_then(|i| i.parent).unwrap_or(id);
    // (a file could hold a loop of parents)
    for _ in 0..10_000 {
        match m.groups.get(&at).and_then(|g| g.parent) {
            Some(p) => at = p,
            None => break,
        }
    }
    let name = m.groups.get(&at).map(|g| g.name.clone()).or_else(|| {
        let i = m.instances.get(&at)?;
        Some(if i.name.is_empty() { m.definitions.get(&i.def).map(|d| d.name.clone()).unwrap_or_default() } else { i.name.clone() })
    });
    Thing { kind: "object", id: Some(at), name: name.unwrap_or_default(), key: None }
}

/// The components a placement outside the pin draws, at any depth.
fn used_outside(m: &Model, mine: &BTreeSet<Id>) -> BTreeSet<Id> {
    let mut out = BTreeSet::new();
    let mut todo: Vec<Id> = m.instances.iter().filter(|(id, _)| !mine.contains(id)).map(|(_, i)| i.def).collect();
    while let Some(d) = todo.pop() {
        if out.insert(d) {
            todo.extend(m.definitions.get(&d).into_iter().flat_map(|d| d.model.instances.values().map(|i| i.def)));
        }
    }
    out
}

/// What a call changed outside `only` (nothing: it kept to the pin).
pub fn outside(before: &Model, after: &Model, patch: &Patch, only: &[Id]) -> Vec<Thing> {
    let (was, is) = (inside(before, only), inside(after, only));
    let mut out = BTreeSet::new();
    let mut moved: BTreeSet<Id> = BTreeSet::new();
    let shared = used_outside(before, &was);
    patch.each(|part, key, b, a| {
        let id = key.parse::<Id>().ok();
        match part {
            "vertices" => {
                if let (Some(id), Some(_)) = (id, b) {
                    moved.insert(id);
                }
            }
            "edges" | "faces" => {
                for (m, mine, v) in [(before, &was, b), (after, &is, a)] {
                    let Some(v) = v else { continue };
                    match v["group"].as_u64().map(|g| g as Id) {
                        Some(g) if mine.contains(&g) => {}
                        Some(g) => drop(out.insert(object(m, g))),
                        None => drop(out.insert(Thing { kind: "loose", id: None, name: String::new(), key: None })),
                    }
                }
            }
            "groups" | "instances" => {
                for (m, mine, v) in [(before, &was, b), (after, &is, a)] {
                    if let (Some(id), Some(_)) = (id, v) {
                        if !mine.contains(&id) {
                            out.insert(object(m, id));
                        }
                    }
                }
            }
            // a component drawn elsewhere too: those copies would change with it
            "definitions" => {
                if let (Some(id), Some(_)) = (id, b) {
                    if shared.contains(&id) {
                        out.insert(Thing { kind: "copies", id: Some(id), name: before.definitions.get(&id).map(|d| d.name.clone()).unwrap_or_default(), key: None });
                    }
                }
            }
            // a new material is fine; one the model had may be on anything
            "materials" => {
                if b.is_some() {
                    out.insert(Thing { kind: "material", id: None, name: key.to_string(), key: None });
                }
            }
            "tags" | "tag_colors" if b.is_none() => {}
            "classes" | "shadows" | "cages" if id.is_some_and(|id| was.contains(&id) || is.contains(&id)) => {}
            // where the agent works, and what follows the pinned thing by itself (an attached dimension)
            "active_group" | "active_tag" | "annotations" | "guides" => {}
            _ => drop(out.insert(Thing { kind: "setting", id: None, name: part.replace('_', " "), key: None })),
        }
    });
    // a corner the pinned thing shares with something else
    if !moved.is_empty() {
        for e in before.edges.values().filter(|e| moved.contains(&e.a) || moved.contains(&e.b)) {
            match e.group {
                Some(g) if was.contains(&g) => {}
                Some(g) => drop(out.insert(object(before, g))),
                None => drop(out.insert(Thing { kind: "loose", id: None, name: String::new(), key: None })),
            }
        }
    }
    out.into_iter().collect()
}

/// The commands made to take things out of a model: after one, everything the person had is looked for, down to single
/// faces. (Reshaping swaps faces too, and that is not deleting. An object that is gone is asked about whatever the
/// command was: joining two solids uses one up.)
fn deletes(cmd: &str) -> bool {
    matches!(cmd, "delete" | "new" | "open" | "purge" | "purge_materials" | "delete_material" | "delete_view" | "sheet_delete" | "sheet_item_delete" | "clear_guides" | "dissolve" | "collapse_edge" | "merge_vertices" | "merge_by_distance" | "fix_model" | "anim_clear" | "undo" | "redo")
}

/// The commands that put an object in another form and keep all of it: what comes out is still the person's.
fn keeps(cmd: &str) -> bool {
    matches!(cmd, "explode" | "ungroup" | "group" | "make_component" | "make_unique")
}

/// A group, placement, face or edge, and the component it is in (None: the model itself).
type Key = (Option<Id>, Id);

fn each_model<'a>(m: &'a Model) -> impl Iterator<Item = (Option<Id>, &'a Model)> {
    std::iter::once((None, m)).chain(m.definitions.iter().map(|(id, d)| (Some(*id), &*d.model)))
}

fn model_of(m: &Model, d: Option<Id>) -> Option<&Model> {
    d.map_or(Some(m), |d| m.definitions.get(&d).map(|d| &*d.model))
}

fn things_of(m: &Model) -> BTreeSet<Key> {
    each_model(m).flat_map(|(d, m)| m.groups.keys().chain(m.instances.keys()).map(move |id| (d, *id))).collect()
}

fn shapes_of(m: &Model) -> BTreeSet<Key> {
    each_model(m).flat_map(|(d, m)| m.faces.keys().chain(m.edges.keys()).map(move |id| (d, *id))).collect()
}

fn has_thing(m: &Model, k: &Key) -> bool {
    model_of(m, k.0).is_some_and(|m| m.groups.contains_key(&k.1) || m.instances.contains_key(&k.1))
}

fn has_shape(m: &Model, k: &Key) -> bool {
    model_of(m, k.0).is_some_and(|m| m.faces.contains_key(&k.1) || m.edges.contains_key(&k.1))
}

/// Something else a person makes in a model (a page, a scene, a note, a guide...): what it is, and its id or else its name.
type Extra = (&'static str, Id, String);

/// All of them. (Looked at after every command, so nothing is written out here that has an id.)
fn extras_of(m: &Model) -> BTreeSet<Extra> {
    let ids = |kind: &'static str, id: Id| (kind, id, String::new());
    let mut out: BTreeSet<Extra> = m.sheets.keys().map(|id| ids("sheet", *id)).collect();
    out.extend(m.sheet_items.keys().map(|id| ids("item", *id)));
    out.extend(m.guides.iter().map(|g| ids("guide", g.id)));
    out.extend(m.annotations.iter().map(|a| ids("note", a.id())));
    out.extend(m.sections.iter().map(|s| ids("section", s.id)));
    out.extend(m.clouds.keys().map(|id| ids("scan", *id)));
    out.extend(m.views.iter().map(|v| ("scene", 0, v.name.clone())));
    out.extend(m.materials.keys().map(|n| ("material", 0, n.clone())));
    out.extend(m.anim.has_keys().then(|| ids("animation", 0)));
    out
}

/// What the person calls it.
fn extra_name(m: &Model, (kind, id, name): &Extra) -> String {
    let own = match *kind {
        "sheet" => m.sheets.get(id).map(|s| s.name.clone()),
        "section" => m.sections.iter().find(|s| s.id == *id).map(|s| s.name.clone()),
        _ => Some(name.clone()),
    };
    own.filter(|n| !n.is_empty()).unwrap_or_else(|| kind.to_string())
}

/// What a yes to deleting an extra is given by: no words of the model in it, as it goes through the agent and a command line.
fn extra_key((kind, id, name): &Extra) -> String {
    if name.is_empty() {
        return format!("{kind}:{id}");
    }
    format!("{kind}:{}", &crate::safety::sha256_hex(name.as_bytes())[..16])
}

fn page_of(m: &Model, item: Id) -> Option<Extra> {
    Some(("sheet", m.sheet_items.get(&item)?.sheet()?, String::new()))
}

/// The components something in the model is a placement of, at any depth.
fn used(m: &Model) -> BTreeSet<Id> {
    used_outside(m, &BTreeSet::new())
}

/// What was in the model when the run began: deleting any of it needs a yes.
pub struct Original {
    things: BTreeSet<Key>,
    shapes: BTreeSet<Key>,
    extras: BTreeSet<Extra>,
    /// what the agent made of the person's things (a component of a group, say): theirs in that form too
    new_things: BTreeSet<Key>,
    new_shapes: BTreeSet<Key>,
    /// components whose last placement was exploded: all that was in them is in the model itself, while nothing uses them
    emptied: BTreeSet<Id>,
}

impl Original {
    /// `may` and `also`: what the person already said yes to deleting, with all that is in it.
    pub fn of(m: &Model, may: &[Id], also: &[String]) -> Original {
        let said = |k: &str| also.iter().any(|a| a == k);
        let free = inside(m, may);
        // a component is freed with its last placement: other copies are not what the yes was for
        let shared = used_outside(m, &free);
        let mut parts: BTreeSet<Id> = free.iter().filter_map(|id| m.instances.get(id)).map(|i| i.def).filter(|d| !shared.contains(d)).collect();
        parts.extend(m.definitions.keys().filter(|d| said(&format!("part:{d}"))));
        let all_loose = said("loose");
        let loose: BTreeSet<Id> = also.iter().filter_map(|k| k.strip_prefix("loose:")?.parse().ok()).collect();
        let kept = |d: Option<Id>, own: Option<Id>| match (d, own) {
            (Some(d), _) => !parts.contains(&d),
            (None, Some(o)) => !free.contains(&o),
            (None, None) => !all_loose,
        };
        let shapes = each_model(m).flat_map(|(d, m)| m.faces.iter().map(|(id, f)| (*id, f.group)).chain(m.edges.iter().map(|(id, e)| (*id, e.group))).map(move |(id, g)| (d, id, g))).filter(|(d, id, g)| kept(*d, *g) && !(d.is_none() && g.is_none() && loose.contains(id))).map(|(d, id, _)| (d, id));
        let extras = extras_of(m).into_iter().filter(|e| !said(&extra_key(e)) && !(e.0 == "item" && page_of(m, e.1).is_some_and(|p| said(&extra_key(&p)))));
        Original {
            things: things_of(m).into_iter().filter(|k| kept(k.0, Some(k.1))).collect(),
            shapes: shapes.collect(),
            extras: extras.collect(),
            new_things: BTreeSet::new(),
            new_shapes: BTreeSet::new(),
            emptied: BTreeSet::new(),
        }
    }

    /// Follow one call, command by command.
    pub fn watch(&self, m: &Model) -> Watch {
        let mut w = Watch { new_things: self.new_things.clone(), new_shapes: self.new_shapes.clone(), emptied: self.emptied.clone(), extras: extras_of(m), ..Watch::default() };
        w.gone = self.things.iter().chain(&w.new_things).filter(|k| !has_thing(m, k)).copied().collect();
        w
    }

    /// The call stays: what it put in another form is the person's in that form too.
    pub fn accept(&mut self, w: Watch) {
        self.new_things = w.new_things;
        self.new_shapes = w.new_shapes;
        self.emptied = w.emptied;
    }
}

/// What the commands of one call took out of the model.
#[derive(Default)]
pub struct Watch {
    /// objects that are not there now
    gone: BTreeSet<Key>,
    /// the extras that are there now
    extras: BTreeSet<Extra>,
    lost: BTreeSet<Key>,
    lost_shapes: BTreeSet<Key>,
    lost_extras: BTreeSet<Extra>,
    new_things: BTreeSet<Key>,
    new_shapes: BTreeSet<Key>,
    emptied: BTreeSet<Id>,
    /// the emptied components nothing used before the command (or run) being followed
    idle: BTreeSet<Id>,
    /// the person's things whose form changed in this call
    changed: BTreeSet<Key>,
    /// before a command that keeps everything: the objects, the shapes and the components in use
    was: Option<(BTreeSet<Key>, BTreeSet<Key>, BTreeSet<Id>)>,
    /// a run of deleting commands: the shapes missing before the first of them
    run: Option<BTreeSet<Key>>,
    /// the run is one delete of whole objects: the shapes in them. (Taking a door out closes its hole, which swaps the
    /// wall's faces for whole ones; that takes nothing from the wall.)
    aimed: Option<BTreeSet<Key>>,
}

/// The shapes in the objects a delete names; None when it names a face or an edge too.
fn aimed_at(m: &Model, c: &serde_json::Value) -> Option<BTreeSet<Key>> {
    let ids: Vec<Id> = c["ids"].as_array()?.iter().map(|v| v.as_u64().and_then(|v| Id::try_from(v).ok())).collect::<Option<_>>()?;
    // (which model the ids are in depends on what is open: a number that is a shape in any of them counts as one)
    if each_model(m).any(|(_, m)| ids.iter().any(|id| m.faces.contains_key(id) || m.edges.contains_key(id))) {
        return None;
    }
    let mut out = BTreeSet::new();
    for (d, m) in each_model(m).filter(|(_, m)| ids.iter().any(|id| m.groups.contains_key(id))) {
        let all = m.subtrees(&ids);
        let own = |g: Option<Id>| g.is_some_and(|g| all.contains(&g));
        out.extend(m.faces.iter().filter(|(_, f)| own(f.group)).map(|(id, _)| (d, *id)));
        out.extend(m.edges.iter().filter(|(_, e)| own(e.group)).map(|(id, _)| (d, *id)));
    }
    Some(out)
}

impl Watch {
    fn missing(&self, o: &Original, m: &Model) -> BTreeSet<Key> {
        o.shapes.iter().chain(&self.new_shapes).filter(|k| !has_shape(m, k)).copied().collect()
    }

    fn idle_in(&self, m: &Model) -> BTreeSet<Id> {
        if self.emptied.is_empty() {
            return BTreeSet::new();
        }
        let used = used(m);
        self.emptied.iter().filter(|d| !used.contains(d)).copied().collect()
    }

    fn end_run(&mut self, o: &Original, m: &Model) {
        let Some(shapes) = self.run.take() else { return };
        let aimed = self.aimed.take();
        let lost: Vec<Key> = self.missing(o, m).difference(&shapes).filter(|k| !k.0.is_some_and(|d| self.idle.contains(&d))).filter(|k| aimed.as_ref().is_none_or(|a| a.contains(k))).copied().collect();
        self.lost_shapes.extend(lost);
    }

    pub fn before(&mut self, o: &Original, c: &serde_json::Value, m: &Model) {
        let cmd = c["cmd"].as_str().unwrap_or("");
        let aimed = if cmd == "delete" { aimed_at(m, c) } else { None };
        // stepping back is looked at on its own: what the agent made of something goes, and the thing itself is back
        if cmd == "undo" || !deletes(cmd) || aimed.is_some() || self.aimed.is_some() {
            self.end_run(o, m);
        }
        if self.run.is_none() {
            self.idle = self.idle_in(m);
        }
        if deletes(cmd) {
            if self.run.is_none() {
                self.run = Some(self.missing(o, m));
                self.aimed = aimed;
            }
            return;
        }
        self.was = keeps(cmd).then(|| (things_of(m), shapes_of(m), used(m)));
    }

    pub fn after(&mut self, o: &Original, c: &serde_json::Value, m: &Model) {
        let cmd = c["cmd"].as_str().unwrap_or("");
        let extras = extras_of(m);
        let count = |all: &BTreeSet<Extra>, kind: &str| all.iter().filter(|e| e.0 == kind).count();
        for e in self.extras.difference(&extras) {
            // a scene or a material under another name is still there
            let renamed = matches!(e.0, "scene" | "material") && !deletes(cmd) && count(&extras, e.0) >= count(&self.extras, e.0);
            if o.extras.contains(e) && !renamed {
                self.lost_extras.insert(e.clone());
            }
        }
        self.extras = extras;
        self.gone.retain(|k| !has_thing(m, k));
        if cmd == "undo" {
            let (things, shapes) = (std::mem::take(&mut self.new_things), std::mem::take(&mut self.new_shapes));
            self.end_run(o, m);
            // (kept in mind: a redo brings them back)
            (self.new_things, self.new_shapes) = (things, shapes);
            self.gone.extend(self.new_things.iter().filter(|k| !has_thing(m, k)));
        }
        let gone: Vec<Key> = o.things.iter().chain(&self.new_things).filter(|k| !self.gone.contains(k) && !has_thing(m, k)).copied().collect();
        self.gone.extend(&gone);
        let Some((things, shapes, used_before)) = self.was.take() else {
            self.lost.extend(gone.into_iter().filter(|k| !k.0.is_some_and(|d| self.idle.contains(&d))));
            return;
        };
        let theirs = |k: &Key| o.shapes.contains(k) || self.new_shapes.contains(k);
        if cmd == "make_unique" || !gone.is_empty() || shapes.iter().any(|k| theirs(k) && !has_shape(m, k)) {
            self.new_things.extend(things_of(m).difference(&things));
            self.new_shapes.extend(shapes_of(m).difference(&shapes));
        }
        if cmd == "explode" {
            self.emptied.extend(used_before.difference(&used(m)));
        }
        self.changed.extend(gone);
    }

    /// What the person had and the call deleted, by the names they know (`base`: the model before the call).
    pub fn deleted(&mut self, o: &Original, base: &Model, after: &Model) -> Vec<Thing> {
        self.end_run(o, after);
        let loose = || Thing { kind: "loose", id: None, name: String::new(), key: Some("loose".into()) };
        // a yes to loose lines and faces is for these ones, unless they are too many to list
        let mut bare: BTreeSet<Id> = BTreeSet::new();
        let is_bare = |id: &Id| base.faces.get(id).map(|f| f.group).or_else(|| base.edges.get(id).map(|e| e.group)) == Some(None);
        // something inside a component: a placement of it, as that is what they see (of several, no single one can be meant)
        let named = |d: Option<Id>, own: Option<Id>| match d {
            None => own.map_or_else(loose, |id| object(base, id)),
            Some(d) => {
                let mut placed = base.instances.iter().filter(|(_, i)| i.def == d);
                match (placed.next(), placed.next()) {
                    (Some((id, _)), None) if !base.definitions.values().any(|x| x.model.instances.values().any(|i| i.def == d)) => object(base, *id),
                    _ => Thing { kind: "copies", id: None, name: base.definitions.get(&d).map(|d| d.name.clone()).unwrap_or_default(), key: Some(format!("part:{d}")) },
                }
            }
        };
        let mut out = BTreeSet::new();
        let mut unknown = false;
        for k in &self.lost {
            if has_thing(base, k) {
                out.insert(named(k.0, Some(k.1)));
            } else {
                unknown = true;
            }
        }
        for k in &self.lost_shapes {
            if k.0.is_none() && is_bare(&k.1) {
                bare.insert(k.1);
                continue;
            }
            match model_of(base, k.0).filter(|_| has_shape(base, k)) {
                Some(m) => drop(out.insert(named(k.0, m.faces.get(&k.1).map(|f| f.group).or_else(|| m.edges.get(&k.1).map(|e| e.group)).flatten()))),
                None => unknown = true,
            }
        }
        // it was put in another form first, in this same call: named as it was
        if unknown {
            let from: Vec<Thing> = self.changed.iter().filter(|k| has_thing(base, k)).map(|k| named(k.0, Some(k.1))).collect();
            if from.is_empty() {
                bare.extend(o.shapes.iter().filter(|k| k.0.is_none() && is_bare(&k.1) && !has_shape(after, k)).map(|k| k.1));
                if bare.is_empty() {
                    out.insert(loose());
                }
            }
            out.extend(from);
        }
        match bare.len() {
            0..=100 => out.extend(bare.iter().map(|id| Thing { key: Some(format!("loose:{id}")), ..loose() })),
            _ => drop(out.insert(loose())),
        }
        for e in &self.lost_extras {
            // a page is named once, not with everything on it
            if e.0 == "item" && page_of(base, e.1).is_some_and(|p| self.lost_extras.contains(&p)) {
                continue;
            }
            let kind = if e.0 == "material" { "material" } else { "setting" };
            out.insert(Thing { kind, id: None, name: extra_name(base, e), key: Some(extra_key(e)) });
        }
        out.into_iter().collect()
    }
}

/// Take the recorded calls back off `current`, newest first. The second part names what somebody changed since: that is
/// left as they have it.
pub fn undo_recorded(current: &Model, lines: &str) -> Result<(Model, Vec<String>), String> {
    let mut patches = Vec::new();
    for line in lines.lines().filter(|l| !l.trim().is_empty()) {
        patches.push(serde_json::from_str::<Patch>(line).map_err(|e| format!("the record of that answer can't be read ({e})"))?);
    }
    let mut model = current.clone();
    let mut kept = Vec::new();
    for p in patches.iter().rev() {
        let (m, k) = p.revert_partial(&model)?;
        model = m;
        kept.extend(k);
    }
    kept.sort();
    kept.dedup();
    model.check_nesting(nesting::MAX_EXPANDED)?;
    Ok((model, kept))
}

/// The changes of one call.
pub fn changes(before: &Model, after: &Model) -> Patch {
    patch_between(before, after)
}

/// The line the panel reads to offer a button (`word`: "outside" or "delete"), and what the agent is told to do.
pub fn refusal(word: &str, things: &[Thing]) -> String {
    let line = serde_json::json!({ "sketchcraft_refused": word, "things": things });
    let said = match word {
        "delete" => "This would delete something the person made. Nothing was changed. Do not try another way: stop, and say in one sentence what you would delete and why. They have a button to allow it.",
        _ => "This changed something other than what the person pinned, so all of this call was undone. Work inside the pinned object: `edit` it first and draw there, or change it by its id. If it is one of several copies of a component, use make_unique on it first; make a new material instead of changing one. If the request can't be done without the rest, do what you can, then say in one sentence what else would have to change. They have a button to allow it.",
    };
    format!("{line}\n{said}")
}

/// `--only 12,15` read back: ids and nothing else.
pub fn ids(s: &str) -> Option<Vec<Id>> {
    s.split(',').map(|x| x.trim().parse::<Id>().ok()).collect()
}

/// `--may-delete-also loose,scene:1f0c` read back: the keys of a refusal and nothing else.
pub fn keys(s: &str) -> Option<Vec<String>> {
    let ok = |k: &str| (1..=40).contains(&k.len()) && k.starts_with(|c: char| c.is_ascii_lowercase()) && k.chars().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == ':');
    s.split(',').map(|k| Some(k.to_string()).filter(|k| ok(k))).collect()
}
