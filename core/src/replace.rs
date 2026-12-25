use crate::drafting::{Anchor, AnchorAt, ItemKind, SheetItem};
use crate::openings::Scope;
use crate::model::{Annotation, Definition, GroupRepair, Id, Instance, Model};
use anyhow::{anyhow, bail, Result};
use glam::{DMat3, DMat4, DVec3};
use std::collections::{BTreeMap, BTreeSet};
use std::sync::Arc;

pub enum Target<'a> {
    Component(Id),
    Asset(&'a str),
    File(&'a str),
}

#[derive(Debug, Clone, Copy, Default, serde::Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Align {
    #[default]
    Auto,
    Top,
    Bottom,
    Origin,
}

#[derive(Clone, Copy)]
enum Rule {
    Top,
    Bottom,
    Wall,
}

type Bounds = BTreeMap<Id, Option<(DVec3, DVec3)>>;

const POSE: [&str; 6] = ["x", "y", "z", "rotx", "roty", "rotz"];
const LEVEL: f64 = 1e-9;

fn names(formula: &str) -> Vec<String> {
    let lower = formula.to_ascii_lowercase();
    let split = lower.split(|c: char| !(c.is_ascii_alphanumeric() || c == '_' || c == '!'));
    split.filter(|name| !name.is_empty()).map(str::to_string).collect()
}

fn without_depth(placed: DMat4, shift: DVec3) -> Option<DVec3> {
    let axes = DMat3::from_mat4(placed);
    if axes.determinant().abs() < 1e-12 {
        return None;
    }

    let mut local = axes.inverse() * shift;
    local.y = 0.0;

    Some(axes * local)
}

fn drawn_at(i: &Instance, d: &Definition) -> DMat4 {
    let values = crate::dynamic::resolve(&crate::dynamic::attrs_of(i, Some(d)), &Default::default());
    let posed = POSE.iter().any(|k| values.contains_key(*k));
    if posed {
        crate::dynamic::positioned(i.transform, &values)
    } else {
        i.transform
    }
}

fn copy_reach(placements: &[DMat4]) -> (DVec3, DVec3) {
    let first = placements[0];
    if first.determinant().abs() < 1e-12 {
        return (DVec3::ZERO, DVec3::ZERO);
    }

    let local = first.inverse();
    placements
        .iter()
        .map(|copy| local.transform_point3(copy.w_axis.truncate()))
        .fold((DVec3::ZERO, DVec3::ZERO), |(back, ahead), shift| (back.min(shift), ahead.max(shift)))
}

pub struct Replaced {
    pub component: Id,
    pub ids: Vec<Id>,
    pub holes_left: usize,
    pub repair: GroupRepair,
}

impl Model {
    pub(crate) fn container(&self, ctx: Option<Id>) -> &Model {
        match ctx {
            Some(d) => &self.definitions[&d].model,
            None => self,
        }
    }

    pub(crate) fn container_mut(&mut self, ctx: Option<Id>) -> &mut Model {
        match ctx {
            Some(d) => Arc::make_mut(&mut self.definitions.get_mut(&d).unwrap().model),
            None => self,
        }
    }

    pub(crate) fn placements(&self, ctx: Option<Id>, ids: &[Id]) -> Result<Vec<Id>> {
        if ids.is_empty() {
            bail!("say which component placements: ids is empty");
        }

        let here = self.container(ctx);
        let mut seen = BTreeSet::new();
        let mut out = Vec::new();
        for &id in ids {
            let Some(i) = here.instances.get(&id) else { bail!("no component placement {id}") };
            if self.tag_locked(&i.tag) {
                bail!("{} is on the locked tag {}: unlock the tag first", i.name, i.tag.as_deref().unwrap_or_default());
            }
            if seen.insert(id) {
                out.push(id);
            }
        }
        here.check_unlocked(&out)?;

        Ok(out)
    }

    pub fn replace_instances(
        &mut self,
        ctx: Option<Id>,
        ids: &[Id],
        target: Target,
        align: Align,
    ) -> Result<Replaced> {
        let ids = self.placements(ctx, ids)?;

        let mut repair = GroupRepair::default();
        let component = match target {
            Target::Component(id) => {
                if !self.definitions.contains_key(&id) {
                    bail!("no component {id}");
                }
                id
            }
            Target::Asset(key) => crate::assets::definition(self, key)?,
            Target::File(path) => {
                let (id, found) = crate::library::definition_for_reporting(self, path)?;
                repair = found;
                id
            }
        };

        if let Some(open) = ctx {
            if component == open || self.uses_of(component).contains(&open) {
                let name = &self.definitions[&component].name;
                bail!("{name} is or contains the component you're editing, so it can't go inside it");
            }
        }

        let here = self.container(ctx);
        let changed: Vec<Id> = ids.into_iter().filter(|id| here.instances[id].def != component).collect();
        if changed.is_empty() {
            return Ok(Replaced { component, ids: changed, holes_left: 0, repair });
        }

        self.loosen_anchors(ctx, &changed.iter().copied().collect());
        let holes_left = self.swap_definition(ctx, &changed, component, align)?;

        Ok(Replaced { component, ids: changed, holes_left, repair })
    }

    fn swap_definition(&mut self, ctx: Option<Id>, ids: &[Id], component: Id, align: Align) -> Result<usize> {
        let new_name = self.definitions[&component].name.clone();
        let here = self.container(ctx);
        let mut bounds = Bounds::new();
        let walls = match align {
            Align::Auto => self.walls_without(ctx, ids, component)?,
            _ => None,
        };
        let old: BTreeMap<Id, (String, bool, DMat4)> = ids
            .iter()
            .map(|&id| {
                self.check_deadline()?;
                let i = &here.instances[&id];
                let d = &self.definitions[&i.def];
                let in_component = i.parent.is_none() && ctx.is_some();
                let transform = self.aligned(i, component, align, in_component, walls.as_ref(), &mut bounds);
                Ok((id, (d.name.clone(), d.cuts, transform)))
            })
            .collect::<Result<_>>()?;
        let newly_cutting: Vec<Id> = ids.iter().copied().filter(|id| !old[id].1).collect();

        let lent = ctx.and_then(|open| crate::editing::lend(self, open));
        let limit = self.deadline;
        let here = self.container_mut(ctx);
        let before = std::mem::replace(&mut here.deadline, limit);
        let outcome = here.keep_closed(|m| {
            let cuts = m.cuts_before(ids);
            for id in ids {
                m.check_deadline()?;
                let i = m.instances.get_mut(id).unwrap();
                if i.name == old[id].0 {
                    i.name = new_name.clone();
                }
                i.def = component;
                i.transform = old[id].2;
                i.attrs.retain(|key, _| key == "material");
            }
            let left = m.recut_after(&cuts)?;
            m.cut_where_they_lie(&newly_cutting)?;
            Ok(left)
        });
        here.deadline = before;
        if let Some(lent) = lent {
            crate::editing::give_back(self, lent);
        }

        outcome
    }

    fn walls_without(&self, ctx: Option<Id>, ids: &[Id], component: Id) -> Result<Option<Model>> {
        let here = self.container(ctx);
        let cutting = |def: Id| self.definitions[&def].cuts;
        if !cutting(component) && !ids.iter().any(|id| cutting(here.instances[id].def)) {
            return Ok(None);
        }

        let mut walls = here.clone();
        if ctx.is_some() {
            walls.definitions = self.definitions.clone();
        }
        let cuts = walls.cuts_before(ids);
        for id in ids {
            walls.instances.remove(id);
        }
        walls.recut_after(&cuts)?;

        Ok(Some(walls))
    }

    fn aligned(
        &self,
        old: &Instance,
        component: Id,
        align: Align,
        in_component: bool,
        walls: Option<&Model>,
        bounds: &mut Bounds,
    ) -> DMat4 {
        let was_def = &self.definitions[&old.def];
        let new_def = &self.definitions[&component];
        let drawn = drawn_at(old, was_def);
        let rule = match align {
            Align::Origin => return drawn,
            Align::Top => Rule::Top,
            Align::Bottom => Rule::Bottom,
            Align::Auto if was_def.cuts || new_def.cuts => Rule::Wall,
            Align::Auto if in_component => Rule::Top,
            Align::Auto => Rule::Bottom,
        };
        if self.reads_parent_pose(new_def) {
            return drawn;
        }

        let mut next = old.clone();
        next.def = component;
        next.transform = drawn;
        next.attrs.retain(|key, _| key == "material");

        let was = self.drawn_anchor(old, rule, bounds);
        let now = self.drawn_anchor(&next, rule, bounds);
        let (Some(was), Some(now)) = (was, now) else { return drawn };

        let shift = match rule {
            Rule::Wall => without_depth(drawn, was - now),
            Rule::Top | Rule::Bottom => Some(was - now),
        };
        let Some(mut shift) = shift else { return drawn };

        if let (Rule::Wall, Some(walls)) = (rule, walls) {
            next.transform = DMat4::from_translation(shift) * drawn;
            let cutter = if new_def.cuts { &next } else { old };
            shift.z += self.below_the_foot(walls, cutter, &next, bounds);
        }

        DMat4::from_translation(shift) * drawn
    }

    fn below_the_foot(&self, walls: &Model, cutter: &Instance, part: &Instance, bounds: &mut Bounds) -> f64 {
        let Some(back) = crate::openings::back_outline(&self.definitions[&cutter.def].model) else { return 0.0 };
        let outline: Vec<DVec3> = back.iter().map(|p| cutter.transform.transform_point3(*p)).collect();
        let scope = Scope::around(walls, [&outline]);
        let Some(foot) = crate::openings::foot_under(walls, &scope, &outline) else { return 0.0 };
        let Some((placed, lo, hi)) = self.drawn_box(part, bounds) else { return 0.0 };

        let corners = (0..8).map(|k| DVec3::select(glam::BVec3::new(k & 1 > 0, k & 2 > 0, k & 4 > 0), hi, lo));
        let bottom = corners.map(|p| placed.transform_point3(p).z).fold(f64::MAX, f64::min);

        (foot - bottom).max(0.0)
    }

    fn drawn_anchor(&self, i: &Instance, rule: Rule, bounds: &mut Bounds) -> Option<DVec3> {
        let (placed, lo, hi) = self.drawn_box(i, bounds)?;

        let middle = (lo + hi) / 2.0;
        let [near, far] = [lo.z, hi.z].map(|z| placed.transform_point3(DVec3::new(middle.x, middle.y, z)));
        let upside_down = placed.z_axis.truncate().normalize_or_zero().z < -LEVEL;
        let (lowest, highest) = if upside_down { (far, near) } else { (near, far) };

        Some(match rule {
            Rule::Bottom => lowest,
            Rule::Top | Rule::Wall => highest,
        })
    }

    fn drawn_box(&self, i: &Instance, bounds: &mut Bounds) -> Option<(DMat4, DVec3, DVec3)> {
        let d = &self.definitions[&i.def];
        let draw = Model::placement(self, i, d, &Default::default());
        let found = if d.model.instances.is_empty() {
            *bounds.entry(i.def).or_insert_with(|| Model::drawn_bounds(self, d, &draw.scope))
        } else {
            Model::drawn_bounds(self, d, &draw.scope)
        };

        let (lo, hi) = found?;
        let (back, ahead) = copy_reach(&draw.placements);

        Some((draw.placements[0], lo + back, hi + ahead))
    }

    fn reads_parent_pose(&self, d: &Definition) -> bool {
        let own = d.attrs.iter().map(|(k, v)| (k.to_ascii_lowercase(), v)).collect::<BTreeMap<_, _>>();
        let mut posed: BTreeSet<String> = POSE.iter().map(|k| k.to_string()).collect();
        loop {
            let more: Vec<String> = own
                .iter()
                .filter(|(key, value)| !posed.contains(*key) && names(value).iter().any(|n| posed.contains(n)))
                .map(|(key, _)| key.clone())
                .collect();
            if more.is_empty() {
                break;
            }
            posed.extend(more);
        }

        d.model.instances.values().any(|i| {
            let attrs = crate::dynamic::attrs_of(i, self.definitions.get(&i.def));
            attrs
                .iter()
                .filter(|(key, _)| !key.starts_with('_'))
                .flat_map(|(_, value)| names(value))
                .any(|name| name.strip_prefix("parent!").is_some_and(|n| posed.contains(n)))
        })
    }

    fn loosen_anchors(&mut self, ctx: Option<Id>, swapped: &BTreeSet<Id>) {
        self.rewrite_anchors(ctx, swapped, |_, _| None, |root, anchor, _| root.break_anchor(anchor));
    }

    pub(crate) fn move_anchors(&mut self, ctx: Option<Id>, moved: &BTreeMap<Id, Id>, into: Id) {
        let through = |anchor: &Anchor, at: usize| {
            let mut next = anchor.clone();
            next.path.splice(at..=at, [into, moved[&anchor.path[at]]]);
            next
        };
        self.rewrite_anchors(
            ctx,
            &moved.keys().copied().collect(),
            |anchor, at| Some(through(anchor, at)),
            |_, anchor, at| *anchor = through(anchor, at),
        );
    }

    fn rewrite_anchors(
        &mut self,
        ctx: Option<Id>,
        ids: &BTreeSet<Id>,
        in_model: impl Fn(&Anchor, usize) -> Option<Anchor>,
        on_sheet: impl Fn(&Model, &mut Anchor, usize),
    ) {
        let containers: Vec<Option<Id>> = std::iter::once(None).chain(self.definitions.keys().map(|&d| Some(d))).collect();
        for from in containers {
            let mut found = Vec::new();
            for (n, note) in self.container(from).annotations.iter().enumerate() {
                let Annotation::Dimension { anchors, .. } = note else { continue };
                for (end, anchor) in anchors.iter().enumerate() {
                    let Some(anchor) = anchor else { continue };
                    if let Some(at) = self.anchored_in(from, &anchor.path, ctx, ids) {
                        found.push((n, end, in_model(anchor, at)));
                    }
                }
            }
            if found.is_empty() {
                continue;
            }

            let m = self.container_mut(from);
            for (n, end, next) in found {
                if let Annotation::Dimension { anchors, .. } = &mut m.annotations[n] {
                    anchors[end] = next;
                }
            }
        }

        let mut changed = Vec::new();
        for (&id, item) in &self.sheet_items {
            let SheetItem::Known(ItemKind::Dimension(d)) = &**item else { continue };
            let mut d = d.clone();
            let mut any = false;
            for anchor in &mut d.anchors {
                if let Some(at) = self.anchored_in(None, &anchor.path, ctx, ids) {
                    on_sheet(self, anchor, at);
                    any = true;
                }
            }
            if any {
                changed.push((id, d));
            }
        }
        for (id, d) in changed {
            self.sheet_items.insert(id, Arc::new(SheetItem::Known(ItemKind::Dimension(d))));
        }
    }

    fn anchored_in(&self, mut from: Option<Id>, path: &[Id], ctx: Option<Id>, ids: &BTreeSet<Id>) -> Option<usize> {
        for (at, id) in path.iter().enumerate() {
            if from == ctx && ids.contains(id) {
                return Some(at);
            }
            let i = self.container(from).instances.get(id)?;
            if !self.definitions.contains_key(&i.def) {
                return None;
            }
            from = Some(i.def);
        }
        None
    }

    fn break_anchor(&self, anchor: &mut Anchor) {
        if let Some(now) = self.resolve_anchor(anchor) {
            anchor.last = now.to_array();
        }
        anchor.at = match &anchor.at {
            AnchorAt::Vertex(_) => AnchorAt::Vertex(0),
            AnchorAt::Between { t, extra, .. } => AnchorAt::Between { a: 0, b: 0, t: *t, extra: extra.clone() },
            AnchorAt::CurveCenter(_) => AnchorAt::CurveCenter(0),
            AnchorAt::Guide(_) => AnchorAt::Guide(0),
        };
    }

    pub(crate) fn placements_of(&self, def: Id) -> usize {
        let nested = self.definitions.values().flat_map(|d| d.model.instances.values());
        self.instances.values().chain(nested).filter(|i| i.def == def).count()
    }

    pub fn make_unique_many(&mut self, ctx: Option<Id>, ids: &[Id]) -> Result<(BTreeMap<Id, Id>, bool)> {
        let ids = self.placements(ctx, ids)?;

        let here = self.container(ctx);
        let mut groups: BTreeMap<Id, Vec<Id>> = BTreeMap::new();
        for id in ids {
            groups.entry(here.instances[&id].def).or_default().push(id);
        }

        let mut now = BTreeMap::new();
        let mut made = false;
        for (old, chosen) in groups {
            if self.placements_of(old) == chosen.len() {
                now.insert(old, old);
                continue;
            }

            let copy = self.copy_definition(old)?;
            let here = self.container_mut(ctx);
            for id in chosen {
                here.instances.get_mut(&id).unwrap().def = copy;
            }
            now.insert(old, copy);
            made = true;
        }

        Ok((now, made))
    }

    pub(crate) fn copy_definition(&mut self, old: Id) -> Result<Id> {
        let d = self.definitions.get(&old).ok_or_else(|| anyhow!("no component {old}"))?;
        let mut copy = d.clone();
        copy.source = copy.source.filter(|s| s.starts_with("builtin:"));
        copy.model = Arc::new((*d.model).clone());

        let base = d.name.trim_end_matches(|c: char| c.is_ascii_digit() || c == '#').trim_end().to_string();
        let mut n = 2;
        while self.definitions.values().any(|x| x.name == format!("{base} #{n}")) {
            n += 1;
        }
        copy.name = format!("{base} #{n}");

        let id = self.new_id();
        self.definitions.insert(id, copy);
        Ok(id)
    }
}
