//! sketchcraft CLI
//!
//!   sketchcraft run <script.jsonl> [--open model.sketchcraft] [--save model.sketchcraft]
//!       Run one JSON command per line (blank lines and # comments skipped),
//!       print each reply. Stops at the first error unless --keep-going.
//!
//!   sketchcraft serve [--open model.sketchcraft]
//!       Read commands from stdin, write one JSON reply per line to stdout.
//!       This is the headless protocol the app speaks.
//!
//!   sketchcraft bridge [--port 5175]
//!       Browser bridge for the UI on 127.0.0.1 (shares the live model file).
//!
//!   sketchcraft fixture NAME [--seed N] --out model.sketchcraft
//!       Write one of the generated big test models (see `bigfix::NAMES`: nested-8m is #296's size) for the
//!       benchmark (tools/bench/big-models.mjs) and the big-model UI test. Same name and seed, same file.
//!
//!   sketchcraft check-plugin PLUGIN.zip [--entry ENTRY.json] [--taken id,id] [--main OUT.js]
//!       Check a plugin for the community library, as the app would install it (nothing is installed). Prints a
//!       JSON report and exits with 1 when something has to be fixed.
//!
//!   sketchcraft mcp [--doc model.sketchcraft] [--workspace DIR | --any-path]
//!       MCP server on stdio for AI agents. With --doc, the model is loaded
//!       from FILE (if it exists) and saved back after every change. The
//!       agent's files stay in the workspace: --workspace DIR, else the model's
//!       own folder; without --doc or --workspace it won't start (--any-path
//!       lifts the limit). A home folder or drive root is refused.
//!       --only ID,ID: it may change those groups and components and nothing else.
//!       --ask-deletes: it may not delete what was there when it started.

use sketchcraft::Engine;
use serde_json::json;
use std::io::{BufRead, Write};

fn usage() -> ! {
    eprintln!("usage:\n  sketchcraft run <script.jsonl> [--open FILE] [--save FILE] [--keep-going]\n  sketchcraft serve [--open FILE]\n  sketchcraft bridge [--port 5175]\n  sketchcraft fixture NAME [--seed N] --out FILE\n  sketchcraft check-plugin PLUGIN.zip [--entry ENTRY.json] [--taken id,id] [--main OUT.js]\n  sketchcraft check-model FOLDER [--picture OUT.png]\n  sketchcraft mcp [--doc FILE] [--workspace DIR | --any-path]");
    std::process::exit(2)
}

fn flag(args: &[String], name: &str) -> Option<String> {
    args.iter().position(|a| a == name).and_then(|i| args.get(i + 1).cloned())
}

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let mut engine = Engine::new();
    if let Some(path) = flag(&args, "--open") {
        let r = engine.exec_json(&json!({"cmd": "open", "path": path}).to_string());
        if r["ok"] != true {
            eprintln!("{r}");
            std::process::exit(1);
        }
    }
    match args.first().map(String::as_str) {
        Some("run") => {
            let Some(script) = args.get(1) else { usage() };
            let text = std::fs::read_to_string(script).unwrap_or_else(|e| {
                eprintln!("can't read {script}: {e}");
                std::process::exit(1)
            });
            let keep_going = args.iter().any(|a| a == "--keep-going");
            let mut failed = false;
            for (n, line) in text.lines().enumerate() {
                let line = line.trim();
                if line.is_empty() || line.starts_with('#') {
                    continue;
                }
                let r = engine.exec_json(line);
                println!("{}: {}", n + 1, r);
                if r["ok"] != true {
                    failed = true;
                    if !keep_going {
                        break;
                    }
                }
            }
            if let Some(path) = flag(&args, "--save") {
                println!("{}", engine.exec_json(&json!({"cmd": "save", "path": path}).to_string()));
            }
            std::process::exit(if failed { 1 } else { 0 });
        }
        Some("serve") => {
            let stdin = std::io::stdin();
            let mut out = std::io::stdout().lock();
            for line in stdin.lock().lines() {
                let Ok(line) = line else { break };
                let line = line.trim();
                if line.is_empty() {
                    continue;
                }
                let r = engine.exec_json(line);
                writeln!(out, "{r}").ok();
                out.flush().ok();
            }
        }
        Some("fixture") => {
            let (Some(name), Some(out)) = (args.get(1), flag(&args, "--out")) else { usage() };
            let seed = flag(&args, "--seed").and_then(|s| s.parse().ok()).unwrap_or(1);
            let Some(model) = sketchcraft::bigfix::by_name(name, seed) else {
                eprintln!("no model called {name}; the names are {}", sketchcraft::bigfix::NAMES.join(", "));
                std::process::exit(2)
            };
            engine.model = model;
            let r = engine.exec_json(&json!({"cmd": "save", "path": out}).to_string());
            println!("{r}");
            std::process::exit(if r["ok"] == true { 0 } else { 1 });
        }
        Some("check-plugin") => {
            let Some(zip) = args.get(1).filter(|a| !a.starts_with("--")) else { usage() };
            let read = |p: &str| {
                std::fs::read(p).unwrap_or_else(|e| {
                    eprintln!("can't read {p}: {e}");
                    std::process::exit(2)
                })
            };
            // an entry that isn't JSON is the author's mistake to fix, not a crash: it is checked as "not an object"
            let entry = flag(&args, "--entry").map(|p| serde_json::from_slice(&read(&p)).unwrap_or(serde_json::Value::Null));
            let taken: Vec<String> = flag(&args, "--taken").map(|t| t.split(',').map(String::from).collect()).unwrap_or_default();
            let report = sketchcraft::plugcheck::check(&read(zip), entry.as_ref(), &taken);
            if let (Some(out), Some(main)) = (flag(&args, "--main"), &report.main) {
                if let Err(e) = std::fs::write(&out, main) {
                    eprintln!("can't write {out}: {e}");
                    std::process::exit(2);
                }
            }
            println!("{}", report.json());
            std::process::exit(if report.problems.is_empty() { 0 } else { 1 });
        }
        // a community model's folder, as its pull request has it: what is wrong with it, and what a reviewer should read
        Some("check-model") => {
            let Some(dir) = args.get(1).filter(|a| !a.starts_with("--")).map(std::path::Path::new) else { usage() };
            let read = |name: &str| std::fs::read(dir.join(name)).unwrap_or_default();
            let mut r = sketchcraft::community::check(&dir.file_name().unwrap_or_default().to_string_lossy(), &read("submission.json"), &read("model.sketchcraft"));
            for f in std::fs::read_dir(dir).into_iter().flatten().flatten() {
                let name = f.file_name().to_string_lossy().into_owned();
                if !f.file_type().is_ok_and(|t| t.is_file()) || !["model.sketchcraft", "submission.json"].contains(&name.as_str()) {
                    r.problems.push(format!("{name:?} doesn't belong in a submission"));
                }
            }
            if let (Some(out), Some(m)) = (flag(&args, "--picture"), &r.model) {
                if let Err(e) = sketchcraft::community::picture(m, 800).and_then(|png| Ok(std::fs::write(&out, png)?)) {
                    r.problems.push(format!("its picture couldn't be drawn: {e}"));
                }
            }
            println!("{}", json!({"ok": r.problems.is_empty(), "problems": r.problems, "names": r.names}));
            std::process::exit(if r.problems.is_empty() { 0 } else { 1 });
        }
        Some("bridge") => {
            std::thread::spawn(|| {
                sketchcraft::safety::sweep_render_leftovers();
            });
            let port = flag(&args, "--port").and_then(|p| p.parse().ok()).unwrap_or(5175);
            let mut live = sketchcraft::live::Live::open(sketchcraft::live::default_doc());
            live.as_person_view();
            let opts = sketchcraft::http::Options {
                port,
                page: flag(&args, "--origin").unwrap_or_else(|| sketchcraft::http::DEFAULT_PAGE.into()),
                token_file: flag(&args, "--token-file").map(Into::into),
                token: std::env::var("SKETCHCRAFT_BRIDGE_TOKEN").ok().filter(|t| !t.is_empty()),
            };
            if let Err(e) = sketchcraft::http::serve_with(live, opts) {
                eprintln!("{e}");
                std::process::exit(1);
            }
        }
        Some("mcp") => {
            if let Err(why) = sketchcraft::mcp::run_args(&args[1..]) {
                eprintln!("sketchcraft mcp: {why}");
                std::process::exit(2);
            }
        }
        _ => usage(),
    }
}
