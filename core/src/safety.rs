//! Small guards for handing user paths to other programs.

use std::io::Write as _;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};

/// A path that can't be read as an option: other programs (ffmpeg, open,
/// the DWG converters) treat an argument starting with `-` as a flag.
pub fn path_arg(p: impl AsRef<Path>) -> PathBuf {
    let p = p.as_ref();
    if p.to_string_lossy().starts_with('-') {
        Path::new(".").join(p)
    } else {
        p.to_path_buf()
    }
}

/// The size and times of a plain file (a link, a folder or a missing file gives None): what the
/// backup and side-file listings ask of every name they find.
pub fn plain_file(path: &Path) -> Option<std::fs::Metadata> {
    std::fs::symlink_metadata(path).ok().filter(|m| m.is_file())
}

/// One of the program's own small side files (an index, a note), read only if it is a plain file of at most `max`
/// bytes: a link, a folder or a FIFO at the name (one can come in a tar or a shared folder) reads as absent, never
/// followed and never waited on.
pub fn read_own_small(path: &Path, max: u64) -> std::io::Result<String> {
    use std::io::Read;
    let absent = || std::io::Error::from(std::io::ErrorKind::NotFound);
    if plain_file(path).is_none_or(|m| m.len() > max) {
        return Err(absent());
    }
    let f = std::fs::File::open(path)?;
    // the name could be swapped between the check and the open: check what was opened too
    if !f.metadata()?.is_file() {
        return Err(absent());
    }
    let mut s = String::new();
    f.take(max).read_to_string(&mut s)?;
    Ok(s)
}

/// Open a file a person (or an agent) named, only if it is a regular file: a folder, a device (`/dev/zero`) or a
/// FIFO is refused with a plain message, and one is never waited on (it is not opened for reading until the name has
/// been looked at, and then opened without blocking). A link to an ordinary file works. The opened handle is checked
/// too, in case the name was swapped between the look and the open.
pub fn open_regular(path: &Path) -> std::io::Result<std::fs::File> {
    let shown = path.display();
    let refuse = |what: &str| std::io::Error::other(format!("{shown} is {what}"));
    let kind = |m: &std::fs::Metadata| if m.is_dir() { "a folder, not a file" } else { "a device or a pipe, not an ordinary file" };
    let meta = std::fs::metadata(path)?;
    if !meta.is_file() {
        return Err(refuse(kind(&meta)));
    }
    let mut opts = std::fs::OpenOptions::new();
    opts.read(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt as _;
        opts.custom_flags(libc::O_NONBLOCK);
    }
    let f = opts.open(path)?;
    let opened = f.metadata()?;
    if !opened.is_file() {
        return Err(refuse(kind(&opened)));
    }
    if !on_disk(&f) {
        return Err(refuse("a device or a pipe, not an ordinary file"));
    }
    Ok(f)
}

/// Is what was opened a file on a disk? Windows calls the console, a serial port or a named pipe (`CON`, `COM1`,
/// `\\.\pipe\x`) a file when asked for its metadata, so there the handle itself is asked.
#[cfg(windows)]
fn on_disk(f: &std::fs::File) -> bool {
    use std::os::windows::io::AsRawHandle as _;
    #[link(name = "kernel32")]
    extern "system" {
        fn GetFileType(handle: *mut std::ffi::c_void) -> u32;
    }
    const FILE_TYPE_DISK: u32 = 1;
    // SAFETY: `f` keeps the handle open for the call, which only reads what kind it is
    unsafe { GetFileType(f.as_raw_handle().cast()) == FILE_TYPE_DISK }
}
#[cfg(not(windows))]
fn on_disk(_: &std::fs::File) -> bool {
    true
}

/// Most bytes of material files (`.mtl`) read beside an OBJ, all of them together: they are a few KB, a big scene's a few
/// MB, and what is read out of them takes many times that in memory.
pub const MAX_MTL_BYTES: u64 = 16 << 20;

/// The size of the regular file at `path` (what `open_regular` would read), refusing anything else.
pub fn regular_len(path: &Path) -> std::io::Result<u64> {
    let m = std::fs::metadata(path)?;
    if !m.is_file() {
        return Err(std::io::Error::other(format!("{} is not an ordinary file", path.display())));
    }
    Ok(m.len())
}

/// Read a regular file of at most `max` bytes: never more than `max + 1` bytes are read, whatever the size said.
pub fn read_regular(path: &Path, max: u64) -> std::io::Result<Vec<u8>> {
    use std::io::Read;
    let too_big = || std::io::Error::other(format!("{} is more than {} MB, over what SketchCraft reads", path.display(), max >> 20));
    let f = open_regular(path)?;
    let len = f.metadata()?.len();
    // one that says it is too big is not read at all
    if len > max {
        return Err(too_big());
    }
    let mut bytes = Vec::with_capacity(usize::try_from(len).unwrap_or(0).min(1 << 30));
    f.take(max.saturating_add(1)).read_to_end(&mut bytes)?;
    if bytes.len() as u64 > max {
        return Err(too_big());
    }
    Ok(bytes)
}

/// Read a whole regular file with no limit of ours, for formats that never had one (a scan or a drawing can be very big):
/// as many bytes as the opened file says it has, so one that grows meanwhile can't keep the read going.
pub fn read_regular_whole(path: &Path) -> std::io::Result<Vec<u8>> {
    use std::io::Read;
    let f = open_regular(path)?;
    let len = f.metadata()?.len();
    let mut bytes = Vec::with_capacity(usize::try_from(len).unwrap_or(0).min(1 << 30));
    f.take(len).read_to_end(&mut bytes)?;
    Ok(bytes)
}

/// `read_regular` as text (bad UTF-8 is an error, as with `read_to_string`).
pub fn read_regular_string(path: &Path, max: u64) -> std::io::Result<String> {
    String::from_utf8(read_regular(path, max)?).map_err(|_| std::io::Error::new(std::io::ErrorKind::InvalidData, "stream did not contain valid UTF-8"))
}

/// A per-user folder for caches and work in progress that must outlive one
/// call. On Unix a shared /tmp lets other users pre-create a fixed name, so
/// it lives under the user's own ~/.cache instead (private, 0700, never a
/// symlink); elsewhere the temp folder is already per-user.
pub fn cache_dir(name: &str) -> PathBuf {
    let base = {
        #[cfg(unix)]
        {
            std::env::var_os("XDG_CACHE_HOME").map(PathBuf::from).or_else(|| if crate::live::running_as_cargo_test() { Some(std::env::temp_dir().join(format!("sketchcraft-test-cache-{}", crate::par::process_id()))) } else { std::env::var_os("HOME").map(|h| PathBuf::from(h).join(".cache")) }).map(|d| d.join("sketchcraft"))
        }
        #[cfg(not(unix))]
        {
            None::<PathBuf>
        }
    };
    let Some(base) = base else {
        return std::env::temp_dir().join(format!("sketchcraft-{name}"));
    };
    let dir = base.join(name);
    // make it private; if something odd (a symlink) is in the way, use a fresh temp one
    let is_link = std::fs::symlink_metadata(&dir).map(|m| m.file_type().is_symlink()).unwrap_or(false);
    if is_link || std::fs::create_dir_all(&dir).is_err() {
        return std::env::temp_dir().join(format!("sketchcraft-{name}-{}", crate::par::process_id()));
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(&dir, std::fs::Permissions::from_mode(0o700)).ok();
    }
    dir
}

/// SHA-256 of `data`, as lowercase hex (small enough to keep here rather than
/// add a dependency: used to show people what a plugin's files are).
pub fn sha256_hex(data: &[u8]) -> String {
    const K: [u32; 64] = [
        0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da, 0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070, 0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
    ];
    let mut h: [u32; 8] = [0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19];
    let mut msg = data.to_vec();
    msg.push(0x80);
    while msg.len() % 64 != 56 {
        msg.push(0);
    }
    msg.extend_from_slice(&((data.len() as u64) * 8).to_be_bytes());
    for chunk in msg.chunks(64) {
        let mut w = [0u32; 64];
        for (i, b) in chunk.chunks(4).enumerate() {
            w[i] = u32::from_be_bytes([b[0], b[1], b[2], b[3]]);
        }
        for i in 16..64 {
            let s0 = w[i - 15].rotate_right(7) ^ w[i - 15].rotate_right(18) ^ (w[i - 15] >> 3);
            let s1 = w[i - 2].rotate_right(17) ^ w[i - 2].rotate_right(19) ^ (w[i - 2] >> 10);
            w[i] = w[i - 16].wrapping_add(s0).wrapping_add(w[i - 7]).wrapping_add(s1);
        }
        let mut v = h;
        for i in 0..64 {
            let s1 = v[4].rotate_right(6) ^ v[4].rotate_right(11) ^ v[4].rotate_right(25);
            let ch = (v[4] & v[5]) ^ (!v[4] & v[6]);
            let t1 = v[7].wrapping_add(s1).wrapping_add(ch).wrapping_add(K[i]).wrapping_add(w[i]);
            let s0 = v[0].rotate_right(2) ^ v[0].rotate_right(13) ^ v[0].rotate_right(22);
            let maj = (v[0] & v[1]) ^ (v[0] & v[2]) ^ (v[1] & v[2]);
            let t2 = s0.wrapping_add(maj);
            v = [t1.wrapping_add(t2), v[0], v[1], v[2], v[3].wrapping_add(t1), v[4], v[5], v[6]];
        }
        for i in 0..8 {
            h[i] = h[i].wrapping_add(v[i]);
        }
    }
    h.iter().map(|x| format!("{x:08x}")).collect()
}

static TMP_N: AtomicU64 = AtomicU64::new(0);

/// A unique, private scratch folder (random-ish name, created fresh, owner
/// only on Unix), removed when dropped. Replaces fixed names in a shared /tmp.
pub struct TempDir(PathBuf);

impl TempDir {
    pub fn new(prefix: &str) -> std::io::Result<Self> {
        let base = std::env::temp_dir();
        for _ in 0..64 {
            let n = TMP_N.fetch_add(1, Ordering::Relaxed);
            let nanos = crate::clock::system_now().duration_since(std::time::UNIX_EPOCH).map(|d| d.subsec_nanos()).unwrap_or(0);
            let p = base.join(format!("{prefix}-{}-{n}-{nanos:x}", crate::par::process_id()));
            // create_new semantics: fails if anything is already there
            match std::fs::create_dir(&p) {
                Ok(()) => {
                    #[cfg(unix)]
                    {
                        use std::os::unix::fs::PermissionsExt;
                        std::fs::set_permissions(&p, std::fs::Permissions::from_mode(0o700)).ok();
                    }
                    return Ok(TempDir(p));
                }
                Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => continue,
                Err(e) => return Err(e),
            }
        }
        Err(std::io::Error::other("couldn't make a temporary folder"))
    }
    pub fn path(&self) -> &Path {
        &self.0
    }
    /// Hand the folder over: it is no longer removed when this is dropped (its new owner removes it).
    pub fn keep(self) -> PathBuf {
        let me = std::mem::ManuallyDrop::new(self);
        me.0.clone()
    }
}

impl Drop for TempDir {
    fn drop(&mut self) {
        std::fs::remove_dir_all(&self.0).ok();
    }
}

/// Remove the folders of earlier runs that were never cleaned up: in `base` (the system's temp folder), directories (not
/// links) named `<prefix>-...` for one of `prefixes`, not touched for `older_than`. Returns how many went.
pub fn sweep_stale(base: &Path, prefixes: &[&str], older_than: std::time::Duration) -> usize {
    let Ok(entries) = std::fs::read_dir(base) else { return 0 };
    let now = crate::clock::system_now();
    let mut gone = 0;
    for e in entries.flatten() {
        let name = e.file_name();
        let Some(name) = name.to_str() else { continue };
        if !prefixes.iter().any(|p| name.strip_prefix(p).is_some_and(|rest| rest.starts_with('-'))) {
            continue;
        }
        // symlink_metadata: a link named like ours is left alone, never followed
        let Ok(meta) = std::fs::symlink_metadata(e.path()) else { continue };
        if !meta.is_dir() || meta.file_type().is_symlink() {
            continue;
        }
        let old = meta.modified().ok().and_then(|t| now.duration_since(t).ok()).is_some_and(|age| age >= older_than);
        if old && std::fs::remove_dir_all(e.path()).is_ok() {
            gone += 1;
        }
    }
    gone
}

/// At startup: the video, Blender and photo scan folders a run that never finished left in the temp folder, a day old or more.
pub fn sweep_render_leftovers() -> usize {
    sweep_stale(&std::env::temp_dir(), &["sketchcraft-video", "sketchcraft-blender", "sketchcraft-scan"], std::time::Duration::from_secs(24 * 3600))
}

/// What a file looked like when it was last read or written: its modification time, size and (where the system
/// has one) identity. A rename gives a file a new identity, so two saves in the same clock tick still differ.
#[derive(Clone, Copy, Debug)]
pub struct FileStamp {
    mtime: Option<std::time::SystemTime>,
    len: u64,
    id: u64,
    /// a quick fingerprint of the content (the first and last 64 KB, all of a small file): a file put back in place with
    /// its old modification time and size still looks different when its bytes are
    sig: u64,
}

/// Two stamps are the same when time, size and identity are, and the fingerprints are (a fingerprint of 0 is "couldn't be
/// read", which matches any: a file nobody can open still compares by its metadata).
impl PartialEq for FileStamp {
    fn eq(&self, o: &Self) -> bool {
        self.mtime == o.mtime && self.len == o.len && self.id == o.id && (self.sig == o.sig || self.sig == 0 || o.sig == 0)
    }
}
impl Eq for FileStamp {}

const SIG_BLOCK: usize = 64 * 1024;

/// FNV-1a over the first and last `SIG_BLOCK` bytes (and the length).
fn sig_of(first: &[u8], last: &[u8], len: u64) -> u64 {
    let mut h: u64 = 0xcbf29ce484222325 ^ len;
    for b in first.iter().chain(last) {
        h ^= *b as u64;
        h = h.wrapping_mul(0x100000001b3);
    }
    h
}

/// The fingerprint of whole file contents (what `file_stamp` finds when it reads the file back).
fn sig_of_bytes(bytes: &[u8]) -> u64 {
    let n = bytes.len();
    sig_of(&bytes[..n.min(SIG_BLOCK)], &bytes[n.saturating_sub(SIG_BLOCK)..], n as u64)
}

fn sig_of_file(f: &mut std::fs::File, len: u64) -> u64 {
    use std::io::{Read, Seek, SeekFrom};
    let n = len as usize;
    let mut first = vec![0u8; n.min(SIG_BLOCK)];
    let mut last = vec![0u8; n.min(SIG_BLOCK)];
    let ok = f.seek(SeekFrom::Start(0)).and_then(|_| f.read_exact(&mut first)).and_then(|_| f.seek(SeekFrom::Start(len - last.len() as u64))).and_then(|_| f.read_exact(&mut last));
    if ok.is_err() {
        return 0;
    }
    sig_of(&first, &last, len)
}

fn stamp_of(m: &std::fs::Metadata) -> FileStamp {
    #[cfg(unix)]
    let id = {
        use std::os::unix::fs::MetadataExt;
        m.ino()
    };
    #[cfg(not(unix))]
    let id = 0;
    FileStamp { mtime: m.modified().ok(), len: m.len(), id, sig: 0 }
}

/// The version of a person's model file that a protected save expects to find (see `Command::Save`): its stamp (time,
/// size, identity) and a hash of every byte. Unlike `FileStamp`'s quick fingerprint, every change to the content shows,
/// wherever it is in the file, and a file that couldn't be read is never taken for any version.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct FileVersion {
    /// time, size and identity (its fingerprint is not used: `hash` covers the content)
    meta: FileStamp,
    hash: u128,
}

/// The tag of a version's text form (tokens with another tag, like the v1 partial fingerprint, match nothing).
const VERSION_TAG: &str = "v2";

/// FNV-1a, 128 bits, over every byte (its prime is 2^88 + 0x13B, so the multiply is a shift and a small product).
fn hash_more(mut h: u128, bytes: &[u8]) -> u128 {
    for b in bytes {
        h ^= *b as u128;
        h = (h << 88).wrapping_add(h.wrapping_mul(0x13B));
    }
    h
}
const HASH_START: u128 = 0x6c62272e07bb014262b821756295c58d;

impl FileVersion {
    fn of(meta: FileStamp, bytes: &[u8]) -> FileVersion {
        FileVersion { meta: FileStamp { sig: 0, ..meta }, hash: hash_more(HASH_START, bytes) }
    }

    /// Accept only tokens this build could have written.
    pub(crate) fn from_token(token: &str) -> Option<Self> {
        use std::time::{Duration, UNIX_EPOCH};
        let mut parts = token.strip_prefix(VERSION_TAG)?.strip_prefix(':')?.split(':');
        let mtime = match parts.next()? {
            "-" => None,
            time => {
                let ns = time.parse::<i128>().ok()?.unsigned_abs();
                let d = Duration::new((ns / 1_000_000_000).try_into().ok()?, (ns % 1_000_000_000) as u32);
                Some(if time.starts_with('-') { UNIX_EPOCH.checked_sub(d)? } else { UNIX_EPOCH.checked_add(d)? })
            }
        };
        let meta = FileStamp { mtime, len: parts.next()?.parse().ok()?, id: parts.next()?.parse().ok()?, sig: 0 };
        let v = Self { meta, hash: u128::from_str_radix(parts.next()?, 16).ok()? };
        (v.to_token() == token).then_some(v)
    }

    pub(crate) fn same_content(&self, other: &Self) -> bool {
        self.meta.len == other.meta.len && self.hash == other.hash
    }

    /// The version as an opaque line of text, for a program that keeps it between calls (the app keeps the version of the
    /// file it opened, and hands it back when it saves): `v2:<mtime ns since 1970, or ->:<size>:<identity>:<hash>`.
    pub fn to_token(&self) -> String {
        let mtime = match self.meta.mtime {
            Some(t) => match t.duration_since(std::time::UNIX_EPOCH) {
                Ok(d) => d.as_nanos().to_string(),
                Err(e) => format!("-{}", e.duration().as_nanos()),
            },
            None => "-".into(),
        };
        format!("{VERSION_TAG}:{mtime}:{}:{}:{:032x}", self.meta.len, self.meta.id, self.hash)
    }
}

/// For the background check only. Save always reads the whole file, even when the metadata matches.
pub(crate) fn poll_version(path: &Path, stamp: FileVersion, seen: Option<FileVersion>) -> Result<Option<FileVersion>, String> {
    let meta = match std::fs::metadata(path) {
        Ok(m) if m.is_file() => stamp_of(&m),
        Ok(_) => return Err("it isn't a file".into()),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(e) => return Err(e.to_string()),
    };
    if meta == stamp.meta {
        return Ok(Some(stamp));
    }
    if seen.is_some_and(|v| meta == v.meta) {
        return Ok(seen);
    }
    file_version(path)
}

/// The version of the file at `path` now, reading all of it. Ok(None): there is no file there (only "not found" means
/// that). Err: it couldn't be read whole, or it changed while it was being read: nobody can say which version it is.
pub fn file_version(path: &Path) -> Result<Option<FileVersion>, String> {
    use std::io::Read;
    let mut f = match std::fs::File::open(path) {
        Ok(f) => f,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(e) => return Err(e.to_string()),
    };
    let before = f.metadata().map_err(|e| e.to_string())?;
    if !before.is_file() {
        return Err("it isn't a file".into());
    }
    let (mut h, mut n, mut buf) = (HASH_START, 0u64, vec![0u8; 1 << 20]);
    loop {
        match f.read(&mut buf) {
            Ok(0) => break,
            Ok(k) => {
                h = hash_more(h, &buf[..k]);
                n += k as u64;
            }
            Err(e) if e.kind() == std::io::ErrorKind::Interrupted => {}
            Err(e) => return Err(e.to_string()),
        }
    }
    let meta = stamp_of(&before);
    let after = f.metadata().ok().map(|m| stamp_of(&m));
    // the name may now lead to another file (one put in its place by a rename), with the old one still open here
    let named = std::fs::metadata(path).ok().map(|m| stamp_of(&m));
    if !read_steadily(meta, after, named, n) {
        return Err("it changed while it was being read".into());
    }
    Ok(Some(FileVersion { meta, hash: h }))
}

/// A whole read of a file stands for the file at its path: the open file looked the same before and `after` the read,
/// all `n` bytes of it were read, and the path still leads to that same file (`named`: time, size and identity), not one
/// another program renamed into its place while it was being read.
fn read_steadily(before: FileStamp, after: Option<FileStamp>, named: Option<FileStamp>, n: u64) -> bool {
    after == Some(before) && named == Some(before) && n == before.len
}

/// Read a whole file and the version of exactly the bytes read: time, size and identity from the same open file (before
/// and after the read, and the name still leading to it), the hash from the bytes. A file that changed while it was read
/// is read once more (the first read let go of first); when it changes again, the bytes come with no version.
pub fn read_versioned(path: &Path, max: u64) -> std::io::Result<(Vec<u8>, Option<FileVersion>)> {
    use std::io::Read;
    for attempt in 0..2 {
        let mut f = open_regular(path)?;
        let before = stamp_of(&f.metadata()?);
        let mut bytes = Vec::with_capacity(usize::try_from(before.len.min(max)).unwrap_or(0).min(1 << 30));
        (&mut f).take(max.saturating_add(1)).read_to_end(&mut bytes)?;
        if bytes.len() as u64 > max {
            return Err(std::io::Error::other(format!("{} is more than {} MB, over what SketchCraft reads", path.display(), max >> 20)));
        }
        let after = f.metadata().ok().map(|m| stamp_of(&m));
        // the name may now lead to another file (one put in its place by a rename), with the old one still open here
        let named = std::fs::metadata(path).ok().map(|m| stamp_of(&m));
        if read_steadily(before, after, named, bytes.len() as u64) {
            let v = FileVersion::of(before, &bytes);
            return Ok((bytes, Some(v)));
        }
        if attempt == 1 {
            return Ok((bytes, None));
        }
    }
    unreachable!()
}

/// The version of what `write_atomic_guarded` wrote: the stamp it answered and the bytes it was given.
pub fn written_version(stamp: Option<FileStamp>, bytes: &[u8]) -> Option<FileVersion> {
    stamp.map(|s| FileVersion::of(s, bytes))
}

/// The stamp of the file at `path` (None: no such file).
pub fn file_stamp(path: &Path) -> Option<FileStamp> {
    // a file that can't be opened (no permission) still has a stamp from its metadata, without the fingerprint
    let Ok(mut f) = std::fs::File::open(path) else { return std::fs::metadata(path).ok().map(|m| stamp_of(&m)) };
    let m = f.metadata().ok()?;
    let mut st = stamp_of(&m);
    st.sig = sig_of_file(&mut f, m.len());
    Some(st)
}

/// An advisory lock on a model file, held while a writer checks that the file is still what it read and renames its
/// new version over it (every writer of the live file takes it: the app, an agent's flush, a rollback). It lives in a
/// small hidden file beside the model and is let go when this value is dropped (or the program dies).
pub struct FileLock(#[allow(dead_code)] std::fs::File);

/// Take the lock for the model file `path`, waiting up to `wait`. Err: somebody held it that long. Ok(None): a lock
/// can't be made here (a read-only folder, a file system without locks): the stamp check still runs.
pub fn lock_for(path: &Path, wait: std::time::Duration) -> Result<Option<FileLock>, ()> {
    lock_for_why(path, wait).map(|(l, _)| l)
}

/// `lock_for`, and when no lock could be made, why (for the person: saving carries on, protected only by the stamp check).
///
/// A lock path that is not a plain file (a link, a folder, a pipe) is never followed; where the program can, it is removed
/// (a link is removed as a link, a folder only when empty) and a plain lock file made in its place. A lock file that can't
/// be opened (mode 000) is replaced the same way.
pub fn lock_for_why(path: &Path, wait: std::time::Duration) -> Result<(Option<FileLock>, Option<String>), ()> {
    let dir = path.parent().filter(|d| !d.as_os_str().is_empty()).unwrap_or(Path::new("."));
    let name = path.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_else(|| "file".into());
    let lock_path = dir.join(format!(".{name}.lock"));
    let open = |create_new: bool| {
        let mut o = std::fs::OpenOptions::new();
        o.read(true).write(true);
        if create_new {
            o.create_new(true);
        } else {
            o.create(true).truncate(false);
        }
        o.open(&lock_path)
    };
    // never follow a link: the lock file is ours. Something else in its place is cleared away when it can be.
    if let Ok(m) = std::fs::symlink_metadata(&lock_path) {
        if !m.file_type().is_file() {
            let gone = if m.is_dir() { std::fs::remove_dir(&lock_path) } else { std::fs::remove_file(&lock_path) };
            if gone.is_err() {
                return Ok((None, Some(format!("something that isn't a file is in the way of its lock file ({})", lock_path.display()))));
            }
        }
    }
    let f = match open(false) {
        Ok(f) => f,
        Err(e) => {
            // a lock file that can't be opened (mode 000): replaced once. (Never when the folder itself can't be written.)
            if e.kind() == std::io::ErrorKind::PermissionDenied {
                std::fs::remove_file(&lock_path).ok();
            }
            match open(true) {
                Ok(f) => f,
                Err(e2) => return Ok((None, Some(format!("its lock file can't be made here ({e2})")))),
            }
        }
    };
    let until = crate::clock::Instant::now() + wait;
    loop {
        match f.try_lock() {
            Ok(()) => return Ok((Some(FileLock(f)), None)),
            Err(std::fs::TryLockError::WouldBlock) => {
                if crate::clock::Instant::now() >= until {
                    return Err(());
                }
                std::thread::sleep(std::time::Duration::from_millis(5));
            }
            // a file system that has no locks (some network shares): the stamp check still runs
            Err(std::fs::TryLockError::Error(e)) => return Ok((None, Some(format!("this file system has no file locks ({e})")))),
        }
    }
}

/// What `write_atomic_guarded` did.
#[derive(Debug)]
pub enum Written {
    /// the new file is in place; this is its stamp (taken before the rename, so nobody else's later write is mistaken for it)
    Done(Option<FileStamp>),
    /// the guard said no just before the rename: the old file is untouched
    Refused,
}

/// Write a file so it is either the old one or the whole new one, never half
/// of it: write beside it, flush to disk, then rename over it.
pub fn write_atomic(path: impl AsRef<Path>, bytes: &[u8]) -> std::io::Result<()> {
    write_atomic_guarded(path, bytes, || true).map(|_| ())
}

/// Write one of the program's own side files (an index, a note, a backup copy) so the NAME is replaced and a link at it
/// is never followed. `write_atomic` writes through a link when the person is the caller, which is right for the model
/// they chose to save but wrong for a hidden file whose name a hostile folder (an unzipped archive, a shared drive)
/// can predict and plant as a link to something else. A link there is removed (the link, not its target) first.
/// A folder or other non-file at the name is refused.
pub fn write_atomic_own(path: impl AsRef<Path>, bytes: &[u8]) -> std::io::Result<()> {
    let path = path.as_ref();
    if let Ok(m) = std::fs::symlink_metadata(path) {
        if m.file_type().is_symlink() {
            std::fs::remove_file(path)?;
        } else if !m.is_file() {
            return Err(std::io::Error::other(format!("{} is not a plain file", path.display())));
        }
    }
    write_atomic(path, bytes)
}

/// `write_atomic`, but `guard` is asked as the very last step before the rename: false leaves the old file as it was.
pub fn write_atomic_guarded(path: impl AsRef<Path>, bytes: &[u8], guard: impl FnOnce() -> bool) -> std::io::Result<Written> {
    let path = path.as_ref();
    // a file that is a link is written through it (replacing the link would orphan its target), except for an
    // agent's or a plugin's command: a link there isn't followed (the rename below replaces a name, never follows one)
    let is_link = std::fs::symlink_metadata(path).is_ok_and(|m| m.file_type().is_symlink());
    if is_link && no_follow() {
        return Err(std::io::Error::other(format!("{} is a link; it was not written through", path.display())));
    }
    let target;
    let path = if is_link {
        target = std::fs::canonicalize(path)?;
        target.as_path()
    } else {
        path
    };
    let dir = path.parent().filter(|d| !d.as_os_str().is_empty()).unwrap_or(Path::new("."));
    let name = path.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_else(|| "file".into());
    let tmp = dir.join(format!(".{name}.tmp-{}-{}", crate::par::process_id(), TMP_N.fetch_add(1, Ordering::Relaxed)));
    let result = (|| {
        let mut f = std::fs::OpenOptions::new().write(true).create_new(true).open(&tmp)?;
        f.write_all(bytes)?;
        f.sync_all()?;
        drop(f);
        // the stamp is taken once the file is closed (Windows settles its last-write time only then)
        let stamp = std::fs::metadata(&tmp).ok().map(|m| FileStamp { sig: sig_of_bytes(bytes), ..stamp_of(&m) });
        // the replacement keeps the mode the person gave the old file
        if let Ok(old) = std::fs::metadata(path) {
            std::fs::set_permissions(&tmp, old.permissions()).ok();
        }
        if !guard() {
            return Ok(Written::Refused);
        }
        std::fs::rename(&tmp, path)?;
        Ok(Written::Done(stamp))
    })();
    if !matches!(result, Ok(Written::Done(_))) {
        std::fs::remove_file(&tmp).ok();
    } else {
        #[cfg(unix)]
        if let Ok(d) = std::fs::File::open(dir) {
            d.sync_all().ok();
        }
    }
    result
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A file another program renames into place while the old one is being read (still open here, unchanged) is not
    /// the version that was read: the path leads to another file now, even with the same size and time.
    #[test]
    fn a_read_does_not_stand_for_a_file_renamed_into_place_meanwhile() {
        let d = TempDir::new("sc-safety").unwrap();
        let (path, theirs) = (d.path().join("m.sketchcraft"), d.path().join("theirs.tmp"));
        std::fs::write(&path, b"mine, version one").unwrap();
        std::fs::write(&theirs, b"their version two").unwrap();
        let open = std::fs::File::open(&path).unwrap();
        let before = stamp_of(&open.metadata().unwrap());
        // their file gets the same time as the one being read: only its identity tells them apart
        std::fs::File::options().write(true).open(&theirs).unwrap().set_modified(open.metadata().unwrap().modified().unwrap()).unwrap();
        let unchanged = Some(stamp_of(&std::fs::metadata(&path).unwrap()));
        assert!(read_steadily(before, Some(before), unchanged, before.len), "nothing happened: the read stands");
        std::fs::rename(&theirs, &path).unwrap();
        let after = Some(stamp_of(&open.metadata().unwrap()));
        assert_eq!(after, Some(before), "the open file itself didn't change");
        let named = Some(stamp_of(&std::fs::metadata(&path).unwrap()));
        #[cfg(unix)]
        assert!(!read_steadily(before, after, named, before.len), "the path leads to their file now");
        assert!(!read_steadily(before, after, None, before.len), "nothing at the path: not that version either");
        assert!(!read_steadily(before, after, Some(before), before.len - 1), "a short read");
    }
    #[test]
    fn temp_dirs_are_unique_private_and_removed() {
        let (a, b) = (TempDir::new("sc-safety").unwrap(), TempDir::new("sc-safety").unwrap());
        assert_ne!(a.path(), b.path());
        assert!(a.path().is_dir());
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            assert_eq!(std::fs::metadata(a.path()).unwrap().permissions().mode() & 0o777, 0o700);
        }
        let gone = a.path().to_path_buf();
        drop(a);
        assert!(!gone.exists());
    }

    #[test]
    fn stale_render_folders_are_swept_and_nothing_else() {
        let base = TempDir::new("sc-sweep").unwrap();
        let mk = |n: &str| {
            let p = base.path().join(n);
            std::fs::create_dir(&p).unwrap();
            std::fs::write(p.join("f.png"), b"x").unwrap();
            p
        };
        let (video, blender, other, near) = (mk("sketchcraft-video-1-2-3"), mk("sketchcraft-blender-9"), mk("sketchcraft-videos-keep"), mk("my-sketchcraft-video-1"));
        let file = base.path().join("sketchcraft-video-file");
        std::fs::write(&file, b"x").unwrap();
        // nothing is old enough yet
        assert_eq!(sweep_stale(base.path(), &["sketchcraft-video", "sketchcraft-blender"], std::time::Duration::from_secs(3600)), 0);
        // everything with the prefixes goes when the age is zero; a name that only starts alike, and a plain file, stay
        assert_eq!(sweep_stale(base.path(), &["sketchcraft-video", "sketchcraft-blender"], std::time::Duration::ZERO), 2);
        assert!(!video.exists() && !blender.exists());
        assert!(other.exists() && near.exists() && file.exists());
    }

    #[test]
    fn atomic_writes_replace_whole_files() {
        let d = TempDir::new("sc-atomic").unwrap();
        let f = d.path().join("m.txt");
        write_atomic(&f, b"one").unwrap();
        write_atomic(&f, b"two two").unwrap();
        assert_eq!(std::fs::read(&f).unwrap(), b"two two");
        assert_eq!(std::fs::read_dir(d.path()).unwrap().count(), 1, "no temp file left behind");
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            std::fs::set_permissions(&f, std::fs::Permissions::from_mode(0o640)).unwrap();
            write_atomic(&f, b"three").unwrap();
            assert_eq!(std::fs::metadata(&f).unwrap().permissions().mode() & 0o777, 0o640);
            let link = d.path().join("link.txt");
            std::os::unix::fs::symlink(&f, &link).unwrap();
            write_atomic(&link, b"four").unwrap();
            assert!(std::fs::symlink_metadata(&link).unwrap().file_type().is_symlink());
            assert_eq!(std::fs::read(&f).unwrap(), b"four");
        }
    }

    #[test]
    fn sha256_matches_known_values() {
        assert_eq!(sha256_hex(b""), "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855");
        assert_eq!(sha256_hex(b"abc"), "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
        assert_eq!(sha256_hex(&[b'a'; 1000]), "41edece42d63e8d9bf515a9ba6932e1c20cbc9f5a5d134645adb5db1b9737ea3");
    }

    #[test]
    fn dashes_are_not_flags() {
        assert_eq!(path_arg("-i evil.mp4"), PathBuf::from("./-i evil.mp4"));
        assert_eq!(path_arg("/tmp/a.mp4"), PathBuf::from("/tmp/a.mp4"));
        assert_eq!(path_arg("a-b.mp4"), PathBuf::from("a-b.mp4"));
    }
}

/// The widest or tallest picture SketchCraft decodes, the most pixels, and the most memory one decode may ask for.
/// A picture's file size says little about its decoded size (a 17 KB one-bit PNG can be 30,000 x 30,000), and the
/// model's own limits count the file, so every picture that comes from outside is measured from its header first.
///
/// The limits take what people really have (a 48 MP phone photo, a 64 MP scan, an 8,192 x 8,192 or 16,384 x 4,096
/// texture); one decode is then at most about 400 MB for a moment, and the program shrinks it straight away
/// (renders, imports and photo projection work at 1,024 to 2,048 px). A picture over the limits is skipped with a
/// message that says so (`note_skipped`), never silently.
pub const MAX_IMAGE_SIDE: u32 = 16384;
pub const MAX_IMAGE_PIXELS: u64 = 100_000_000;
pub const MAX_IMAGE_ALLOC: u64 = 640 << 20;

/// Refuse a size over the limits, with a message that names it.
pub fn check_dimensions(w: u32, h: u32) -> anyhow::Result<()> {
    if w > MAX_IMAGE_SIDE || h > MAX_IMAGE_SIDE || (w as u64) * (h as u64) > MAX_IMAGE_PIXELS {
        anyhow::bail!("that picture is {w} x {h} pixels; SketchCraft takes pictures up to {MAX_IMAGE_SIDE} on a side and {} million pixels (shrink it first)", MAX_IMAGE_PIXELS / 1_000_000);
    }
    Ok(())
}

fn reader_for(bytes: &[u8], format: Option<image::ImageFormat>) -> anyhow::Result<image::ImageReader<std::io::Cursor<&[u8]>>> {
    let mut r = image::ImageReader::new(std::io::Cursor::new(bytes));
    match format {
        Some(f) => r.set_format(f),
        None => r = r.with_guessed_format()?,
    }
    Ok(r)
}

/// The size of a picture, read from its header (nothing decoded).
pub fn image_dimensions(bytes: &[u8]) -> anyhow::Result<(u32, u32)> {
    Ok(reader_for(bytes, None)?.into_dimensions()?)
}

/// Decode a picture (PNG, JPEG, ...) after reading its size from the header: more than `MAX_IMAGE_SIDE` on a side or
/// `MAX_IMAGE_PIXELS` in all is refused before anything is allocated, and the decoder is held to `MAX_IMAGE_ALLOC`.
pub fn decode_image(bytes: &[u8], format: Option<image::ImageFormat>) -> anyhow::Result<image::DynamicImage> {
    let (w, h) = reader_for(bytes, format)?.into_dimensions()?;
    check_dimensions(w, h)?;
    let mut r = reader_for(bytes, format)?;
    let mut limits = image::Limits::default();
    limits.max_image_width = Some(MAX_IMAGE_SIDE);
    limits.max_image_height = Some(MAX_IMAGE_SIDE);
    limits.max_alloc = Some(MAX_IMAGE_ALLOC);
    r.limits(limits);
    Ok(r.decode()?)
}

/// The size of a picture held in a `data:image/png;base64,...` (or jpeg) text, read from its header without decoding
/// the picture: the start of the text is decoded in growing pieces until the header is complete.
pub fn data_url_dimensions(data: &str) -> anyhow::Result<(u32, u32)> {
    use base64::Engine as _;
    let (head, b64) = data.split_once(";base64,").ok_or_else(|| anyhow::anyhow!("a picture must be a base64 data:image/png or data:image/jpeg URL"))?;
    if !matches!(head, "data:image/png" | "data:image/jpeg" | "data:image/jpg") {
        anyhow::bail!("a picture must be a PNG or a JPEG (data:image/png or data:image/jpeg)");
    }
    let b64 = b64.trim();
    let mut take = 8192usize;
    loop {
        let n = if take >= b64.len() { b64.len() } else { take / 4 * 4 };
        let piece = base64::engine::general_purpose::STANDARD.decode(&b64[..n]);
        if let Ok(bytes) = piece {
            if let Ok(r) = reader_for(&bytes, None) {
                if let Ok(d) = r.into_dimensions() {
                    return Ok(d);
                }
            }
        }
        if n >= b64.len() {
            anyhow::bail!("that isn't a picture the program can read (PNG or JPEG)");
        }
        take = take.saturating_mul(4);
    }
}

/// A picture about to be stored (a texture, a photo on a view): a PNG or JPEG data URL whose size is within the limits.
/// The person's window decodes whatever is stored, so the size is held at the door for every caller.
pub fn check_picture(data: &str) -> anyhow::Result<(u32, u32)> {
    let (w, h) = data_url_dimensions(data)?;
    check_dimensions(w, h)?;
    Ok((w, h))
}

/// Is this stored picture over the limits (a file from outside may hold one)? Pictures whose size can't be read are not.
pub fn picture_too_big(data: &str) -> Option<(u32, u32)> {
    let (w, h) = data_url_dimensions(data).ok()?;
    check_dimensions(w, h).is_err().then_some((w, h))
}

thread_local! {
    static SKIPPED: std::cell::RefCell<Vec<String>> = const { std::cell::RefCell::new(Vec::new()) };
}

/// Note that a picture was left out of what this command is making (a render, an import), and why. The command's reply carries
/// the list (`skipped_pictures`) and the app shows it. At most 20 are kept.
pub fn note_skipped(what: &str, why: &str) {
    SKIPPED.with(|s| {
        let mut s = s.borrow_mut();
        let line = format!("{what}: {why}");
        if s.len() < 20 && !s.contains(&line) {
            s.push(line);
        }
    });
}

/// The pictures noted so far, without taking them (the import's report reads them; the command's reply takes them).
pub fn peek_skipped() -> Vec<String> {
    SKIPPED.with(|s| s.borrow().clone())
}

/// The pictures noted since the last call.
pub fn take_skipped() -> Vec<String> {
    SKIPPED.with(|s| std::mem::take(&mut *s.borrow_mut()))
}

thread_local! {
    /// While an agent's or a plugin's command runs: files it writes are not written through a link.
    static NO_FOLLOW: std::cell::Cell<bool> = const { std::cell::Cell::new(false) };
}

/// Set for the command about to run (the engine sets it for every command, from who sent it).
pub fn set_no_follow(on: bool) {
    NO_FOLLOW.with(|c| c.set(on));
}

/// Sets it for one command and puts back what was there when dropped, so a later write on this thread that isn't
/// part of a command (an autosave) isn't held to an agent's rules.
pub struct NoFollow(bool);
impl NoFollow {
    pub fn set(on: bool) -> NoFollow {
        let was = no_follow();
        set_no_follow(on);
        NoFollow(was)
    }
}
impl Drop for NoFollow {
    fn drop(&mut self) {
        set_no_follow(self.0);
    }
}

/// Is it set on this thread? (Work handed to other threads carries it over with `set_no_follow`.)
pub fn no_follow() -> bool {
    NO_FOLLOW.with(|c| c.get())
}

/// A picture written as `write_output` writes, in the format its name asks for (PNG when it doesn't say).
pub fn save_image<P, C>(img: &image::ImageBuffer<P, C>, path: impl AsRef<Path>) -> anyhow::Result<()>
where
    P: image::PixelWithColorType,
    [P::Subpixel]: image::EncodableLayout,
    C: std::ops::Deref<Target = [P::Subpixel]>,
{
    let path = path.as_ref();
    let mut buf = std::io::Cursor::new(Vec::new());
    img.write_to(&mut buf, image::ImageFormat::from_path(path).unwrap_or(image::ImageFormat::Png))?;
    write_output(path, buf.into_inner())?;
    Ok(())
}

/// Write an output file (an export, a report, a picture beside it). For an agent's or a plugin's command the file is
/// opened so that a link put in its place after the path was checked is refused, not written through; the person's
/// own exports write as they always have (through a link to wherever it points).
pub fn write_output(path: impl AsRef<Path>, bytes: impl AsRef<[u8]>) -> std::io::Result<()> {
    let path = path.as_ref();
    if !NO_FOLLOW.with(|c| c.get()) {
        return std::fs::write(path, bytes);
    }
    let mut o = std::fs::OpenOptions::new();
    o.write(true).create(true).truncate(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        o.custom_flags(libc::O_NOFOLLOW);
    }
    #[cfg(not(unix))]
    if std::fs::symlink_metadata(path).is_ok_and(|m| m.file_type().is_symlink()) {
        return Err(std::io::Error::other(format!("{} is a link", path.display())));
    }
    let mut f = o.open(path).map_err(|e| if e.raw_os_error() == Some(libc_eloop()) { std::io::Error::other(format!("{} is a link; it was not written through", path.display())) } else { e })?;
    std::io::Write::write_all(&mut f, bytes.as_ref())
}

/// Write `bytes` beside `path` under a temporary name, then rename it over `path`, so a program watching the
/// file (a renderer's model update) never reads half of it. The temporary file is removed if the write fails.
///
/// The temporary file is always a new one, under a name nothing could have been put at beforehand: it is created
/// exclusively (an existing file or link of that name is never opened, let alone written through) and, where the
/// system has it, without following a link.
pub fn write_output_atomic(path: impl AsRef<Path>, bytes: impl AsRef<[u8]>) -> std::io::Result<()> {
    use std::io::Write;
    static COUNTER: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
    let path = path.as_ref();
    let name = path.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_else(|| "out".into());
    let nanos = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0, |d| d.as_nanos() as u64);
    let mut attempt = 0;
    let (tmp, mut f) = loop {
        let n = COUNTER.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
        let unique = nanos.rotate_left(17) ^ ((&COUNTER as *const _ as usize as u64) << 20) ^ n.wrapping_mul(0x9E37_79B9_7F4A_7C15);
        let tmp = path.with_file_name(format!(".{name}.{unique:016x}.writing"));
        let mut o = std::fs::OpenOptions::new();
        o.write(true).create_new(true);
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            o.custom_flags(libc::O_NOFOLLOW);
        }
        match o.open(&tmp) {
            Ok(f) => break (tmp, f),
            Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists && attempt < 8 => attempt += 1,
            Err(e) => return Err(e),
        }
    };
    if let Err(e) = f.write_all(bytes.as_ref()).and_then(|()| f.flush()) {
        drop(f);
        std::fs::remove_file(&tmp).ok();
        return Err(e);
    }
    drop(f);
    std::fs::rename(&tmp, path).inspect_err(|_| {
        std::fs::remove_file(&tmp).ok();
    })
}

#[cfg(unix)]
fn libc_eloop() -> i32 {
    libc::ELOOP
}
#[cfg(not(unix))]
fn libc_eloop() -> i32 {
    -1
}
