//! Single-instance hand-off (#377), std only. The first SketchCraft listens on a loopback port; a second launch
//! (double-clicking another .sketchcraft or .layout while the app is open) sends it the file and exits, instead of
//! starting a second engine on the same live file.
//!
//! The listener is a local endpoint that any program on the machine can reach, so its input is untrusted:
//!   * loopback only; a connection must open with the protocol magic within a short budget or it is dropped, and
//!     connections are served on a small, capped set of short-lived threads, so idle sockets can't block a real hand-off;
//!   * the token (in a file only this user can read) never crosses the wire: the client sends a nonce, the server
//!     answers with an HMAC of it that only a token holder can make, the client checks that, and only then does it send
//!     its own HMAC proof and the file;
//!   * messages are capped at 8 KiB and must arrive within a second or so;
//!   * the only thing a message can do is name an existing .sketchcraft or .layout file for the page to open with File > Open's
//!     own path (or ask for the window to come forward). Nothing is run, and nothing is read here;
//!   * when the connection cap is reached the oldest connection that has not yet proved the token is evicted to make
//!     room, so a flood of stalled sockets can't keep a real hand-off out;
//!   * the endpoint file is per document (see `endpoint_file`), and a listener that is closing answers BUSY.
//! A second launch that finds no file, a dead port, an unverified server, a refusal or no answer just starts normally.

use std::io::{Read, Write};
use std::net::{Ipv4Addr, SocketAddr, TcpListener, TcpStream};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

const MAGIC: &str = "SKETCHCRAFT-OPEN-1";
const MAX_MESSAGE: usize = 8 * 1024;
/// How long a new connection gets to show the protocol header (the magic and a nonce).
const HEADER_BUDGET: Duration = Duration::from_millis(400);
/// How long it then gets to send its proof, and its whole message.
const PROOF_BUDGET: Duration = Duration::from_millis(400);
const BODY_BUDGET: Duration = Duration::from_millis(1000);
/// How long a second launch waits to connect and to hear back before it starts normally.
const CLIENT_BUDGET: Duration = Duration::from_millis(1500);
/// At most this many connections are handled at once; more are dropped on arrival.
const MAX_CONNECTIONS: usize = 64;

#[derive(Debug, PartialEq)]
pub enum Reject {
    Oversize,
    Malformed,
    BadToken,
    NotAModel,
}

/// What a valid message asks for.
#[derive(Debug, PartialEq)]
pub enum Request {
    /// Just bring the window forward (a second launch without a file).
    Focus,
    Open(PathBuf),
}

/// A per-user folder for the endpoint file: the runtime dir where there is one (Linux, cleared at logout), else the
/// app's per-user data folder.
pub fn endpoint_dir() -> Option<PathBuf> {
    const ID: &str = "com.jasonsutter.sketchcraft";
    let env = |k: &str| std::env::var_os(k).filter(|v| !v.is_empty()).map(PathBuf::from);
    if cfg!(windows) {
        return env("LOCALAPPDATA").map(|d| d.join(ID));
    }
    if cfg!(target_os = "macos") {
        return env("HOME").map(|h| h.join("Library/Application Support").join(ID));
    }
    env("XDG_RUNTIME_DIR").map(|d| d.join(ID)).or_else(|| env("XDG_DATA_HOME").or_else(|| env("HOME").map(|h| h.join(".local/share"))).map(|d| d.join(ID)))
}

/// The path with symlinks and `..` resolved as far as it exists (the file itself may not exist yet): the nearest
/// existing ancestor is canonicalized and the rest is appended, so every spelling of one document gives one path.
fn canonical(doc: &Path) -> PathBuf {
    let mut rest = Vec::new();
    let mut cur = doc.to_path_buf();
    loop {
        if let Ok(c) = cur.canonicalize() {
            return rest.iter().rev().fold(c, |acc, part| acc.join(part));
        }
        match (cur.file_name().map(|n| n.to_os_string()), cur.parent().map(|p| p.to_path_buf())) {
            (Some(n), Some(p)) if n != ".." => {
                rest.push(n);
                cur = p;
            }
            _ => return doc.to_path_buf(),
        }
    }
}

/// The endpoint file for one document: a hash of the document's canonical path is in the name, so a launch for another
/// document never meets, or overwrites, this one's instance.
pub fn endpoint_file(dir: &Path, doc: &Path) -> PathBuf {
    use sha2::{Digest, Sha256};
    let canon = canonical(doc);
    let h = Sha256::digest(canon.to_string_lossy().as_bytes());
    let hex: String = h.iter().take(8).map(|b| format!("{b:02x}")).collect();
    dir.join(format!("instance-{hex}.endpoint"))
}

/// Where this launch hands off, if anywhere. The file is per document, so a dev, test or scratch launch (its own
/// `SKETCHCRAFT_DOC`) has its own endpoint and never meets the real app's, while a person who sets `SKETCHCRAFT_DOC`
/// for their real document still hands off to the instance that has it open.
pub fn endpoint_for(dir: Option<PathBuf>, doc: &Path) -> Option<PathBuf> {
    dir.map(|d| endpoint_file(&d, doc))
}

/// The path a launch argument names, made absolute against the launching process's own working folder.
pub fn resolve(arg: &str, cwd: &Path) -> PathBuf {
    let p = Path::new(arg);
    if p.is_absolute() { p.to_path_buf() } else { cwd.join(p) }
}

/// HMAC-SHA256 (RFC 2104) over the sha2 crate the app already depends on. Hex output.
fn hmac_hex(key: &[u8], msg: &[u8]) -> String {
    use sha2::{Digest, Sha256};
    let mut k = [0u8; 64];
    if key.len() > 64 {
        k[..32].copy_from_slice(&Sha256::digest(key));
    } else {
        k[..key.len()].copy_from_slice(key);
    }
    let mut inner = Sha256::new();
    inner.update(k.map(|b| b ^ 0x36));
    inner.update(msg);
    let mut outer = Sha256::new();
    outer.update(k.map(|b| b ^ 0x5c));
    outer.update(inner.finalize());
    outer.finalize().iter().map(|b| format!("{b:02x}")).collect()
}

/// The server's proof that it knows the token: the client checks it before it sends anything.
fn server_proof(token: &str, client_nonce: &str) -> String {
    hmac_hex(token.as_bytes(), format!("server\n{client_nonce}").as_bytes())
}

/// The client's proof of the token, bound to the server's fresh nonce (so it can't be replayed).
fn client_proof(token: &str, server_nonce: &str) -> String {
    hmac_hex(token.as_bytes(), format!("client\n{server_nonce}").as_bytes())
}

fn nonce_ok(n: &str) -> bool {
    n.len() == 32 && n.bytes().all(|b| b.is_ascii_hexdigit())
}

/// The first message, client to server: the magic, then a fresh nonce. The token is never sent.
fn hello(nonce: &str) -> String {
    format!("{MAGIC}\n{nonce}\n")
}

/// The second message, client to server, once the server has proved itself: the proof, then the file (or nothing).
pub fn encode(proof: &str, request: Option<&Path>) -> String {
    format!("{proof}\n{}", request.map(|p| p.to_string_lossy().into_owned()).unwrap_or_default())
}

fn same_secret(a: &[u8], b: &[u8]) -> bool {
    if a.len() != b.len() {
        return false;
    }
    a.iter().zip(b).fold(0u8, |acc, (x, y)| acc | (x ^ y)) == 0
}

/// Check a received second message against the token and the nonce this connection's server chose. Only an absolute
/// path to an existing .sketchcraft, .layout or .skp file is accepted.
pub fn parse(msg: &[u8], token: &str, server_nonce: &str) -> Result<Request, Reject> {
    if msg.len() > MAX_MESSAGE {
        return Err(Reject::Oversize);
    }
    let text = std::str::from_utf8(msg).map_err(|_| Reject::Malformed)?;
    let mut parts = text.splitn(2, '\n');
    let (Some(sent), Some(path)) = (parts.next(), parts.next()) else { return Err(Reject::Malformed) };
    if !same_secret(sent.as_bytes(), client_proof(token, server_nonce).as_bytes()) {
        return Err(Reject::BadToken);
    }
    if path.is_empty() {
        return Ok(Request::Focus);
    }
    let p = PathBuf::from(path);
    if path.contains('\0') || !p.is_absolute() || !crate::is_openable_file(&p) {
        return Err(Reject::NotAModel);
    }
    Ok(Request::Open(p))
}

/// 256 bits the other programs on this machine can't guess: the OS's random source, else the hasher's random keys.
fn new_token() -> String {
    let mut bytes = [0u8; 32];
    let mut ok = false;
    #[cfg(unix)]
    if let Ok(mut f) = std::fs::File::open("/dev/urandom") {
        ok = f.read_exact(&mut bytes).is_ok();
    }
    if !ok {
        use std::hash::{BuildHasher, Hasher};
        for (i, chunk) in bytes.chunks_mut(8).enumerate() {
            let mut h = std::collections::hash_map::RandomState::new().build_hasher();
            h.write_u128(std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_nanos()).unwrap_or(0));
            h.write_u32(std::process::id());
            h.write_usize(i);
            chunk.copy_from_slice(&h.finish().to_le_bytes());
        }
    }
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

fn new_nonce() -> String {
    new_token()[..32].to_string()
}

fn write_private(path: &Path, text: &str) -> std::io::Result<()> {
    let mut o = std::fs::OpenOptions::new();
    o.write(true).create(true).truncate(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        o.mode(0o600);
    }
    let mut f = o.open(path)?;
    #[cfg(unix)]
    {
        // a file left by an earlier run may have wider permissions
        use std::os::unix::fs::PermissionsExt;
        f.set_permissions(std::fs::Permissions::from_mode(0o600))?;
    }
    f.write_all(text.as_bytes())
}

/// The running listener. `close` (or dropping it) stops it accepting and removes the endpoint file (if it is still
/// this instance's).
pub struct Listener {
    file: PathBuf,
    token: String,
    port: u16,
    stop: Arc<AtomicBool>,
}

impl Listener {
    /// Remove the endpoint file, only if it still holds this instance's token.
    pub fn cleanup(&self) {
        if std::fs::read_to_string(&self.file).is_ok_and(|t| t.lines().nth(1) == Some(self.token.as_str())) {
            let _ = std::fs::remove_file(&self.file);
        }
    }

    /// Stop handing off: remove the endpoint file, answer BUSY to anything in flight and close the port. Call it before
    /// a relaunch spawns the new process, so the new one never hands its file to the instance that is leaving.
    pub fn close(&self) {
        self.cleanup();
        if !self.stop.swap(true, Ordering::SeqCst) && self.port != 0 {
            // wake the accept loop so it sees the flag and drops the port
            let _ = TcpStream::connect_timeout(&SocketAddr::from((Ipv4Addr::LOCALHOST, self.port)), Duration::from_millis(200));
        }
    }
}

impl Drop for Listener {
    fn drop(&mut self) {
        self.close();
    }
}

/// A connection being served: kept so the oldest unproven one can be evicted when the cap is reached.
struct Slot {
    id: u64,
    stream: TcpStream,
    verified: Arc<AtomicBool>,
}

/// Listen for second launches, advertised in the endpoint file `file`. `on_request` runs on a connection thread for
/// each valid message. Returns None if the endpoint can't be set up (the app then simply has no hand-off).
pub fn listen(file: &Path, on_request: impl Fn(Request) + Send + Sync + 'static) -> Option<Listener> {
    std::fs::create_dir_all(file.parent()?).ok()?;
    let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).ok()?;
    let port = listener.local_addr().ok()?.port();
    let token = new_token();
    // a stale file from a crash is simply replaced
    write_private(file, &format!("{port}\n{token}\n")).ok()?;
    let stop = Arc::new(AtomicBool::new(false));
    let (tok, flag) = (token.clone(), stop.clone());
    let on_request = Arc::new(on_request);
    let slots: Arc<Mutex<Vec<Slot>>> = Arc::default();
    std::thread::spawn(move || {
        let (mut failures, mut next_id) = (0u32, 0u64);
        for conn in listener.incoming() {
            if flag.load(Ordering::SeqCst) {
                break;
            }
            let Ok(s) = conn else {
                // accept keeps failing (out of descriptors, say): back off instead of spinning
                failures = failures.saturating_add(1);
                std::thread::sleep(Duration::from_millis(20 * u64::from(failures.min(25))));
                continue;
            };
            failures = 0;
            if !s.peer_addr().is_ok_and(|a| a.ip().is_loopback()) {
                continue;
            }
            let Ok(mine) = s.try_clone() else { continue };
            let verified = Arc::new(AtomicBool::new(false));
            next_id += 1;
            let id = next_id;
            {
                let mut v = slots.lock().unwrap_or_else(|p| p.into_inner());
                if v.len() >= MAX_CONNECTIONS {
                    // at the cap: make room by dropping the oldest connection that has not proved the token (the
                    // newest is the likeliest to be real); if every one has, the newcomer is the one refused
                    match v.iter().position(|x| !x.verified.load(Ordering::SeqCst)) {
                        Some(i) => {
                            let old = v.remove(i);
                            let _ = old.stream.shutdown(std::net::Shutdown::Both);
                        }
                        None => continue,
                    }
                }
                v.push(Slot { id, stream: mine, verified: verified.clone() });
            }
            let (tok, flag, on_request, slots) = (tok.clone(), flag.clone(), on_request.clone(), slots.clone());
            std::thread::spawn(move || {
                serve(s, &tok, &flag, &verified, &*on_request);
                slots.lock().unwrap_or_else(|p| p.into_inner()).retain(|x| x.id != id);
            });
        }
    });
    Some(Listener { file: file.to_path_buf(), token, port, stop })
}

#[derive(PartialEq)]
enum ReadEnd {
    Done,
    Eof,
    Fail,
}

/// Read from `s` into `buf` until `done(buf)` says so, the peer closes (Eof), or `deadline` passes (Fail, as do errors
/// and oversize).
fn read_until(s: &mut TcpStream, buf: &mut Vec<u8>, deadline: Instant, done: impl Fn(&[u8]) -> bool) -> ReadEnd {
    let mut chunk = [0u8; 1024];
    loop {
        if done(buf) {
            return ReadEnd::Done;
        }
        let Some(left) = deadline.checked_duration_since(Instant::now()) else { return ReadEnd::Fail };
        if s.set_read_timeout(Some(left.max(Duration::from_millis(1)))).is_err() {
            return ReadEnd::Fail;
        }
        match s.read(&mut chunk) {
            Ok(0) => return ReadEnd::Eof,
            Ok(n) => {
                buf.extend_from_slice(&chunk[..n]);
                if buf.len() > MAX_MESSAGE {
                    return ReadEnd::Fail;
                }
            }
            Err(_) => return ReadEnd::Fail,
        }
    }
}

/// Could `got` be the start of a valid header (the magic, a newline, then hex digits)?
fn header_prefix_ok(got: &[u8]) -> bool {
    let want = hello(&"0".repeat(32));
    let fixed = MAGIC.len() + 1;
    got.iter().enumerate().take(want.len()).all(|(i, b)| if i < fixed { *b == want.as_bytes()[i] } else if i == want.len() - 1 { *b == b'\n' } else { b.is_ascii_hexdigit() })
}

/// One connection. Anything that does not open with the magic is refused as soon as its first bytes show it.
fn serve(mut s: TcpStream, token: &str, stopping: &AtomicBool, verified: &AtomicBool, on_request: &dyn Fn(Request)) {
    let header_len = hello(&"0".repeat(32)).len();
    let mut buf = Vec::new();
    let t0 = Instant::now();
    // header: reject on the first wrong byte, never wait out the budget for a stranger
    let mut chunk = [0u8; 256];
    while buf.len() < header_len {
        if !header_prefix_ok(&buf) {
            let _ = s.write_all(b"NO");
            return;
        }
        let Some(left) = (t0 + HEADER_BUDGET).checked_duration_since(Instant::now()) else { return };
        if s.set_read_timeout(Some(left.max(Duration::from_millis(1)))).is_err() {
            return;
        }
        match s.read(&mut chunk) {
            Ok(0) | Err(_) => return,
            Ok(n) => buf.extend_from_slice(&chunk[..n]),
        }
    }
    if !header_prefix_ok(&buf[..header_len]) {
        let _ = s.write_all(b"NO");
        return;
    }
    if stopping.load(Ordering::SeqCst) {
        let _ = s.write_all(b"BUSY\n");
        return;
    }
    let client_nonce = String::from_utf8_lossy(&buf[MAGIC.len() + 1..header_len - 1]).into_owned();
    let mut body = buf.split_off(header_len);
    let server_nonce = new_nonce();
    if s.write_all(format!("HELLO {server_nonce} {}\n", server_proof(token, &client_nonce)).as_bytes()).is_err() {
        return;
    }
    // proof first (a stranger who got this far is dropped after a fraction of a second), then the rest of the message
    let t1 = Instant::now();
    if read_until(&mut s, &mut body, t1 + PROOF_BUDGET, |b| b.contains(&b'\n')) == ReadEnd::Fail {
        let _ = s.write_all(b"NO");
        return;
    }
    let first = body.split(|b| *b == b'\n').next().unwrap_or_default();
    if !same_secret(first, client_proof(token, &server_nonce).as_bytes()) {
        let _ = s.write_all(b"NO");
        return;
    }
    // it knows the token: no longer a candidate for eviction
    verified.store(true, Ordering::SeqCst);
    let complete = read_until(&mut s, &mut body, t1 + BODY_BUDGET, |_| false) == ReadEnd::Eof;
    let reply = match if complete { parse(&body, token, &server_nonce) } else { Err(Reject::Malformed) } {
        Ok(req) if !stopping.load(Ordering::SeqCst) => {
            on_request(req);
            "OK"
        }
        Ok(_) => "BUSY",
        Err(_) => "NO",
    };
    let _ = s.write_all(reply.as_bytes());
}

fn read_line(s: &mut TcpStream) -> Option<String> {
    let mut out = Vec::new();
    let mut b = [0u8; 1];
    while out.len() < 200 {
        match s.read(&mut b) {
            Ok(1) if b[0] == b'\n' => return String::from_utf8(out).ok(),
            Ok(1) => out.push(b[0]),
            _ => return None,
        }
    }
    None
}

/// A second launch: hand `request` (a file, or None to just focus) to the running instance. True when it answered OK,
/// and this process should exit. False for any failure (including a server that can't prove it knows the token, or one
/// that is exiting), and this process starts normally. The token and the file are only sent once the server has proved
/// itself.
pub fn forward(file: &Path, request: Option<&Path>) -> bool {
    let go = || -> Option<bool> {
        let text = std::fs::read_to_string(file).ok()?;
        let mut lines = text.lines();
        let port: u16 = lines.next()?.trim().parse().ok()?;
        let token = lines.next()?.trim();
        if token.is_empty() || token.len() > 128 {
            return None;
        }
        let mut s = TcpStream::connect_timeout(&SocketAddr::from((Ipv4Addr::LOCALHOST, port)), CLIENT_BUDGET).ok()?;
        s.set_write_timeout(Some(CLIENT_BUDGET)).ok()?;
        s.set_read_timeout(Some(CLIENT_BUDGET)).ok()?;
        let nonce = new_nonce();
        s.write_all(hello(&nonce).as_bytes()).ok()?;
        let line = read_line(&mut s)?;
        let mut w = line.split(' ');
        let (Some("HELLO"), Some(server_nonce), Some(proof), None) = (w.next(), w.next(), w.next(), w.next()) else { return None };
        if !nonce_ok(server_nonce) || !same_secret(proof.as_bytes(), server_proof(token, &nonce).as_bytes()) {
            return None;
        }
        s.write_all(encode(&client_proof(token, server_nonce), request).as_bytes()).ok()?;
        s.shutdown(std::net::Shutdown::Write).ok()?;
        let mut reply = String::new();
        s.take(16).read_to_string(&mut reply).ok()?;
        Some(reply == "OK")
    };
    go().unwrap_or(false)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::mpsc;

    fn scratch(name: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("sc377-handoff-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        d
    }

    fn port_of(file: &Path) -> u16 {
        std::fs::read_to_string(file).unwrap().lines().next().unwrap().parse().unwrap()
    }

    /// A client that follows the protocol up to the server's HELLO and returns the stream and the server nonce.
    fn handshake(port: u16, token: &str) -> (TcpStream, String) {
        let mut s = TcpStream::connect((Ipv4Addr::LOCALHOST, port)).unwrap();
        let n = new_nonce();
        s.write_all(hello(&n).as_bytes()).unwrap();
        let line = read_line(&mut s).unwrap();
        let sn = line.split(' ').nth(1).unwrap().to_string();
        assert_eq!(line.split(' ').nth(2).unwrap(), server_proof(token, &n));
        (s, sn)
    }

    #[test]
    fn hmac_matches_the_published_test_vectors() {
        // RFC 4231 test cases 1, 2 and 6 (a key longer than the block)
        assert_eq!(hmac_hex(&[0x0b; 20], b"Hi There"), "b0344c61d8db38535ca8afceaf0bf12b881dc200c9833da726e9376c2e32cff7");
        assert_eq!(hmac_hex(b"Jefe", b"what do ya want for nothing?"), "5bdcc146bf60754e6a042426089575c75a003f089d2739839dec58b964ec3843");
        assert_eq!(hmac_hex(&[0xaa; 131], b"Test Using Larger Than Block-Size Key - Hash Key First"), "60e431591ee0b67f0d8a26aacbf5b77f8e0bc6213728c5140546040f0ee37f54");
    }

    #[test]
    fn a_message_is_checked_before_anything_happens() {
        let d = scratch("parse");
        let model = d.join("m.sketchcraft");
        std::fs::write(&model, "x").unwrap();
        let layout = d.join("drawing.layout");
        std::fs::write(&layout, "x").unwrap();
        let txt = d.join("n.txt");
        std::fs::write(&txt, "x").unwrap();
        let (t, sn) = ("abc123", "00112233445566778899aabbccddeeff");
        let good = client_proof(t, sn);
        assert_eq!(parse(encode(&good, Some(&model)).as_bytes(), t, sn), Ok(Request::Open(model.clone())));
        assert_eq!(parse(encode(&good, Some(&layout)).as_bytes(), t, sn), Ok(Request::Open(layout.clone())));
        assert_eq!(parse(encode(&good, None).as_bytes(), t, sn), Ok(Request::Focus));
        // a proof for another token, another nonce, or none
        assert_eq!(parse(encode(&client_proof("other", sn), Some(&model)).as_bytes(), t, sn), Err(Reject::BadToken));
        assert_eq!(parse(encode(&client_proof(t, "ffeeddccbbaa99887766554433221100"), Some(&model)).as_bytes(), t, sn), Err(Reject::BadToken));
        assert_eq!(parse(encode("", Some(&model)).as_bytes(), t, sn), Err(Reject::BadToken));
        // the token itself is not a proof
        assert_eq!(parse(encode(t, Some(&model)).as_bytes(), t, sn), Err(Reject::BadToken));
        assert_eq!(parse(encode(&good, Some(&txt)).as_bytes(), t, sn), Err(Reject::NotAModel));
        assert_eq!(parse(encode(&good, Some(&d.join("gone.sketchcraft"))).as_bytes(), t, sn), Err(Reject::NotAModel));
        assert_eq!(parse(encode(&good, Some(&d)).as_bytes(), t, sn), Err(Reject::NotAModel));
        assert_eq!(parse(format!("{good}\nrel.sketchcraft").as_bytes(), t, sn), Err(Reject::NotAModel));
        assert_eq!(parse(format!("{good}\n{}\0", model.display()).as_bytes(), t, sn), Err(Reject::NotAModel));
        assert_eq!(parse(b"hello", t, sn), Err(Reject::Malformed));
        assert_eq!(parse(&[0xff, 0xfe], t, sn), Err(Reject::Malformed));
        let big = format!("{good}\n{}", "a".repeat(MAX_MESSAGE));
        assert_eq!(parse(big.as_bytes(), t, sn), Err(Reject::Oversize));
        std::fs::remove_dir_all(&d).unwrap();
    }

    #[test]
    fn a_relative_argument_is_resolved_against_the_second_launchs_folder() {
        let cwd = scratch("cwd");
        assert_eq!(resolve("a.sketchcraft", &cwd), cwd.join("a.sketchcraft"));
        assert_eq!(resolve("sub/a.sketchcraft", &cwd), cwd.join("sub/a.sketchcraft"));
        let abs = cwd.join("x.sketchcraft");
        assert_eq!(resolve(&abs.to_string_lossy(), Path::new("/elsewhere")), abs);
        std::fs::remove_dir_all(&cwd).unwrap();
    }

    #[test]
    fn the_secret_compare_needs_every_byte() {
        assert!(same_secret(b"abc", b"abc"));
        assert!(!same_secret(b"abc", b"abd"));
        assert!(!same_secret(b"abc", b"ab"));
        assert_ne!(new_token(), new_token());
        assert_eq!(new_token().len(), 64);
        assert!(nonce_ok(&new_nonce()));
    }

    #[test]
    fn a_second_launch_reaches_the_first_over_loopback() {
        let d = scratch("roundtrip");
        let file = d.join("instance-test.endpoint");
        let model = d.join("m.sketchcraft");
        std::fs::write(&model, "x").unwrap();
        let txt = d.join("n.txt");
        std::fs::write(&txt, "x").unwrap();
        // no listener yet: nothing to forward to, so the launch starts normally
        assert!(!forward(&file, Some(&model)));
        let (tx, rx) = mpsc::sync_channel(16);
        let l = listen(&file, move |r| tx.send(r).unwrap()).expect("listens");
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            assert_eq!(std::fs::metadata(&file).unwrap().permissions().mode() & 0o777, 0o600);
        }
        assert!(forward(&file, Some(&model)));
        assert_eq!(rx.recv_timeout(Duration::from_secs(2)).unwrap(), Request::Open(model.clone()));
        assert!(forward(&file, None));
        assert_eq!(rx.recv_timeout(Duration::from_secs(2)).unwrap(), Request::Focus);
        // a file that isn't a model is refused, and the launch falls back to starting normally
        assert!(!forward(&file, Some(&txt)));
        assert!(rx.recv_timeout(Duration::from_millis(200)).is_err());
        // a wrong proof is refused (a program that guessed the port but not the token)
        let port = port_of(&file);
        let token = std::fs::read_to_string(&file).unwrap().lines().nth(1).unwrap().to_string();
        let (mut s, _sn) = handshake(port, &token);
        s.write_all(encode(&client_proof("wrong", "00"), Some(&model)).as_bytes()).unwrap();
        s.shutdown(std::net::Shutdown::Write).unwrap();
        let mut r = String::new();
        s.read_to_string(&mut r).unwrap();
        assert_eq!(r, "NO");
        // an oversize message is refused, and the listener still serves the next client
        let mut s = TcpStream::connect((Ipv4Addr::LOCALHOST, port)).unwrap();
        let _ = s.write_all(&vec![b'a'; 64 * 1024]);
        let _ = s.shutdown(std::net::Shutdown::Write);
        let mut r = String::new();
        let _ = s.read_to_string(&mut r);
        assert_ne!(r, "OK");
        assert!(forward(&file, Some(&model)));
        assert_eq!(rx.recv_timeout(Duration::from_secs(2)).unwrap(), Request::Open(model.clone()));
        assert!(rx.try_recv().is_err());
        // the file goes with the listener
        drop(l);
        assert!(!file.exists());
        assert!(!forward(&file, Some(&model)));
        std::fs::remove_dir_all(&d).unwrap();
    }

    #[test]
    fn a_stale_file_is_replaced_and_a_dead_port_falls_back() {
        let d = scratch("stale");
        let file = d.join("instance-test.endpoint");
        let model = d.join("m.sketchcraft");
        std::fs::write(&model, "x").unwrap();
        // left by a crash: a port nobody listens on
        let dead = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).unwrap().local_addr().unwrap().port();
        std::fs::write(&file, format!("{dead}\nstaletoken\n")).unwrap();
        assert!(!forward(&file, Some(&model)));
        std::fs::write(&file, "garbage").unwrap();
        assert!(!forward(&file, Some(&model)));
        let (tx, rx) = mpsc::sync_channel(16);
        let l = listen(&file, move |r| tx.send(r).unwrap()).unwrap();
        assert!(forward(&file, Some(&model)));
        assert_eq!(rx.recv_timeout(Duration::from_secs(2)).unwrap(), Request::Open(model));
        // an older instance's cleanup does not remove a newer instance's file
        let old = Listener { file: file.clone(), token: "not-mine".into(), port: 0, stop: Arc::new(AtomicBool::new(false)) };
        drop(old);
        assert!(file.exists());
        drop(l);
        std::fs::remove_dir_all(&d).unwrap();
    }

    // L1: idle or hostile connections cannot hold up a real hand-off
    #[test]
    fn idle_and_hostile_connections_do_not_block_a_real_handoff() {
        let d = scratch("idle");
        let file = d.join("instance-test.endpoint");
        let model = d.join("m.sketchcraft");
        std::fs::write(&model, "x").unwrap();
        let (tx, rx) = mpsc::sync_channel(16);
        let _l = listen(&file, move |r| tx.send(r).unwrap()).unwrap();
        let port = port_of(&file);
        // twenty sockets that connect and say nothing, and some that send half a header and stall
        let mut idle: Vec<TcpStream> = (0..20).map(|_| TcpStream::connect((Ipv4Addr::LOCALHOST, port)).unwrap()).collect();
        for s in idle.iter_mut().take(5) {
            s.write_all(b"SKETCHCRAFT-OP").unwrap();
        }
        let t = Instant::now();
        assert!(forward(&file, Some(&model)));
        assert!(t.elapsed() < Duration::from_millis(300), "took {:?}", t.elapsed());
        assert_eq!(rx.recv_timeout(Duration::from_secs(2)).unwrap(), Request::Open(model));
        // a web page's request is refused on its first bytes, without waiting for it to finish or close
        let mut web = TcpStream::connect((Ipv4Addr::LOCALHOST, port)).unwrap();
        web.set_read_timeout(Some(Duration::from_secs(2))).unwrap();
        let t = Instant::now();
        web.write_all(b"POST / HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n").unwrap();
        let mut r = String::new();
        let _ = web.read_to_string(&mut r);
        assert_eq!(r, "NO");
        assert!(t.elapsed() < Duration::from_millis(200), "took {:?}", t.elapsed());
        // idle sockets are dropped on the short header budget, not held for seconds
        let t = Instant::now();
        let mut buf = [0u8; 8];
        idle[10].set_read_timeout(Some(Duration::from_secs(3))).unwrap();
        assert_eq!(idle[10].read(&mut buf).unwrap_or(0), 0);
        assert!(t.elapsed() < Duration::from_millis(1200), "took {:?}", t.elapsed());
        std::fs::remove_dir_all(&d).unwrap();
    }

    // L2: the client sends nothing secret to a listener that can't prove it knows the token
    #[test]
    fn the_client_does_not_send_the_token_or_file_to_an_unverified_listener() {
        let d = scratch("impostor");
        let file = d.join("instance-test.endpoint");
        let model = d.join("m.sketchcraft");
        std::fs::write(&model, "x").unwrap();
        let token = "9f".repeat(32);
        let fake = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).unwrap();
        std::fs::write(&file, format!("{}\n{token}\n", fake.local_addr().unwrap().port())).unwrap();
        // replies: a bare OK, and a HELLO with a made-up proof
        for reply in ["OK", &format!("HELLO {} {}\n", "ab".repeat(16), "cd".repeat(32))] {
            let reply = reply.to_string();
            let f2 = fake.try_clone().unwrap();
            let h = std::thread::spawn(move || {
                let (mut s, _) = f2.accept().unwrap();
                s.set_read_timeout(Some(Duration::from_millis(600))).unwrap();
                let mut got = Vec::new();
                let mut b = [0u8; 256];
                // the client's first message, then our reply, then see whether anything more arrives
                let _ = s.read(&mut b).map(|n| got.extend_from_slice(&b[..n]));
                let first = got.len();
                let _ = s.write_all(reply.as_bytes());
                while let Ok(n) = s.read(&mut b) {
                    if n == 0 {
                        break;
                    }
                    got.extend_from_slice(&b[..n]);
                }
                (got, first)
            });
            assert!(!forward(&file, Some(&model)));
            let (got, first) = h.join().unwrap();
            let text = String::from_utf8_lossy(&got);
            assert!(!text.contains(&token), "the token crossed the wire");
            assert!(!text.contains("m.sketchcraft"), "the path crossed the wire");
            assert_eq!(got.len(), first, "nothing more is sent after an unverified reply");
        }
        std::fs::remove_dir_all(&d).unwrap();
    }

    // Windows relaunch: a closing listener is no instance at all
    #[test]
    fn a_closed_listener_is_no_instance_so_a_relaunch_starts() {
        let d = scratch("close");
        let file = d.join("instance-test.endpoint");
        let model = d.join("m.sketchcraft");
        std::fs::write(&model, "x").unwrap();
        let (tx, rx) = mpsc::sync_channel(16);
        let l = listen(&file, move |r| tx.send(r).unwrap()).unwrap();
        assert!(forward(&file, Some(&model)));
        assert_eq!(rx.recv_timeout(Duration::from_secs(2)).unwrap(), Request::Open(model.clone()));
        let port = port_of(&file);
        let token = std::fs::read_to_string(&file).unwrap().lines().nth(1).unwrap().to_string();
        // close it (the app is about to relaunch), while the old process is still alive
        l.close();
        assert!(!file.exists(), "the endpoint file goes before the new process starts");
        assert!(!forward(&file, Some(&model)));
        // even a client that kept the old file's port and token is not served
        std::thread::sleep(Duration::from_millis(100));
        std::fs::write(&file, format!("{port}\n{token}\n")).unwrap();
        assert!(!forward(&file, Some(&model)));
        assert!(rx.try_recv().is_err());
        // and a connection already in flight when it closes is told BUSY, not OK
        let stopping = AtomicBool::new(true);
        let srv = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).unwrap();
        let p = srv.local_addr().unwrap().port();
        let mut c = TcpStream::connect((Ipv4Addr::LOCALHOST, p)).unwrap();
        let (s, _) = srv.accept().unwrap();
        c.write_all(hello(&new_nonce()).as_bytes()).unwrap();
        serve(s, &token, &stopping, &AtomicBool::new(false), &|_| panic!("must not run"));
        let mut r = String::new();
        c.read_to_string(&mut r).unwrap();
        assert_eq!(r, "BUSY\n");
        std::fs::remove_dir_all(&d).unwrap();
    }

    // L3: one endpoint per document, and none for a scratch profile
    #[test]
    fn the_endpoint_is_per_document_and_stable_for_one_document() {
        let d = scratch("perdoc");
        let a = d.join("a.sketchcraft");
        let b = d.join("b.sketchcraft");
        let dir = d.join("ep");
        assert_eq!(endpoint_file(&dir, &a), endpoint_file(&dir, &a));
        assert_ne!(endpoint_file(&dir, &a), endpoint_file(&dir, &b));
        assert_eq!(endpoint_file(&dir, &a).parent().unwrap(), dir);
        // the same document through a different spelling of its folder is the same endpoint
        std::fs::create_dir_all(d.join("sub")).unwrap();
        assert_eq!(endpoint_file(&dir, &a), endpoint_file(&dir, &d.join("sub/../a.sketchcraft")));
        assert_eq!(endpoint_for(Some(dir.clone()), &a), Some(endpoint_file(&dir, &a)));
        assert_eq!(endpoint_for(None, &a), None);
        // a document that does not exist yet (or whose folder does not) still has one stable endpoint, whatever the spelling
        let fresh = d.join("sub/new/x.sketchcraft");
        assert_eq!(endpoint_file(&dir, &fresh), endpoint_file(&dir, &d.join("sub/./new/x.sketchcraft")));
        assert_eq!(endpoint_file(&dir, &d.join("sub/../a.sketchcraft")), endpoint_file(&dir, &a));
        // a scratch document (a dev or test build's SKETCHCRAFT_DOC) never shares the real document's endpoint
        let scratch_doc = std::env::temp_dir().join("scratch-profile/live.sketchcraft");
        assert_ne!(endpoint_file(&dir, &scratch_doc), endpoint_file(&dir, &a));
        #[cfg(unix)]
        {
            // a symlinked spelling of the real document's folder is the same endpoint
            let link = d.join("link");
            std::os::unix::fs::symlink(d.join("sub"), &link).unwrap();
            assert_eq!(endpoint_file(&dir, &link.join("x.sketchcraft")), endpoint_file(&dir, &d.join("sub/x.sketchcraft")));
        }
        // two instances for different documents do not meet
        let (fa, fb) = (endpoint_file(&d, &a), endpoint_file(&d, &b));
        let model = d.join("m.sketchcraft");
        std::fs::write(&model, "x").unwrap();
        let (tx, rx) = mpsc::sync_channel(16);
        let _la = listen(&fa, move |r| tx.send(r).unwrap()).unwrap();
        assert!(forward(&fa, Some(&model)));
        assert!(rx.recv_timeout(Duration::from_secs(2)).is_ok());
        assert!(!forward(&fb, Some(&model)));
        std::fs::remove_dir_all(&d).unwrap();
    }

    // R1: a flood of stalled sockets that open with the valid magic cannot keep a real hand-off out
    #[test]
    fn a_flood_of_stalled_valid_prefix_sockets_does_not_block_a_real_handoff() {
        let d = scratch("flood");
        let file = d.join("instance-test.endpoint");
        let model = d.join("m.sketchcraft");
        std::fs::write(&model, "x").unwrap();
        let (tx, rx) = mpsc::sync_channel(64);
        let _l = listen(&file, move |r| tx.send(r).unwrap()).unwrap();
        let port = port_of(&file);
        let stop = Arc::new(AtomicBool::new(false));
        let flood_stop = stop.clone();
        let flood = std::thread::spawn(move || {
            let mut held: Vec<TcpStream> = Vec::new();
            while !flood_stop.load(Ordering::SeqCst) {
                // 80 sockets a round, each with the magic and then silence, refreshed every 350 ms
                held.clear();
                for _ in 0..80 {
                    if let Ok(mut s) = TcpStream::connect((Ipv4Addr::LOCALHOST, port)) {
                        let _ = s.write_all(b"SKETCHCRAFT-OPEN-1\n0123");
                        held.push(s);
                    }
                }
                std::thread::sleep(Duration::from_millis(350));
            }
        });
        std::thread::sleep(Duration::from_millis(100));
        let mut won = 0;
        for _ in 0..10 {
            if forward(&file, Some(&model)) {
                won += 1;
                assert_eq!(rx.recv_timeout(Duration::from_secs(2)).unwrap(), Request::Open(model.clone()));
            }
            std::thread::sleep(Duration::from_millis(120));
        }
        stop.store(true, Ordering::SeqCst);
        flood.join().unwrap();
        assert_eq!(won, 10, "only {won} of 10 hand-offs got through the flood");
        std::fs::remove_dir_all(&d).unwrap();
    }
}
