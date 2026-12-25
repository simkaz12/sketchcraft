//! Photos of a thing, taken all the way round it, into a model to edit (#591). Nothing leaves the computer.
//!
//! On a Mac, Apple's Object Capture (part of macOS) turns the photos into a scan; it is only reachable from Swift, so a
//! small helper program that ships beside SketchCraft (`tools/photoscan/photoscan.swift`) runs it. It is a job that goes on
//! while the app does: `photo_scan` starts it, `photo_scan_status` follows it, `photo_scan_stop` ends it. On any computer,
//! a scan made elsewhere (a phone app's .obj) can be brought in instead. `import_scan` then makes the scan into points to
//! trace and flat faces to edit (`scanfit`).
//!
//! These start a program and read the person's photos, so they're the person's own (never a plugin's or an agent's: see `policy`).

use anyhow::{anyhow, bail, Context, Result};
use glam::{DVec2, DVec3};
use std::io::BufReader;
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::{Arc, Mutex};

use crate::scanfit::Scan;

/// Fewer photos than this can't show an object from all sides.
pub const FEWEST: usize = 10;
pub const MOST: usize = 2000;
const PHOTOS: [&str; 6] = ["jpg", "jpeg", "png", "heic", "heif", "tiff"];
pub const DETAILS: [&str; 3] = ["preview", "reduced", "medium"];
/// The largest scan file and picture read.
const MAX_FILE: u64 = 1 << 30;
const MAX_PICTURE: u64 = 256 << 20;

/// The helper beside this program.
pub fn helper() -> Option<PathBuf> {
    // another one, for tests
    if let Some(p) = std::env::var_os("SKETCHCRAFT_PHOTOSCAN").map(PathBuf::from) {
        return p.is_file().then_some(p);
    }
    let p = std::env::current_exe().ok()?.parent()?.join("photoscan");
    (cfg!(target_os = "macos") && p.is_file()).then_some(p)
}

/// Why photos can't be made into a scan on this computer, if they can't: `"system"` (not a Mac), `"helper"` (a Mac, but the
/// helper is not here or doesn't run: macOS 12 and older) or `"mac"` (a Mac that Object Capture doesn't support).
pub fn missing() -> Option<&'static str> {
    let Some(h) = helper() else { return Some(if cfg!(target_os = "macos") { "helper" } else { "system" }) };
    match Command::new(h).arg("--check").stdin(Stdio::null()).stderr(Stdio::null()).output() {
        Ok(o) if o.status.success() => None,
        Ok(o) if o.status.code() == Some(3) => Some("mac"),
        _ => Some("helper"),
    }
}

/// The photos in a folder (not in folders inside it), by name.
pub fn photos_in(dir: &Path) -> Result<Vec<PathBuf>> {
    let mut v: Vec<PathBuf> = std::fs::read_dir(dir)
        .with_context(|| format!("can't open the folder {}", dir.display()))?
        .flatten()
        .map(|e| e.path())
        .filter(|p| !p.file_name().is_some_and(|n| n.to_string_lossy().starts_with('.')))
        .filter(|p| p.extension().is_some_and(|e| PHOTOS.contains(&e.to_string_lossy().to_lowercase().as_str())) && p.is_file())
        .collect();
    v.sort();
    Ok(v)
}

#[derive(Clone, Debug, Default)]
pub struct Progress {
    /// 0 to 1
    pub done: f64,
    /// photos the program could not use
    pub skipped: usize,
    pub error: Option<String>,
    /// the scan is whole
    pub made: bool,
    /// the helper's output has been read to its end
    pub read_all: bool,
}

/// How long, after the helper ends, its last lines may take to be read before the scan's outcome is decided.
const LAST_LINES: std::time::Duration = std::time::Duration::from_secs(2);

pub struct Job {
    child: Child,
    dir: PathBuf,
    pub photos: usize,
    pub progress: Arc<Mutex<Progress>>,
    pub started: crate::clock::Instant,
    ended: Option<Result<PathBuf, String>>,
    /// when the helper was seen to end, and how
    exited: Option<(std::process::ExitStatus, crate::clock::Instant)>,
}

impl Drop for Job {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
        let _ = std::fs::remove_dir_all(&self.dir);
    }
}

pub fn start(folder: &Path, detail: &str) -> Result<Job> {
    if !DETAILS.contains(&detail) {
        bail!("detail must be one of {}", DETAILS.join(", "));
    }
    let photos = photos_in(folder)?.len();
    if photos < FEWEST {
        bail!("there are {photos} photos in that folder, and a scan needs at least {FEWEST} (40 or more is better)");
    }
    if photos > MOST {
        bail!("there are {photos} photos in that folder; a scan takes up to {MOST}");
    }
    let helper = helper().ok_or_else(|| anyhow!("photos can be made into a scan on a Mac only; on this computer, bring in a scan (.obj) from a scanning app"))?;
    let tmp = crate::safety::TempDir::new("sketchcraft-scan").with_context(|| "couldn't make a folder for the scan")?;
    let dir = tmp.path().to_path_buf();
    let out = dir.join("scan");
    std::fs::create_dir(&out)?;
    let mut child = Command::new(&helper)
        .arg(folder)
        .arg(&out)
        .arg(detail)
        .current_dir(&dir)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .with_context(|| "couldn't start the scan")?;
    let progress = Arc::new(Mutex::new(Progress::default()));
    if let Some(o) = child.stdout.take() {
        let p = progress.clone();
        std::thread::spawn(move || {
            crate::blender::for_each_line(BufReader::new(o), crate::blender::MAX_LINE, |line| read_line(&mut p.lock().unwrap_or_else(|e| e.into_inner()), line));
            p.lock().unwrap_or_else(|e| e.into_inner()).read_all = true;
        });
    } else {
        progress.lock().unwrap_or_else(|e| e.into_inner()).read_all = true;
    }
    tmp.keep();
    Ok(Job { child, dir, photos, progress, started: crate::clock::Instant::now(), ended: None, exited: None })
}

/// Take what a line of the helper's says.
pub fn read_line(p: &mut Progress, line: &str) {
    if let Some(f) = line.strip_prefix("progress ").and_then(|f| f.trim().parse::<f64>().ok()).filter(|f| f.is_finite()) {
        p.done = p.done.max(f.clamp(0.0, 1.0));
    } else if line.starts_with("skipped") {
        p.skipped += 1;
    } else if let Some(e) = line.strip_prefix("error ") {
        p.error.get_or_insert_with(|| e.trim().chars().take(300).collect());
    } else if line.starts_with("done") {
        p.made = true;
    }
}

impl Job {
    /// Once the scan has ended: its .obj, or why there is none.
    pub fn poll(&mut self) -> Option<Result<PathBuf, String>> {
        if self.ended.is_none() && self.exited.is_none() {
            match self.child.try_wait() {
                Ok(Some(status)) => self.exited = Some((status, crate::clock::Instant::now())),
                Ok(None) => {}
                Err(e) => self.ended = Some(Err(format!("couldn't follow the scan: {e}"))),
            }
        }
        if self.ended.is_none() {
            if let Some((status, at)) = self.exited {
                // its last lines (why it failed, the photos it skipped) may still be on their way: wait for them, a
                // little
                let read_all = self.progress.lock().map_or(true, |p| p.read_all);
                if !read_all && at.elapsed() < LAST_LINES {
                    return None;
                }
                {
                    let obj = std::fs::read_dir(self.dir.join("scan")).ok().and_then(|d| d.flatten().map(|e| e.path()).find(|p| p.extension().is_some_and(|e| e == "obj")));
                    let said = self.progress.lock().ok().and_then(|p| p.error.clone());
                    self.ended = Some(match obj {
                        Some(o) if status.success() => Ok(o),
                        _ => Err(said.unwrap_or_else(|| "the photos could not be put together into a scan".into())),
                    });
                }
            }
        }
        self.ended.clone()
    }

    pub fn stop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
        self.ended.get_or_insert(Err("stopped".into()));
    }
}

/// A scan from an .obj file, with the pictures its .mtl names (they must lie beside it).
pub fn read(path: &Path) -> Result<Scan> {
    if !path.extension().is_some_and(|e| e.eq_ignore_ascii_case("obj")) {
        bail!("a scan comes in as an .obj file (scanning apps can export one)");
    }
    let len = crate::safety::regular_len(path).with_context(|| format!("can't read {}", path.display()))?;
    if len > MAX_FILE {
        bail!("{} is {} MB; SketchCraft reads scans up to {} MB", path.display(), len >> 20, MAX_FILE >> 20);
    }
    let text = String::from_utf8(crate::safety::read_regular(path, MAX_FILE)?).unwrap_or_else(|e| String::from_utf8_lossy(e.as_bytes()).into_owned());
    let dir = path.parent().unwrap_or(Path::new("."));
    // a bare file name beside the .obj, never a path out of its folder
    let beside = |name: &str| -> Option<PathBuf> {
        let plain = !name.is_empty() && !name.contains(['/', '\\', ':']) && Path::new(name).file_name() == Some(std::ffi::OsStr::new(name));
        plain.then(|| dir.join(name)).filter(|p| std::fs::symlink_metadata(p).is_ok_and(|m| m.is_file() && m.len() <= MAX_PICTURE))
    };
    let mut s = Scan::default();
    let mut uv: Vec<DVec2> = Vec::new();
    let mut named: std::collections::HashMap<String, u32> = Default::default();
    // each picture is read once, however many materials name it
    let mut read_already: std::collections::HashMap<PathBuf, Option<u32>> = Default::default();
    // and each material file, however many lines name it
    let mut libs: std::collections::HashSet<PathBuf> = Default::default();
    let mut libs_left = crate::safety::MAX_MTL_BYTES;
    let mut now = u32::MAX;
    let mut textured = false;
    for (k, line) in text.lines().enumerate() {
        if k % 65536 == 0 {
            crate::deadline::poll();
        }
        let mut it = line.split_whitespace();
        match it.next() {
            Some("v") => {
                let mut c = it.map(|x| x.parse::<f64>().unwrap_or(f64::NAN));
                let p = DVec3::new(c.next().unwrap_or(f64::NAN), c.next().unwrap_or(f64::NAN), c.next().unwrap_or(f64::NAN));
                if !crate::model::sane3(p) {
                    bail!("line {} of the scan has a corner that is not a place", k + 1);
                }
                s.points.push(p);
                few_enough(s.points.len())?;
            }
            Some("vt") => {
                let mut c = it.map(|x| x.parse::<f64>().unwrap_or(0.0));
                uv.push(DVec2::new(c.next().unwrap_or(0.0), c.next().unwrap_or(0.0)));
                few_enough(uv.len())?;
            }
            Some("mtllib") => {
                let file = it.collect::<Vec<_>>().join(" ");
                if let Some(t) = beside(&file).filter(|p| libs.insert(p.clone())).and_then(|p| crate::safety::read_regular_string(&p, libs_left).ok()) {
                    libs_left = libs_left.saturating_sub(t.len() as u64);
                    let mut material = String::new();
                    for l in t.lines() {
                        let mut w = l.split_whitespace();
                        match w.next() {
                            Some("newmtl") => material = w.collect::<Vec<_>>().join(" "),
                            Some("map_Kd") => {
                                let Some(file) = w.next_back().and_then(beside) else { continue };
                                if read_already.len() >= MOST_PICTURES && !read_already.contains_key(&file) {
                                    continue;
                                }
                                let at = *read_already.entry(file).or_insert_with_key(|p| {
                                    s.pictures.push(picture(p)?);
                                    Some(s.pictures.len() as u32 - 1)
                                });
                                if let Some(at) = at {
                                    named.insert(material.clone(), at);
                                }
                            }
                            _ => {}
                        }
                    }
                }
            }
            Some("usemtl") => now = named.get(&it.collect::<Vec<_>>().join(" ")).copied().unwrap_or(u32::MAX),
            Some("f") => {
                let mut corner = |t: &str| -> Option<(u32, DVec2)> {
                    let mut p = t.split('/');
                    let i: i64 = p.next()?.parse().ok()?;
                    let i = if i < 0 { s.points.len() as i64 + i } else { i - 1 };
                    let at = p.next().and_then(|x| x.parse::<i64>().ok()).map(|j| if j < 0 { uv.len() as i64 + j } else { j - 1 }).and_then(|j| uv.get(usize::try_from(j).ok()?));
                    textured |= at.is_some();
                    (i >= 0 && (i as usize) < s.points.len()).then(|| (i as u32, at.copied().unwrap_or_default()))
                };
                let c: Vec<(u32, DVec2)> = it.take(64).filter_map(&mut corner).collect();
                for w in 1..c.len().saturating_sub(1) {
                    let t = [c[0], c[w], c[w + 1]];
                    s.tris.push(t.map(|c| c.0));
                    s.uvs.push(t.map(|c| c.1));
                    s.picture.push(now);
                }
                if s.tris.len() > crate::scanfit::MAX_TRIS {
                    bail!("this scan has more than {} triangles: export it with less detail", crate::scanfit::MAX_TRIS);
                }
            }
            _ => {}
        }
    }
    if s.tris.is_empty() {
        bail!("there are no faces in this file: a scan has to be a mesh (a point cloud comes in with File > Import)");
    }
    if !textured {
        s.uvs.clear();
        s.picture.clear();
    }
    Ok(s)
}

/// The most pictures a scan may bring, and the most pixels on a side each is kept at: they only color its points.
const MOST_PICTURES: usize = 32;
const PICTURE_SIDE: u32 = 2048;

/// No more corners (or places in the picture) than the most triangles could use.
fn few_enough(n: usize) -> Result<()> {
    if n > crate::scanfit::MAX_TRIS * 3 {
        bail!("this scan has more than {} corners: export it with less detail", crate::scanfit::MAX_TRIS * 3);
    }
    Ok(())
}

fn picture(p: &Path) -> Option<image::RgbImage> {
    let mut r = image::ImageReader::new(std::io::BufReader::new(crate::safety::open_regular(p).ok()?)).with_guessed_format().ok()?;
    let mut limits = image::Limits::default();
    limits.max_image_width = Some(16384);
    limits.max_image_height = Some(16384);
    r.limits(limits);
    let img = r.decode().ok()?;
    Some(if img.width().max(img.height()) > PICTURE_SIDE { img.thumbnail(PICTURE_SIDE, PICTURE_SIDE) } else { img }.into_rgb8())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_helpers_lines() {
        let mut p = Progress::default();
        for l in ["progress 0.250", "skipped photo 3: blurry", "progress 0.200", "progress nan", "skipped photo 9: dark", "error it broke", "error again", "what is this"] {
            read_line(&mut p, l);
        }
        assert_eq!((p.done, p.skipped, p.error.as_deref(), p.made), (0.25, 2, Some("it broke"), false));
        read_line(&mut p, "done /tmp/x");
        assert!(p.made);
    }

    #[test]
    fn only_photos_count_and_a_few_are_not_enough() {
        let d = crate::safety::TempDir::new("scan-test").unwrap();
        for n in ["b.JPG", "a.heic", ".hidden.jpg", "notes.txt"] {
            std::fs::write(d.path().join(n), "x").unwrap();
        }
        let names: Vec<_> = photos_in(d.path()).unwrap().iter().map(|p| p.file_name().unwrap().to_string_lossy().into_owned()).collect();
        assert_eq!(names, ["a.heic", "b.JPG"]);
        assert!(start(d.path(), "reduced").err().unwrap().to_string().contains("at least 10"));
        assert!(start(d.path(), "huge").is_err());
    }

    #[test]
    fn pictures_come_only_from_beside_the_scan() {
        let d = crate::safety::TempDir::new("scan-test").unwrap();
        let img = image::RgbImage::from_pixel(2, 2, image::Rgb([9, 8, 7]));
        img.save(d.path().join("t.png")).unwrap();
        std::fs::create_dir(d.path().join("in")).unwrap();
        let obj = d.path().join("in/s.obj");
        let text = "mtllib s.mtl\nv 0 0 0\nv 1 0 0\nv 0 1 0\nv 0 0 1\nvt 0.5 0.5\nusemtl m\nf 1/1 2/1 3/1\nf -4 -3 -1\nf 1 99 2\n";
        std::fs::write(&obj, text).unwrap();
        std::fs::write(d.path().join("in/s.mtl"), "newmtl m\nmap_Kd ../t.png\n").unwrap();
        let s = read(&obj).unwrap();
        assert_eq!((s.tris.len(), s.pictures.len()), (2, 0));
        img.save(d.path().join("in/t.png")).unwrap();
        std::fs::write(d.path().join("in/s.mtl"), "newmtl m\nmap_Kd -s 1 1 t.png\n").unwrap();
        let s = read(&obj).unwrap();
        assert_eq!((s.pictures.len(), s.picture[0]), (1, 0));
        // named by many materials it is still one picture, and a big one is kept small
        image::RgbImage::from_pixel(5000, 100, image::Rgb([9, 8, 7])).save(d.path().join("in/t.png")).unwrap();
        std::fs::write(d.path().join("in/s.mtl"), (0..50).map(|i| format!("newmtl m{i}\nmap_Kd t.png\n")).collect::<String>() + "newmtl m\nmap_Kd t.png\n").unwrap();
        let s = read(&obj).unwrap();
        assert_eq!((s.pictures.len(), s.picture[0], s.pictures[0].width()), (1, 0, 2048));
        std::fs::write(&obj, "v 0 0 nan\n").unwrap();
        assert!(read(&obj).is_err());
        std::fs::write(&obj, "v 0 0 0\n").unwrap();
        assert!(read(&obj).is_err());
    }
}
