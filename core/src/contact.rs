use crate::model::{Id, Model};
use glam::{DMat4, DVec3};
use std::collections::BTreeMap;

const TOUCH: f64 = 0.0005;

type Span = (DVec3, DVec3);

struct Neighbour {
    span: Span,
    footprint: f64,
}

#[derive(Default)]
struct Sorted {
    part: Vec<Span>,
    others: Vec<(Span, Option<Id>)>,
    bodies: BTreeMap<Option<Id>, Span>,
}

impl Model {
    pub(crate) fn contact_anchor(root: &Model, open_path: &[Id], id: Id, local: bool, axes: DMat4) -> Option<DVec3> {
        let (active, scope, drawn_open) = Self::opened(root, open_path);
        let container = match (active.instances.get(&id), active.groups.get(&id)) {
            (Some(inst), _) => inst.parent,
            (None, Some(group)) => group.parent,
            (None, None) => return None,
        };
        if open_path.is_empty() && container.is_none() {
            return None;
        }

        let frame = match Self::placed_box(root, open_path, id) {
            Some((drawn, _, _)) if local => drawn,
            _ => axes,
        };
        if frame.determinant().abs() < 1e-12 {
            return None;
        }

        let (part, others) = active.part_and_rest(root, &scope, frame.inverse(), id, container)?;

        let (low, high) = span_of(part.into_iter().flat_map(|(a, b)| [a, b]))?;
        let world = drawn_open * frame;
        Some(frame.transform_point3(anchor(low, high, world, &others)))
    }

    fn part_and_rest(&self, root: &Model, scope: &BTreeMap<String, f64>, into: DMat4, id: Id, container: Option<Id>) -> Option<(Vec<Span>, Vec<Neighbour>)> {
        let mut sorted = Sorted::default();

        for face in self.faces.values().filter(|f| !f.hidden && self.group_visible(f.group)) {
            let points: Vec<DVec3> = face.outer.iter().map(|&v| self.p(v)).collect();
            self.sort_points(&points, into, face.group, None, id, container, &mut sorted)?;
        }
        for edge in self.edges.values().filter(|e| !e.hidden && self.group_visible(e.group)) {
            let points = [self.p(edge.a), self.p(edge.b)];
            self.sort_points(&points, into, edge.group, None, id, container, &mut sorted)?;
        }
        for (&other, inst) in &self.instances {
            let group = if other == id { Some(id) } else { inst.parent };
            for face in self.drawn_placement(root, other, scope) {
                self.sort_points(&face.outer, into, group, Some(other), id, container, &mut sorted)?;
            }
        }

        let footprint = |body| sorted.bodies.get(body).map_or(0.0, largest_face);
        let others = sorted.others.iter().map(|(span, body)| Neighbour { span: *span, footprint: footprint(body) }).collect();
        Some((sorted.part, others))
    }

    #[allow(clippy::too_many_arguments)]
    fn sort_points(&self, points: &[DVec3], into: DMat4, mut group: Option<Id>, mut body: Option<Id>, id: Id, container: Option<Id>, sorted: &mut Sorted) -> Option<()> {
        let span = span_of(points.iter().map(|&p| into.transform_point3(p)))?;

        for _ in 0..=crate::nesting::MAX_NEST {
            if group == Some(id) {
                sorted.part.push(span);
                return Some(());
            }
            if group == container {
                let (low, high) = span_of(points.iter().copied())?;
                let drawn = sorted.bodies.entry(body).or_insert((low, high));
                *drawn = (drawn.0.min(low), drawn.1.max(high));
                sorted.others.push((span, body));
                break;
            }
            let Some(g) = group else { break };
            body = Some(g);
            group = self.groups.get(&g).and_then(|g| g.parent);
        }
        Some(())
    }
}

fn span_of(points: impl Iterator<Item = DVec3>) -> Option<Span> {
    points.fold(None, |span, p| {
        let (low, high) = span.unwrap_or((p, p));
        Some((low.min(p), high.max(p)))
    })
}

fn largest_face(&(low, high): &Span) -> f64 {
    let size = high - low;
    (size.x * size.y).max(size.y * size.z).max(size.x * size.z)
}

fn anchor(low: DVec3, high: DVec3, world: DMat4, others: &[Neighbour]) -> DVec3 {
    let axes = [world.x_axis, world.y_axis, world.z_axis].map(|a| a.truncate());
    let tolerance = DVec3::from(axes.map(|a| TOUCH / a.length()));
    let rise = axes.map(|a| a.z / a.length());
    let upright = (0..3).max_by(|&a, &b| rise[a].abs().total_cmp(&rise[b].abs())).unwrap_or(2);

    let mut point = (low + high) / 2.0;
    for k in 0..3 {
        let covers = |(a, b): &Span| {
            (0..3).filter(|&j| j != k).all(|j| {
                let inset = tolerance[j].min((high[j] - low[j]) / 2.0);
                a[j] <= high[j] - inset && b[j] >= low[j] + inset
            })
        };
        let largest = |touches: &dyn Fn(&Span) -> bool| {
            others.iter().filter(|n| touches(&n.span) && covers(&n.span)).map(|n| n.footprint).reduce(f64::max)
        };
        let at_low = largest(&|s| (s.1[k] - low[k]).abs() <= tolerance[k]);
        let at_high = largest(&|s| (s.0[k] - high[k]).abs() <= tolerance[k]);
        let larger = |a: f64, b: f64| a > b * (1.0 + 1e-9);

        point[k] = match (at_low, at_high) {
            (Some(_), None) => low[k],
            (None, Some(_)) => high[k],
            (Some(below), Some(above)) if larger(below, above) => low[k],
            (Some(below), Some(above)) if larger(above, below) => high[k],
            _ if k == upright && rise[k] >= 0.0 => low[k],
            _ if k == upright => high[k],
            _ => point[k],
        };
    }
    point
}
