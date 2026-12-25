//! `trace_plan`: a floor-plan image (PNG or JPEG, a scan or an export) read into walls, door and window openings and
//! stairs, with plain computer vision (no learning). A Rust port of the feasibility prototype (#531), grown since.
//!
//! The pipeline: grey -> deskew (the tilt that makes the dark pixels line up in rows and columns) -> Otsu threshold ->
//! drop letter-sized blobs -> stairs (runs of equally spaced short parallel lines, erased afterwards; the pale ones of a
//! scan are looked for in the grey picture) -> if the walls are
//! drawn as double lines, fill them no wider than the walls' own thickness -> a 0.1 m opening (kills arcs, leaves, window lines) -> long horizontal and vertical
//! runs are walls (centreline and thickness from the run) -> along each wall, a gap of 0.4 to 3 m up to the next wall
//! is an opening: a door when a swing's worth of ink sits beside it, a window when there are lines inside it, else a
//! plain opening (a passage) -> hollow-style windows (ink along the centreline of an otherwise empty wall).
//! On double-line plans a "wall" that is nearly all gap is dropped: it is a scrap of lettering or a door's leaf.
//!
//! It works in pixels. The caller gives `scale`, the pixels per metre, which is all the real world the tracer needs
//! (the person's two clicks and a typed length give it). No threads, no clocks: it builds for the browser engine too.

use anyhow::{bail, Result};
use serde_json::{json, Value};
use std::collections::HashMap;

/// The most pixels a picture may have (width times height): about 6000 x 6000.
pub const MAX_PIXELS: u64 = 36_000_000;
/// The longest side the tracer works at: a bigger picture is shrunk to this first (the reply says so).
pub const WORK_SIDE: usize = 2400;
/// Pixels per metre outside this are no plan: a house a kilometre wide, or a pixel a metre.
const SCALE_RANGE: (f64, f64) = (4.0, 2000.0);

// ----- masks and image operations -----------------------------------------------------------------------------------

#[derive(Clone)]
pub struct Mask {
    pub w: usize,
    pub h: usize,
    pub d: Vec<u8>,
}

impl Mask {
    fn new(w: usize, h: usize) -> Mask {
        Mask { w, h, d: vec![0; w * h] }
    }
    #[inline]
    fn at(&self, x: usize, y: usize) -> bool {
        self.d[y * self.w + x] != 0
    }
    fn count(&self) -> usize {
        self.d.iter().filter(|v| **v != 0).count()
    }
    fn transposed(&self) -> Mask {
        let mut t = Mask::new(self.h, self.w);
        for y in 0..self.h {
            for x in 0..self.w {
                t.d[x * self.h + y] = self.d[y * self.w + x];
            }
        }
        t
    }
    fn or(&self, o: &Mask) -> Mask {
        Mask { w: self.w, h: self.h, d: self.d.iter().zip(&o.d).map(|(a, b)| a | b).collect() }
    }
}

/// One 1-D pass of a rectangular erosion or dilation along rows (or columns). The window of `k` starts `off` before the
/// pixel. Outside the picture counts as set for an erosion and as clear for a dilation (so the picture's edge doesn't
/// eat into a wall).
fn pass(src: &Mask, k: usize, off: usize, erode: bool, vertical: bool) -> Mask {
    if k <= 1 {
        return src.clone();
    }
    let (n, lines) = if vertical { (src.h, src.w) } else { (src.w, src.h) };
    let mut out = Mask::new(src.w, src.h);
    let mut pre = vec![0u32; n + 1];
    for l in 0..lines {
        for i in 0..n {
            let v = if vertical { src.d[i * src.w + l] } else { src.d[l * src.w + i] };
            // erosion counts clear pixels, dilation counts set ones
            let hit = if erode { v == 0 } else { v != 0 };
            pre[i + 1] = pre[i] + hit as u32;
        }
        for i in 0..n {
            let lo = i.saturating_sub(off);
            let hi = (i + k).saturating_sub(off).min(n);
            let c = if hi > lo { pre[hi] - pre[lo] } else { 0 };
            let set = if erode { c == 0 } else { c > 0 };
            if set {
                if vertical {
                    out.d[i * src.w + l] = 1;
                } else {
                    out.d[l * src.w + i] = 1;
                }
            }
        }
    }
    out
}

fn erode(m: &Mask, kw: usize, kh: usize, refl: bool) -> Mask {
    let o = |k: usize| if refl { k - 1 - k / 2 } else { k / 2 };
    pass(&pass(m, kw, o(kw.max(1)), true, false), kh, o(kh.max(1)), true, true)
}

fn dilate(m: &Mask, kw: usize, kh: usize, refl: bool) -> Mask {
    let o = |k: usize| if refl { k - 1 - k / 2 } else { k / 2 };
    pass(&pass(m, kw, o(kw.max(1)), false, false), kh, o(kh.max(1)), false, true)
}

/// Erosion then dilation: what survives is whatever a `kw` x `kh` rectangle fits inside.
fn open(m: &Mask, kw: usize, kh: usize) -> Mask {
    dilate(&erode(m, kw, kh, false), kw, kh, true)
}

/// Dilation then erosion: gaps shorter than the kernel are filled.
fn close(m: &Mask, kw: usize, kh: usize) -> Mask {
    erode(&dilate(m, kw, kh, false), kw, kh, true)
}

#[derive(Clone, Copy, Debug)]
pub struct Stat {
    pub x: i32,
    pub y: i32,
    pub w: i32,
    pub h: i32,
    pub area: i64,
}

/// 8-connected components: labels (0 is background; 1.. in the order their first pixel appears) and each one's box and area.
fn components8(m: &Mask) -> (Vec<u32>, Vec<Stat>) {
    let (w, h) = (m.w, m.h);
    let mut lab = vec![0u32; w * h];
    let mut parent: Vec<u32> = vec![0];
    fn find(p: &mut Vec<u32>, mut a: u32) -> u32 {
        while p[a as usize] != a {
            let g = p[p[a as usize] as usize];
            p[a as usize] = g;
            a = g;
        }
        a
    }
    for y in 0..h {
        for x in 0..w {
            if m.d[y * w + x] == 0 {
                continue;
            }
            let mut nb = [0u32; 4];
            let mut n = 0;
            if x > 0 && lab[y * w + x - 1] != 0 {
                nb[n] = lab[y * w + x - 1];
                n += 1;
            }
            if y > 0 {
                if x > 0 && lab[(y - 1) * w + x - 1] != 0 {
                    nb[n] = lab[(y - 1) * w + x - 1];
                    n += 1;
                }
                if lab[(y - 1) * w + x] != 0 {
                    nb[n] = lab[(y - 1) * w + x];
                    n += 1;
                }
                if x + 1 < w && lab[(y - 1) * w + x + 1] != 0 {
                    nb[n] = lab[(y - 1) * w + x + 1];
                    n += 1;
                }
            }
            if n == 0 {
                let id = parent.len() as u32;
                parent.push(id);
                lab[y * w + x] = id;
            } else {
                let mut r = find(&mut parent, nb[0]);
                for &o in &nb[1..n] {
                    let ro = find(&mut parent, o);
                    if ro < r {
                        r = ro;
                    }
                }
                for &o in &nb[..n] {
                    let ro = find(&mut parent, o);
                    parent[ro as usize] = r;
                }
                lab[y * w + x] = r;
            }
        }
    }
    let mut remap: Vec<u32> = vec![0; parent.len()];
    let mut stats: Vec<Stat> = vec![Stat { x: 0, y: 0, w: 0, h: 0, area: 0 }];
    let mut mins: Vec<(i32, i32)> = vec![(0, 0)];
    for y in 0..h {
        for x in 0..w {
            let l = lab[y * w + x];
            if l == 0 {
                continue;
            }
            let r = find(&mut parent, l) as usize;
            if remap[r] == 0 {
                remap[r] = stats.len() as u32;
                stats.push(Stat { x: x as i32, y: y as i32, w: 0, h: 0, area: 0 });
                mins.push((x as i32, y as i32));
            }
            let id = remap[r];
            lab[y * w + x] = id;
            let s = &mut stats[id as usize];
            let mn = &mut mins[id as usize];
            mn.0 = mn.0.min(x as i32);
            mn.1 = mn.1.min(y as i32);
            s.w = s.w.max(x as i32); // the largest x for now
            s.h = s.h.max(y as i32);
            s.area += 1;
        }
    }
    for (i, s) in stats.iter_mut().enumerate().skip(1) {
        let (mx, my) = mins[i];
        s.w = s.w - mx + 1;
        s.h = s.h - my + 1;
        s.x = mx;
        s.y = my;
    }
    (lab, stats)
}

fn median(v: &mut Vec<f64>) -> f64 {
    v.sort_by(|a, b| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal));
    let n = v.len();
    if n == 0 {
        0.0
    } else if n % 2 == 1 {
        v[n / 2]
    } else {
        (v[n / 2 - 1] + v[n / 2]) / 2.0
    }
}

/// Python's `round`: halves go to the even number.
fn round_even(x: f64) -> i64 {
    let r = x.round();
    if (x - x.trunc()).abs() == 0.5 && (r as i64) % 2 != 0 {
        (r - x.signum()) as i64
    } else {
        r as i64
    }
}

#[derive(Clone)]
pub struct Gray {
    pub w: usize,
    pub h: usize,
    pub d: Vec<u8>,
}

/// The otsu threshold of a grey picture: pixels at or under it are ink.
fn otsu(g: &[u8]) -> u8 {
    let mut hist = [0u64; 256];
    for &v in g {
        hist[v as usize] += 1;
    }
    let total = g.len() as f64;
    let sum_all: f64 = hist.iter().enumerate().map(|(i, c)| i as f64 * *c as f64).sum();
    let (mut wb, mut sb, mut best, mut t) = (0.0, 0.0, -1.0, 0u8);
    for (i, c) in hist.iter().enumerate() {
        wb += *c as f64;
        if wb == 0.0 {
            continue;
        }
        let wf = total - wb;
        if wf == 0.0 {
            break;
        }
        sb += i as f64 * *c as f64;
        let (mb, mf) = (sb / wb, (sum_all - sb) / wf);
        let v = wb * wf * (mb - mf) * (mb - mf);
        if v > best {
            best = v;
            t = i as u8;
        }
    }
    t
}

/// A 3 x 3 binomial blur (the kernel 1 2 1), edges mirrored.
fn blur3(g: &Gray) -> Vec<u8> {
    let (w, h) = (g.w, g.h);
    let refl = |i: isize, n: usize| -> usize {
        if i < 0 {
            (-i).min(n as isize - 1) as usize
        } else if i >= n as isize {
            (2 * n as isize - 2 - i).max(0) as usize
        } else {
            i as usize
        }
    };
    let mut tmp = vec![0u16; w * h];
    for y in 0..h {
        for x in 0..w {
            let a = g.d[y * w + refl(x as isize - 1, w)] as u16;
            let b = g.d[y * w + x] as u16;
            let c = g.d[y * w + refl(x as isize + 1, w)] as u16;
            tmp[y * w + x] = a + 2 * b + c;
        }
    }
    let mut out = vec![0u8; w * h];
    for y in 0..h {
        let (ya, yc) = (refl(y as isize - 1, h), refl(y as isize + 1, h));
        for x in 0..w {
            let v = tmp[ya * w + x] as u32 + 2 * tmp[y * w + x] as u32 + tmp[yc * w + x] as u32;
            out[y * w + x] = ((v + 8) / 16) as u8;
        }
    }
    out
}

/// The tilt, in degrees (between -6 and 6), that lines the dark pixels up in rows and columns; and a copy of the
/// picture turned by it. Positive means the drawing's horizontals ran up to the right... measured as the angle the
/// picture is turned by to straighten it.
pub fn deskew(g: &Gray) -> (Gray, f64) {
    let (w, h) = (g.w, g.h);
    // dark pixels, at most about 150 thousand of them
    let dark: usize = g.d.iter().filter(|v| **v < 128).count();
    let stride = (dark / 150_000).max(1);
    let mut pts: Vec<(f32, f32)> = Vec::new();
    let mut k = 0usize;
    for y in 0..h {
        for x in 0..w {
            if g.d[y * w + x] < 128 {
                if k % stride == 0 {
                    pts.push((x as f32, y as f32));
                }
                k += 1;
            }
        }
    }
    if pts.len() < 200 {
        return (g.clone(), 0.0);
    }
    let span = (w + h) as f32 + 4.0;
    let nb = (2.0 * span) as usize + 2;
    let mut hr = vec![0u32; nb];
    let mut hc = vec![0u32; nb];
    let mut score = |deg: f64| -> f64 {
        let (s, c) = (deg.to_radians().sin() as f32, deg.to_radians().cos() as f32);
        hr.iter_mut().for_each(|v| *v = 0);
        hc.iter_mut().for_each(|v| *v = 0);
        for &(x, y) in &pts {
            let r = y * c + x * s + span;
            let q = x * c - y * s + span;
            hr[(r as usize).min(nb - 1)] += 1;
            hc[(q as usize).min(nb - 1)] += 1;
        }
        let sq = |h: &Vec<u32>| h.iter().map(|v| (*v as f64) * (*v as f64)).sum::<f64>();
        sq(&hr) + sq(&hc)
    };
    let mut best = (f64::MIN, 0.0);
    let mut d = -6.0;
    while d <= 6.0001 {
        let v = score(d);
        if v > best.0 {
            best = (v, d);
        }
        d += 0.25;
    }
    let mut fine = (best.0, best.1);
    let mut d = best.1 - 0.25;
    while d <= best.1 + 0.2501 {
        let v = score(d);
        if v > fine.0 {
            fine = (v, d);
        }
        d += 0.05;
    }
    let delta = fine.1;
    if delta.abs() < 0.15 {
        return (g.clone(), 0.0);
    }
    (rotate(g, delta), delta)
}

/// The picture turned by `deg` about its centre (a point at the drawing's `(x, y)` goes to its rotation by `deg`), with
/// white where nothing was.
fn rotate(g: &Gray, deg: f64) -> Gray {
    let (w, h) = (g.w, g.h);
    let (s, c) = (deg.to_radians().sin(), deg.to_radians().cos());
    let (cx, cy) = (w as f64 / 2.0 - 0.5, h as f64 / 2.0 - 0.5);
    let mut out = vec![255u8; w * h];
    for y in 0..h {
        for x in 0..w {
            let (dx, dy) = (x as f64 - cx, y as f64 - cy);
            let sx = dx * c + dy * s + cx;
            let sy = -dx * s + dy * c + cy;
            if sx < 0.0 || sy < 0.0 || sx > (w - 1) as f64 || sy > (h - 1) as f64 {
                continue;
            }
            let (x0, y0) = (sx.floor() as usize, sy.floor() as usize);
            let (x1, y1) = ((x0 + 1).min(w - 1), (y0 + 1).min(h - 1));
            let (fx, fy) = (sx - x0 as f64, sy - y0 as f64);
            let p = |xx: usize, yy: usize| g.d[yy * w + xx] as f64;
            let v = p(x0, y0) * (1.0 - fx) * (1.0 - fy) + p(x1, y0) * fx * (1.0 - fy) + p(x0, y1) * (1.0 - fx) * fy + p(x1, y1) * fx * fy;
            out[y * w + x] = (v + 0.5) as u8;
        }
    }
    Gray { w, h, d: out }
}

// ----- the picture in -------------------------------------------------------------------------------------------------

/// Decode a picture to grey (a transparent background counts as white), refusing one too big. Shrinks it to
/// `WORK_SIDE` on its longest side; returns the picture and whether it was shrunk.
pub fn decode(bytes: &[u8]) -> Result<(Gray, bool)> {
    use image::ImageReader;
    let reader = ImageReader::new(std::io::Cursor::new(bytes)).with_guessed_format().map_err(|_| anyhow::anyhow!("that isn't a picture I can read"))?;
    if !matches!(reader.format(), Some(image::ImageFormat::Png | image::ImageFormat::Jpeg | image::ImageFormat::Bmp | image::ImageFormat::Tiff)) {
        bail!("trace_plan reads PNG and JPEG pictures (BMP and TIFF too)");
    }
    let (w, h) = reader.into_dimensions().map_err(|e| anyhow::anyhow!("couldn't read that picture: {e}"))?;
    if w == 0 || h == 0 || (w as u64) * (h as u64) > MAX_PIXELS {
        bail!("that picture is {w} x {h} pixels; the most trace_plan reads is {} million pixels (about 6000 x 6000): export or scan the plan smaller", MAX_PIXELS / 1_000_000);
    }
    let img = image::load_from_memory(bytes).map_err(|e| anyhow::anyhow!("couldn't read that picture: {e}"))?;
    let rgba = img.to_rgba8();
    let (w, h) = (rgba.width() as usize, rgba.height() as usize);
    let mut d = Vec::with_capacity(w * h);
    for p in rgba.pixels() {
        let [r, g, b, a] = p.0;
        let l = (299 * r as u32 + 587 * g as u32 + 114 * b as u32) / 1000;
        let v = (l * a as u32 + 255 * (255 - a as u32)) / 255;
        d.push(v as u8);
    }
    let mut g = Gray { w, h, d };
    let side = w.max(h);
    let mut shrunk = false;
    if side > WORK_SIDE {
        let f = WORK_SIDE as f64 / side as f64;
        let (nw, nh) = (((w as f64 * f).round() as u32).max(1), ((h as f64 * f).round() as u32).max(1));
        let src = image::GrayImage::from_raw(w as u32, h as u32, g.d).expect("size");
        let r = image::imageops::resize(&src, nw, nh, image::imageops::FilterType::Triangle);
        g = Gray { w: nw as usize, h: nh as usize, d: r.into_raw() };
        shrunk = true;
    }
    Ok((g, shrunk))
}

/// A heightmap picture as heights 0..1 (black to white), shrunk to at most `side` samples on its longer side, rows from the
/// top: `{width, height, heights}` (the image_heights command, for Terrain builder).
pub fn heights(data: &str, side: usize) -> Result<Value> {
    use base64::Engine as _;
    if !(2..=1025).contains(&side) {
        bail!("size is the most samples a side, 2 to 1025");
    }
    let b64 = data.split_once(',').map_or(data, |(_, b)| b);
    let bytes = base64::engine::general_purpose::STANDARD.decode(b64.trim()).map_err(|_| anyhow::anyhow!("data is the picture file's bytes, base64"))?;
    let (g, _) = decode(&bytes)?;
    let longest = g.w.max(g.h);
    let (w, h, d) = if longest > side {
        let f = side as f64 / longest as f64;
        let (nw, nh) = (((g.w as f64 * f).round() as u32).max(2), ((g.h as f64 * f).round() as u32).max(2));
        let src = image::GrayImage::from_raw(g.w as u32, g.h as u32, g.d).expect("size");
        let r = image::imageops::resize(&src, nw, nh, image::imageops::FilterType::Triangle);
        (nw as usize, nh as usize, r.into_raw())
    } else {
        (g.w, g.h, g.d)
    };
    if w < 2 || h < 2 {
        bail!("a heightmap needs at least 2 x 2 pixels");
    }
    let heights: Vec<f64> = d.iter().map(|&v| (v as f64 / 255.0 * 1000.0).round() / 1000.0).collect();
    Ok(json!({"width": w, "height": h, "heights": heights}))
}

/// A grey picture as PNG bytes.
pub fn png_of(g: &Gray) -> Result<Vec<u8>> {
    use image::ImageEncoder;
    let mut out = Vec::new();
    image::codecs::png::PngEncoder::new(&mut out).write_image(&g.d, g.w as u32, g.h as u32, image::ExtendedColorType::L8)?;
    Ok(out)
}

// ----- the trace --------------------------------------------------------------------------------------------------------

#[derive(Clone, Debug)]
pub struct Wall {
    pub x0: f64,
    pub y0: f64,
    pub x1: f64,
    pub y1: f64,
    pub t: f64,
    pub horiz: bool,
}

#[derive(Clone, Debug)]
pub struct Opening {
    pub kind: &'static str, // door | window | opening
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub horiz: bool,
    /// the side a door's swing is on: -1 up or left (smaller coordinate), 1 down or right, 0 unknown
    pub swing: i32,
}

#[derive(Clone, Debug)]
pub struct Stair {
    /// x, y, width, depth in pixels
    pub rect: [f64; 4],
    /// the direction the treads climb along: "x" or "y"
    pub dir: &'static str,
    pub treads: usize,
}

pub struct Traced {
    pub scale: f64,
    pub hollow: bool,
    pub deskew_deg: f64,
    pub thickness: f64,
    pub walls: Vec<Wall>,
    pub openings: Vec<Opening>,
    pub stairs: Vec<Stair>,
}

fn kk(v: f64) -> usize {
    (v as i64).max(1) as usize
}

/// Blobs the size of a letter or a word, which a wall network never is.
fn drop_small(b: &mut Mask, s: f64) {
    let (lab, st) = components8(b);
    // the longest unbroken row of each blob: a piece of wall has one along most of its length, words never do
    let mut longest = vec![0i32; st.len()];
    for row in lab.chunks(b.w.max(1)) {
        let (mut last, mut n) = (0u32, 0i32);
        for &l in row {
            n = if l == last { n + 1 } else { 1 };
            last = l;
            if l != 0 {
                longest[l as usize] = longest[l as usize].max(n);
            }
        }
    }
    let small: Vec<bool> = st
        .iter()
        .enumerate()
        .map(|(i, a)| {
            if i == 0 {
                return false;
            }
            let (w, h) = (a.w as f64, a.h as f64);
            (w < 0.5 * s && h < 0.5 * s) || (h < 0.4 * s && w < 2.5 * s && ((a.area as f64) < 0.3 * w * h || (longest[i] as f64) < 0.7 * w))
        })
        .collect();
    for (v, l) in b.d.iter_mut().zip(&lab) {
        if small[*l as usize] {
            *v = 0;
        }
    }
}

struct StairPx {
    rect: [i32; 4],
    dir: &'static str,
    treads: usize,
}

/// Repeated parallel short lines: pieces of thin horizontal (or vertical) lines 0.6 to 1.4 m long at a regular 0.2 to
/// 0.4 m pitch.
fn find_stairs(b: &Mask, s: f64) -> Vec<StairPx> {
    let kn = kk(0.1 * s).max(5);
    let opened = open(b, kn, kn);
    let mut thin = Mask::new(b.w, b.h);
    for i in 0..b.d.len() {
        thin.d[i] = (b.d[i] != 0 && opened.d[i] == 0) as u8;
    }
    let mut out = Vec::new();
    for ori in ['h', 'v'] {
        let t = if ori == 'v' { thin.transposed() } else { thin.clone() };
        let mut run = open(&t, kk(0.55 * s), 1);
        let cross = open(&t, 1, kk(0.55 * s));
        let dc = dilate(&cross, 3, 3, false);
        for i in 0..run.d.len() {
            if dc.d[i] != 0 {
                run.d[i] = 0;
            }
        }
        let (_, st) = components8(&run);
        let mut raw: Vec<(i32, i32, i32, i32)> = st.iter().skip(1).filter(|a| a.h <= 4 && a.w as f64 >= 0.15 * s).map(|a| (a.y, a.x, a.w, a.h)).collect();
        raw.sort();
        // pieces on one row split by a centre arrow or a crossing line are joined
        let mut merged: Vec<[i32; 4]> = Vec::new();
        for (y, x, w, h) in raw {
            let mut joined = false;
            for m in merged.iter_mut() {
                if (m[1] - y).abs() <= 1 && (0..=6).contains(&(x - (m[0] + m[2]))) {
                    m[2] = x + w - m[0];
                    joined = true;
                    break;
                }
            }
            if !joined {
                merged.push([x, y, w, h]);
            }
        }
        let mut pieces: Vec<[i32; 4]> = merged.into_iter().filter(|m| 0.6 * s <= m[2] as f64 && m[2] as f64 <= 1.5 * s).collect();
        pieces.sort_by_key(|m| m[0]);
        let mut used = vec![false; pieces.len()];
        for i in 0..pieces.len() {
            if used[i] {
                continue;
            }
            let p = pieces[i];
            let grp: Vec<usize> = (0..pieces.len()).filter(|&j| (pieces[j][0] - p[0]).abs() <= 4 && (pieces[j][2] - p[2]).abs() <= 5).collect();
            let mut ys: Vec<i32> = grp.iter().map(|&j| pieces[j][1]).collect();
            ys.sort();
            if ys.len() < 5 {
                continue;
            }
            let mut best: Vec<i32> = Vec::new();
            let mut cur = vec![ys[0]];
            for &y in &ys[1..] {
                let dy = (y - *cur.last().unwrap()) as f64;
                if 0.2 * s <= dy && dy <= 0.4 * s {
                    cur.push(y);
                } else {
                    if cur.len() > best.len() {
                        best = cur.clone();
                    }
                    cur = vec![y];
                }
            }
            if cur.len() > best.len() {
                best = cur;
            }
            if best.len() < 5 {
                continue;
            }
            let diffs: Vec<f64> = best.windows(2).map(|w| (w[1] - w[0]) as f64).collect();
            let mean = diffs.iter().sum::<f64>() / diffs.len() as f64;
            let sd = (diffs.iter().map(|d| (d - mean) * (d - mean)).sum::<f64>() / diffs.len() as f64).sqrt();
            if sd > 0.04 * s {
                continue;
            }
            for &j in &grp {
                used[j] = true;
            }
            let (x0, x1) = (p[0], p[0] + p[2]);
            let (y0, y1) = (best[0], *best.last().unwrap());
            let (rect, dir) = if ori == 'h' { ([x0, y0, x1, y1 + 1], "y") } else { ([y0, x0, y1 + 1, x1], "x") };
            out.push(StairPx { rect, dir, treads: best.len() });
        }
    }
    out
}

/// Stairs whose treads are too pale for the black-and-white picture (a scan's 1 px lines blur to a light grey): the same
/// evenly spaced short lines, looked for in the grey itself. Averaging along a line takes the noise out, so one a little
/// darker than the paper on both its sides shows. A tread hidden by a word or a speck may be missing from the row.
fn faint_stairs(g: &Gray, s: f64) -> Vec<StairPx> {
    let mut out = Vec::new();
    let half = kk(0.12 * s).max(3);
    let off = kk(0.05 * s).clamp(3, 12);
    for ori in ['h', 'v'] {
        let t;
        let p = if ori == 'h' {
            g
        } else {
            let mut d = vec![0u8; g.d.len()];
            for y in 0..g.h {
                for x in 0..g.w {
                    d[x * g.h + y] = g.d[y * g.w + x];
                }
            }
            t = Gray { w: g.h, h: g.w, d };
            &t
        };
        let (w, h) = (p.w, p.h);
        if h <= 2 * off || w < 3 {
            continue;
        }
        // each pixel's average along its row
        let mut avg = vec![0f32; w * h];
        let mut pre = vec![0u32; w + 1];
        for y in 0..h {
            for x in 0..w {
                pre[x + 1] = pre[x] + p.d[y * w + x] as u32;
            }
            for x in 0..w {
                let (a, b) = (x.saturating_sub(half), (x + half + 1).min(w));
                avg[y * w + x] = (pre[b] - pre[a]) as f32 / (b - a) as f32;
            }
        }
        // darker than both sides, and the darkest of its own few rows
        let dip = |x: usize, y: usize| avg[(y - off) * w + x].min(avg[(y + off) * w + x]) - avg[y * w + x];
        let mut lines = Mask::new(w, h);
        for y in off..h - off {
            for x in 0..w {
                let v = avg[y * w + x];
                if dip(x, y) >= FAINT_DIP && v <= avg[(y - 1) * w + x] && v <= avg[(y + 1) * w + x] {
                    lines.d[y * w + x] = 1;
                }
            }
        }
        // the darkest row wanders by a pixel along a line that isn't quite level
        let run = open(&close(&dilate(&lines, 1, 3, false), kk(0.12 * s), 1), kk(0.3 * s), 1);
        let (_, st) = components8(&run);
        let mut pieces: Vec<[i32; 3]> = st.iter().skip(1).filter(|a| a.h <= 8 && (0.5 * s..=1.6 * s).contains(&(a.w as f64))).map(|a| [a.x, a.y + a.h / 2, a.w]).collect();
        pieces.sort_by_key(|q| q[1]);
        let near = (0.15 * s) as i32;
        let mut used = vec![false; pieces.len()];
        for i in 0..pieces.len() {
            if used[i] {
                continue;
            }
            let q = pieces[i];
            let grp: Vec<usize> = (i..pieces.len()).filter(|&j| !used[j] && (pieces[j][0] - q[0]).abs() <= near && (pieces[j][0] + pieces[j][2] - q[0] - q[2]).abs() <= near).collect();
            // the longest row of lines at one spacing from this one on, stepping over at most one missing tread at a time
            let mut best: Vec<usize> = Vec::new();
            for &j in &grp[1..] {
                let pitch = (pieces[j][1] - q[1]) as f64;
                if !(0.2 * s..=0.4 * s).contains(&pitch) {
                    continue;
                }
                let (mut row, mut step, mut missed) = (vec![i, j], pitch, 0usize);
                for &k in &grp {
                    let last = pieces[*row.last().unwrap()][1];
                    let n = ((pieces[k][1] - last) as f64 / step).round();
                    if (1.0..=2.0).contains(&n) && ((pieces[k][1] - last) as f64 - n * step).abs() <= (0.04 * s).max(1.5) {
                        missed += n as usize - 1;
                        row.push(k);
                        step = (pieces[k][1] - q[1]) as f64 / (row.len() - 1 + missed) as f64;
                    }
                }
                if missed * 4 <= row.len() && row.len() > best.len() {
                    best = row;
                }
            }
            if best.len() < 5 {
                continue;
            }
            for &j in &best {
                used[j] = true;
            }
            let mut a: Vec<f64> = best.iter().map(|&j| pieces[j][0] as f64).collect();
            let mut b: Vec<f64> = best.iter().map(|&j| (pieces[j][0] + pieces[j][2]) as f64).collect();
            let (x0, x1) = (median(&mut a) as i32, median(&mut b) as i32);
            let (y0, y1) = (q[1], pieces[*best.last().unwrap()][1]);
            let (rect, dir) = if ori == 'h' { ([x0, y0, x1, y1 + 1], "y") } else { ([y0, x0, y1 + 1, x1], "x") };
            out.push(StairPx { rect, dir, treads: best.len() });
        }
    }
    out
}

/// Averaging along a tread carries it a little way into the wall it ends at: back to the wall's near face.
fn between_walls(mut st: StairPx, b: &Mask, s: f64) -> StairPx {
    let along_x = st.dir == "y"; // the treads run along x
    let (lo, hi, from, to) = if along_x { (0, 2, st.rect[1], st.rect[3]) } else { (1, 3, st.rect[0], st.rect[2]) };
    let wall = |c: i32| {
        let n = (from..to).filter(|&k| if along_x { ink_raw(b, c as i64, k as i64) } else { ink_raw(b, k as i64, c as i64) }).count();
        n * 2 > (to - from).max(1) as usize
    };
    let reach = (0.2 * s) as i32;
    let (a, z) = (st.rect[lo], st.rect[hi]);
    if let Some(c) = (a..a + reach).rev().find(|c| wall(*c)) {
        st.rect[lo] = c + 1;
    }
    if let Some(c) = (z - reach..z).find(|c| wall(*c)) {
        st.rect[hi] = c;
    }
    st
}

/// How much darker than the paper beside it (of 255) a line has to be, averaged along its length, to count as drawn.
const FAINT_DIP: f32 = 9.0;

/// A wall band along the x axis: (centre across, thickness, x0, x1), keyed by its label.
type Band = (f64, f64, f64, f64);

/// Wall bands along x: long horizontal runs of `m`. Returns the label picture (only the kept bands) and the bands.
/// `shortest` is the least run that counts: longer than the walls are thick, or the walls going the other way count too.
/// Short stubs (0.25 to 0.45 m, e.g. beside a narrow stair opening) count only when as thick as the long walls.
fn bands(m: &Mask, s: f64, shortest: usize) -> (Vec<u32>, HashMap<u32, Band>, Vec<u32>) {
    let r = open(m, shortest, 1);
    let (lab, st) = components8(&r);
    let w = m.w;
    let mut raw: Vec<(u32, Band)> = Vec::new();
    for i in 1..st.len() {
        let a = st[i];
        if (a.w as f64) < 0.25 * s {
            continue;
        }
        let mut cnt = vec![0usize; a.w as usize];
        for y in a.y..a.y + a.h {
            for x in a.x..a.x + a.w {
                if lab[y as usize * w + x as usize] == i as u32 {
                    cnt[(x - a.x) as usize] += 1;
                }
            }
        }
        let mut nz: Vec<f64> = cnt.iter().filter(|c| **c > 0).map(|c| *c as f64).collect();
        let t = median(&mut nz);
        if t > 0.6 * s || t < 0.04 * s {
            continue;
        }
        let (mut sum, mut n) = (0.0, 0usize);
        for y in a.y..a.y + a.h {
            for x in a.x..a.x + a.w {
                if lab[y as usize * w + x as usize] == i as u32 {
                    let c = cnt[(x - a.x) as usize];
                    if c > 0 && c as f64 <= 1.25 * t {
                        sum += (y - a.y) as f64;
                        n += 1;
                    }
                }
            }
        }
        let yc = if n > 0 { sum / n as f64 } else { a.h as f64 / 2.0 } + a.y as f64;
        raw.push((i as u32, (yc, t, a.x as f64, (a.x + a.w) as f64)));
    }
    let mut longs: Vec<f64> = raw.iter().filter(|(_, v)| v.3 - v.2 >= 0.9 * s).map(|(_, v)| v.1).collect();
    let nlongs = longs.len();
    let tref = if longs.is_empty() { 0.2 * s } else { median(&mut longs) };
    let mut keep: HashMap<u32, Band> = HashMap::new();
    let mut order: Vec<u32> = Vec::new();
    for (i, v) in raw {
        if (v.3 - v.2 >= 0.45 * s || (v.1 - tref).abs() <= 0.25 * tref) && (nlongs < 3 || v.1 >= 0.33 * tref) {
            keep.insert(i, v);
            order.push(i);
        }
    }
    let mut kl = vec![0u32; lab.len()];
    for (k, l) in lab.iter().enumerate() {
        if *l != 0 && keep.contains_key(l) {
            kl[k] = *l;
        }
    }
    (kl, keep, order)
}

/// How thick the walls get, in pixels: every pixel is as thick as the shorter of its row and its column, and four fifths of
/// the walls' length is this thick or less (thin partitions can be most of a plan whose outside walls are three times
/// as thick).
fn wall_thickness(m: &Mask) -> f64 {
    let runs = |m: &Mask| -> Vec<u32> {
        let mut out = vec![0u32; m.d.len()];
        for (row, out) in m.d.chunks(m.w.max(1)).zip(out.chunks_mut(m.w.max(1))) {
            let mut x = 0;
            while x < row.len() {
                let n = row[x..].iter().take_while(|v| **v != 0).count();
                out[x..x + n].fill(n as u32);
                x += n.max(1);
            }
        }
        out
    };
    let across = runs(m);
    let down = transpose_u32(&runs(&m.transposed()), m.h, m.w);
    // a wall t thick has t pixels for each pixel of its length
    let mut length = vec![0f64; m.w.max(m.h) + 1];
    for (a, d) in across.iter().zip(&down) {
        let t = *a.min(d) as usize;
        if t > 0 {
            length[t] += 1.0 / t as f64;
        }
    }
    let most = length.iter().sum::<f64>() * 0.8;
    let mut sum = 0.0;
    length.iter().position(|l| {
        sum += l;
        sum >= most
    }).unwrap_or(0) as f64
}

struct AxisOut {
    /// (start, end, centre across, thickness), along the axis, pixels
    walls: Vec<(f64, f64, f64, f64)>,
    /// gaps along a wall's centreline: (start, end, centre across)
    spans: Vec<(f64, f64, i64)>,
}

struct WallRun {
    yc: f64,
    t: f64,
    x0: f64,
    x1: f64,
    s: [f64; 2],
    link: Vec<u32>,
}

/// Walls along the x axis of `m` (called with transposed pictures for the other axis). `lb_a` / `cc_a`: this axis's bands;
/// `lb_b` / `cc_b`: the perpendicular ones (their centre across).
#[allow(clippy::too_many_arguments)]
fn axis_pass(m: &Mask, lb_a: &[u32], lb_b: &[u32], cc_a: &HashMap<u32, Band>, order_a: &[u32], cc_b: &HashMap<u32, Band>, s: f64) -> AxisOut {
    let (w, h) = (m.w as i64, m.h as i64);
    let mut walls: HashMap<u32, WallRun> = HashMap::new();
    for &l in order_a {
        let (yc, t, x0, x1) = cc_a[&l];
        walls.insert(l, WallRun { yc, t, x0, x1, s: [0.0, 0.0], link: Vec::new() });
    }
    let mut spans: Vec<(f64, f64, i64)> = Vec::new();
    let tol_row = (0.08 * s) as i64;
    let at = |lb: &[u32], y: i64, x: i64| -> u32 {
        if y < 0 || y >= h || x < 0 || x >= w {
            0
        } else {
            lb[(y * w + x) as usize]
        }
    };
    for &lab in order_a {
        let (yc_f, t_f) = {
            let wl = &walls[&lab];
            (wl.yc, wl.t)
        };
        let yc = round_even(yc_f);
        let tp = round_even(t_f);
        for side in 0..2usize {
            let (x0, x1) = {
                let wl = &walls[&lab];
                (wl.x0, wl.x1)
            };
            let e = if side == 0 { x0 as i64 } else { (x1 - 1.0) as i64 };
            let sgn: i64 = if side == 0 { -1 } else { 1 };
            let (xa, xb) = if side == 0 { (e - tp, e + 3) } else { (e - 2, e + tp + 1) };
            // a perpendicular wall touching this end?
            let mut counts: HashMap<u32, usize> = HashMap::new();
            for y in (yc - tp / 2).max(0)..(yc + tp / 2 + 1).min(h) {
                for x in xa.max(0)..xb.min(w) {
                    let v = lb_b[(y * w + x) as usize];
                    if v > 0 {
                        *counts.entry(v).or_insert(0) += 1;
                    }
                }
            }
            if !counts.is_empty() {
                let mut best = (0usize, u32::MAX);
                for (l, c) in &counts {
                    if *c > best.0 || (*c == best.0 && *l < best.1) {
                        best = (*c, *l);
                    }
                }
                walls.get_mut(&lab).unwrap().s[side] = cc_b[&best.1].0; // snap to the perpendicular wall's centreline
                continue;
            }
            // a free end: scan along the centreline for the next dark pixel within 3 m
            let mut x = e + sgn;
            let mut found: Option<i64> = None;
            for _ in 0..((3.0 * s) as i64) {
                if x < 0 || x >= w {
                    break;
                }
                if (yc - 1..=yc + 1).any(|y| y >= 0 && y < h && m.d[(y * w + x) as usize] != 0) {
                    found = Some(x);
                    break;
                }
                x += sgn;
            }
            let Some(found) = found else {
                walls.get_mut(&lab).unwrap().s[side] = (e + if side == 1 { 1 } else { 0 }) as f64;
                continue;
            };
            let gap = (found - e).abs();
            if (gap as f64) < 0.4 * s {
                walls.get_mut(&lab).unwrap().s[side] = e as f64;
                continue;
            }
            // what is there: another collinear run, or a perpendicular wall
            let ahead: Vec<i64> = (0..((0.12 * s) as i64)).map(|k| found + sgn * k).filter(|x| *x >= 0 && *x < w).collect();
            let la = ahead.iter().map(|x| at(lb_a, yc, *x)).find(|v| *v > 0).unwrap_or(0);
            let lb = ahead.iter().map(|x| at(lb_b, yc, *x)).find(|v| *v > 0).unwrap_or(0);
            if la > 0 && la != lab && (cc_a[&la].0 - yc as f64).abs() <= tol_row as f64 {
                walls.get_mut(&lab).unwrap().link.push(la);
                let (a, b) = if e < found { (e, found) } else { (found, e) };
                spans.push(((a + side as i64) as f64, b as f64, yc));
                walls.get_mut(&lab).unwrap().s[side] = e as f64;
            } else if lb > 0 {
                walls.get_mut(&lab).unwrap().s[side] = cc_b[&lb].0;
                let (p, q) = (e + if side == 1 { 1 } else { 0 }, found + if side == 1 { 0 } else { 1 });
                let (a, b) = if p < q { (p, q) } else { (q, p) };
                spans.push((a as f64, b as f64, yc));
            } else {
                walls.get_mut(&lab).unwrap().s[side] = e as f64;
            }
        }
    }
    // union the runs a gap links
    let mut parent: HashMap<u32, u32> = order_a.iter().map(|l| (*l, *l)).collect();
    fn find(p: &mut HashMap<u32, u32>, mut a: u32) -> u32 {
        while p[&a] != a {
            let g = p[&p[&a]];
            p.insert(a, g);
            a = g;
        }
        a
    }
    for &l in order_a {
        for o in walls[&l].link.clone() {
            let (a, b) = (find(&mut parent, l), find(&mut parent, o));
            parent.insert(a, b);
        }
    }
    let mut groups: Vec<(u32, Vec<u32>)> = Vec::new();
    for &l in order_a {
        let r = find(&mut parent, l);
        match groups.iter_mut().find(|g| g.0 == r) {
            Some(g) => g.1.push(l),
            None => groups.push((r, vec![l])),
        }
    }
    let mut out = Vec::new();
    for (_, g) in &groups {
        let ws: Vec<&WallRun> = g.iter().map(|l| &walls[l]).collect();
        let left = ws.iter().fold(ws[0], |a, b| if b.x0 < a.x0 { b } else { a });
        let right = ws.iter().fold(ws[0], |a, b| if b.x1 > a.x1 { b } else { a });
        let yc = ws.iter().map(|w| w.yc).sum::<f64>() / ws.len() as f64;
        let mut ts: Vec<f64> = ws.iter().map(|w| w.t).collect();
        out.push((left.s[0], right.s[1], yc, median(&mut ts)));
    }
    let mut seen: Vec<(f64, f64, i64)> = Vec::new();
    let mut sp = Vec::new();
    for (a, b, y) in spans {
        if seen.iter().any(|(a2, b2, y2)| (a - a2).abs() < 4.0 && (b - b2).abs() < 4.0 && (y - y2).abs() < 6) {
            continue;
        }
        seen.push((a, b, y));
        sp.push((a, b, y));
    }
    AxisOut { walls: out, spans: sp }
}

/// Filling double lines also fills scraps that are no wall (a room's name, a door's leaf), and a scrap reaches across the
/// room to the walls either side. A real wall is mostly wall: one that is nearly all gap goes, with the openings in it,
/// and sooner when it is thinner than the `usual` wall.
fn drop_mostly_gap(o: &mut AxisOut, m: &Mask, usual: f64) {
    let mut gone: Vec<(f64, f64, f64, f64)> = Vec::new();
    o.walls.retain(|&(a, b, yc, t)| {
        let (y, x0, x1) = (yc.round() as i64, a.min(b).max(0.0) as usize, (a.max(b).max(0.0) as usize).min(m.w));
        if y < 0 || y >= m.h as i64 || x1 <= x0 {
            return true;
        }
        let row = &m.d[y as usize * m.w..][..m.w];
        let filled = row[x0..x1].iter().filter(|v| **v != 0).count() as f64 / (x1 - x0) as f64;
        let keep = filled >= if t < 0.75 * usual { 0.45 } else { 0.25 };
        if !keep {
            gone.push((x0 as f64, x1 as f64, yc, t));
        }
        keep
    });
    o.spans.retain(|&(a, b, y)| {
        let mid = (a + b) / 2.0;
        !gone.iter().any(|g| mid >= g.0 && mid <= g.1 && (y as f64 - g.2).abs() <= g.3 / 2.0 + 1.0)
    });
}

fn transpose_u32(l: &[u32], w: usize, h: usize) -> Vec<u32> {
    let mut t = vec![0u32; l.len()];
    for y in 0..h {
        for x in 0..w {
            t[x * h + y] = l[y * w + x];
        }
    }
    t
}

/// Trace a plan picture drawn at `s` pixels per metre. The picture should be level (`deskew` first).
pub fn trace(gray: &Gray, s: f64) -> Traced {
    let (w, h) = (gray.w, gray.h);
    let blurred = Gray { w, h, d: blur3(gray) };
    let t = otsu(&blurred.d);
    let mut bw = Mask::new(w, h);
    for (o, v) in bw.d.iter_mut().zip(&blurred.d) {
        *o = (*v <= t) as u8;
    }
    let mut b = bw;
    drop_small(&mut b, s);
    let mut stairs = find_stairs(&b, s);
    for st in &stairs {
        let [x0, y0, x1, y1] = st.rect;
        for y in (y0 - 2).max(0)..(y1 + 2).min(h as i32) {
            for x in (x0 - 2).max(0)..(x1 + 2).min(w as i32) {
                b.d[y as usize * w + x as usize] = 0;
            }
        }
    }
    // pale treads never made it into the black and white picture, so there is nothing of theirs to erase
    for f in faint_stairs(gray, s) {
        let f = between_walls(f, &b, s);
        let apart = |o: &StairPx| f.rect[2] <= o.rect[0] || o.rect[2] <= f.rect[0] || f.rect[3] <= o.rect[1] || o.rect[3] <= f.rect[1];
        if stairs.iter().all(apart) {
            stairs.push(f);
        }
    }
    let kn = kk(0.1 * s).max(5);
    let solid = open(&b, kn, kn);
    // walls drawn as double lines: fill them (a 1-D closing)
    let hollow = (solid.count() as f64) < 0.5 * b.count() as f64;
    let m = if hollow {
        let fill = |g: usize| open(&b.or(&close(&b, g, 1)).or(&close(&b, 1, g)), kn, kn);
        let m = fill(kk(0.40 * s));
        // now that the walls' own thickness shows, fill no wider than that: the pocket between a door's leaf and its arc
        // is no wall
        let g = 1.3 * wall_thickness(&m) + 2.0;
        if g < 0.40 * s { fill(kk(g)) } else { m }
    } else {
        solid
    };
    let shortest = kk((1.25 * wall_thickness(&m)).clamp(0.27 * s, 0.6 * s));
    let (lb_h, cc_h, ord_h) = bands(&m, s, shortest);
    let mt = m.transposed();
    let (lb_vt, cc_vt, ord_vt) = bands(&mt, s, shortest);
    let lb_v = transpose_u32(&lb_vt, h, w); // back in the picture's frame
    let lb_ht = transpose_u32(&lb_h, w, h);
    // centre across, for the perpendicular walls
    let across = |cc: &HashMap<u32, Band>| -> HashMap<u32, Band> { cc.iter().map(|(k, v)| (*k, (v.0, 0.0, 0.0, 0.0))).collect() };
    let (acc_h, acc_v) = (across(&cc_h), across(&cc_vt));
    let mut ph = axis_pass(&m, &lb_h, &lb_v, &cc_h, &ord_h, &acc_v, s);
    let mut pv = axis_pass(&mt, &lb_vt, &lb_ht, &cc_vt, &ord_vt, &acc_h, s);
    if hollow {
        let mut ts: Vec<f64> = ph.walls.iter().chain(&pv.walls).filter(|w| w.1 - w.0 >= s).map(|w| w.3).collect();
        let usual = if ts.is_empty() { 0.0 } else { median(&mut ts) };
        drop_mostly_gap(&mut ph, &m, usual);
        drop_mostly_gap(&mut pv, &mt, usual);
    }
    let mut walls: Vec<Wall> = ph.walls.iter().map(|(a, b, c, t)| Wall { x0: *a, y0: *c, x1: *b, y1: *c, t: *t, horiz: true }).collect();
    walls.extend(pv.walls.iter().map(|(a, b, c, t)| Wall { x0: *c, y0: *a, x1: *c, y1: *b, t: *t, horiz: false }));
    let mut ts: Vec<f64> = walls.iter().map(|w| w.t).collect();
    let thickness = if ts.is_empty() { 0.2 * s } else { median(&mut ts) };

    // ink outside the wall mask (arcs, leaves), for swing detection
    let grown = dilate(&m, 5, 5, false);
    let ink = |x: i64, y: i64| -> bool { x >= 0 && y >= 0 && x < w as i64 && y < h as i64 && b.d[y as usize * w + x as usize] != 0 && grown.d[y as usize * w + x as usize] == 0 };
    let lite = |x: i64, y: i64| -> Option<bool> { if x >= 0 && y >= 0 && x < w as i64 && y < h as i64 { Some(gray.d[y as usize * w + x as usize] < 190) } else { None } };
    let classify = |a: f64, bb: f64, c: i64, horiz: bool| -> (&'static str, f64, i32) {
        let wd = (bb - a) / s;
        let tp = (0.2 * s) as i64;
        let (ia, ib) = ((a + 3.0) as i64, (bb - 3.0) as i64);
        // ink inside the gap (window glass lines), away from the jambs
        let mut lines: Vec<(i64, i64)> = Vec::new();
        let lo_off = (-tp).div_euclid(2) - 2;
        for off in lo_off..(tp / 2 + 3) {
            let (mut n, mut hit) = (0usize, 0usize);
            for i in ia..ib {
                let (x, y) = if horiz { (i, c + off) } else { (c + off, i) };
                if let Some(v) = lite(x, y) {
                    n += 1;
                    hit += v as usize;
                }
            }
            if n > 0 && hit as f64 >= 0.6 * n as f64 {
                match lines.last_mut() {
                    Some(l) if l.1 == off - 1 => l.1 = off,
                    _ => lines.push((off, off)),
                }
            }
        }
        // glass is a line down the middle, or more than one; a single line along an edge is something beside the wall (the
        // outline of a stair behind the gap)
        let glass = lines.len() > 1 || lines.iter().any(|l| (l.0 + l.1).abs() <= tp / 2);
        // a swing arc: ink beside the gap, outside the wall mask
        let r = (wd * s) as i64 + 4;
        let (mut best, mut side) = (0usize, 0i32);
        for sgn in [-1i32, 1] {
            let (p0, p1) = if sgn > 0 { (c + tp / 2 + 2, c + tp / 2 + 2 + r) } else { (c - tp / 2 - 2 - r, c - tp / 2 - 2) };
            let mut n = 0usize;
            for i in (a as i64 - 3).max(0)..(bb as i64 + 3) {
                for j in p0.max(0)..p1 {
                    let (x, y) = if horiz { (i, j) } else { (j, i) };
                    n += ink(x, y) as usize;
                }
            }
            if n > best {
                best = n;
                side = sgn;
            }
        }
        let arc = best as f64 >= 1.2 * wd * s;
        let kind = if glass { "window" } else if arc { "door" } else { "opening" };
        (kind, wd, if kind == "door" { side } else { 0 })
    };
    let mut ops: Vec<Opening> = Vec::new();
    for (a, bb, y) in &ph.spans {
        let (kind, wd, swing) = classify(*a, *bb, *y, true);
        ops.push(Opening { kind, x: (a + bb) / 2.0, y: *y as f64, width: wd * s, horiz: true, swing });
    }
    for (a, bb, x) in &pv.spans {
        let (kind, wd, swing) = classify(*a, *bb, *x, false);
        ops.push(Opening { kind, x: *x as f64, y: (a + bb) / 2.0, width: wd * s, horiz: false, swing });
    }
    // hollow-style windows: ink along the centreline of a wall whose centreline is otherwise empty
    for wl in walls.iter().filter(|_| hollow) {
        let (c, lo, hi) = if wl.horiz {
            let (lo, hi) = (wl.x0.min(wl.x1) as i64, wl.x0.max(wl.x1) as i64);
            (round_even(wl.y0), lo, hi)
        } else {
            let (lo, hi) = (wl.y0.min(wl.y1) as i64, wl.y0.max(wl.y1) as i64);
            (round_even(wl.x0), lo, hi)
        };
        let (lo2, hi2) = (lo + (0.15 * s) as i64, hi - (0.15 * s) as i64);
        if ((hi2 - lo2) as f64) < 0.5 * s {
            continue;
        }
        let prof: Vec<bool> = (lo2..hi2).map(|i| (c - 1..=c + 1).any(|j| if wl.horiz { ink_raw(&b, i, j) } else { ink_raw(&b, j, i) })).collect();
        if prof.iter().filter(|v| **v).count() as f64 / prof.len().max(1) as f64 > 0.9 {
            continue; // a solid wall: its centreline is dark, there are no hollow windows to find
        }
        let mut i = 0;
        while i < prof.len() {
            if prof[i] {
                let st = i;
                while i < prof.len() && prof[i] {
                    i += 1;
                }
                if (i - st) as f64 >= 0.4 * s {
                    let (a, bb) = ((lo2 + st as i64) as f64, (lo2 + i as i64) as f64);
                    let mid = (a + bb) / 2.0;
                    ops.push(Opening { kind: "window", x: if wl.horiz { mid } else { c as f64 }, y: if wl.horiz { c as f64 } else { mid }, width: bb - a, horiz: wl.horiz, swing: 0 });
                }
            } else {
                i += 1;
            }
        }
    }
    let stairs = stairs
        .iter()
        .map(|st| {
            let [x0, y0, x1, y1] = st.rect;
            Stair { rect: [x0 as f64, y0 as f64, (x1 - x0) as f64, (y1 - y0) as f64], dir: st.dir, treads: st.treads }
        })
        .collect();
    Traced { scale: s, hollow, deskew_deg: 0.0, thickness, walls, openings: ops, stairs }
}

fn ink_raw(b: &Mask, x: i64, y: i64) -> bool {
    x >= 0 && y >= 0 && (x as usize) < b.w && (y as usize) < b.h && b.at(x as usize, y as usize)
}

// ----- the command ------------------------------------------------------------------------------------------------------

/// What `trace_plan` answers. Without `scale` it only readies the picture: decoded, shrunk to at most `WORK_SIDE`, levelled,
/// and sent back as a PNG data URL, which is the frame every later answer is measured in. With `scale` (pixels per metre of
/// that picture) it traces it.
pub fn run(data: &str, scale: Option<f64>, level: bool) -> Result<Value> {
    use base64::Engine as _;
    let b64 = data.split_once(',').map_or(data, |(_, b)| b);
    let bytes = base64::engine::general_purpose::STANDARD.decode(b64.trim()).map_err(|_| anyhow::anyhow!("data is the picture file's bytes, base64"))?;
    let (gray, shrunk) = decode(&bytes)?;
    let (gray, delta) = if level { deskew(&gray) } else { (gray, 0.0) };
    let mut reply = json!({"width": gray.w, "height": gray.h, "deskew_deg": delta, "shrunk": shrunk});
    let Some(s) = scale else {
        let png = png_of(&gray)?;
        reply["image"] = json!(format!("data:image/png;base64,{}", base64::engine::general_purpose::STANDARD.encode(png)));
        return Ok(reply);
    };
    if !s.is_finite() || s < SCALE_RANGE.0 || s > SCALE_RANGE.1 {
        bail!("scale is the pixels per metre of the picture, between {} and {}; got {}", SCALE_RANGE.0, SCALE_RANGE.1, s);
    }
    let t = trace(&gray, s);
    let r1 = |v: f64| (v * 10.0).round() / 10.0;
    reply["scale"] = json!(s);
    reply["hollow"] = json!(t.hollow);
    reply["thickness"] = json!(r1(t.thickness));
    reply["walls"] = json!(t.walls.iter().map(|w| json!({"x0": r1(w.x0), "y0": r1(w.y0), "x1": r1(w.x1), "y1": r1(w.y1), "thickness": r1(w.t)})).collect::<Vec<_>>());
    let side = |o: &Opening| -> Value {
        match (o.horiz, o.swing) {
            (_, 0) => Value::Null,
            (true, -1) => json!("up"),
            (true, _) => json!("down"),
            (false, -1) => json!("left"),
            (false, _) => json!("right"),
        }
    };
    let ops = |kind: &str| -> Vec<Value> {
        t.openings.iter().filter(|o| o.kind == kind).map(|o| json!({"x": r1(o.x), "y": r1(o.y), "width": r1(o.width), "horizontal": o.horiz, "swing": side(o)})).collect()
    };
    reply["doors"] = json!(ops("door"));
    reply["passages"] = json!(ops("opening"));
    reply["windows"] = json!(ops("window"));
    reply["stairs"] = json!(t.stairs.iter().map(|s| json!({"x": r1(s.rect[0]), "y": r1(s.rect[1]), "width": r1(s.rect[2]), "depth": r1(s.rect[3]), "direction": s.dir, "treads": s.treads})).collect::<Vec<_>>());
    Ok(reply)
}
