//! The warehouse at trysketchcraft.com (#688): free CC0 models, category > pack > model, each in a few sizes. What the app's
//! Warehouse window browses and inserts from.
//!
//! The site publishes `warehouse/index.json` (built by `warehouse/build.mjs`): for every model variant its size in metres,
//! its `.sketchcraft` and its picture, each with a byte count and SHA-256. The app reads it (keeping the last copy, so the
//! window still opens offline), and fetches a model only when the person inserts it: the download must match the index's
//! size and SHA-256, is kept under the Warehouse folder beside the live document, and is then inserted like any library
//! file (`insert_file`). Nothing from the warehouse is ever run: a model is data. Downloads come only from the site's own
//! host, https, no redirects (the same download as the plugin library's, core/src/plugnet.rs).
//!
//! These are the person's (the app's) commands only: plugins and agents can't call them (core/src/policy.rs), and in a
//! group build they never leave the machine they were asked on (app/src/group/filter.ts).
//! Models people shared (#298) come from a second index, the community feed: the sketchcraft repository's
//! `community-feed` branch, which `.github/workflows/community-feed.yml` rebuilds whenever a shared model is merged, so a
//! merged model shows without the site being rebuilt. It is read the same way (fixed address, same checks, its own kept
//! copy) and its category is shown after the site's; a model id the site already has is left out of it.
//!
//! `SKETCHCRAFT_WAREHOUSE` may name a local folder that stands in for the site (tests, and trying a build before it is
//! published): its index.json, and the files the entries name, read from that folder (the feed's from its
//! `community-feed` sub-folder).

use crate::plugcatalog::{clean, plain_id, short, text};
use anyhow::{bail, Context, Result};
use serde_json::{json, Value};
use std::collections::HashSet;
use std::io::Read;
use std::path::PathBuf;

const BASE: &str = "https://trysketchcraft.com/warehouse/";
/// The community feed (#298): raw files of a branch, served with CORS, so the website reads it too.
const COMMUNITY_BASE: &str = "https://raw.githubusercontent.com/jasonsutter87/sketchcraft/community-feed/";
const INDEX: &str = "index.json";
/// The feed's index as it is kept beside the site's.
const COMMUNITY_KEPT: &str = "community.json";
/// The category of shared models.
const COMMUNITY_ID: &str = "community";

/// Which index an entry came from (its files are fetched from the same place).
#[derive(Clone, Copy, PartialEq, Debug)]
enum Source {
    Site,
    Community,
}
/// The index version this app reads.
const VERSION: u64 = 1;
/// A bigger index than this isn't one.
const MAX_INDEX_BYTES: usize = 8 << 20;
const MAX_CATEGORIES: usize = 40;
const MAX_PACKS: usize = 80;
const MAX_MODELS: usize = 2000;
const MAX_VARIANTS: usize = 12;
const MAX_TAGS: usize = 12;
/// The largest model and picture the app takes.
const MAX_MODEL_BYTES: usize = 16 << 20;
const MAX_PICTURE_BYTES: usize = 3 << 20;
/// Folders deep a file's address may go (category/pack/file).
const MAX_DEPTH: usize = 4;
/// The most a model may measure on a side, in metres.
const MAX_SIDE_M: f64 = 1000.0;
const MODEL_EXT: &[&str] = &[".sketchcraft"];
const PICTURE_EXT: &[&str] = &[".png", ".jpg", ".jpeg", ".webp"];

/// Where the last index, the pictures and the models are kept: beside the live document (and the Library, not in it).
fn cache_dir() -> PathBuf {
    crate::live::default_doc().parent().map(|p| p.join("Warehouse")).unwrap_or_else(|| PathBuf::from("Warehouse"))
}

/// A local folder standing in for the site, when SKETCHCRAFT_WAREHOUSE names one.
fn local_site() -> Option<PathBuf> {
    std::env::var_os("SKETCHCRAFT_WAREHOUSE").map(PathBuf::from).filter(|p| p.is_dir())
}

/// A relative address under the warehouse: plain folder and file names (letters, digits, dot, dash, underscore), at most
/// `MAX_DEPTH` of them, ending in one of `exts`. None for anything else (`..`, an absolute path, a scheme, a hidden name).
fn site_path<'a>(path: &'a str, exts: &[&str]) -> Option<&'a str> {
    let parts: Vec<&str> = path.split('/').collect();
    let plain = |s: &&str| !s.is_empty() && s.len() <= 100 && !s.starts_with('.') && s.bytes().all(|b| b.is_ascii_alphanumeric() || b"._-".contains(&b));
    let ok = parts.len() <= MAX_DEPTH && parts.iter().all(plain) && exts.iter().any(|e| path.to_ascii_lowercase().ends_with(e));
    ok.then_some(path)
}

/// Read a file of at most `max` bytes: a bigger one is refused after `max + 1` bytes, never read whole.
fn read_capped(file: &std::path::Path, max: usize) -> Result<Vec<u8>> {
    let mut bytes = Vec::new();
    crate::safety::open_regular(file)?.take(max as u64 + 1).read_to_end(&mut bytes)?;
    if bytes.len() > max {
        bail!("{} is bigger than the warehouse allows", short(&file.to_string_lossy()));
    }
    Ok(bytes)
}

/// Download `path` from the site or the feed (or read it from the local stand-in).
fn get(source: Source, path: &str, max: usize) -> Result<Vec<u8>> {
    let bytes = match (local_site(), source) {
        (Some(dir), Source::Site) => read_capped(&dir.join(path), max).with_context(|| format!("the warehouse has no {}", short(path)))?,
        (Some(dir), Source::Community) => read_capped(&dir.join("community-feed").join(path), max).with_context(|| format!("the community feed has no {}", short(path)))?,
        (None, Source::Site) => crate::plugnet::download_official("warehouse", &format!("{BASE}{path}"))?,
        (None, Source::Community) => crate::plugnet::download_official("warehouse", &format!("{COMMUNITY_BASE}{path}"))?,
    };
    if bytes.len() > max {
        bail!("{} is bigger than the warehouse allows", short(path));
    }
    Ok(bytes)
}

/// A file the index lists: where it is, how big and its SHA-256.
struct Listed {
    path: String,
    bytes: usize,
    sha256: String,
}

fn listed(v: &Value, exts: &[&str], max: usize) -> Option<Listed> {
    let path = site_path(v["path"].as_str()?, exts)?.to_string();
    let sha256 = v["sha256"].as_str().filter(|s| s.len() == 64 && s.bytes().all(|b| b.is_ascii_hexdigit() && !b.is_ascii_uppercase()))?.to_string();
    let bytes = v["bytes"].as_u64().filter(|&n| n > 0 && n as usize <= max)? as usize;
    Some(Listed { path, bytes, sha256 })
}

fn file_json(f: &Listed) -> Value {
    json!({"path": f.path, "bytes": f.bytes, "sha256": f.sha256})
}

/// The size in metres, three positive finite numbers.
fn size_of(v: &Value) -> Option<[f64; 3]> {
    let a = v.as_array().filter(|a| a.len() == 3)?;
    let mut out = [0.0; 3];
    for (o, x) in out.iter_mut().zip(a) {
        *o = x.as_f64().filter(|n| n.is_finite() && *n > 0.0 && *n <= MAX_SIDE_M)?;
    }
    Some(out)
}

fn variant(v: &Value) -> Option<Value> {
    let name = v["variant"].as_str().filter(|n| plain_id(n))?;
    let model = listed(&v["model"], MODEL_EXT, MAX_MODEL_BYTES)?;
    // a model with no picture is still insertable (the window shows a plain tile)
    let picture = listed(&v["thumbnail"], PICTURE_EXT, MAX_PICTURE_BYTES);
    Some(json!({
        "variant": name,
        "size": size_of(&v["size"])?,
        "faces": v["faces"].as_u64().unwrap_or(0),
        "model": file_json(&model),
        "thumbnail": picture.as_ref().map(file_json),
    }))
}

fn model(v: &Value) -> Option<Value> {
    let id = v["id"].as_str().filter(|id| plain_id(id))?;
    let variants: Vec<Value> = v["variants"].as_array()?.iter().filter_map(variant).take(MAX_VARIANTS).collect();
    if variants.is_empty() {
        return None;
    }
    let tags: Vec<String> = v["tags"].as_array().map(|a| a.iter().filter_map(|x| text(x, 30)).take(MAX_TAGS).collect()).unwrap_or_default();
    let mut m = json!({"id": id, "name": text(&v["name"], 80)?, "description": text(&v["description"], 400).unwrap_or_default(), "tags": tags, "variants": variants});
    // who made it, for a model someone shared (#298)
    if let Some(by) = text(&v["by"], 80) {
        m["by"] = json!(by);
    }
    Some(m)
}

/// The `name`d, `id`ed entry of a category or pack, if whole (a plain id, not seen before in `seen`).
fn named(v: &Value, seen: &mut HashSet<String>) -> Option<(String, String)> {
    let id = v["id"].as_str().filter(|id| plain_id(id))?;
    let name = text(&v["name"], 60)?;
    seen.insert(id.to_string()).then(|| (id.to_string(), name))
}

/// The index, checked: only categories, packs, models and variants that are whole are kept (a pack or category left
/// with nothing is dropped, ids after the first of a kind are dropped), at most `MAX_MODELS` models.
pub fn parse(bytes: &[u8]) -> Result<Vec<Value>> {
    let v: Value = serde_json::from_slice(bytes).context("the warehouse's index isn't valid JSON")?;
    if v["version"].as_u64() != Some(VERSION) {
        bail!("the warehouse's index is a version this SketchCraft doesn't read");
    }
    let (mut categories, mut packs, mut models) = (HashSet::new(), HashSet::new(), HashSet::new());
    let mut out = Vec::new();
    for cat in v["categories"].as_array().into_iter().flatten().take(MAX_CATEGORIES) {
        let Some((cat_id, cat_name)) = named(cat, &mut categories) else { continue };
        let mut kept_packs = Vec::new();
        for pack in cat["packs"].as_array().into_iter().flatten().take(MAX_PACKS) {
            let Some((pack_id, pack_name)) = named(pack, &mut packs) else { continue };
            let mut kept = Vec::new();
            for m in pack["models"].as_array().into_iter().flatten() {
                let Some(m) = model(m) else { continue };
                if models.len() >= MAX_MODELS || !models.insert(m["id"].as_str().unwrap_or_default().to_string()) {
                    continue;
                }
                kept.push(m);
            }
            if !kept.is_empty() {
                kept_packs.push(json!({"id": pack_id, "name": pack_name, "models": kept}));
            }
        }
        if !kept_packs.is_empty() {
            out.push(json!({"id": cat_id, "name": cat_name, "packs": kept_packs}));
        }
    }
    Ok(out)
}

/// The variant `variant` of the model `model` in a parsed index.
fn find<'a>(categories: &'a [Value], model: &str, variant: &str) -> Option<&'a Value> {
    categories
        .iter()
        .flat_map(|c| c["packs"].as_array().into_iter().flatten())
        .flat_map(|p| p["models"].as_array().into_iter().flatten())
        .find(|m| m["id"] == model)?["variants"]
        .as_array()?
        .iter()
        .find(|v| v["variant"] == variant)
}

/// The index kept from the last look.
fn kept_index() -> Result<Vec<u8>> {
    read_capped(&cache_dir().join(INDEX), MAX_INDEX_BYTES).context("the warehouse hasn't been looked at yet")
}

/// The site's categories and the feed's, as one list: the site's own "community" category gives way to the feed's, and
/// a shared model whose id the site already uses is left out.
fn merged(site: Vec<Value>, feed: Vec<Value>) -> Vec<Value> {
    let mut out: Vec<Value> = site.into_iter().filter(|c| c["id"] != COMMUNITY_ID).collect();
    let taken: HashSet<String> = ids(&out).collect();
    for mut c in feed.into_iter().filter(|c| c["id"] == COMMUNITY_ID) {
        for p in c["packs"].as_array_mut().into_iter().flatten() {
            if let Some(models) = p["models"].as_array_mut() {
                models.retain(|m| !taken.contains(m["id"].as_str().unwrap_or_default()));
            }
        }
        if let Some(packs) = c["packs"].as_array_mut() {
            packs.retain(|p| p["models"].as_array().is_some_and(|m| !m.is_empty()));
        }
        if c["packs"].as_array().is_some_and(|p| !p.is_empty()) {
            out.push(c);
        }
    }
    out
}

fn ids(categories: &[Value]) -> impl Iterator<Item = String> + '_ {
    categories.iter().flat_map(|c| c["packs"].as_array().into_iter().flatten()).flat_map(|p| p["models"].as_array().into_iter().flatten()).filter_map(|m| m["id"].as_str().map(String::from))
}

/// The community feed, fresh or the copy kept from last time: nothing when neither is there (it only adds to the site's).
fn community() -> Vec<Value> {
    let cache = cache_dir().join(COMMUNITY_KEPT);
    match get(Source::Community, INDEX, MAX_INDEX_BYTES).and_then(|b| parse(&b).map(|c| (b, c))) {
        Ok((b, cats)) => {
            std::fs::create_dir_all(cache_dir()).ok();
            crate::safety::write_atomic(&cache, &b).ok();
            cats
        }
        Err(_) => read_capped(&cache, MAX_INDEX_BYTES).ok().and_then(|b| parse(&b).ok()).unwrap_or_default(),
    }
}

/// The warehouse, fresh from the site when it can be reached and otherwise the copy kept from last time (`offline`: true,
/// with `error` saying why). An error only when neither is there.
pub fn browse() -> Result<Value> {
    let cache = cache_dir().join(INDEX);
    let (bytes, offline, error) = match get(Source::Site, INDEX, MAX_INDEX_BYTES).and_then(|b| parse(&b).map(|_| b)) {
        Ok(b) => {
            std::fs::create_dir_all(cache_dir()).ok();
            crate::safety::write_atomic(&cache, &b).ok();
            (b, false, None)
        }
        Err(e) => match read_capped(&cache, MAX_INDEX_BYTES) {
            Ok(b) => (b, true, Some(e.to_string())),
            Err(_) => bail!("couldn't reach the warehouse ({e})"),
        },
    };
    let license = serde_json::from_slice::<Value>(&bytes).ok().and_then(|v| text(&v["license"], 40));
    Ok(json!({"categories": merged(parse(&bytes)?, community()), "license": license, "offline": offline, "error": error.map(|e| clean(&e, 300))}))
}

/// `file` of a variant, checked against what the index lists: kept on disk by its SHA-256 (a kept copy is checked again
/// before every use, so a changed file is fetched afresh), refused unless its size and SHA-256 are the index's.
fn verified(source: Source, file: &Value, exts: &[&str], max: usize, folder: &str) -> Result<(Vec<u8>, PathBuf)> {
    let f = listed(file, exts, max).context("the warehouse's entry is damaged")?;
    let name = f.path.rsplit('/').next().unwrap_or_default();
    let kept = cache_dir().join(folder).join(&f.sha256).join(name);
    let good = |b: &[u8]| b.len() == f.bytes && crate::safety::sha256_hex(b) == f.sha256;
    if let Ok(b) = read_capped(&kept, max) {
        if good(&b) {
            return Ok((b, kept));
        }
    }
    let bytes = get(source, &f.path, max)?;
    if !good(&bytes) {
        bail!("the download of {} doesn't match the warehouse's fingerprint, so it wasn't used", short(name));
    }
    std::fs::create_dir_all(kept.parent().unwrap_or(&cache_dir())).ok();
    crate::safety::write_atomic(&kept, &bytes).ok();
    Ok((bytes, kept))
}

/// The variant's entry in the kept indexes (a fresh look when there is none), and where its files come from: the site's
/// first, then the feed's (as `merged` shows them).
fn variant_for(model: &str, variant: &str) -> Result<(Value, Source)> {
    let bytes = match kept_index() {
        Ok(b) => b,
        Err(_) => {
            browse()?;
            kept_index()?
        }
    };
    let site: Vec<Value> = parse(&bytes)?.into_iter().filter(|c| c["id"] != COMMUNITY_ID).collect();
    if let Some(v) = find(&site, model, variant) {
        return Ok((v.clone(), Source::Site));
    }
    let feed = read_capped(&cache_dir().join(COMMUNITY_KEPT), MAX_INDEX_BYTES).ok().and_then(|b| parse(&b).ok()).unwrap_or_default();
    let feed = merged(site, feed).into_iter().filter(|c| c["id"] == COMMUNITY_ID).collect::<Vec<_>>();
    find(&feed, model, variant).cloned().map(|v| (v, Source::Community)).with_context(|| format!("{} ({}) isn't in the warehouse", short(model), short(variant)))
}

/// The model's file, downloaded (once), checked and kept: its path on this machine, for `insert_file`.
pub fn fetch(model: &str, variant: &str) -> Result<Value> {
    let (v, source) = variant_for(model, variant)?;
    let (_, path) = verified(source, &v["model"], MODEL_EXT, MAX_MODEL_BYTES, "models")?;
    Ok(json!({"path": path.to_string_lossy()}))
}

/// The variant's picture as a data: URL the page can show.
pub fn picture(model: &str, variant: &str) -> Result<Value> {
    use base64::Engine as _;
    let (v, source) = variant_for(model, variant)?;
    if v["thumbnail"].is_null() {
        bail!("{} has no picture", short(model));
    }
    let (bytes, _) = verified(source, &v["thumbnail"], PICTURE_EXT, MAX_PICTURE_BYTES, "pictures")?;
    let kind = match bytes.as_slice() {
        [0xff, 0xd8, 0xff, ..] => "image/jpeg",
        [0x89, b'P', b'N', b'G', ..] => "image/png",
        [b'R', b'I', b'F', b'F', _, _, _, _, b'W', b'E', b'B', b'P', ..] => "image/webp",
        _ => bail!("that picture isn't a JPEG, PNG or WebP"),
    };
    Ok(json!({"data": format!("data:{kind};base64,{}", base64::engine::general_purpose::STANDARD.encode(&bytes))}))
}

#[cfg(test)]
mod tests {
    use super::*;

    const SHA: &str = "9ec2d05e149f7045a8907e3fe77e396a3f721375771b34a59e494f04cb3ee60d";

    fn variant_json(name: &str) -> Value {
        json!({"variant": name, "size": [0.3, 0.3, 0.7], "faces": 40,
               "model": {"path": format!("urban/street/{name}.sketchcraft"), "bytes": 100, "sha256": SHA},
               "thumbnail": {"path": format!("urban/street/{name}.png"), "bytes": 50, "sha256": SHA}})
    }

    fn index(models: Vec<Value>) -> Vec<u8> {
        json!({"version": 1, "license": "CC0-1.0", "categories": [{"id": "urban", "name": "Urban", "packs": [{"id": "street", "name": "Street", "models": models}]}]}).to_string().into_bytes()
    }

    fn cone() -> Value {
        json!({"id": "traffic-cone", "name": "Traffic cone", "description": "A cone.", "tags": ["street"], "variants": [variant_json("default"), variant_json("small")]})
    }

    #[test]
    fn a_file_over_the_cap_is_refused_after_the_cap_not_read_whole() {
        let dir = std::env::temp_dir().join(format!("sc-warehouse-cap-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let (small, big) = (dir.join("small.json"), dir.join("big.json"));
        std::fs::write(&small, vec![b'x'; 100]).unwrap();
        // sparse: no disk is used for the 256 MB a read-whole would have to build in memory
        std::fs::File::create(&big).unwrap().set_len(256 << 20).unwrap();
        assert_eq!(read_capped(&small, 100).unwrap().len(), 100);
        assert!(read_capped(&small, 99).is_err());
        let err = read_capped(&big, MAX_INDEX_BYTES).unwrap_err().to_string();
        assert!(err.contains("bigger than the warehouse allows"), "{err}");
        assert!(read_capped(&dir.join("none.json"), 10).is_err());
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn a_whole_index_is_read_as_category_pack_model_variant() {
        let cats = parse(&index(vec![cone()])).unwrap();
        let v = find(&cats, "traffic-cone", "small").unwrap();
        assert_eq!(v["size"], json!([0.3, 0.3, 0.7]));
        assert_eq!(cats[0]["packs"][0]["models"][0]["name"], "Traffic cone");
        assert!(find(&cats, "traffic-cone", "huge").is_none() && find(&cats, "nope", "default").is_none());
    }

    #[test]
    fn an_index_of_another_version_or_not_json_is_refused() {
        assert!(parse(b"nope").is_err());
        assert!(parse(br#"{"version": 2, "categories": []}"#).is_err());
        assert!(parse(br#"{"categories": []}"#).is_err());
    }

    #[test]
    fn addresses_are_plain_relative_names() {
        for ok in ["urban/street/cone.sketchcraft", "a.sketchcraft", "a/b/c--small.png"] {
            assert!(site_path(ok, &[".sketchcraft", ".png"]).is_some(), "{ok}");
        }
        for bad in ["../x.sketchcraft", "/etc/x.sketchcraft", "a/../b.sketchcraft", "a//b.sketchcraft", ".hidden.sketchcraft", "a/b/c/d/e.sketchcraft", "https://evil.example/x.sketchcraft", "a\\b.sketchcraft", "a b.sketchcraft", "x.exe", "x.sketchcraft.exe", "a%2e%2e/b.sketchcraft", ""] {
            assert!(site_path(bad, &[".sketchcraft", ".png"]).is_none(), "{bad}");
        }
    }

    #[test]
    fn an_entry_that_is_not_whole_is_left_out() {
        let mut off_host = cone();
        off_host["id"] = json!("far-cone");
        off_host["variants"][0]["model"]["path"] = json!("https://evil.example/x.sketchcraft");
        off_host["variants"][1]["model"]["path"] = json!("../x.sketchcraft");
        let mut bad_sha = cone();
        bad_sha["id"] = json!("bad-sha");
        bad_sha["variants"] = json!([{"variant": "default", "size": [1, 1, 1], "model": {"path": "a.sketchcraft", "bytes": 10, "sha256": "ABC"}}]);
        let mut huge = cone();
        huge["id"] = json!("huge");
        huge["variants"][0]["model"]["bytes"] = json!(MAX_MODEL_BYTES + 1);
        huge["variants"][1]["size"] = json!([0, 1, 1]);
        let mut upper = cone();
        upper["id"] = json!("Has Space");
        let cats = parse(&index(vec![cone(), off_host, bad_sha, huge, upper, cone()])).unwrap();
        let models = cats[0]["packs"][0]["models"].as_array().unwrap();
        assert_eq!(models.len(), 1, "{models:?}");
        assert_eq!(models[0]["id"], "traffic-cone");
    }

    #[test]
    fn one_bad_variant_leaves_the_rest_and_a_missing_picture_is_allowed() {
        let mut m = cone();
        m["variants"][0]["size"] = json!([1, 2]);
        m["variants"][1]["thumbnail"] = json!(null);
        let cats = parse(&index(vec![m])).unwrap();
        let vs = cats[0]["packs"][0]["models"][0]["variants"].as_array().unwrap();
        assert_eq!(vs.len(), 1);
        assert!(vs[0]["thumbnail"].is_null());
    }

    #[test]
    fn text_loses_hidden_characters_and_stays_short() {
        let mut m = cone();
        m["name"] = json!("Cone\u{202e}\u{200b}!");
        m["description"] = json!("d".repeat(900));
        let cats = parse(&index(vec![m])).unwrap();
        assert_eq!(cats[0]["packs"][0]["models"][0]["name"], "Cone!");
        assert_eq!(cats[0]["packs"][0]["models"][0]["description"].as_str().unwrap().len(), 400);
    }

    #[test]
    fn a_shared_model_keeps_its_builders_name_cleaned() {
        let mut m = cone();
        m["by"] = json!("Jason\u{202e} Sutter");
        let cats = parse(&index(vec![m, cone()])).unwrap();
        let models = &cats[0]["packs"][0]["models"];
        assert_eq!(models[0]["by"], "Jason Sutter");
        assert!(models[1].get("by").is_none(), "a recipe's model has no builder's name");
    }

    #[test]
    fn the_feed_adds_its_community_category_after_the_sites_own() {
        let site = parse(&index(vec![cone()])).unwrap();
        let mut die = cone();
        die["id"] = json!("table-die-7dd14a55");
        die["by"] = json!("Jason Sutter");
        let feed = |models: Vec<Value>| parse(json!({"version": 1, "categories": [{"id": "community", "name": "Community", "packs": [{"id": "shared-by-builders", "name": "Shared by builders", "models": models}]}, {"id": "urban", "name": "Urban", "packs": [{"id": "x", "name": "X", "models": [cone()]}]}]}).to_string().as_bytes()).unwrap();
        let all = merged(site.clone(), feed(vec![die.clone(), cone()]));
        assert_eq!(all.iter().map(|c| c["id"].as_str().unwrap()).collect::<Vec<_>>(), ["urban", "community"], "only the feed's community category");
        let shared = &all[1]["packs"][0]["models"];
        assert_eq!(shared.as_array().unwrap().len(), 1, "an id the site has is left out");
        assert_eq!(shared[0]["by"], "Jason Sutter");
        // nothing shared yet, or only ids the site has: no empty category
        assert_eq!(merged(site.clone(), feed(vec![cone()])).len(), 1);
        assert_eq!(merged(site, vec![]).len(), 1);
    }

    #[test]
    fn a_pack_or_category_with_nothing_left_is_dropped() {
        let empty = json!({"version": 1, "categories": [{"id": "urban", "name": "Urban", "packs": [{"id": "street", "name": "Street", "models": [{"id": "x"}]}]}]});
        assert!(parse(empty.to_string().as_bytes()).unwrap().is_empty());
    }
}
