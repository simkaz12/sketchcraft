use crate::model::{Definition, Id, Model};
use glam::DMat4;
use std::collections::{BTreeMap, BTreeSet};

pub struct Opened {
    pub components: Vec<Id>,
    pub component: Option<Id>,
    pub transform: DMat4,
}

#[derive(Clone, Copy)]
pub enum Editing<'a> {
    Component(Option<Id>),
    Path(&'a [Id]),
}

impl From<Option<Id>> for Editing<'_> {
    fn from(component: Option<Id>) -> Self {
        Editing::Component(component)
    }
}

impl<'a> From<&'a [Id]> for Editing<'a> {
    fn from(path: &'a [Id]) -> Self {
        Editing::Path(path)
    }
}

impl<'a> From<&'a Vec<Id>> for Editing<'a> {
    fn from(path: &'a Vec<Id>) -> Self {
        Editing::Path(path)
    }
}

impl Editing<'_> {
    pub fn open(self, root: &Model) -> Opened {
        match self {
            Editing::Path(path) => walk(root, path),
            Editing::Component(component) => {
                let component = component.filter(|d| root.definitions.contains_key(d));
                let placed = component.and_then(|d| root.instances.values().find(|i| i.def == d));
                Opened {
                    components: component.into_iter().collect(),
                    component,
                    transform: placed.map(|i| i.transform).unwrap_or_default(),
                }
            }
        }
    }
}

pub fn walk(root: &Model, path: &[Id]) -> Opened {
    let mut opened = Opened { components: Vec::new(), component: None, transform: DMat4::IDENTITY };
    let mut model = root;

    for id in path {
        let Some(instance) = model.instances.get(id) else { break };
        let Some(definition) = root.definitions.get(&instance.def) else { break };

        opened.components.push(instance.def);
        opened.component = Some(instance.def);
        opened.transform *= instance.transform;
        model = &definition.model;
    }

    opened
}

pub fn placed_outside(root: &Model, open: Option<Id>) -> BTreeSet<Id> {
    let Some(open) = open else { return BTreeSet::new() };

    let elsewhere = root.definitions.iter().filter(|(&id, _)| id != open);
    let nested = elsewhere.flat_map(|(_, definition)| definition.model.instances.values());

    root.instances.values().chain(nested).map(|instance| instance.def).collect()
}

pub struct PlacingFrame {
    open: Vec<Id>,
    to_local: DMat4,
}

impl PlacingFrame {
    pub fn of(root: &Model, path: &[Id]) -> Self {
        let opened = walk(root, path);
        PlacingFrame { to_local: opened.transform.inverse(), open: opened.components }
    }

    pub fn holds_open(&self, model: &Model, component: Id) -> bool {
        if self.open.is_empty() {
            return false;
        }

        let mut used = model.uses_of(component);
        used.insert(component);
        self.open.iter().any(|open| used.contains(open))
    }

    pub fn check(&self, model: &Model, component: Id) -> anyhow::Result<()> {
        if self.holds_open(model, component) {
            anyhow::bail!("a component can't be placed inside itself: close the component you're editing first");
        }

        Ok(())
    }

    pub fn settle(&self, model: &mut Model, instance: Id) {
        if self.open.is_empty() {
            return;
        }

        if let Some(placed) = model.instances.get_mut(&instance) {
            placed.transform = self.to_local * placed.transform;
        }
    }
}

pub struct Lent {
    component: Id,
    definitions: BTreeMap<Id, Definition>,
    own_next_id: Id,
    lent_next_id: Id,
}

pub fn lend(root: &mut Model, component: Id) -> Option<Lent> {
    let open = root.definitions.get(&component)?;
    if !open.model.definitions.is_empty() {
        return None;
    }

    let mut definitions = root.definitions.clone();
    definitions.get_mut(&component)?.model = Default::default();

    let root_next_id = root.next_id;
    let inner = std::sync::Arc::make_mut(&mut root.definitions.get_mut(&component)?.model);
    let own_next_id = inner.next_id;
    inner.next_id = own_next_id.max(root_next_id);
    let lent_next_id = inner.next_id;
    inner.definitions = definitions.clone();

    Some(Lent { component, definitions, own_next_id, lent_next_id })
}

pub fn give_back(root: &mut Model, lent: Lent) {
    let Some(open) = root.definitions.get_mut(&lent.component) else { return };
    let inner = std::sync::Arc::make_mut(&mut open.model);
    let after = std::mem::take(&mut inner.definitions);

    if inner.next_id == lent.lent_next_id {
        inner.next_id = lent.own_next_id;
    } else {
        root.next_id = root.next_id.max(inner.next_id);
    }

    for id in lent.definitions.keys().filter(|id| !after.contains_key(id)) {
        root.definitions.remove(id);
    }

    for (id, definition) in after {
        if !lent.definitions.contains_key(&id) {
            for (name, material) in &definition.model.materials {
                root.materials.entry(name.clone()).or_insert_with(|| material.clone());
            }
        }

        if lent.definitions.get(&id).is_some_and(|before| unchanged(before, &definition)) {
            continue;
        }

        match root.definitions.get_mut(&id) {
            Some(open) if id == lent.component => {
                let model = open.model.clone();
                *open = Definition { model, ..definition };
            }
            _ => {
                root.definitions.insert(id, definition);
            }
        }
    }
}

fn unchanged(a: &Definition, b: &Definition) -> bool {
    std::sync::Arc::ptr_eq(&a.model, &b.model)
        && a.name == b.name
        && a.attrs == b.attrs
        && a.source == b.source
        && a.cuts == b.cuts
        && a.face_me == b.face_me
        && a.cut == b.cut
}
