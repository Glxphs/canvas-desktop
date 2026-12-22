//! HKUST lecture recordings (rvcmedia.ust.hk): sign-in, stream lookup and download.
//!
//! Canvas pages embed rvcmedia's own player. The app plays the underlying HLS stream
//! in its own player instead: the stream URL is read from rvcmedia's Play page using
//! the webview's rvcmedia login (cookies never leave Rust), and downloads fetch the
//! same stream's segments and remux them to MP4 with ffmpeg.

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, LazyLock, Mutex};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use futures_util::StreamExt;
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager, WebviewUrl, WebviewWindow, WebviewWindowBuilder};
use tokio::io::AsyncWriteExt;
use tokio::sync::Semaphore;
use url::Url;

use crate::api::client::TransferProgress;
use crate::error::AppError;

const VIDEO_HOST: &str = "rvcmedia.ust.hk";
const SIGNIN_LABEL: &str = "video-signin";
const AUTH_COOKIE: &str = ".AspNet.ApplicationCookie";
/// Error text the frontend recognises to run the sign-in flow and retry.
const SIGNIN_REQUIRED: &str = "VIDEO_SIGNIN_REQUIRED";
const DESKTOP_USER_AGENT: &str =
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

/// Cache resolved stream URLs briefly so playback + subtitles + slide sync don't
/// hammer rvcmedia.ust.hk/Media/Play for the same recording.
const STREAM_CACHE_TTL: Duration = Duration::from_secs(90);

struct CachedStream {
    url: Url,
    fetched_at: Instant,
}

static STREAM_CACHE: LazyLock<Mutex<HashMap<String, CachedStream>>> =
    LazyLock::new(Default::default);

/// Limit concurrent `/Media/Play` lookups so pages with many embedded lectures
/// don't trigger IIS/RVC rate limits or connection resets.
static RESOLVE_LIMIT: LazyLock<Semaphore> = LazyLock::new(|| Semaphore::new(2));

static NO_REDIRECT_HTTP: LazyLock<reqwest::Client> = LazyLock::new(|| {
    reqwest::Client::builder()
        .redirect(reqwest::redirect::Policy::none())
        .user_agent(DESKTOP_USER_AGENT)
        .connect_timeout(Duration::from_secs(12))
        .timeout(Duration::from_secs(20))
        .build()
        .expect("rvc no-redirect http client")
});

fn video_origin() -> Url {
    Url::parse(&format!("https://{VIDEO_HOST}/")).expect("static URL")
}

/// rvcmedia media ids look like `26FA_COMP3511-L1_260903_eSksUEdegz`.
pub(crate) fn valid_media_path(path: &str) -> bool {
    !path.is_empty()
        && path.len() <= 160
        && path
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-')
}

/// Value of `var <name> = '<value>'` or `var <name> = "<value>"` in the Play page's inline script.
fn js_string_var<'a>(html: &'a str, name: &str) -> Option<&'a str> {
    let needle = format!("var {name}");
    let mut search_from = 0;
    while let Some(rel) = html[search_from..].find(&needle) {
        let after_name = search_from + rel + needle.len();
        let rest = &html[after_name..];
        // Ensure identifier boundary (not a prefix of another variable name).
        if rest
            .chars()
            .next()
            .is_some_and(|c| c.is_ascii_alphanumeric() || c == '_' || c == '$')
        {
            search_from = after_name;
            continue;
        }
        let after_ws = rest.trim_start();
        if let Some(after_eq) = after_ws.strip_prefix('=') {
            let val = after_eq.trim_start();
            let quote = val.chars().next()?;
            if quote == '\'' || quote == '"' {
                let inner = &val[quote.len_utf8()..];
                let end = inner.find(quote)?;
                return Some(&inner[..end]);
            }
        }
        search_from = after_name;
    }
    None
}

/// The HLS URL from a signed-in Play page; only https on an HKUST host is accepted.
fn stream_url_from_play_page(html: &str) -> Option<Url> {
    let server = js_string_var(html, "streamingServer")?.trim();
    let stream = js_string_var(html, "streamingUrl")?.trim().trim_start_matches('/');
    if server.is_empty() || stream.is_empty() {
        return None;
    }
    let raw = if server.starts_with("https://") || server.starts_with("http://") {
        format!("{}/{}", server.trim_end_matches('/'), stream)
    } else {
        format!("https://{server}/{stream}")
    };
    let url = Url::parse(&raw).ok()?;
    let host = url.host_str()?;
    (url.scheme() == "https" && (host == "ust.hk" || host.ends_with(".ust.hk"))).then_some(url)
}

/// Checks if an HTTP 200 HTML response from rvcmedia is actually a login/SSO bounce page.
fn looks_like_login_page(html: &str) -> bool {
    let lower = html.to_ascii_lowercase();
    lower.contains("cas.ust.hk/cas/login")
        || lower.contains("/account/login")
        || lower.contains("login.microsoftonline.com")
        || (lower.contains("<title>") && lower.contains("sign in"))
}

/// Extracts a concise diagnostic message if rvcmedia returned an error page instead of a player.
fn diagnose_rvc_html(html: &str) -> String {
    let lower = html.to_ascii_lowercase();
    if lower.contains("access denied")
        || lower.contains("not authorized")
        || lower.contains("do not have permission")
        || lower.contains("unauthorized")
    {
        return "RVC denied access to this recording (you may need to enroll or re-sign in)."
            .into();
    }
    if lower.contains("not found") || lower.contains("does not exist") || lower.contains("invalid")
    {
        return "This recording could not be found on RVC.".into();
    }
    if let Some(start) = lower.find("<title>") {
        let content = &html[start + 7..];
        if let Some(end) = content.to_ascii_lowercase().find("</title>") {
            let title = content[..end].trim();
            if !title.is_empty() && title.len() <= 100 && !title.eq_ignore_ascii_case("rvc") {
                return format!("RVC did not provide a stream ({title}).");
            }
        }
    }
    "This recording is not available from RVC right now.".into()
}

/// Returns true if a cached stream URL is still fresh and its `rvctokenendtime` isn't near expiry.
fn is_cached_stream_fresh(entry: &CachedStream) -> bool {
    if entry.fetched_at.elapsed() >= STREAM_CACHE_TTL {
        return false;
    }
    if let Some((_, end_str)) = entry
        .url
        .query_pairs()
        .find(|(k, _)| k.eq_ignore_ascii_case("rvctokenendtime"))
    {
        if let Ok(end_ts) = end_str.parse::<u64>() {
            let now = SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .map(|d| d.as_secs())
                .unwrap_or(0);
            if now + 60 >= end_ts {
                return false;
            }
        }
    }
    true
}

/// From a master playlist, the variant URI with the highest BANDWIDTH.
fn best_variant(master: &str) -> Option<String> {
    let mut best: Option<(u64, String)> = None;
    let mut lines = master.lines().map(str::trim);
    while let Some(line) = lines.next() {
        let Some(attrs) = line.strip_prefix("#EXT-X-STREAM-INF:") else {
            continue;
        };
        let bandwidth = attrs
            .split(',')
            .find_map(|a| a.strip_prefix("BANDWIDTH="))
            .and_then(|v| v.parse::<u64>().ok())
            .unwrap_or(0);
        let Some(uri) = lines.by_ref().find(|l| !l.is_empty() && !l.starts_with('#')) else {
            break;
        };
        if best.as_ref().is_none_or(|(b, _)| bandwidth > *b) {
            best = Some((bandwidth, uri.to_string()));
        }
    }
    best.map(|(_, uri)| uri)
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
pub struct HlsSegment {
    pub index: usize,
    pub url: String,
    pub start: f64,
    pub duration: f64,
}

#[derive(Clone, Debug)]
pub struct HlsTimeline {
    pub segments: Vec<HlsSegment>,
    pub total_duration: f64,
}

/// Segment URLs + `#EXTINF` timing of a media playlist, resolved against the playlist's URL.
pub(crate) fn parse_media_playlist(playlist: &str, base: &Url) -> Result<HlsTimeline, AppError> {
    if playlist
        .lines()
        .any(|l| l.starts_with("#EXT-X-KEY") && !l.contains("METHOD=NONE"))
    {
        return Err(AppError::Other(
            "This video is encrypted and cannot be downloaded.".into(),
        ));
    }
    let mut segments = Vec::new();
    let mut pending_duration: Option<f64> = None;
    let mut cursor = 0.0_f64;

    for raw in playlist.lines() {
        let line = raw.trim();
        if line.is_empty() {
            continue;
        }
        if let Some(rest) = line.strip_prefix("#EXTINF:") {
            let num = rest.split(',').next().unwrap_or("").trim();
            if let Ok(d) = num.parse::<f64>() {
                if d.is_finite() && d > 0.0 {
                    pending_duration = Some(d);
                }
            }
            continue;
        }
        if line.starts_with('#') {
            continue;
        }
        let resolved = base.join(line)?;
        let duration = pending_duration.take().unwrap_or(10.0);
        let index = segments.len();
        segments.push(HlsSegment {
            index,
            url: resolved.to_string(),
            start: cursor,
            duration,
        });
        cursor += duration;
    }

    if segments.is_empty() {
        return Err(AppError::Other("The video playlist is empty.".into()));
    }
    Ok(HlsTimeline {
        segments,
        total_duration: cursor,
    })
}

/// Segment URLs of a media playlist, resolved against the playlist's own URL.
fn media_segments(playlist: &str, base: &Url) -> Result<Vec<Url>, AppError> {
    let timeline = parse_media_playlist(playlist, base)?;
    timeline
        .segments
        .into_iter()
        .map(|s| Url::parse(&s.url).map_err(AppError::from))
        .collect()
}

/// Reads the webview's rvcmedia cookies as `(auth_cookie_value, full_cookie_header)`.
/// Must NOT run on the main thread (WebView2 cookie calls deadlock there).
fn read_rvc_cookies(w: &WebviewWindow) -> Option<(Option<String>, String)> {
    let cs = w.cookies_for_url(video_origin()).ok()?;
    let auth = cs
        .iter()
        .find(|c| c.name() == AUTH_COOKIE)
        .map(|c| c.value().to_string());
    let header = cs
        .iter()
        .map(|c| format!("{}={}", c.name(), c.value()))
        .collect::<Vec<_>>()
        .join("; ");
    Some((auth, header))
}

/// Probes `rvcmedia.ust.hk/Account/SignInConfirmed` with the current cookies to confirm
/// the `.AspNet.ApplicationCookie` is actually accepted (not stale/expired).
async fn verify_rvc_session_cookie(cookie_header: &str) -> bool {
    let Ok(url) = Url::parse(&format!("https://{VIDEO_HOST}/Account/SignInConfirmed")) else {
        return false;
    };
    let Ok(resp) = NO_REDIRECT_HTTP
        .get(url)
        .header(reqwest::header::COOKIE, cookie_header)
        .send()
        .await
    else {
        return false;
    };
    resp.status().is_success()
}

/// Looks up the current (time-limited) HLS URL for a recording.
async fn resolve_stream_inner(
    window: &WebviewWindow,
    path: &str,
    force_refresh: bool,
) -> Result<Url, AppError> {
    if !valid_media_path(path) {
        return Err(AppError::Other("Invalid video id".into()));
    }

    if !force_refresh {
        if let Ok(cache) = STREAM_CACHE.lock() {
            if let Some(entry) = cache.get(path) {
                if is_cached_stream_fresh(entry) {
                    return Ok(entry.url.clone());
                }
            }
        }
    }

    let _permit = RESOLVE_LIMIT
        .acquire()
        .await
        .map_err(|e| AppError::Other(e.to_string()))?;

    // Re-check cache after waiting on the semaphore (another caller may have populated it).
    if !force_refresh {
        if let Ok(cache) = STREAM_CACHE.lock() {
            if let Some(entry) = cache.get(path) {
                if is_cached_stream_fresh(entry) {
                    return Ok(entry.url.clone());
                }
            }
        }
    }

    let w = window.clone();
    let cookie_info = tauri::async_runtime::spawn_blocking(move || read_rvc_cookies(&w))
        .await
        .map_err(|e| AppError::Other(e.to_string()))?;
    let Some((Some(_auth_val), cookie_header)) = cookie_info else {
        return Err(AppError::Other(SIGNIN_REQUIRED.into()));
    };

    let mut play = Url::parse(&format!("https://{VIDEO_HOST}/Media/Play"))?;
    play.query_pairs_mut().append_pair("path", path);

    // Retry transient network or 5xx IIS errors up to 3 times.
    let mut attempt = 0u32;
    let html = loop {
        attempt += 1;
        let sent = NO_REDIRECT_HTTP
            .get(play.clone())
            .header(reqwest::header::COOKIE, &cookie_header)
            .header(reqwest::header::REFERER, format!("https://{VIDEO_HOST}/"))
            .send()
            .await;

        match sent {
            Ok(resp) => {
                let status = resp.status();
                if status.is_redirection()
                    || status == reqwest::StatusCode::UNAUTHORIZED
                    || status == reqwest::StatusCode::FORBIDDEN
                {
                    if let Ok(mut cache) = STREAM_CACHE.lock() {
                        cache.remove(path);
                    }
                    return Err(AppError::Other(SIGNIN_REQUIRED.into()));
                }
                if status.is_server_error() && attempt < 3 {
                    tokio::time::sleep(Duration::from_millis(450 * attempt as u64)).await;
                    continue;
                }
                if !status.is_success() {
                    return Err(AppError::Other(format!(
                        "RVC returned HTTP {} while loading this recording.",
                        status.as_u16()
                    )));
                }
                break resp.text().await?;
            }
            Err(e) if attempt < 3 => {
                let _ = e;
                tokio::time::sleep(Duration::from_millis(450 * attempt as u64)).await;
            }
            Err(e) => {
                return Err(AppError::Other(format!(
                    "Could not reach RVC ({VIDEO_HOST}): {e}"
                )));
            }
        }
    };

    if let Some(url) = stream_url_from_play_page(&html) {
        if let Ok(mut cache) = STREAM_CACHE.lock() {
            if cache.len() > 64 {
                cache.retain(|_, v| is_cached_stream_fresh(v));
            }
            cache.insert(
                path.to_string(),
                CachedStream {
                    url: url.clone(),
                    fetched_at: Instant::now(),
                },
            );
        }
        return Ok(url);
    }

    if looks_like_login_page(&html) {
        return Err(AppError::Other(SIGNIN_REQUIRED.into()));
    }

    Err(AppError::Other(diagnose_rvc_html(&html)))
}

async fn resolve_stream(window: &WebviewWindow, path: &str) -> Result<Url, AppError> {
    resolve_stream_inner(window, path, false).await
}

#[tauri::command]
pub async fn resolve_video_stream(
    window: WebviewWindow,
    path: String,
    force_refresh: Option<bool>,
) -> Result<String, AppError> {
    Ok(resolve_stream_inner(&window, &path, force_refresh.unwrap_or(false))
        .await?
        .to_string())
}

/// Signs in to rvcmedia in a hidden window (HKUST CAS SSO usually completes silently);
/// the window is shown only if a login page needs user input. Verifies that the
/// resulting `.AspNet.ApplicationCookie` is genuinely accepted (not stale/expired)
/// before emitting `video-session-ready`.
#[tauri::command]
pub async fn sign_in_video_service(
    app: AppHandle,
    window: WebviewWindow,
    force_interactive: Option<bool>,
) -> Result<(), AppError> {
    let interactive = force_interactive.unwrap_or(false);
    if let Some(existing) = app.get_webview_window(SIGNIN_LABEL) {
        if interactive {
            let _ = existing.show();
            let _ = existing.set_focus();
        }
        return Ok(());
    }

    // Clear stale stream cache whenever a fresh sign-in starts.
    if let Ok(mut cache) = STREAM_CACHE.lock() {
        cache.clear();
    }

    // Snapshot any existing (possibly expired) cookie value so we never mistake it for a fresh login.
    let w_snap = window.clone();
    let prev_auth_cookie = tauri::async_runtime::spawn_blocking(move || {
        read_rvc_cookies(&w_snap).and_then(|(auth, _)| auth)
    })
    .await
    .ok()
    .flatten();

    // If interactive re-login was requested, navigate through /Account/Login directly.
    let start_url = if interactive {
        format!("https://{VIDEO_HOST}/Account/Login?ReturnUrl=%2FAccount%2FSignInConfirmed")
    } else {
        format!("https://{VIDEO_HOST}/Account/SignInConfirmed")
    };
    let start = Url::parse(&start_url)?;

    let done = Arc::new(AtomicBool::new(false));
    let closed_early = done.clone();
    let load_gen = Arc::new(AtomicU64::new(0));
    let handle = app.clone();
    let prev_cookie_arc = Arc::new(prev_auth_cookie);

    let signin_window = WebviewWindowBuilder::new(&app, SIGNIN_LABEL, WebviewUrl::External(start))
        .title("Sign in to HKUST videos (RVC)")
        .inner_size(520.0, 700.0)
        .center()
        .visible(interactive)
        .on_page_load(move |w, payload| {
            if payload.event() != tauri::webview::PageLoadEvent::Finished {
                return;
            }
            if done.load(Ordering::SeqCst) {
                return;
            }
            let my_gen = load_gen.fetch_add(1, Ordering::SeqCst) + 1;
            let url = payload.url().clone();
            let host_is_rvc = url.host_str() == Some(VIDEO_HOST);
            let path_lower = url.path().to_ascii_lowercase();
            let is_login_or_error = path_lower.starts_with("/account/login")
                || path_lower.starts_with("/account/error")
                || path_lower.starts_with("/error")
                || path_lower.starts_with("/signin-");
            let looks_landed = host_is_rvc && !is_login_or_error;

            let done_c = done.clone();
            let load_gen_c = load_gen.clone();
            let prev_cookie_c = prev_cookie_arc.clone();

            tauri::async_runtime::spawn(async move {
                if looks_landed {
                    // Brief pause so WebView2 flushes Set-Cookie into the shared profile.
                    tokio::time::sleep(Duration::from_millis(180)).await;
                    let w_read = w.clone();
                    let cookie_info =
                        tauri::async_runtime::spawn_blocking(move || read_rvc_cookies(&w_read))
                            .await
                            .ok()
                            .flatten();

                    if let Some((Some(auth_val), cookie_header)) = cookie_info {
                        let changed = prev_cookie_c.as_deref() != Some(auth_val.as_str());
                        let valid = if changed {
                            true
                        } else {
                            // Cookie value didn't change — probe server to confirm it isn't expired!
                            verify_rvc_session_cookie(&cookie_header).await
                        };
                        if valid {
                            if !done_c.swap(true, Ordering::SeqCst) {
                                let _ = w.app_handle().emit("video-session-ready", true);
                                let _ = w.close();
                            }
                            return;
                        }
                    }
                }

                // Wait to see if SSO auto-redirects to another hop before showing the window.
                tokio::time::sleep(Duration::from_millis(1800)).await;
                if !done_c.load(Ordering::SeqCst) && load_gen_c.load(Ordering::SeqCst) == my_gen {
                    let _ = w.show();
                    let _ = w.set_focus();
                }
            });
        })
        .build()?;

    // If user closes the window manually, check once whether they actually succeeded first.
    let main_w = window.clone();
    signin_window.on_window_event(move |event| {
        if matches!(event, tauri::WindowEvent::Destroyed)
            && !closed_early.swap(true, Ordering::SeqCst)
        {
            let h = handle.clone();
            let mw = main_w.clone();
            tauri::async_runtime::spawn(async move {
                let cookie_info =
                    tauri::async_runtime::spawn_blocking(move || read_rvc_cookies(&mw))
                        .await
                        .ok()
                        .flatten();
                let ok = match cookie_info {
                    Some((Some(_), header)) => verify_rvc_session_cookie(&header).await,
                    _ => false,
                };
                let _ = h.emit("video-session-ready", ok);
            });
        }
    });
    Ok(())
}

async fn fetch_bytes(client: &reqwest::Client, url: Url) -> Result<Vec<u8>, AppError> {
    let mut attempt = 0;
    loop {
        attempt += 1;
        let result = async {
            Ok::<_, reqwest::Error>(
                client
                    .get(url.clone())
                    .send()
                    .await?
                    .error_for_status()?
                    .bytes()
                    .await?
                    .to_vec(),
            )
        }
        .await;
        match result {
            Ok(b) => return Ok(b),
            Err(e) if attempt >= 4 => return Err(e.into()),
            Err(_) => tokio::time::sleep(Duration::from_millis(500 * attempt)).await,
        }
    }
}

async fn fetch_text(client: &reqwest::Client, url: Url) -> Result<String, AppError> {
    let bytes = fetch_bytes(client, url).await?;
    Ok(String::from_utf8_lossy(&bytes).into_owned())
}

fn emit_progress(app: &AppHandle, id: &str, bytes: u64, total: Option<u64>, stage: &str) {
    let _ = app.emit(
        "download:progress",
        TransferProgress {
            id: id.to_string(),
            bytes,
            total,
            stage: stage.into(),
        },
    );
}

/// ffmpeg shipped next to the app executable, else one on PATH.
pub(crate) fn ffmpeg_command() -> tokio::process::Command {
    let bundled = std::env::current_exe()
        .ok()
        .and_then(|exe| exe.parent().map(|d| d.join("ffmpeg.exe")))
        .filter(|p| p.exists());
    let mut cmd = tokio::process::Command::new(bundled.unwrap_or_else(|| PathBuf::from("ffmpeg")));
    // Stopping the transfer drops this future, which must also end ffmpeg.
    cmd.kill_on_drop(true);
    #[cfg(windows)]
    {
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    cmd
}

/// Rewraps the downloaded MPEG-TS stream as MP4 without re-encoding.
async fn remux_to_mp4(src: &Path, dest: &Path) -> Result<(), AppError> {
    let out = ffmpeg_command()
        .args(["-y", "-loglevel", "error", "-i"])
        .arg(src)
        .args([
            "-map",
            "0",
            "-c",
            "copy",
            "-bsf:a",
            "aac_adtstoasc",
            "-movflags",
            "+faststart",
            "-f",
            "mp4",
        ])
        .arg(dest)
        .output()
        .await
        .map_err(|e| AppError::Other(format!("ffmpeg is not available: {e}")))?;
    if out.status.success() {
        Ok(())
    } else {
        let _ = tokio::fs::remove_file(dest).await;
        let err = String::from_utf8_lossy(&out.stderr);
        Err(AppError::Other(format!(
            "MP4 conversion failed: {}",
            err.lines().last().unwrap_or("unknown error")
        )))
    }
}

/// Resolves the timed HLS media playlist for a lecture recording.
pub(crate) async fn resolve_hls_timeline(
    window: &WebviewWindow,
    path: &str,
) -> Result<HlsTimeline, AppError> {
    let client = reqwest::Client::builder()
        .user_agent(DESKTOP_USER_AGENT)
        .connect_timeout(Duration::from_secs(20))
        .timeout(Duration::from_secs(60))
        .build()?;

    let mut force_refresh = false;
    for attempt in 0..2 {
        let stream = resolve_stream_inner(window, path, force_refresh).await?;
        let mut playlist_url = stream;
        match fetch_text(&client, playlist_url.clone()).await {
            Ok(mut playlist) => {
                if let Some(variant) = best_variant(&playlist) {
                    playlist_url = playlist_url.join(&variant)?;
                    playlist = fetch_text(&client, playlist_url.clone()).await?;
                }
                return parse_media_playlist(&playlist, &playlist_url);
            }
            Err(_) if attempt == 0 => {
                // Cached token may have just expired: bypass cache and retry once.
                force_refresh = true;
            }
            Err(e) => return Err(e),
        }
    }
    unreachable!()
}

/// Shared on-disk cache folder for a recording's downloaded HLS `.ts` segments so
/// live transcription and slide matching don't download the same segment twice.
pub(crate) fn lecture_segment_cache_dir(app: &AppHandle, path: &str) -> Result<PathBuf, AppError> {
    Ok(app
        .path()
        .app_cache_dir()
        .map_err(|e| AppError::Other(e.to_string()))?
        .join("lecture-segments")
        .join(path))
}

/// Ensures HLS segment `seg` is cached on disk and returns its local file path.
/// Uses atomic `.part` rename so concurrent readers (transcription + slide matcher)
/// never observe a half-written segment.
pub(crate) async fn ensure_hls_segment_cached(
    app: &AppHandle,
    client: &reqwest::Client,
    media_path: &str,
    seg: &HlsSegment,
) -> Result<PathBuf, AppError> {
    let dir = lecture_segment_cache_dir(app, media_path)?;
    let dest = dir.join(format!("seg_{:05}.ts", seg.index));
    if tokio::fs::metadata(&dest)
        .await
        .map(|m| m.len() > 0)
        .unwrap_or(false)
    {
        return Ok(dest);
    }
    tokio::fs::create_dir_all(&dir).await?;
    let url = Url::parse(&seg.url)?;
    let bytes = fetch_bytes(client, url).await?;
    let part = dir.join(format!(
        "seg_{:05}.{}.part",
        seg.index,
        uuid::Uuid::new_v4().simple()
    ));
    tokio::fs::write(&part, &bytes).await?;
    // Ignore rename race if another task wrote the same segment concurrently.
    if tokio::fs::rename(&part, &dest).await.is_err() {
        let _ = tokio::fs::remove_file(&part).await;
        if !tokio::fs::metadata(&dest)
            .await
            .map(|m| m.len() > 0)
            .unwrap_or(false)
        {
            tokio::fs::write(&dest, &bytes).await?;
        }
    }
    Ok(dest)
}

/// Fetches every segment of the recording into `part` (MPEG-TS), in order.
/// `progress(bytes, estimated_total)` is called after each segment.
pub(crate) async fn download_segments(
    window: &WebviewWindow,
    path: &str,
    part: &Path,
    progress: impl Fn(u64, u64),
) -> Result<u64, AppError> {
    let stream = resolve_stream(window, path).await?;
    let client = reqwest::Client::builder()
        .user_agent(DESKTOP_USER_AGENT)
        .connect_timeout(Duration::from_secs(20))
        .timeout(Duration::from_secs(120))
        .build()?;

    let mut playlist_url = stream;
    let mut playlist = fetch_text(&client, playlist_url.clone()).await?;
    if let Some(variant) = best_variant(&playlist) {
        playlist_url = playlist_url.join(&variant)?;
        playlist = fetch_text(&client, playlist_url.clone()).await?;
    }
    let segments = media_segments(&playlist, &playlist_url)?;
    let total_segments = segments.len() as u64;

    let mut file = tokio::fs::File::create(part).await?;
    let mut bytes: u64 = 0;
    let mut done: u64 = 0;
    let mut fetched = futures_util::stream::iter(
        segments.into_iter().map(|u| fetch_bytes(&client, u)),
    )
    .buffered(4);
    while let Some(data) = fetched.next().await {
        let data = data?;
        file.write_all(&data).await?;
        bytes += data.len() as u64;
        done += 1;
        let estimate = (bytes / done * total_segments).max(bytes);
        progress(bytes, estimate);
    }
    file.flush().await?;
    Ok(bytes)
}

/// Downloads a recording to `dest_path` as MP4. Without a working ffmpeg the
/// video is kept as MPEG-TS next to it (`.ts`); the returned path says which.
/// Stoppable with `cancel_transfer(progress_id)`; nothing is left behind then.
#[tauri::command]
pub async fn download_lecture_video(
    app: AppHandle,
    window: WebviewWindow,
    path: String,
    dest_path: String,
    progress_id: String,
) -> Result<String, AppError> {
    let dest = PathBuf::from(&dest_path);
    if let Some(parent) = dest.parent() {
        std::fs::create_dir_all(parent)?;
    }
    let part = dest.with_extension("ts.part");

    let work = async {
        let bytes = download_segments(&window, &path, &part, |bytes, estimate| {
            emit_progress(&app, &progress_id, bytes, Some(estimate), "downloading")
        })
        .await?;
        emit_progress(&app, &progress_id, bytes, Some(bytes), "processing");
        let saved = match remux_to_mp4(&part, &dest).await {
            Ok(()) => {
                let _ = tokio::fs::remove_file(&part).await;
                dest.clone()
            }
            Err(_) => {
                let ts = dest.with_extension("ts");
                tokio::fs::rename(&part, &ts).await?;
                ts
            }
        };
        Ok((bytes, saved))
    };
    match crate::transfers::race(&progress_id, work).await {
        Ok((bytes, saved)) => {
            emit_progress(&app, &progress_id, bytes, Some(bytes), "done");
            Ok(saved.to_string_lossy().into_owned())
        }
        Err(e) => {
            let _ = tokio::fs::remove_file(&part).await;
            if crate::transfers::is_stopped_error(&e) {
                let _ = tokio::fs::remove_file(&dest).await;
            }
            Err(e)
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn validates_media_paths() {
        assert!(valid_media_path("26FA_COMP3511-L1_260903_eSksUEdegz"));
        assert!(!valid_media_path(""));
        assert!(!valid_media_path("../x"));
        assert!(!valid_media_path("a b"));
        assert!(!valid_media_path("a&path=b"));
    }

    #[test]
    fn reads_stream_url_from_play_page() {
        let html = r#"
            var streamingServer = 'ptz143.ust.hk';
            var streamingUrl = 'rvcsecured/mp4:X.mp4/playlist.m3u8?rvctokenendtime=1&rvctokenhash=ab=';
        "#;
        let url = stream_url_from_play_page(html).unwrap();
        assert_eq!(url.host_str(), Some("ptz143.ust.hk"));
        assert!(url
            .as_str()
            .ends_with("playlist.m3u8?rvctokenendtime=1&rvctokenhash=ab="));

        // Double quotes & tight spacing also work.
        let html2 = r#"var streamingServer="ptz144.ust.hk"; var streamingUrl="/rvcsecured/x.m3u8";"#;
        assert_eq!(
            stream_url_from_play_page(html2).unwrap().as_str(),
            "https://ptz144.ust.hk/rvcsecured/x.m3u8"
        );

        // Sign-in pages have no player script.
        assert!(stream_url_from_play_page("<html>login</html>").is_none());
        // Only HKUST hosts are trusted.
        let evil = "var streamingServer = 'evil.example.com'; var streamingUrl = 'x.m3u8';";
        assert!(stream_url_from_play_page(evil).is_none());
        let tricky = "var streamingServer = 'notust.hk'; var streamingUrl = 'x.m3u8';";
        assert!(stream_url_from_play_page(tricky).is_none());
    }

    #[test]
    fn detects_login_and_diagnoses_rvc_html_errors() {
        assert!(looks_like_login_page(
            r#"<a href="https://cas.ust.hk/cas/login?service=x">Login</a>"#
        ));
        assert!(diagnose_rvc_html("<html><body>Access Denied</body></html>")
            .contains("denied access"));
        assert!(
            diagnose_rvc_html("<html><title>Server Error</title></html>").contains("Server Error")
        );
    }

    #[test]
    fn picks_highest_bandwidth_variant() {
        let master = "#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=800000,CODECS=\"avc1.4d401f,mp4a.40.2\",RESOLUTION=640x360\nlow.m3u8\n#EXT-X-STREAM-INF:BANDWIDTH=1519502,RESOLUTION=1920x1080\nhigh.m3u8\n";
        assert_eq!(best_variant(master).as_deref(), Some("high.m3u8"));
        assert_eq!(best_variant("#EXTM3U\n#EXTINF:10,\na.ts\n"), None);
    }

    #[test]
    fn lists_segments_and_rejects_encryption() {
        let base =
            Url::parse("https://ptz143.ust.hk/rvcsecured/mp4:X.mp4/chunklist.m3u8").unwrap();
        let playlist =
            "#EXTM3U\n#EXTINF:10.0,\nmedia_0.ts\n#EXTINF:10.0,\nmedia_1.ts\n#EXT-X-ENDLIST\n";
        let segs = media_segments(playlist, &base).unwrap();
        assert_eq!(segs.len(), 2);
        assert_eq!(
            segs[1].as_str(),
            "https://ptz143.ust.hk/rvcsecured/mp4:X.mp4/media_1.ts"
        );
        let encrypted = "#EXTM3U\n#EXT-X-KEY:METHOD=AES-128,URI=\"k\"\n#EXTINF:10,\na.ts\n";
        assert!(media_segments(encrypted, &base).is_err());
        assert!(media_segments("#EXTM3U\n", &base).is_err());
    }
}
