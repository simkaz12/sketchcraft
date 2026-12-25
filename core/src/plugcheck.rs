//! Checks a plugin somebody wants in the community library (#594): its zip, as the app would install it, and the entry
//! that describes it in the registry. `sketchcraft check-plugin` prints the report; the registry's bot reads it
//! (tools/plugins/check-community.mjs). The zip goes through the same code as Install from file, so what passes here installs.
//!
//! An entry says who made the plugin and where this exact version is. What the plugin *is* (name, hosts, commands,
//! what it needs) is read from the zip, never from the entry, and an entry can't give itself a tier.

use crate::plugins::{parse_version, slug, InstallOpts};
use serde_json::{json, Value};
use std::io::Read;

/// What an entry may say, and the longest each may be. A picture is a file beside the entry, not a field.
const FIELDS: [(&str, usize, bool); 10] = [
    ("id", 40, true),
    ("author", 60, true),
    ("summary", 160, true),
    ("repo", 200, true),
    ("license", 40, true),
    ("version", 20, true),
    ("url", 400, true),
    ("sha256", 64, true),
    ("tags", 0, false),
    ("changes", 300, false),
];
/// The topics Browse filters by (the same as "tags" in tools/plugins/library.json).
pub const TAGS: [&str; 8] = ["Architecture", "Woodworking", "Game dev", "Concept art", "Terrain", "Drawings", "Utilities", "Mechanical"];

/// The result: `problems` stop a plugin being listed; `notes` are for the person who reads the pull request.
pub struct Report {
    pub problems: Vec<String>,
    pub notes: Vec<String>,
    /// the entry as the library lists it (build-library.mjs adds its address, size and tier); null with problems
    pub listing: Value,
    pub about: Value,
    /// the commands plugin.json names: `{id, tool}`
    pub commands: Vec<Value>,
    /// main.js, to try loading it
    pub main: Option<String>,
}

impl Report {
    pub fn json(&self) -> Value {
        json!({"ok": self.problems.is_empty(), "problems": self.problems, "notes": self.notes, "listing": self.listing, "plugin": self.about, "commands": self.commands})
    }
}

/// `https://github.com/<owner>/<repo>`: the two names, when that is all it is.
fn github_repo(url: &str) -> Option<(&str, &str)> {
    let (owner, repo) = url.strip_prefix("https://github.com/")?.split_once('/')?;
    let plain = |s: &str| !s.is_empty() && s.len() <= 100 && !s.starts_with('.') && s.bytes().all(|b| b.is_ascii_alphanumeric() || b"._-".contains(&b));
    (plain(owner) && plain(repo) && !repo.ends_with(".git")).then_some((owner, repo))
}

/// Is `url` a zip attached to a release of `repo`? The whole address is plain characters, with no `..` in it.
fn release_zip(url: &str, repo: &str) -> bool {
    let Some(rest) = url.strip_prefix(repo).and_then(|r| r.strip_prefix("/releases/download/")) else { return false };
    let parts: Vec<&str> = rest.split('/').collect();
    parts.len() == 2 && parts[1].ends_with(".zip") && parts.iter().all(|p| !p.is_empty() && !p.starts_with('.') && p.bytes().all(|b| b.is_ascii_alphanumeric() || b"._-+".contains(&b)))
}

/// plugin.json and main.js out of a zip that `plugins::install` has already accepted.
fn files(zip: &[u8]) -> Option<(Value, String)> {
    let mut z = zip::ZipArchive::new(std::io::Cursor::new(zip)).ok()?;
    let names: Vec<String> = (0..z.len()).filter_map(|i| z.by_index(i).ok().and_then(|f| f.name().ok().map(|n| n.to_string()))).collect();
    let at = names.iter().find(|n| n.trim_start_matches("./") == "plugin.json" || (n.ends_with("/plugin.json") && n.matches('/').count() == 1))?;
    let prefix = at.trim_end_matches("plugin.json").to_string();
    let mut read = |name: String| -> Option<Vec<u8>> {
        let mut b = Vec::new();
        z.by_name(&name).ok()?.take(16 << 20).read_to_end(&mut b).ok()?;
        Some(b)
    };
    let manifest = serde_json::from_slice(&read(format!("{prefix}plugin.json"))?).ok()?;
    Some((manifest, String::from_utf8(read(format!("{prefix}main.js"))?).ok()?))
}

/// Check a plugin's zip, and its registry entry when there is one. `taken`: the ids our own plugins have.
pub fn check(zip: &[u8], entry: Option<&Value>, taken: &[String]) -> Report {
    let mut r = Report { problems: vec![], notes: vec![], listing: Value::Null, about: Value::Null, commands: vec![], main: None };
    let mut bad = |s: String| r.problems.push(s);
    match crate::plugins::install(zip, Some("plugin.zip"), &InstallOpts { preview: true, replace: true }) {
        Ok(about) => r.about = about,
        Err(e) => {
            bad(format!("the app won't install this zip: {e:#}"));
            return r;
        }
    }
    if r.about["ruby"] == true {
        bad("SketchUp Ruby extensions aren't listed in the library: people install those from a file".into());
        return r;
    }
    let Some((manifest, main)) = files(zip) else {
        bad("plugin.json and main.js have to be readable text".into());
        return r;
    };
    let id = r.about["id"].as_str().unwrap_or_default().to_string();
    let version = manifest["version"].as_str().unwrap_or_default().to_string();
    // "Cut list" and "cutlist" are one name to a person
    let same = |x: &str| x.replace('-', "") == id.replace('-', "");
    if taken.iter().any(|t| same(t)) || crate::plugins::builtin_ids().any(same) {
        bad(format!("the name is taken: SketchCraft's own plugin \"{id}\" has it"));
    }
    if parse_version(&version).is_none() {
        bad("plugin.json needs a \"version\" like \"1.0.0\"".into());
    }
    if manifest.get("requires").is_none() {
        bad("plugin.json needs \"requires\": the oldest SketchCraft you tried it with, like \"0.3.19\"".into());
    }
    if manifest["description"].as_str().is_none_or(|d| d.trim().is_empty()) {
        bad("plugin.json needs a \"description\"".into());
    }
    let commands = manifest["commands"].as_array().cloned().unwrap_or_default();
    if commands.is_empty() || commands.len() > crate::plugins::MAX_PLUGIN_COMMANDS {
        bad(format!("plugin.json needs 1 to {} commands", crate::plugins::MAX_PLUGIN_COMMANDS));
    }
    let mut ids = std::collections::HashSet::new();
    for c in &commands {
        match (c["id"].as_str(), c["label"].as_str()) {
            (Some(i), Some(l)) if !i.trim().is_empty() && !l.trim().is_empty() => {
                if !ids.insert(i.to_string()) {
                    bad(format!("two commands have the id \"{}\"", crate::plugcatalog::short(i)));
                }
            }
            _ => bad("every command in plugin.json needs an \"id\" and a \"label\"".into()),
        }
    }
    // the app drops hosts it can't read: here they are a mistake to fix
    let hosts = crate::plugnet::hosts_of(&manifest);
    if let Some(n) = manifest.get("network") {
        let mut named: Vec<&str> = n.as_array().map(|a| a.iter().filter_map(Value::as_str).collect()).unwrap_or_default();
        let all = n.as_array().is_some_and(|a| a.len() == named.len());
        named.sort();
        named.dedup();
        if !all || named.len() != hosts.len() {
            bad("\"network\" in plugin.json has to be a short list of host names, like [\"tile.openstreetmap.org\"]".into());
        }
    }
    for h in &hosts {
        r.notes.push(if h.starts_with("*.") { format!("downloads from any host under {}", &h[2..]) } else { format!("downloads from {h}") });
    }
    // the sandbox takes these away or the window's policy refuses them; a reader should still know they are there
    for word in ["eval(", "new Function", "WebAssembly", "importScripts", "atob("] {
        if main.contains(word) {
            r.notes.push(format!("main.js uses {}", word.trim_end_matches('(')));
        }
    }
    if main.lines().any(|l| l.len() > 2000) {
        r.notes.push("main.js has very long lines: it may be minified, which is hard to review".into());
    }
    if let Some(e) = entry {
        check_entry(e, &id, &version, zip, &mut r.problems);
        if r.problems.is_empty() {
            let text = |k: &str, max| crate::plugcatalog::text(&e[k], max);
            r.listing = json!({
                "id": id, "name": crate::plugcatalog::text(&manifest["name"], 80), "version": version, "requires": manifest["requires"],
                "author": text("author", 60), "summary": text("summary", 160), "description": crate::plugcatalog::text(&manifest["description"], 600),
                "tags": e.get("tags").cloned().unwrap_or_else(|| json!([])), "changes": text("changes", 300), "license": text("license", 40), "repo": e["repo"],
                "commands": r.about["commands"], "hosts": hosts,
            });
        }
    }
    r.commands = commands.iter().map(|c| json!({"id": c["id"], "tool": c["tool"] == true})).collect();
    r.main = Some(main);
    r
}

fn check_entry(e: &Value, id: &str, version: &str, zip: &[u8], problems: &mut Vec<String>) {
    let Some(o) = e.as_object() else { return problems.push("the entry has to be a JSON object".into()) };
    for k in o.keys() {
        if k == "tier" {
            problems.push("leave \"tier\" out: a maintainer marks a version as reviewed".into());
        } else if !FIELDS.iter().any(|f| f.0 == k) {
            problems.push(format!("the entry has a field the library doesn't know: \"{}\"", crate::plugcatalog::short(k)));
        }
    }
    for (k, max, needed) in FIELDS {
        if k == "tags" {
            continue;
        }
        match o.get(k) {
            None if needed => problems.push(format!("the entry needs \"{k}\"")),
            None => {}
            Some(v) => match v.as_str() {
                Some(s) if !s.trim().is_empty() && s.chars().count() <= max && crate::plugcatalog::clean(s, max) == s => {}
                _ => problems.push(format!("\"{k}\" has to be plain text of at most {max} characters")),
            },
        }
    }
    if let Some(t) = o.get("tags") {
        let known = |v: &Value| v.as_str().is_some_and(|s| TAGS.contains(&s));
        if !t.as_array().is_some_and(|a| a.len() <= 4 && a.iter().all(known)) {
            problems.push(format!("\"tags\" has to be at most 4 of: {}", TAGS.join(", ")));
        }
    }
    let s = |k: &str| o.get(k).and_then(Value::as_str).unwrap_or_default();
    if slug(s("author")).replace('-', "").contains("sketchcraft") {
        problems.push("\"author\" is your name or your GitHub name, not SketchCraft's".into());
    }
    if !s("id").is_empty() && s("id") != id {
        problems.push(format!("the entry's id is \"{}\" but the app calls this plugin \"{id}\" (from the name in plugin.json)", crate::plugcatalog::short(s("id"))));
    }
    if !s("version").is_empty() && s("version") != version {
        problems.push(format!("the entry says version {} but plugin.json says {}", crate::plugcatalog::short(s("version")), crate::plugcatalog::short(version)));
    }
    if !s("repo").is_empty() && github_repo(s("repo")).is_none() {
        problems.push("\"repo\" has to be a GitHub repository, like https://github.com/you/your-plugin".into());
    } else if !s("url").is_empty() && !release_zip(s("url"), s("repo")) {
        problems.push("\"url\" has to be the .zip attached to a release of that repository (…/releases/download/<tag>/<file>.zip)".into());
    }
    let sha = crate::safety::sha256_hex(zip);
    if !s("sha256").is_empty() && s("sha256") != sha {
        problems.push(format!("the zip's SHA-256 is {sha}, not the one in the entry"));
    }
}
