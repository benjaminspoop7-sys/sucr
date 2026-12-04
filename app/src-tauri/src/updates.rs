//! The update path: one small release file, read through the engine's own TLS
//! trust and proxy, compared with the version this build was compiled with; a
//! newer build's installer then downloads inside the app, with progress, and
//! waits for an Install press — nothing replaces this build on its own.
//!
//! Two shapes are read, so the file can be either hand-written or the release
//! JSON GitHub and GitLab answer with:
//!
//! ```json
//! { "version": "0.2.0", "url": "https://host/Sucr_0.2.0_x64-setup.exe" }
//! ```
//!
//! or `{ "tag_name": "v0.2.0", "assets": [{ "browser_download_url": "…" }] }`.

use serde_json::{json, Value};
use std::fs::{self, File};
use std::io::{Read, Write};
use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter};

pub const CURRENT: &str = env!("CARGO_PKG_VERSION");

/// The feed a normal install checks, so the user never types an address. The
/// file is compiled in, which makes moving hosts a one-line edit; a fork can
/// point its build somewhere else with `SUCR_UPDATE_FEED` without touching it.
pub const DEFAULT_FEED: &str = match option_env!("SUCR_UPDATE_FEED") {
    Some(url) => url,
    None => include_str!("../update-feed.txt"),
};

fn default_feed() -> Option<&'static str> {
    let feed = DEFAULT_FEED.trim();
    (!feed.is_empty()).then_some(feed)
}

/// `1.2.3` → (1, 2, 3). Release tags carry a `v` and may carry a suffix; neither
/// changes which build is newer, so both are dropped before the compare.
fn parts(raw: &str) -> Option<(u64, u64, u64)> {
    let head = raw.trim().trim_start_matches(['v', 'V']);
    let head = head.split(['-', '+']).next()?;
    let mut it = head.split('.');
    let a = it.next()?.trim().parse().ok()?;
    let b = it.next().unwrap_or("0").trim().parse().ok()?;
    let c = it.next().unwrap_or("0").trim().parse().ok()?;
    Some((a, b, c))
}

fn newer(latest: &str, current: &str) -> bool {
    match (parts(latest), parts(current)) {
        (Some(l), Some(c)) => l > c,
        _ => false,
    }
}

/// The release JSON as (version, link, notes), in either shape.
fn read_release(body: &str) -> Option<(String, Option<String>, Option<String>)> {
    let doc: Value = serde_json::from_str(body).ok()?;
    let text = |v: &Value, key: &str| {
        v.get(key)
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(str::to_string)
    };
    let version = text(&doc, "version").or_else(|| text(&doc, "tag_name"))?;
    // The first asset that is an installer; a release page also carries the
    // add-on and checksum files, and those are not what the button is for.
    // GitHub sends a list of assets, GitLab an object holding a `links` list,
    // so both containers are read.
    let asset = |doc: &Value| -> Option<String> {
        let assets = doc.get("assets")?;
        let list = if let Some(arr) = assets.as_array() {
            arr.clone()
        } else {
            assets.get("links")?.as_array()?.clone()
        };
        list.iter().find_map(|a| {
            let link = text(a, "browser_download_url")
                .or_else(|| text(a, "url"))
                .or_else(|| text(a, "direct_asset_url"));
            link.filter(|l| l.ends_with("-setup.exe"))
        })
    };
    // A document carrying an assets list is GitHub/GitLab, and its own `url` is
    // the API address of the release document — not a file. Downloading that
    // address saved the release JSON as an installer, so there the list decides
    // and the top-level `url` is never consulted.
    let url = if doc.get("assets").is_some() {
        asset(&doc)
    } else {
        text(&doc, "download").or_else(|| text(&doc, "url"))
    }
    .or_else(|| text(&doc, "html_url"));
    let notes = text(&doc, "notes").or_else(|| text(&doc, "body"));
    Some((version, url, notes))
}

fn link_ok(url: &str) -> bool {
    (url.starts_with("http://") || url.starts_with("https://")) && !url.contains(char::is_whitespace)
}

fn answer(ok: bool, latest: Option<String>, notes: Option<String>, error: Option<String>) -> Value {
    let available = latest.as_deref().map(|l| newer(l, CURRENT)).unwrap_or(false);
    json!({
        "ok": ok,
        "current": CURRENT,
        "latest": latest,
        "available": available,
        "notes": notes,
        "error": error,
    })
}

/// `feed` is the address the user saved, if any; empty or absent means the
/// built-in one, which is the normal path.
pub fn check(feed: Option<&str>) -> Value {
    let Some(feed) = feed.map(str::trim).filter(|f| !f.is_empty()).or(default_feed()) else {
        return answer(false, None, None, Some("This build has no release feed yet.".into()));
    };
    if !link_ok(feed) {
        return answer(false, None, None, Some("The release feed has to be an http or https address.".into()));
    }
    let agent = crate::engine::config_connect(Duration::from_secs(10)).new_agent();
    let body = match agent.get(feed).call() {
        Ok(mut resp) => {
            let status = resp.status().as_u16();
            if !(200..300).contains(&status) {
                // A release host answers 404 until the first release exists, which
                // is a normal state for a new build rather than a broken feed.
                let why = if status == 404 || status == 410 {
                    "No release has been published for this build yet.".to_string()
                } else {
                    format!("The release feed answered {status}.")
                };
                return answer(false, None, None, Some(why));
            }
            match resp.body_mut().read_to_string() {
                Ok(body) => body,
                Err(e) => return answer(false, None, None, Some(format!("The feed stopped halfway: {e}"))),
            }
        }
        Err(e) => return answer(false, None, None, Some(format!("The feed could not be read: {e}"))),
    };
    match read_release(&body) {
        Some((version, url, notes)) => {
            let available = newer(&version, CURRENT);
            let url = url.filter(|u| link_ok(u));
            let error: Option<String> = if available && url.is_none() {
                Some("The feed names a newer build but carries no download link.".into())
            } else {
                None
            };
            json!({
                "ok": error.is_none(),
                "current": CURRENT,
                "latest": version,
                "available": available && url.is_some(),
                "url": url,
                "notes": notes,
                "error": error,
            })
        }
        None => answer(false, None, None, Some("The feed is not a release file Sucr can read.".into())),
    }
}

/// Hands one web address to Windows, which opens it in the default browser.
/// Used by the debug card's issue report; the update card downloads its own
/// installer instead.
pub fn open(url: &str) -> Value {
    if !link_ok(url) {
        return json!({ "ok": false, "current": CURRENT, "available": false,
                       "error": "A download link has to be an http or https address." });
    }
    #[cfg(windows)]
    {
        use windows::core::HSTRING;
        use windows::Win32::UI::Shell::ShellExecuteW;
        use windows::Win32::UI::WindowsAndMessaging::SW_SHOWNORMAL;
        let code = unsafe {
            ShellExecuteW(
                None,
                &HSTRING::from("open"),
                &HSTRING::from(url),
                None,
                None,
                SW_SHOWNORMAL,
            )
        };
        // ShellExecute reports success as anything above 32, never as zero.
        if code.0 as isize > 32 {
            json!({ "ok": true, "current": CURRENT, "available": false })
        } else {
            json!({ "ok": false, "current": CURRENT, "available": false,
                    "error": "Windows could not open that link." })
        }
    }
    #[cfg(not(windows))]
    {
        let _ = url;
        json!({ "ok": false, "current": CURRENT, "available": false,
                "error": "Only the Windows build opens a link." })
    }
}

// ---------------------------------------------------------------------------
// The installer download
//
// The check above only reads a few kilobytes. The installer is a transfer of
// its own: it runs on a worker thread (the IPC door is sync and lives on the
// main thread), reports progress to the page as events, and writes beside the
// database. Cancel and a second Download both reach the thread through the
// flag parked in `ACTIVE` — one installer at a time is the only shape the
// page's single progress bar can honestly show.
// ---------------------------------------------------------------------------

static ACTIVE: Mutex<Option<Arc<AtomicBool>>> = Mutex::new(None);

const CHUNK: usize = 64 * 1024;
/// How often a progress event leaves this process. The page redraws on each
/// one, so a tighter loop would repaint numbers nobody can read.
const TICK: Duration = Duration::from_millis(150);

/// The asset's own name when it is a safe one — GitHub's
/// `Sucr_0.1.3_x64-setup.exe` — so the file is recognisable in Explorer.
/// Anything else gets a fixed name: this string becomes a path under the data
/// directory, and a URL is not a trusted source of path segments.
fn installer_name(url: &str) -> String {
    let path = url.split(['?', '#']).next().unwrap_or(url);
    let last = path.rsplit('/').next().unwrap_or("");
    let safe = last.len() <= 96
        && last.to_ascii_lowercase().ends_with(".exe")
        && last
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '_'));
    if safe {
        last.to_string()
    } else {
        "Sucr-setup.exe".to_string()
    }
}

fn progress(received: u64, total: Option<u64>, speed: f64) -> Value {
    let percent = total
        .filter(|t| *t > 0)
        .map(|t| (received as f64 * 100.0 / t as f64).min(100.0));
    let eta = match (total, speed) {
        (Some(t), s) if s > 1.0 && t > received => Some(((t - received) as f64 / s).ceil() as u64),
        _ => None,
    };
    json!({
        "received": received,
        "total": total,
        "percent": percent,
        "speed": speed.round() as u64,
        "eta": eta,
    })
}

/// Starts the installer download and returns as soon as the thread is up. The
/// answer is the shape the page stores; the bytes and their progress arrive as
/// `update:progress`, `update:done` and `update:error` events.
pub fn download(url: &str, data_dir: &str, app: AppHandle) -> Value {
    if !link_ok(url) {
        return json!({ "ok": false, "error": "A download link has to be an http or https address." });
    }
    let dir = Path::new(data_dir).join("updates");
    if let Err(e) = fs::create_dir_all(&dir) {
        return json!({ "ok": false, "error": format!("The updates folder could not be made: {e}") });
    }
    // One installer is kept: a build nobody installed is not a copy worth
    // carrying forward, and the folder sits inside the app's own data.
    if let Ok(entries) = fs::read_dir(&dir) {
        for entry in entries.flatten() {
            let name = entry.file_name().to_string_lossy().to_ascii_lowercase();
            if name.ends_with(".exe") || name.ends_with(".exe.part") {
                let _ = fs::remove_file(entry.path());
            }
        }
    }
    let name = installer_name(url);
    let target = dir.join(&name);
    let part = dir.join(format!("{name}.part"));
    let cancel = Arc::new(AtomicBool::new(false));
    {
        let mut active = ACTIVE
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        if let Some(older) = active.replace(Arc::clone(&cancel)) {
            older.store(true, Ordering::SeqCst);
        }
    }
    let shown = target.display().to_string();
    let announced = shown.clone();
    let url = url.to_string();
    let worker = Arc::clone(&cancel);
    std::thread::spawn(move || {
        let outcome = fetch(&url, &part, &worker, &app);
        // Only this run may clear the slot: a newer Download may already own it.
        {
            let mut active = ACTIVE
                .lock()
                .unwrap_or_else(|poisoned| poisoned.into_inner());
            if active
                .as_ref()
                .is_some_and(|flag| Arc::ptr_eq(flag, &worker))
            {
                *active = None;
            }
        }
        if worker.load(Ordering::SeqCst) {
            let _ = fs::remove_file(&part);
            let _ = app.emit(
                "update:error",
                json!({ "cancelled": true, "error": "The download was cancelled." }),
            );
            return;
        }
        match outcome {
            Ok(bytes) => {
                let saved = match fs::remove_file(&target) {
                    Ok(()) => Ok(()),
                    Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
                    Err(e) => Err(e),
                }
                .and_then(|()| fs::rename(&part, &target));
                match saved {
                    Ok(()) => {
                        let _ = app.emit("update:done", json!({ "path": announced, "bytes": bytes }));
                    }
                    Err(e) => {
                        let _ = fs::remove_file(&part);
                        let _ = app.emit(
                            "update:error",
                            json!({ "error": format!("The installer could not be saved: {e}") }),
                        );
                    }
                }
            }
            Err(error) => {
                let _ = fs::remove_file(&part);
                let _ = app.emit("update:error", json!({ "error": error }));
            }
        }
    });
    json!({ "ok": true, "path": shown })
}

/// Stops the run in `ACTIVE`, if there is one. The worker answers with its own
/// `update:error` event, so this only flips the flag.
pub fn cancel() -> Value {
    let active = ACTIVE
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner());
    if let Some(flag) = active.as_ref() {
        flag.store(true, Ordering::SeqCst);
    }
    json!({ "ok": true })
}

fn fetch(url: &str, part: &Path, cancel: &AtomicBool, app: &AppHandle) -> Result<u64, String> {
    let agent = crate::engine::config_connect(Duration::from_secs(15)).new_agent();
    let resp = agent
        .get(url)
        .call()
        .map_err(|e| format!("The download could not start: {e}"))?;
    let status = resp.status().as_u16();
    if !(200..300).contains(&status) {
        return Err(format!("The download link answered {status}."));
    }
    let total = resp
        .headers()
        .get("content-length")
        .and_then(|v| v.to_str().ok())
        .and_then(|v| v.trim().parse::<u64>().ok());
    let mut file =
        File::create(part).map_err(|e| format!("The installer file could not be opened: {e}"))?;
    let mut body = resp.into_body();
    let mut reader = body.as_reader();
    let mut buf = vec![0u8; CHUNK];
    let mut received: u64 = 0;
    let mut speed = 0f64;
    let mut window_at = Instant::now();
    let mut window_bytes: u64 = 0;
    let mut said = Instant::now() - TICK;
    loop {
        if cancel.load(Ordering::SeqCst) {
            return Err("The download was cancelled.".into());
        }
        let n = reader
            .read(&mut buf)
            .map_err(|e| format!("The download stopped halfway: {e}"))?;
        if n == 0 {
            break;
        }
        file.write_all(&buf[..n])
            .map_err(|e| format!("A byte could not be written to disk: {e}"))?;
        received += n as u64;
        window_bytes += n as u64;
        if said.elapsed() >= TICK {
            let secs = window_at.elapsed().as_secs_f64().max(0.001);
            let now = window_bytes as f64 / secs;
            speed = if speed <= 0.0 { now } else { speed * 0.6 + now * 0.4 };
            window_at = Instant::now();
            window_bytes = 0;
            said = Instant::now();
            let _ = app.emit("update:progress", progress(received, total, speed));
        }
    }
    file.flush()
        .map_err(|e| format!("The installer file could not be closed: {e}"))?;
    // A feed mistake must not reach ShellExecute as a "16-bit application": an
    // installer is a Windows image, so its first two bytes are MZ. Anything
    // else (JSON, an HTML page, a redirect snippet) is refused here, with the
    // file already removed by the caller.
    let mut head = [0u8; 2];
    let magic = File::open(part).and_then(|mut f| f.read_exact(&mut head));
    if magic.is_err() || &head != b"MZ" {
        return Err("The download link did not serve an installer.".into());
    }
    let _ = app.emit("update:progress", progress(received, total, speed));
    Ok(received)
}

/// Runs a downloaded installer and steps out of its way: the setup replaces
/// this exe, which cannot happen while it is running. The path is checked
/// against the updates folder, so this can only run what the download wrote.
pub fn install(path: &str, data_dir: &str, app: &AppHandle) -> Value {
    let dir = Path::new(data_dir).join("updates");
    let under = fs::canonicalize(&dir).unwrap_or(dir);
    let file = match fs::canonicalize(path) {
        Ok(file) => file,
        Err(e) => {
            return json!({ "ok": false, "error": format!("The downloaded installer is gone: {e}") })
        }
    };
    if !file.starts_with(&under) || !file.to_string_lossy().to_ascii_lowercase().ends_with(".exe") {
        return json!({ "ok": false, "error": "That file is not an installer Sucr downloaded." });
    }
    match crate::pick::open(&file) {
        Ok(()) => {
            let app = app.clone();
            std::thread::spawn(move || {
                std::thread::sleep(Duration::from_millis(800));
                app.exit(0);
            });
            json!({ "ok": true })
        }
        Err(code) => json!({
            "ok": false,
            "error": format!("Windows could not start the installer (code {code})."),
        }),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_tag_with_a_v_and_a_suffix_still_compares() {
        assert!(newer("v0.2.0", "0.1.0"));
        assert!(newer("0.1.10", "0.1.9"));
        assert!(newer("1.0.0-beta.1", "0.9.9"));
        assert!(!newer("0.1.0", "0.1.0"));
        assert!(!newer("v0.0.9", "0.1.0"));
        assert!(!newer("latest", "0.1.0"));
    }

    #[test]
    fn both_release_shapes_read() {
        let own = read_release(
            r#"{"version":"0.4.0","url":"https://h/x/Sucr_0.4.0_x64-setup.exe","notes":"a"}"#,
        )
        .unwrap();
        assert_eq!(own.0, "0.4.0");
        assert_eq!(own.1.as_deref(), Some("https://h/x/Sucr_0.4.0_x64-setup.exe"));

        let gh = read_release(
            r#"{"tag_name":"v0.5.0","body":"b","assets":[
                 {"name":"addon.zip","browser_download_url":"https://h/x/theme.zip"},
                 {"name":"Sucr_0.5.0_x64-setup.exe","browser_download_url":"https://h/x/Sucr_0.5.0_x64-setup.exe"}]}"#,
        )
        .unwrap();
        assert_eq!(gh.0, "v0.5.0");
        assert_eq!(gh.1.as_deref(), Some("https://h/x/Sucr_0.5.0_x64-setup.exe"));

        let gl = read_release(
            r#"{"tag_name":"v0.6.0","assets":{"links":[{"name":"setup","url":"https://g/-/x/Sucr_0.6.0_x64-setup.exe"}]}}"#,
        )
        .unwrap();
        assert_eq!(gl.1.as_deref(), Some("https://g/-/x/Sucr_0.6.0_x64-setup.exe"));

        assert!(read_release("{}").is_none());
        assert!(read_release("<html>").is_none());
    }

    #[test]
    fn a_release_documents_own_url_is_never_the_file() {
        // The GitHub API's release object carries `url` — the address of the
        // document itself. Downloading it saved 4 KiB of JSON as an installer
        // (Windows then called it a 16-bit application). The assets list decides.
        let gh = read_release(
            r#"{"tag_name":"v0.1.4","url":"https://api.github.com/repos/o/r/releases/1",
                 "assets":[{"name":"Sucr_0.1.4_x64-setup.exe",
                            "browser_download_url":"https://h/x/Sucr_0.1.4_x64-setup.exe"}]}"#,
        )
        .unwrap();
        assert_eq!(gh.1.as_deref(), Some("https://h/x/Sucr_0.1.4_x64-setup.exe"));
        // No installer asset: the release page is the next best answer, never
        // the API document.
        let bare = read_release(
            r#"{"tag_name":"v0.1.4","url":"https://api.github.com/repos/o/r/releases/1",
                 "html_url":"https://github.com/o/r/releases/tag/v0.1.4","assets":[]}"#,
        )
        .unwrap();
        assert_eq!(bare.1.as_deref(), Some("https://github.com/o/r/releases/tag/v0.1.4"));
    }

    /// The built-in feed is what the button uses with no saved setting, so it has
    /// to be absent (a build with no host yet) or a real http address — never
    /// something the request would refuse later.
    #[test]
    fn the_built_in_feed_is_absent_or_an_http_address() {
        match default_feed() {
            None => {}
            Some(url) => assert!(link_ok(url), "built-in feed is not a web address: {url}"),
        }
    }

    /// The asset name becomes a file under the updates folder, so only a plain
    /// release-style name may travel; anything with a separator, an escape or no
    /// `.exe` ending falls back to a fixed one.
    #[test]
    fn only_a_plain_installer_name_is_kept() {
        assert_eq!(
            installer_name("https://github.com/o/r/releases/download/v0.1.3/Sucr_0.1.3_x64-setup.exe"),
            "Sucr_0.1.3_x64-setup.exe"
        );
        assert_eq!(
            installer_name("https://h/x/Sucr_0.2.0_x64-setup.exe?token=a#b"),
            "Sucr_0.2.0_x64-setup.exe"
        );
        // Only the last segment is ever used, so traversal segments cannot
        // escape the folder — the name that survives is a plain one.
        assert_eq!(installer_name("https://h/x/../../evil.exe"), "evil.exe");
        assert_eq!(installer_name("https://h/x/setup%2F..%2Fevil.exe"), "Sucr-setup.exe");
        assert_eq!(installer_name("https://h/x/file.zip"), "Sucr-setup.exe");
        assert_eq!(installer_name("https://h/"), "Sucr-setup.exe");
    }

    /// Percent, speed and the remaining time only exist when the server said
    /// how long the file is; a bare stream still reports bytes received.
    #[test]
    fn progress_reports_what_it_can() {
        let p = progress(512, Some(2048), 1024.0);
        assert_eq!(p["percent"], 25.0);
        assert_eq!(p["eta"], 2);
        assert_eq!(p["speed"], 1024);
        let bare = progress(512, None, 0.0);
        assert!(bare["percent"].is_null());
        assert!(bare["eta"].is_null());
    }

    #[test]
    fn a_feed_that_is_not_a_web_address_is_refused_before_any_request() {
        // No `check(None)` here: that reads the built-in feed, and this test must
        // not reach the network. An unusable address covers the refusal path.
        let v = check(Some("file:///C:/feed.json"));
        assert_eq!(v["ok"], false);
        let v = check(Some("feed.json"));
        assert_eq!(v["ok"], false);
        assert_eq!(v["current"], CURRENT);
        let v = open("javascript:alert(1)");
        assert_eq!(v["ok"], false);
    }
}
