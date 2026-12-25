//! Paint a model in TextureCraft and bring its textures back (Tools > Paint in TextureCraft, #395).
//!
//! SketchCraft writes the selection as a GLB (with UVs) into `Textures/<name>/` beside the model and opens it in
//! TextureCraft (or the `.tcraft` project saved there last time, so its layers are kept). TextureCraft's **File >
//! Export Textures** with the "glTF PBR Metal Roughness" preset, into that same folder, writes
//! `<mesh>_<texture set>_BaseColor.png`, `..._OcclusionRoughnessMetallic.png` (R: occlusion, G: roughness, B:
//! metallic) and `..._Normal.png`. `read_export` finds the newest finished set, and the page makes the base colour the
//! material's picture and the roughness and metallic its Finish. A normal map has no place in SketchCraft's materials
//! yet; it stays in the folder (for the GLB or Blender export) and the page says so.
//!
//! Safety: TextureCraft is started only as the program that `find` found (an install location or the person's own
//! `SKETCHCRAFT_TEXTURECRAFT`), with one absolute path as its argument, never through a shell. Every path is the model's
//! `Textures` folder, one folder named from the object (letters, digits, `-`, `_`), and a file in it that is a plain
//! file (never a link). Files read back are size-capped and their dimensions are read from the header before decoding.

use crate::photocraft::{ensure_dir, file_stem, modified, refuse_link};
use base64::Engine as _;
use std::io::Read;
use std::path::{Path, PathBuf};

/// The release page the message points to when TextureCraft isn't installed.
pub const RELEASES: &str = "https://github.com/storytold/texturecraft/releases/latest";

/// Largest picture file read back (bytes), and its largest side and pixel count. The engine takes up to 16384 and
/// 100 million; this is lower, because the whole file crosses to the page as a data: URL.
const MAX_FILE: u64 = 48 << 20;
const MAX_SIDE: u32 = 8192;
const MAX_PIXELS: u64 = 64_000_000;
/// The packed roughness/metallic map is decoded to average it: at most this many pixels (4096 x 4096).
const MAX_ORM_PIXELS: u64 = 16_800_000;
/// Most entries looked at in the folder, and how long a file must have been still before it counts as finished (a
/// writer that is still going keeps changing it).
const MAX_ENTRIES: usize = 400;
const SETTLE_MS: u64 = 1500;

/// How TextureCraft is started.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Found {
    /// A program: run with the file as its argument.
    Exe(PathBuf),
    /// A macOS app bundle: opened with `open -a <bundle> <file>`.
    Bundle(PathBuf),
}

impl Found {
    pub fn path(&self) -> &Path {
        match self {
            Found::Exe(p) | Found::Bundle(p) => p,
        }
    }
}

fn is_bundle(p: &Path) -> bool {
    p.extension().is_some_and(|e| e.eq_ignore_ascii_case("app")) && p.is_dir()
}

/// Is `p` something to start: a program file (or, on a Mac, an app bundle), not a link to somewhere unexpected?
/// The person's own override may be a link (Homebrew-style installs are); only the locations below are plain.
fn found_at(p: &Path) -> Option<Found> {
    if !p.is_absolute() {
        return None;
    }
    if is_bundle(p) {
        return Some(Found::Bundle(p.to_path_buf()));
    }
    p.is_file().then(|| Found::Exe(p.to_path_buf()))
}

/// The places TextureCraft installs to, from the folders the system names (so a test can name its own).
pub fn candidates(home: Option<&Path>, local_app_data: Option<&Path>, program_files: &[PathBuf]) -> Vec<PathBuf> {
    let mut out = Vec::new();
    if cfg!(target_os = "macos") {
        out.push(PathBuf::from("/Applications/TextureCraft.app"));
        if let Some(h) = home {
            out.push(h.join("Applications/TextureCraft.app"));
        }
    } else if cfg!(target_os = "windows") {
        if let Some(l) = local_app_data {
            out.push(l.join(r"Programs\TextureCraft\texturecraft.exe"));
            out.push(l.join(r"Programs\ArtCraft\TextureCraft\texturecraft.exe"));
        }
        for pf in program_files {
            out.push(pf.join(r"TextureCraft\texturecraft.exe"));
            out.push(pf.join(r"ArtCraft\TextureCraft\texturecraft.exe"));
        }
    } else {
        for p in ["/usr/bin/texturecraft", "/usr/local/bin/texturecraft", "/opt/texturecraft/texturecraft", "/opt/TextureCraft/texturecraft"] {
            out.push(PathBuf::from(p));
        }
        if let Some(h) = home {
            out.push(h.join(".local/bin/texturecraft"));
        }
    }
    out
}

/// Find TextureCraft: `override_path` (the person's `SKETCHCRAFT_TEXTURECRAFT`, an absolute path to the program or app)
/// when set; otherwise the first of `places` that exists. A set override that isn't there means "not found" (a typo
/// is never answered by running something else).
pub fn find_in(override_path: Option<&std::ffi::OsStr>, places: &[PathBuf]) -> Option<Found> {
    if let Some(o) = override_path.filter(|o| !o.is_empty()) {
        return found_at(Path::new(o));
    }
    places.iter().find_map(|p| found_at(p))
}

/// `find_in` with this computer's environment.
pub fn find() -> Option<Found> {
    let home = std::env::var_os("HOME").or_else(|| std::env::var_os("USERPROFILE")).map(PathBuf::from);
    let local = std::env::var_os("LOCALAPPDATA").map(PathBuf::from);
    let pf: Vec<PathBuf> = ["ProgramFiles", "ProgramW6432"].iter().filter_map(|k| std::env::var_os(k)).map(PathBuf::from).collect();
    find_in(std::env::var_os("SKETCHCRAFT_TEXTURECRAFT").as_deref(), &candidates(home.as_deref(), local.as_deref(), &pf))
}

/// The folder for one object: `<model folder>/Textures/<stem>`.
pub fn object_dir(textures: &Path, name: &str) -> PathBuf {
    textures.join(file_stem(name))
}

/// Make that folder (and `Textures`) if needed; refuse either when it is a link.
pub fn prepare(textures: &Path, name: &str) -> Result<PathBuf, String> {
    ensure_dir(textures)?;
    let dir = object_dir(textures, name);
    ensure_dir(&dir)?;
    Ok(dir)
}

/// Clear the way for the model file: whatever is at `<dir>/<stem>.glb` (a link, a file with other names) is removed by
/// name, never written through, so the export always creates a fresh file. A folder in that place is an error.
pub fn fresh_glb(dir: &Path, name: &str) -> Result<PathBuf, String> {
    let glb = glb_path(dir, name);
    match std::fs::symlink_metadata(&glb) {
        Ok(m) if m.is_dir() => return Err(format!("{} is a folder", glb.display())),
        Ok(_) => std::fs::remove_file(&glb).map_err(|e| format!("can't replace {}: {e}", glb.display()))?,
        Err(_) => {}
    }
    Ok(glb)
}

/// `<dir>/<stem>.glb`: where the model is written.
pub fn glb_path(dir: &Path, name: &str) -> PathBuf {
    dir.join(format!("{}.glb", file_stem(name)))
}

/// The newest `.tcraft` project saved in the folder (a plain file; links are skipped), if there is one.
pub fn project_in(dir: &Path) -> Option<PathBuf> {
    let mut best: Option<(u64, PathBuf)> = None;
    for e in std::fs::read_dir(dir).ok()?.take(MAX_ENTRIES).flatten() {
        let p = e.path();
        if !p.extension().is_some_and(|x| x.eq_ignore_ascii_case("tcraft")) || !plain_file(&p) {
            continue;
        }
        let m = modified(&p);
        if best.as_ref().is_none_or(|(b, _)| m >= *b) {
            best = Some((m, p));
        }
    }
    best.map(|(_, p)| p)
}

fn plain_file(p: &Path) -> bool {
    std::fs::symlink_metadata(p).is_ok_and(|m| m.file_type().is_file())
}

/// Start TextureCraft on `file`: only the program that was found, the file as its one argument, nothing through a shell.
#[cfg(desktop)]
pub fn launch(found: &Found, file: &Path) -> Result<(), String> {
    use std::process::{Command, Stdio};
    if !file.is_absolute() {
        return Err("TextureCraft is started on a full path only".into());
    }
    let mut c = match found {
        Found::Bundle(app) => {
            let mut c = Command::new("open");
            c.arg("-a").arg(app).arg(file);
            c
        }
        Found::Exe(exe) => {
            let mut c = Command::new(exe);
            c.arg(file);
            c
        }
    };
    c.stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null());
    match found {
        // `open` returns when it has handed the file over
        Found::Bundle(_) => c.status().map_err(|e| e.to_string()).and_then(|s| if s.success() { Ok(()) } else { Err("TextureCraft didn't open the file".into()) }),
        Found::Exe(_) => c.spawn().map(|_| ()).map_err(|e| e.to_string()),
    }
}

/// What came back from TextureCraft's export.
#[derive(Debug, PartialEq)]
pub struct Export {
    /// The newest modified time (ms) among the files of the set: the page asks for what is newer than this.
    pub modified: u64,
    /// The base colour picture as a `data:` URL, as TextureCraft wrote it (PNG or JPEG).
    pub base: String,
    /// Mean roughness and metallic (0..1) of the packed map, when there is one that could be read.
    pub roughness: Option<f32>,
    pub metalness: Option<f32>,
    /// A normal map the export left in the folder (its file name): SketchCraft's materials have no place for one.
    pub normal: Option<String>,
}

/// One file of the export, matched by name: `<prefix>_<kind>.<png|jpg|jpeg>`, any case.
fn split_name(file: &str) -> Option<(String, &'static str)> {
    let lower = file.to_ascii_lowercase();
    let stem = lower.strip_suffix(".png").or_else(|| lower.strip_suffix(".jpg")).or_else(|| lower.strip_suffix(".jpeg"))?;
    for (suffix, kind) in [("_basecolor", "base"), ("_occlusionroughnessmetallic", "orm"), ("_normal", "normal")] {
        if let Some(prefix) = stem.strip_suffix(suffix) {
            return Some((prefix.to_string(), kind));
        }
    }
    None
}

#[derive(Default, Clone)]
struct Set {
    base: Option<(PathBuf, String)>,
    orm: Option<PathBuf>,
    normal: Option<PathBuf>,
}

/// The sets of files in the folder, by prefix (`mesh_textureset`): only plain files.
fn sets_in(dir: &Path) -> Vec<(String, Set)> {
    let mut by: std::collections::BTreeMap<String, Set> = Default::default();
    let Ok(rd) = std::fs::read_dir(dir) else { return Vec::new() };
    for e in rd.take(MAX_ENTRIES).flatten() {
        let p = e.path();
        let Some(name) = p.file_name().and_then(|n| n.to_str()).map(str::to_string) else { continue };
        let Some((prefix, kind)) = split_name(&name) else { continue };
        if !plain_file(&p) {
            continue;
        }
        let s = by.entry(prefix).or_default();
        match kind {
            "base" => s.base = Some((p, name)),
            "orm" => s.orm = Some(p),
            _ => s.normal = Some(p),
        }
    }
    by.into_iter().filter(|(_, s)| s.base.is_some()).collect()
}

fn set_files(s: &Set) -> Vec<&Path> {
    [s.base.as_ref().map(|b| b.0.as_path()), s.orm.as_deref(), s.normal.as_deref()].into_iter().flatten().collect()
}

fn set_modified(s: &Set) -> u64 {
    set_files(s).iter().map(|p| modified(p)).max().unwrap_or(0)
}

/// Which set is the material's: the one whose prefix holds the material's name (as a file name), else the only set,
/// else (several, none named for it) none. `Err` says which of those it was.
fn pick<'a>(sets: &'a [(String, Set)], material: &str) -> Result<Option<&'a Set>, String> {
    if sets.is_empty() {
        return Ok(None);
    }
    let want = file_stem(material).to_ascii_lowercase();
    let named: Vec<_> = sets.iter().filter(|(p, _)| p.contains(&want)).collect();
    match (named.len(), sets.len()) {
        (1, _) => Ok(Some(&named[0].1)),
        (0, 1) => Ok(Some(&sets[0].1)),
        // several named alike (e.g. "Oak" and "Oak2"): the newest
        (n, _) if n > 1 => Ok(named.iter().map(|(_, s)| s).max_by_key(|s| set_modified(s))),
        _ => Err(format!("the export has {} texture sets and none is named for {material}; export only that one", sets.len())),
    }
}

/// Read a plain file of at most `MAX_FILE` bytes.
fn read_capped(p: &Path) -> Result<Vec<u8>, String> {
    let meta = std::fs::symlink_metadata(p).map_err(|e| format!("can't read {}: {e}", p.display()))?;
    if !meta.file_type().is_file() {
        return Err(format!("{} is not a plain file", p.display()));
    }
    if meta.len() > MAX_FILE {
        return Err(format!("{} is {} MB; SketchCraft takes pictures up to {} MB", p.display(), meta.len() >> 20, MAX_FILE >> 20));
    }
    let mut buf = Vec::new();
    sketchcraft::safety::open_regular(p).and_then(|f| f.take(MAX_FILE + 1).read_to_end(&mut buf)).map_err(|e| format!("can't read {}: {e}", p.display()))?;
    if buf.len() as u64 > MAX_FILE {
        return Err(format!("{} grew past {} MB while it was read", p.display(), MAX_FILE >> 20));
    }
    Ok(buf)
}

/// The format and size of a picture from its header alone (nothing decoded). PNG and JPEG only.
fn header(bytes: &[u8]) -> Result<(image::ImageFormat, u32, u32), String> {
    let r = image::ImageReader::new(std::io::Cursor::new(bytes)).with_guessed_format().map_err(|e| e.to_string())?;
    let fmt = r.format().ok_or("not a picture")?;
    if !matches!(fmt, image::ImageFormat::Png | image::ImageFormat::Jpeg) {
        return Err("only PNG and JPEG pictures are taken".into());
    }
    let (w, h) = r.into_dimensions().map_err(|e| format!("unreadable picture: {e}"))?;
    Ok((fmt, w, h))
}

fn data_url(fmt: image::ImageFormat, bytes: &[u8]) -> String {
    let mime = if fmt == image::ImageFormat::Jpeg { "image/jpeg" } else { "image/png" };
    format!("data:{mime};base64,{}", base64::engine::general_purpose::STANDARD.encode(bytes))
}

/// Mean of the green (roughness) and blue (metallic) channels of an occlusion-roughness-metallic picture, 0..1.
pub fn mean_roughness_metallic(bytes: &[u8]) -> Result<(f32, f32), String> {
    let (_, w, h) = header(bytes)?;
    if w == 0 || h == 0 || (w as u64) * (h as u64) > MAX_ORM_PIXELS {
        return Err(format!("the packed map is {w}x{h}; its roughness and metallic are read from maps up to 4096x4096"));
    }
    let img = image::load_from_memory(bytes).map_err(|e| format!("unreadable picture: {e}"))?.to_rgb8();
    let (mut g, mut b) = (0u64, 0u64);
    for p in img.pixels() {
        g += p.0[1] as u64;
        b += p.0[2] as u64;
    }
    let n = (img.width() as u64 * img.height() as u64).max(1) as f64 * 255.0;
    Ok(((g as f64 / n) as f32, (b as f64 / n) as f32))
}

/// Has TextureCraft exported textures into `dir` since `since` (ms), finished writing them? `Ok(None)`: nothing
/// newer, or the files are still being written (look again next poll). The set is the material's (see `pick`).
pub fn read_export(dir: &Path, material: &str, since: u64) -> Result<Option<Export>, String> {
    refuse_link(dir)?;
    let sets = sets_in(dir);
    let Some(set) = pick(&sets, material)? else { return Ok(None) };
    let m = set_modified(set);
    if m <= since {
        return Ok(None);
    }
    let now = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0);
    if now < m + SETTLE_MS {
        return Ok(None);
    }
    let (base_path, _) = set.base.as_ref().expect("a set has a base colour");
    let bytes = read_capped(base_path)?;
    let (fmt, w, h) = header(&bytes)?;
    if w == 0 || h == 0 || w > MAX_SIDE || h > MAX_SIDE || (w as u64) * (h as u64) > MAX_PIXELS {
        return Err(format!("the base colour picture is {w}x{h}; SketchCraft takes up to {MAX_SIDE} a side and {} million pixels (export a smaller size)", MAX_PIXELS / 1_000_000));
    }
    // the packed map is a bonus: when it can't be read the base colour still comes back
    let (roughness, metalness) = match set.orm.as_deref().map(|p| read_capped(p).and_then(|b| mean_roughness_metallic(&b))) {
        Some(Ok((r, mt))) => (Some(r), Some(mt)),
        _ => (None, None),
    };
    let normal = set.normal.as_deref().and_then(|p| p.file_name()).map(|n| n.to_string_lossy().into_owned());
    Ok(Some(Export { modified: m, base: data_url(fmt, &bytes), roughness, metalness, normal }))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::photocraft::decode_data_url;

    fn scratch(tag: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("sc-tc-{tag}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        d
    }

    fn png(w: u32, h: u32, px: [u8; 4]) -> Vec<u8> {
        let img = image::RgbaImage::from_pixel(w, h, image::Rgba(px));
        let mut out = std::io::Cursor::new(Vec::new());
        img.write_to(&mut out, image::ImageFormat::Png).unwrap();
        out.into_inner()
    }

    /// Set a file's modified time `ago_ms` in the past.
    fn age(p: &Path, ago_ms: u64) {
        let t = std::time::SystemTime::now() - std::time::Duration::from_millis(ago_ms);
        std::fs::File::options().write(true).open(p).unwrap().set_modified(t).unwrap();
    }

    #[test]
    fn finds_an_install_and_the_override() {
        let d = scratch("find");
        let exe = d.join("texturecraft");
        std::fs::write(&exe, b"#!/bin/sh\n").unwrap();
        let places = vec![d.join("missing"), exe.clone()];
        assert_eq!(find_in(None, &places), Some(Found::Exe(exe.clone())));
        assert_eq!(find_in(None, &[d.join("missing")]), None);
        // an override wins, and a wrong override is "not found", never the other places
        let other = d.join("mine");
        std::fs::write(&other, b"x").unwrap();
        assert_eq!(find_in(Some(other.as_os_str()), &places), Some(Found::Exe(other)));
        assert_eq!(find_in(Some(d.join("typo").as_os_str()), &places), None);
        // a relative path is never run (it would depend on where the app was started)
        assert_eq!(find_in(Some(std::ffi::OsStr::new("texturecraft")), &places), None);
        // empty override: ignored
        assert_eq!(find_in(Some(std::ffi::OsStr::new("")), &places), Some(Found::Exe(exe)));
        // a folder that is not an app bundle is not a program
        assert_eq!(find_in(Some(d.as_os_str()), &[]), None);
        let app = d.join("TextureCraft.app");
        std::fs::create_dir_all(&app).unwrap();
        assert_eq!(find_in(Some(app.as_os_str()), &[]), Some(Found::Bundle(app)));
        std::fs::remove_dir_all(d).ok();
    }

    #[test]
    fn install_places_are_named_per_system() {
        let c = candidates(Some(Path::new("/home/me")), Some(Path::new("/l")), &[PathBuf::from("/pf")]);
        assert!(!c.is_empty());
        assert!(c.iter().all(|p| p.is_absolute() || cfg!(windows)));
        if cfg!(target_os = "macos") {
            assert_eq!(c[0], PathBuf::from("/Applications/TextureCraft.app"));
        }
    }

    #[test]
    fn folders_stay_inside_textures() {
        let t = Path::new("/m/Textures");
        assert_eq!(object_dir(t, "Oak crate"), PathBuf::from("/m/Textures/Oak_crate"));
        assert_eq!(object_dir(t, "../../etc"), PathBuf::from("/m/Textures/etc"));
        assert_eq!(object_dir(t, ""), PathBuf::from("/m/Textures/texture"));
        assert_eq!(glb_path(&object_dir(t, "a/b"), "a/b"), PathBuf::from("/m/Textures/a_b/a_b.glb"));
    }

    #[cfg(unix)]
    #[test]
    fn the_model_file_is_never_written_through_a_link() {
        let d = scratch("glbfresh");
        let dir = prepare(&d.join("Textures"), "Crate").unwrap();
        let victim = d.join("victim.txt");
        let victim2 = d.join("victim2.txt");
        std::fs::write(&victim, b"VICTIM").unwrap();
        std::fs::write(&victim2, b"VICTIM2").unwrap();
        // a symlink at the path
        let glb = glb_path(&dir, "Crate");
        std::os::unix::fs::symlink(&victim, &glb).unwrap();
        let p = fresh_glb(&dir, "Crate").unwrap();
        assert!(std::fs::symlink_metadata(&p).is_err());
        std::fs::write(&p, b"glTF").unwrap();
        assert_eq!(std::fs::read(&victim).unwrap(), b"VICTIM");
        // a hardlink at the path
        std::fs::remove_file(&p).unwrap();
        std::fs::hard_link(&victim2, &p).unwrap();
        let p = fresh_glb(&dir, "Crate").unwrap();
        std::fs::write(&p, b"glTF").unwrap();
        assert_eq!(std::fs::read(&victim2).unwrap(), b"VICTIM2");
        // a folder in the way is an error
        std::fs::remove_file(&p).unwrap();
        std::fs::create_dir(&p).unwrap();
        assert!(fresh_glb(&dir, "Crate").is_err());
    }

    #[test]
    fn prepare_makes_the_folder_and_refuses_links() {
        let d = scratch("prep");
        let textures = d.join("Textures");
        let dir = prepare(&textures, "Crate").unwrap();
        assert!(dir.is_dir());
        #[cfg(unix)]
        {
            let other = scratch("elsewhere");
            std::os::unix::fs::symlink(&other, textures.join("Barrel")).unwrap();
            assert!(prepare(&textures, "Barrel").unwrap_err().contains("link"));
            let t2 = d.join("Linked");
            std::os::unix::fs::symlink(&other, &t2).unwrap();
            assert!(prepare(&t2, "Crate").unwrap_err().contains("link"));
            std::fs::remove_dir_all(other).ok();
        }
        std::fs::remove_dir_all(d).ok();
    }

    #[test]
    fn reopens_the_newest_project() {
        let d = scratch("proj");
        assert_eq!(project_in(&d), None);
        std::fs::write(d.join("a.tcraft"), b"1").unwrap();
        std::fs::write(d.join("b.TCRAFT"), b"2").unwrap();
        std::fs::write(d.join("c.glb"), b"3").unwrap();
        age(&d.join("a.tcraft"), 60_000);
        assert_eq!(project_in(&d), Some(d.join("b.TCRAFT")));
        #[cfg(unix)]
        {
            let other = scratch("proj-target");
            std::fs::write(other.join("evil.tcraft"), b"x").unwrap();
            std::os::unix::fs::symlink(other.join("evil.tcraft"), d.join("z.tcraft")).unwrap();
            assert_eq!(project_in(&d), Some(d.join("b.TCRAFT")), "a link is never a project");
            std::fs::remove_dir_all(other).ok();
        }
        std::fs::remove_dir_all(d).ok();
    }

    #[test]
    fn names_the_files_of_an_export() {
        assert_eq!(split_name("Crate_Wood_BaseColor.png"), Some(("crate_wood".into(), "base")));
        assert_eq!(split_name("crate_wood_OcclusionRoughnessMetallic.PNG"), Some(("crate_wood".into(), "orm")));
        assert_eq!(split_name("a_Normal.jpg"), Some(("a".into(), "normal")));
        assert_eq!(split_name("a_BaseColor.exr"), None);
        assert_eq!(split_name("notes.txt"), None);
        assert_eq!(split_name("a.glb"), None);
    }

    /// A finished export of one texture set into `dir`.
    fn export_set(dir: &Path, prefix: &str, orm: Option<[u8; 4]>, normal: bool) {
        std::fs::write(dir.join(format!("{prefix}_BaseColor.png")), png(8, 4, [200, 100, 50, 255])).unwrap();
        if let Some(px) = orm {
            std::fs::write(dir.join(format!("{prefix}_OcclusionRoughnessMetallic.png")), png(4, 4, px)).unwrap();
        }
        if normal {
            std::fs::write(dir.join(format!("{prefix}_Normal.png")), png(4, 4, [128, 128, 255, 255])).unwrap();
        }
        for f in std::fs::read_dir(dir).unwrap().flatten() {
            age(&f.path(), 10_000);
        }
    }

    #[test]
    fn reads_a_finished_export() {
        let d = scratch("export");
        // nothing yet
        assert_eq!(read_export(&d, "Wood", 0).unwrap(), None);
        export_set(&d, "Crate_Wood", Some([255, 51, 255, 255]), true);
        let e = read_export(&d, "Wood", 0).unwrap().expect("an export");
        assert!(e.base.starts_with("data:image/png;base64,"));
        assert!((e.roughness.unwrap() - 0.2).abs() < 0.01, "green is roughness");
        assert!((e.metalness.unwrap() - 1.0).abs() < 0.01, "blue is metallic");
        assert_eq!(e.normal.as_deref(), Some("Crate_Wood_Normal.png"));
        // the base colour is the file's own bytes
        let back = decode_data_url(&e.base).unwrap();
        assert_eq!(back, std::fs::read(d.join("Crate_Wood_BaseColor.png")).unwrap());
        // asking again from its time gives nothing new
        assert_eq!(read_export(&d, "Wood", e.modified).unwrap(), None);
        std::fs::remove_dir_all(d).ok();
    }

    #[test]
    fn waits_for_files_that_are_still_being_written() {
        let d = scratch("settle");
        std::fs::write(d.join("Crate_Wood_BaseColor.png"), png(4, 4, [1, 2, 3, 255])).unwrap();
        // modified just now: not finished
        assert_eq!(read_export(&d, "Wood", 0).unwrap(), None);
        age(&d.join("Crate_Wood_BaseColor.png"), 5_000);
        assert!(read_export(&d, "Wood", 0).unwrap().is_some());
        // the packed map written a moment later holds the set back
        std::fs::write(d.join("Crate_Wood_OcclusionRoughnessMetallic.png"), png(4, 4, [255, 128, 0, 255])).unwrap();
        assert_eq!(read_export(&d, "Wood", 0).unwrap(), None);
        std::fs::remove_dir_all(d).ok();
    }

    #[test]
    fn picks_the_materials_own_set() {
        let d = scratch("pick");
        export_set(&d, "Crate_Oak", None, false);
        // one set, not named for it: it is the one
        assert!(read_export(&d, "Paint 1", 0).unwrap().is_some());
        export_set(&d, "Crate_Steel", Some([255, 0, 255, 255]), false);
        let steel = read_export(&d, "Steel", 0).unwrap().unwrap();
        assert!(steel.metalness.unwrap() > 0.9);
        let oak = read_export(&d, "oak", 0).unwrap().unwrap();
        assert_eq!(oak.metalness, None, "that set has no packed map");
        // two sets, neither named for it: refused, and it says why
        assert!(read_export(&d, "Paint 1", 0).unwrap_err().contains("2 texture sets"));
        std::fs::remove_dir_all(d).ok();
    }

    #[test]
    fn refuses_pictures_that_are_too_big_or_not_pictures() {
        let d = scratch("limits");
        // not a picture at all
        std::fs::write(d.join("A_BaseColor.png"), b"this is not a png").unwrap();
        age(&d.join("A_BaseColor.png"), 10_000);
        assert!(read_export(&d, "A", 0).is_err());
        // a header that claims a huge picture is refused before anything is decoded
        let mut big = png(2, 2, [0, 0, 0, 255]);
        big[16..20].copy_from_slice(&20_000u32.to_be_bytes());
        big[20..24].copy_from_slice(&20_000u32.to_be_bytes());
        // the header's checksum covers the size: keep it true, so only the size is what's wrong
        let mut crc = 0xffff_ffffu32;
        for b in &big[12..29] {
            crc ^= *b as u32;
            for _ in 0..8 {
                crc = if crc & 1 != 0 { (crc >> 1) ^ 0xedb8_8320 } else { crc >> 1 };
            }
        }
        big[29..33].copy_from_slice(&(!crc).to_be_bytes());
        std::fs::write(d.join("A_BaseColor.png"), &big).unwrap();
        age(&d.join("A_BaseColor.png"), 10_000);
        assert!(read_export(&d, "A", 0).unwrap_err().contains("up to 8192"));
        // the packed map being unreadable doesn't lose the base colour
        std::fs::write(d.join("A_BaseColor.png"), png(4, 4, [9, 9, 9, 255])).unwrap();
        std::fs::write(d.join("A_OcclusionRoughnessMetallic.png"), b"junk").unwrap();
        for f in std::fs::read_dir(&d).unwrap().flatten() {
            age(&f.path(), 10_000);
        }
        let e = read_export(&d, "A", 0).unwrap().unwrap();
        assert_eq!((e.roughness, e.metalness), (None, None));
        std::fs::remove_dir_all(d).ok();
    }

    #[test]
    fn a_file_over_the_size_limit_is_refused_unread() {
        let d = scratch("size");
        let p = d.join("A_BaseColor.png");
        let f = std::fs::File::create(&p).unwrap();
        f.set_len(MAX_FILE + 1).unwrap();
        drop(f);
        age(&p, 10_000);
        assert!(read_export(&d, "A", 0).unwrap_err().contains("MB"));
        std::fs::remove_dir_all(d).ok();
    }

    #[cfg(unix)]
    #[test]
    fn links_are_never_followed() {
        let d = scratch("links");
        let secret = scratch("secret");
        std::fs::write(secret.join("x.png"), png(2, 2, [1, 1, 1, 255])).unwrap();
        std::os::unix::fs::symlink(secret.join("x.png"), d.join("A_BaseColor.png")).unwrap();
        assert_eq!(read_export(&d, "A", 0).unwrap(), None, "a linked picture isn't part of an export");
        // the object's folder being a link is refused outright
        let l = scratch("linkdir");
        std::os::unix::fs::symlink(&secret, l.join("Crate")).unwrap();
        assert!(read_export(&l.join("Crate"), "A", 0).is_err());
        for p in [d, secret, l] {
            std::fs::remove_dir_all(p).ok();
        }
    }

    #[cfg(unix)]
    #[test]
    fn launches_only_the_found_program_with_the_file_as_one_argument() {
        use std::os::unix::fs::PermissionsExt;
        let d = scratch("launch");
        let out = d.join("argv.txt");
        let stub = d.join("texturecraft");
        std::fs::write(&stub, format!("#!/bin/sh\nprintf '%s\\n' \"$#\" \"$1\" > '{}'\n", out.display())).unwrap();
        std::fs::set_permissions(&stub, std::fs::Permissions::from_mode(0o755)).unwrap();
        // a path with spaces and shell characters stays one argument
        let file = d.join("a b; touch pwned.glb");
        std::fs::write(&file, b"glb").unwrap();
        launch(&Found::Exe(stub), &file).unwrap();
        for _ in 0..100 {
            if out.is_file() && std::fs::metadata(&out).map(|m| m.len() > 0).unwrap_or(false) {
                break;
            }
            std::thread::sleep(std::time::Duration::from_millis(50));
        }
        let got = std::fs::read_to_string(&out).unwrap();
        assert_eq!(got, format!("1\n{}\n", file.display()));
        assert!(!d.join("pwned.glb").exists());
        assert!(launch(&Found::Exe(d.join("texturecraft")), Path::new("relative.glb")).is_err());
        std::fs::remove_dir_all(d).ok();
    }
}
