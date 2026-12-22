pub mod api;
pub mod auth;
pub mod db;
pub mod error;
pub mod notifications;
pub mod slides;
pub mod transfers;
pub mod transcribe;
pub mod video;

use api::client::{CanvasClient, TransferProgress};
use auth::{verify_school_domain, AuthManager, MobilePlatform, MobileVerifyResponse, OAuthFlowState};
use db::file_index::{FileSearchResult, FileToIndex, IndexedFile};
use db::{AccountRecord, Database, NotificationItem, NotificationSettings, SiteCredentialSummary};
use error::AppError;
use futures_util::StreamExt;
use notifications::poller::{is_within_quiet_hours, run_poll_cycle, spawn_background_poller};
use serde_json::Value;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use tauri::menu::{Menu, MenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Emitter, Manager, State, WebviewUrl, WebviewWindowBuilder, WindowEvent};
use tauri_plugin_notification::NotificationExt;
use tauri_plugin_opener::OpenerExt;
use tokio::io::AsyncWriteExt;
use url::Url;

pub struct AppState {
    pub http: reqwest::Client,
    pub db: Arc<Database>,
    pub auth: Arc<AuthManager>,
    pub api: Arc<CanvasClient>,
}

// ---------------- Auth Commands ----------------

#[tauri::command]
async fn verify_school(
    state: State<'_, AppState>,
    domain: String,
    platform: MobilePlatform,
) -> Result<MobileVerifyResponse, AppError> {
    verify_school_domain(&state.http, &domain, platform).await
}

#[tauri::command]
async fn start_mobile_oauth(
    app: AppHandle,
    state: State<'_, AppState>,
    domain: String,
    platform: MobilePlatform,
) -> Result<MobileVerifyResponse, AppError> {
    let verify = verify_school_domain(&state.http, &domain, platform).await?;
    AuthManager::open_oauth_window(&app, &verify, platform, state.auth.clone())?;
    Ok(verify)
}

#[tauri::command]
fn get_oauth_state(state: State<'_, AppState>) -> OAuthFlowState {
    state.auth.get_oauth_state()
}

#[tauri::command]
async fn login_with_manual_token(
    app: AppHandle,
    state: State<'_, AppState>,
    base_url: String,
    token: String,
) -> Result<AccountRecord, AppError> {
    let account = state.auth.login_with_manual_token(&base_url, &token).await?;
    let db = state.db.clone();
    let api = state.api.clone();
    let app_c = app.clone();
    tauri::async_runtime::spawn(async move {
        let _ = run_poll_cycle(&app_c, &db, &api).await;
    });
    Ok(account)
}

#[tauri::command]
fn list_accounts(state: State<'_, AppState>) -> Result<Vec<AccountRecord>, AppError> {
    state.db.list_accounts()
}

#[tauri::command]
fn get_active_account(state: State<'_, AppState>) -> Result<Option<AccountRecord>, AppError> {
    state.db.get_active_account()
}

#[tauri::command]
fn switch_account(
    app: AppHandle,
    state: State<'_, AppState>,
    account_id: String,
) -> Result<Vec<AccountRecord>, AppError> {
    state.db.set_active_account(&account_id)?;
    let db = state.db.clone();
    let api = state.api.clone();
    tauri::async_runtime::spawn(async move {
        let _ = run_poll_cycle(&app, &db, &api).await;
    });
    state.db.list_accounts()
}

#[tauri::command]
async fn sign_out(state: State<'_, AppState>, account_id: String) -> Result<Vec<AccountRecord>, AppError> {
    state.auth.sign_out(&account_id).await?;
    state.db.list_accounts()
}

// ---------------- Canvas API Commands ----------------

#[tauri::command]
async fn canvas_request(
    state: State<'_, AppState>,
    method: String,
    path: String,
    query: Option<Vec<(String, String)>>,
    body: Option<Value>,
) -> Result<Value, AppError> {
    state.api.request(&method, &path, query, body).await
}

#[tauri::command]
async fn canvas_get_all_pages(
    state: State<'_, AppState>,
    path: String,
    query: Option<Vec<(String, String)>>,
    max_pages: Option<usize>,
) -> Result<Vec<Value>, AppError> {
    state
        .api
        .get_all_pages(&path, query, max_pages.unwrap_or(20))
        .await
}

#[tauri::command]
async fn upload_submission_file(
    app: AppHandle,
    state: State<'_, AppState>,
    course_id: i64,
    assignment_id: i64,
    file_path: String,
    progress_id: String,
) -> Result<Value, AppError> {
    state
        .api
        .upload_submission_file(&app, course_id, assignment_id, &file_path, &progress_id)
        .await
}

#[tauri::command]
async fn upload_user_file(
    app: AppHandle,
    state: State<'_, AppState>,
    file_path: String,
    parent_folder_path: Option<String>,
    progress_id: String,
) -> Result<Value, AppError> {
    state
        .api
        .upload_user_file(&app, &file_path, parent_folder_path, &progress_id)
        .await
}

#[tauri::command]
async fn download_file(
    app: AppHandle,
    state: State<'_, AppState>,
    file_url: String,
    dest_path: String,
    progress_id: String,
) -> Result<String, AppError> {
    if let Some(parent) = Path::new(&dest_path).parent() {
        std::fs::create_dir_all(parent)?;
    }
    state
        .api
        .download_file(&app, &file_url, &dest_path, &progress_id)
        .await
}

#[derive(serde::Serialize)]
struct BulkDownloadItemResult {
    status: String,
    path: String,
}

fn sanitize_filename_segment(name: &str) -> String {
    let cleaned: String = name
        .chars()
        .map(|c| match c {
            '<' | '>' | ':' | '"' | '/' | '\\' | '|' | '?' | '*' => '_',
            c if c.is_control() => '_',
            c => c,
        })
        .collect();
    let trimmed = cleaned.trim().trim_end_matches('.');
    if trimmed.is_empty() {
        "untitled".to_string()
    } else {
        trimmed.chars().take(120).collect()
    }
}

fn join_sanitized_subfolder(root: &Path, subfolder: &str) -> std::path::PathBuf {
    let mut target = root.to_path_buf();
    for part in subfolder.split('/') {
        let p = part.trim();
        if p.is_empty() || p == "." || p == ".." {
            continue;
        }
        target.push(sanitize_filename_segment(p));
    }
    target
}

#[tauri::command]
async fn download_to_subfolder(
    app: AppHandle,
    state: State<'_, AppState>,
    file_url: String,
    root_dir: String,
    subfolder: String,
    file_name: String,
    progress_id: String,
    skip_existing: bool,
) -> Result<BulkDownloadItemResult, AppError> {
    let safe_name = sanitize_filename_segment(&file_name);
    let target_dir = join_sanitized_subfolder(Path::new(&root_dir), &subfolder);
    std::fs::create_dir_all(&target_dir)?;
    let dest = target_dir.join(&safe_name);
    let dest_str = dest.to_string_lossy().to_string();
    if skip_existing && dest.exists() {
        return Ok(BulkDownloadItemResult {
            status: "skipped".into(),
            path: dest_str,
        });
    }
    state
        .api
        .download_file(&app, &file_url, &dest_str, &progress_id)
        .await?;
    Ok(BulkDownloadItemResult {
        status: "downloaded".into(),
        path: dest_str,
    })
}

#[tauri::command]
async fn open_file_with_system_app(
    app: AppHandle,
    state: State<'_, AppState>,
    file_url: String,
    file_id: i64,
    file_name: String,
    progress_id: String,
) -> Result<String, AppError> {
    let cache_dir = app
        .path()
        .app_cache_dir()
        .map_err(|e| AppError::Other(e.to_string()))?
        .join("opened-files")
        .join(file_id.to_string());
    std::fs::create_dir_all(&cache_dir)?;
    let safe_name = sanitize_filename_segment(&file_name);
    let dest = cache_dir.join(safe_name);
    let dest_str = dest.to_string_lossy().to_string();
    if !dest.exists() {
        state
            .api
            .download_file(&app, &file_url, &dest_str, &progress_id)
            .await?;
    }
    app.opener()
        .open_path(&dest_str, None::<&str>)
        .map_err(|e| AppError::Other(e.to_string()))?;
    Ok(dest_str)
}

#[tauri::command]
fn reveal_in_folder(app: AppHandle, path: String) -> Result<(), AppError> {
    app.opener()
        .reveal_item_in_dir(path)
        .map_err(|e| AppError::Other(e.to_string()))
}

#[tauri::command]
fn open_folder(app: AppHandle, path: String) -> Result<(), AppError> {
    app.opener()
        .open_path(path, None::<&str>)
        .map_err(|e| AppError::Other(e.to_string()))
}

#[tauri::command]
fn check_files_exist(paths: Vec<String>) -> std::collections::HashMap<String, bool> {
    paths
        .into_iter()
        .map(|p| {
            let exists = Path::new(&p).is_file();
            (p, exists)
        })
        .collect()
}

fn guess_local_mime(path: &Path) -> &'static str {
    match path
        .extension()
        .and_then(|e| e.to_str())
        .map(|s| s.to_ascii_lowercase())
        .as_deref()
    {
        Some("pdf") => "application/pdf",
        Some("mp4") | Some("m4v") => "video/mp4",
        Some("webm") => "video/webm",
        Some("mov") => "video/quicktime",
        Some("mp3") => "audio/mpeg",
        Some("wav") => "audio/wav",
        Some("m4a") => "audio/mp4",
        Some("ogg") => "audio/ogg",
        Some("png") => "image/png",
        Some("jpg") | Some("jpeg") => "image/jpeg",
        Some("gif") => "image/gif",
        Some("webp") => "image/webp",
        Some("svg") => "image/svg+xml",
        Some("md") | Some("txt") | Some("csv") | Some("json") | Some("py") | Some("js")
        | Some("ts") => "text/plain; charset=utf-8",
        _ => "application/octet-stream",
    }
}

fn serve_local_media_file(
    local_path: &str,
    range_header: Option<&str>,
) -> tauri::http::Response<Vec<u8>> {
    use std::io::{Read, Seek, SeekFrom};

    let path = Path::new(local_path);
    let Ok(mut file) = std::fs::File::open(path) else {
        return tauri::http::Response::builder()
            .status(404)
            .body(b"Local file not found".to_vec())
            .unwrap();
    };
    let Ok(meta) = file.metadata() else {
        return tauri::http::Response::builder()
            .status(500)
            .body(b"Failed to read metadata".to_vec())
            .unwrap();
    };
    let total = meta.len();
    let content_type = guess_local_mime(path);

    if let Some(rh) = range_header {
        if let Some(spec) = rh.strip_prefix("bytes=") {
            let first = spec.split(',').next().unwrap_or("").trim();
            if let Some((start_s, end_s)) = first.split_once('-') {
                let start = start_s.trim().parse::<u64>().unwrap_or(0);
                if start < total {
                    let max_chunk: u64 = 2 * 1024 * 1024; // 2 MiB
                    let requested_end = end_s
                        .trim()
                        .parse::<u64>()
                        .ok()
                        .unwrap_or_else(|| start.saturating_add(max_chunk - 1));
                    let end = requested_end
                        .min(start.saturating_add(max_chunk - 1))
                        .min(total.saturating_sub(1));
                    let len = (end - start + 1) as usize;
                    if file.seek(SeekFrom::Start(start)).is_ok() {
                        let mut buf = vec![0u8; len];
                        if let Ok(n) = file.read(&mut buf) {
                            buf.truncate(n);
                            let actual_end = start + (n as u64).saturating_sub(1);
                            return tauri::http::Response::builder()
                                .status(206)
                                .header("Content-Type", content_type)
                                .header("Accept-Ranges", "bytes")
                                .header("Content-Length", n.to_string())
                                .header(
                                    "Content-Range",
                                    format!("bytes {start}-{actual_end}/{total}"),
                                )
                                .header("Access-Control-Allow-Origin", "*")
                                .body(buf)
                                .unwrap();
                        }
                    }
                }
            }
        }
    }

    let mut buf = Vec::with_capacity(total.min(64 * 1024 * 1024) as usize);
    if file.read_to_end(&mut buf).is_err() {
        return tauri::http::Response::builder()
            .status(500)
            .body(b"Failed to read local file".to_vec())
            .unwrap();
    }
    tauri::http::Response::builder()
        .status(200)
        .header("Content-Type", content_type)
        .header("Accept-Ranges", "bytes")
        .header("Content-Length", buf.len().to_string())
        .header("Access-Control-Allow-Origin", "*")
        .body(buf)
        .unwrap()
}

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
struct AnnotatedPdfMeta {
    account_id: String,
    course_id: String,
    item_key: String,
    file_name: String,
}

fn annotations_root(app: &AppHandle) -> Result<PathBuf, AppError> {
    Ok(app
        .path()
        .app_data_dir()
        .map_err(|e| AppError::Other(e.to_string()))?
        .join("annotations"))
}

/// Writes an annotated PDF (raw IPC body) under
/// `<app data>/annotations/<account>/<course>/<item>/<file name>`, replacing the
/// previous copy atomically. Metadata comes in the `x-annotation-meta` header.
#[tauri::command]
fn save_annotated_pdf(app: AppHandle, request: tauri::ipc::Request<'_>) -> Result<String, AppError> {
    let tauri::ipc::InvokeBody::Raw(bytes) = request.body() else {
        return Err(AppError::Other("Expected PDF bytes".into()));
    };
    let meta_raw = request
        .headers()
        .get("x-annotation-meta")
        .and_then(|v| v.to_str().ok())
        .ok_or_else(|| AppError::Other("Missing annotation metadata".into()))?;
    let meta: AnnotatedPdfMeta =
        serde_json::from_str(meta_raw).map_err(|e| AppError::Other(e.to_string()))?;

    let mut name = sanitize_filename_segment(&meta.file_name);
    if !name.to_lowercase().ends_with(".pdf") {
        name.push_str(".pdf");
    }
    let dir = annotations_root(&app)?
        .join(sanitize_filename_segment(&meta.account_id))
        .join(sanitize_filename_segment(&meta.course_id))
        .join(sanitize_filename_segment(&meta.item_key));
    std::fs::create_dir_all(&dir)?;
    let dest = dir.join(&name);
    let tmp = dir.join(format!("{name}.tmp"));
    std::fs::write(&tmp, bytes)?;
    if let Err(e) = std::fs::rename(&tmp, &dest) {
        let _ = std::fs::remove_file(&tmp);
        return Err(e.into());
    }
    Ok(dest.to_string_lossy().to_string())
}

/// Deletes an annotated copy; refuses any path outside the annotations folder.
#[tauri::command]
fn delete_annotated_pdf(app: AppHandle, path: String) -> Result<(), AppError> {
    let root = annotations_root(&app)?;
    let Ok(canonical_root) = root.canonicalize() else {
        return Ok(());
    };
    let Ok(target) = Path::new(&path).canonicalize() else {
        return Ok(());
    };
    if !target.starts_with(&canonical_root) || target == canonical_root {
        return Err(AppError::Other("Not an annotated PDF".into()));
    }
    std::fs::remove_file(&target)?;
    if let Some(dir) = target.parent() {
        let _ = std::fs::remove_dir(dir);
    }
    Ok(())
}

#[tauri::command]
fn write_text_file(dest_path: String, content: String) -> Result<String, AppError> {
    if let Some(parent) = Path::new(&dest_path).parent() {
        std::fs::create_dir_all(parent)?;
    }
    std::fs::write(&dest_path, content)?;
    Ok(dest_path)
}

#[tauri::command]
fn write_text_to_subfolder(
    root_dir: String,
    subfolder: String,
    file_name: String,
    content: String,
    skip_existing: bool,
) -> Result<BulkDownloadItemResult, AppError> {
    let safe_name = sanitize_filename_segment(&file_name);
    let target_dir = join_sanitized_subfolder(Path::new(&root_dir), &subfolder);
    std::fs::create_dir_all(&target_dir)?;
    let dest = target_dir.join(&safe_name);
    let dest_str = dest.to_string_lossy().to_string();
    if skip_existing && dest.exists() {
        return Ok(BulkDownloadItemResult {
            status: "skipped".into(),
            path: dest_str,
        });
    }
    std::fs::write(&dest, content)?;
    Ok(BulkDownloadItemResult {
        status: "downloaded".into(),
        path: dest_str,
    })
}

#[tauri::command]
async fn open_app_window(
    app: AppHandle,
    route: String,
    title: Option<String>,
) -> Result<(), AppError> {
    let clean = route.trim_start_matches('/');
    let label = format!("canvas-win-{}", uuid::Uuid::new_v4().simple());
    WebviewWindowBuilder::new(&app, label, WebviewUrl::App(PathBuf::from(clean)))
        .title(title.unwrap_or_else(|| "Canvas Desktop".into()))
        .inner_size(1160.0, 780.0)
        .min_inner_size(760.0, 560.0)
        .decorations(false)
        .center()
        .build()?;
    Ok(())
}

#[tauri::command]
fn remove_synced_files(
    root_dir: String,
    file_paths: Vec<String>,
) -> Result<Value, AppError> {
    let root = std::path::PathBuf::from(&root_dir);
    let canonical_root = std::fs::canonicalize(&root)
        .map_err(|e| AppError::Other(format!("Sync folder not accessible: {e}")))?;

    let mut removed: usize = 0;
    let mut failed: usize = 0;
    let mut touched_dirs: std::collections::HashSet<std::path::PathBuf> =
        std::collections::HashSet::new();

    for raw in file_paths {
        let p = std::path::PathBuf::from(&raw);
        let Ok(canon) = std::fs::canonicalize(&p) else {
            continue;
        };
        if !canon.starts_with(&canonical_root) || canon == canonical_root {
            failed += 1;
            continue;
        }
        if canon.is_file() {
            if let Some(parent) = canon.parent() {
                if parent != canonical_root && parent.starts_with(&canonical_root) {
                    touched_dirs.insert(parent.to_path_buf());
                }
            }
            match std::fs::remove_file(&canon) {
                Ok(_) => removed += 1,
                Err(_) => failed += 1,
            }
        }
    }

    // Remove now-empty module subfolders inside root_dir (never root_dir itself)
    for dir in touched_dirs {
        let _ = std::fs::remove_dir(&dir);
    }

    Ok(serde_json::json!({
        "removed": removed,
        "failed": failed
    }))
}

#[tauri::command]
fn send_custom_notification(
    app: AppHandle,
    state: State<'_, AppState>,
    title: String,
    body: String,
) -> Result<(), AppError> {
    let settings = state.db.get_settings()?;
    if settings.paused || is_within_quiet_hours(&settings, chrono::Local::now().time()) {
        return Ok(());
    }
    app.notification()
        .builder()
        .title(title)
        .body(body)
        .show()
        .map_err(|e| AppError::Other(e.to_string()))
}

#[tauri::command]
async fn open_authenticated_window(
    app: AppHandle,
    url: String,
    title: Option<String>,
) -> Result<(), AppError> {
    let parsed = Url::parse(&url)?;
    let label = format!("canvas-ext-{}", uuid::Uuid::new_v4().simple());
    WebviewWindowBuilder::new(&app, label, WebviewUrl::External(parsed))
        .title(title.unwrap_or_else(|| "Canvas".into()))
        .inner_size(1024.0, 740.0)
        .center()
        .build()?;
    Ok(())
}

// ---------------- Notifications & Settings Commands ----------------

#[tauri::command]
async fn poll_now(app: AppHandle, state: State<'_, AppState>) -> Result<Vec<NotificationItem>, AppError> {
    run_poll_cycle(&app, &state.db, &state.api).await
}

#[tauri::command]
fn send_test_notification(app: AppHandle) -> Result<(), AppError> {
    app.notification()
        .builder()
        .title("Canvas Desktop")
        .body("Notifications are working! You will be alerted about grades, announcements, deadlines, and messages.")
        .show()
        .map_err(|e| AppError::Other(e.to_string()))
}

#[tauri::command]
fn get_notifications(
    state: State<'_, AppState>,
    limit: Option<usize>,
) -> Result<Vec<NotificationItem>, AppError> {
    let Some(account) = state.db.get_active_account()? else {
        return Ok(Vec::new());
    };
    state.db.get_notifications(&account.id, limit.unwrap_or(100))
}

#[tauri::command]
fn mark_notification_read(state: State<'_, AppState>, id: String) -> Result<(), AppError> {
    state.db.mark_notification_read(&id)
}

#[tauri::command]
fn mark_all_notifications_read(
    state: State<'_, AppState>,
    expected_account_id: Option<String>,
) -> Result<(), AppError> {
    if let Some(account) = state.db.get_active_account()? {
        if let Some(expected) = expected_account_id {
            if expected != account.id {
                return Err(AppError::Other(
                    "Active account changed before marking notifications read.".into(),
                ));
            }
        }
        state.db.mark_all_notifications_read(&account.id)?;
    }
    Ok(())
}

#[tauri::command]
fn clear_notifications(
    state: State<'_, AppState>,
    expected_account_id: Option<String>,
) -> Result<(), AppError> {
    if let Some(account) = state.db.get_active_account()? {
        if let Some(expected) = expected_account_id {
            if expected != account.id {
                return Err(AppError::Other(
                    "Active account changed before clearing notifications.".into(),
                ));
            }
        }
        state.db.clear_notifications(&account.id)?;
    }
    Ok(())
}

#[tauri::command]
fn get_settings(state: State<'_, AppState>) -> Result<NotificationSettings, AppError> {
    state.db.get_settings()
}

#[tauri::command]
fn update_settings(
    state: State<'_, AppState>,
    settings: NotificationSettings,
) -> Result<NotificationSettings, AppError> {
    state.db.save_settings(&settings)?;
    Ok(settings)
}

#[tauri::command]
fn get_last_sync_at(state: State<'_, AppState>) -> Result<Option<String>, AppError> {
    let Some(account) = state.db.get_active_account()? else {
        return Ok(None);
    };
    state.db.get_last_sync_at(&account.id)
}

// ---------------- External Course Website Commands ----------------

#[derive(serde::Serialize)]
struct ExternalPageResponse {
    status: u16,
    auth_required: bool,
    realm: Option<String>,
    host: String,
    final_url: String,
    content_type: String,
    is_html: bool,
    html: String,
}

fn parse_www_authenticate_realm(header: &str) -> Option<String> {
    let lower = header.to_ascii_lowercase();
    let idx = lower.find("realm=")?;
    let rest = header[idx + 6..].trim_start();
    if let Some(after_quote) = rest.strip_prefix('"') {
        let end = after_quote.find('"')?;
        return Some(after_quote[..end].to_string());
    }
    let end = rest.find(|c: char| c == ',' || c.is_whitespace()).unwrap_or(rest.len());
    let val = rest[..end].trim();
    if val.is_empty() {
        None
    } else {
        Some(val.to_string())
    }
}

fn validate_external_url(raw: &str) -> Result<(Url, String), AppError> {
    let parsed = Url::parse(raw.trim()).map_err(|e| AppError::Other(format!("Invalid URL: {e}")))?;
    match parsed.scheme() {
        "http" | "https" => {}
        s => return Err(AppError::Other(format!("Unsupported URL scheme: {s}"))),
    }
    let host = parsed
        .host_str()
        .ok_or_else(|| AppError::Other("URL has no host".into()))?
        .to_ascii_lowercase();
    Ok((parsed, host))
}

#[tauri::command]
fn save_site_credential(
    state: State<'_, AppState>,
    host: String,
    username: String,
    password: String,
) -> Result<SiteCredentialSummary, AppError> {
    let normalized = if host.contains("://") {
        Url::parse(&host)
            .ok()
            .and_then(|u| u.host_str().map(|h| h.to_ascii_lowercase()))
            .unwrap_or_else(|| host.trim().to_ascii_lowercase())
    } else {
        host.trim().to_ascii_lowercase()
    };
    if normalized.is_empty() || username.trim().is_empty() {
        return Err(AppError::Other("Host and username are required".into()));
    }
    state
        .db
        .upsert_site_credential(&normalized, &username, &password)
}

#[tauri::command]
fn list_site_credentials(
    state: State<'_, AppState>,
) -> Result<Vec<SiteCredentialSummary>, AppError> {
    state.db.list_site_credentials()
}

#[tauri::command]
fn delete_site_credential(state: State<'_, AppState>, host: String) -> Result<(), AppError> {
    state.db.delete_site_credential(&host)
}

#[tauri::command]
async fn fetch_external_page(
    state: State<'_, AppState>,
    url: String,
) -> Result<ExternalPageResponse, AppError> {
    let (parsed, host) = validate_external_url(&url)?;
    let cred = state.db.get_site_credential(&host)?;

    let mut req = state.http.get(parsed.as_str());
    if let Some(c) = cred {
        req = req.basic_auth(c.username, Some(c.password));
    }

    let resp = req.send().await?;
    let status = resp.status().as_u16();
    let final_url = resp.url().to_string();
    let content_type = resp
        .headers()
        .get(reqwest::header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .unwrap_or("")
        .to_string();

    if status == 401 {
        let realm = resp
            .headers()
            .get(reqwest::header::WWW_AUTHENTICATE)
            .and_then(|v| v.to_str().ok())
            .and_then(parse_www_authenticate_realm);
        return Ok(ExternalPageResponse {
            status,
            auth_required: true,
            realm,
            host,
            final_url,
            content_type,
            is_html: false,
            html: String::new(),
        });
    }

    if !resp.status().is_success() {
        return Err(AppError::Api {
            status,
            message: format!("Failed to fetch course website (HTTP {status})"),
        });
    }

    let ct_lower = content_type.to_ascii_lowercase();
    let is_html = ct_lower.is_empty()
        || ct_lower.contains("text/html")
        || ct_lower.contains("application/xhtml");
    let is_plain_text = ct_lower.starts_with("text/") && !is_html;

    if !is_html && !is_plain_text {
        return Ok(ExternalPageResponse {
            status,
            auth_required: false,
            realm: None,
            host,
            final_url,
            content_type,
            is_html: false,
            html: String::new(),
        });
    }

    let body_text = resp.text().await?;
    let html = if is_plain_text {
        let escaped = body_text
            .replace('&', "&amp;")
            .replace('<', "&lt;")
            .replace('>', "&gt;");
        format!("<pre>{escaped}</pre>")
    } else {
        body_text
    };
    Ok(ExternalPageResponse {
        status,
        auth_required: false,
        realm: None,
        host,
        final_url,
        content_type,
        is_html: true,
        html,
    })
}

async fn stream_external_file(
    app: &AppHandle,
    http: &reqwest::Client,
    db: &Database,
    file_url: &str,
    dest_path: &str,
    progress_id: &str,
    max_bytes: Option<u64>,
) -> Result<Option<String>, AppError> {
    let result = transfers::race(
        progress_id,
        stream_external_file_inner(app, http, db, file_url, dest_path, progress_id, max_bytes),
    )
    .await;
    if let Err(e) = &result {
        if transfers::is_stopped_error(e) {
            let _ = tokio::fs::remove_file(dest_path).await;
        }
    }
    result
}

async fn stream_external_file_inner(
    app: &AppHandle,
    http: &reqwest::Client,
    db: &Database,
    file_url: &str,
    dest_path: &str,
    progress_id: &str,
    max_bytes: Option<u64>,
) -> Result<Option<String>, AppError> {
    // Ok(None) = skipped because the file exceeds `max_bytes`; nothing is left on disk.
    let (parsed, host) = validate_external_url(file_url)?;
    let cred = db.get_site_credential(&host)?;
    let mut req = http.get(parsed.as_str());
    if let Some(c) = cred {
        req = req.basic_auth(c.username, Some(c.password));
    }
    let resp = req.send().await?;
    if !resp.status().is_success() {
        return Err(AppError::Api {
            status: resp.status().as_u16(),
            message: format!("Failed to download file: HTTP {}", resp.status()),
        });
    }
    let total = resp.content_length();
    if let (Some(max), Some(len)) = (max_bytes, total) {
        if len > max {
            return Ok(None);
        }
    }
    let mut stream = resp.bytes_stream();
    let mut file = tokio::fs::File::create(dest_path).await?;
    let mut downloaded: u64 = 0;

    while let Some(chunk) = stream.next().await {
        let data = chunk?;
        downloaded += data.len() as u64;
        if max_bytes.is_some_and(|max| downloaded > max) {
            // No Content-Length: stop mid-stream and drop the partial file so a
            // later skip_existing run does not treat it as synced.
            drop(file);
            let _ = tokio::fs::remove_file(dest_path).await;
            return Ok(None);
        }
        file.write_all(&data).await?;
        let _ = app.emit(
            "download:progress",
            TransferProgress {
                id: progress_id.to_string(),
                bytes: downloaded,
                total,
                stage: "downloading".into(),
            },
        );
    }
    file.flush().await?;
    let _ = app.emit(
        "download:progress",
        TransferProgress {
            id: progress_id.to_string(),
            bytes: downloaded,
            total: total.or(Some(downloaded)),
            stage: "done".into(),
        },
    );
    Ok(Some(dest_path.to_string()))
}

fn uncapped_download(path: Option<String>) -> Result<String, AppError> {
    path.ok_or_else(|| AppError::Other("Download exceeded the size limit".into()))
}

#[tauri::command]
async fn download_external_file(
    app: AppHandle,
    state: State<'_, AppState>,
    file_url: String,
    dest_path: String,
    progress_id: String,
) -> Result<String, AppError> {
    if let Some(parent) = Path::new(&dest_path).parent() {
        std::fs::create_dir_all(parent)?;
    }
    uncapped_download(
        stream_external_file(&app, &state.http, &state.db, &file_url, &dest_path, &progress_id, None)
            .await?,
    )
}

#[tauri::command]
async fn download_external_to_subfolder(
    app: AppHandle,
    state: State<'_, AppState>,
    file_url: String,
    root_dir: String,
    subfolder: String,
    file_name: String,
    progress_id: String,
    skip_existing: bool,
    max_bytes: Option<u64>,
) -> Result<BulkDownloadItemResult, AppError> {
    let safe_name = sanitize_filename_segment(&file_name);
    let target_dir = join_sanitized_subfolder(Path::new(&root_dir), &subfolder);
    std::fs::create_dir_all(&target_dir)?;
    let dest = target_dir.join(&safe_name);
    let dest_str = dest.to_string_lossy().to_string();
    if skip_existing && dest.exists() {
        return Ok(BulkDownloadItemResult {
            status: "skipped".into(),
            path: dest_str,
        });
    }
    let written = stream_external_file(
        &app,
        &state.http,
        &state.db,
        &file_url,
        &dest_str,
        &progress_id,
        max_bytes,
    )
    .await?;
    Ok(BulkDownloadItemResult {
        status: if written.is_some() { "downloaded" } else { "too_large" }.into(),
        path: written.unwrap_or_default(),
    })
}

#[tauri::command]
async fn open_external_file_with_system_app(
    app: AppHandle,
    state: State<'_, AppState>,
    file_url: String,
    file_name: String,
    progress_id: String,
) -> Result<String, AppError> {
    use std::collections::hash_map::DefaultHasher;
    use std::hash::{Hash, Hasher};

    let mut hasher = DefaultHasher::new();
    file_url.hash(&mut hasher);
    let url_hash = format!("{:x}", hasher.finish());

    let cache_dir = app
        .path()
        .app_cache_dir()
        .map_err(|e| AppError::Other(e.to_string()))?
        .join("opened-external-files")
        .join(url_hash);
    std::fs::create_dir_all(&cache_dir)?;
    let safe_name = sanitize_filename_segment(&file_name);
    let dest = cache_dir.join(safe_name);
    let dest_str = dest.to_string_lossy().to_string();
    if !dest.exists() {
        uncapped_download(
            stream_external_file(&app, &state.http, &state.db, &file_url, &dest_str, &progress_id, None)
                .await?,
        )?;
    }
    app.opener()
        .open_path(&dest_str, None::<&str>)
        .map_err(|e| AppError::Other(e.to_string()))?;
    Ok(dest_str)
}

fn show_main_window(app: &AppHandle) {
    if let Some(win) = app.get_webview_window("main") {
        let _ = win.show();
        let _ = win.unminimize();
        let _ = win.set_focus();
    }
}

fn setup_tray(app: &AppHandle, db: Arc<Database>, api: Arc<CanvasClient>) -> Result<(), Box<dyn std::error::Error>> {
    let open_item = MenuItem::with_id(app, "open", "Open Canvas Desktop", true, None::<&str>)?;
    let poll_item = MenuItem::with_id(app, "poll", "Check Canvas Now", true, None::<&str>)?;
    let pause_item = MenuItem::with_id(app, "toggle_pause", "Pause / Resume Notifications", true, None::<&str>)?;
    let quit_item = MenuItem::with_id(app, "quit", "Quit", true, None::<&str>)?;

    let menu = Menu::with_items(app, &[&open_item, &poll_item, &pause_item, &quit_item])?;

    let mut builder = TrayIconBuilder::new()
        .menu(&menu)
        .tooltip("Canvas Desktop")
        .show_menu_on_left_click(false)
        .on_menu_event(move |app_handle, event| match event.id.as_ref() {
            "open" => show_main_window(app_handle),
            "poll" => {
                let app_c = app_handle.clone();
                let db_c = db.clone();
                let api_c = api.clone();
                tauri::async_runtime::spawn(async move {
                    let _ = run_poll_cycle(&app_c, &db_c, &api_c).await;
                });
            }
            "toggle_pause" => {
                if let Ok(mut s) = db.get_settings() {
                    s.paused = !s.paused;
                    let _ = db.save_settings(&s);
                    let status = if s.paused { "paused" } else { "resumed" };
                    let _ = app_handle
                        .notification()
                        .builder()
                        .title("Canvas Desktop")
                        .body(format!("Notifications {status}."))
                        .show();
                }
            }
            "quit" => {
                app_handle.exit(0);
            }
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                show_main_window(tray.app_handle());
            }
        });

    if let Some(icon) = app.default_window_icon() {
        builder = builder.icon(icon.clone());
    }

    builder.build(app)?;
    Ok(())
}

// ---------------- Search Inside Course Files ----------------

#[tauri::command(async)]
fn index_course_file(
    state: State<'_, AppState>,
    account_id: String,
    course_id: i64,
    file: FileToIndex,
) -> Result<(), AppError> {
    state.db.index_file(&account_id, course_id, &file)
}

#[tauri::command(async)]
fn list_indexed_files(
    state: State<'_, AppState>,
    account_id: String,
    course_id: i64,
) -> Result<Vec<IndexedFile>, AppError> {
    state.db.list_indexed_files(&account_id, course_id)
}

#[tauri::command(async)]
fn remove_indexed_files(
    state: State<'_, AppState>,
    account_id: String,
    course_id: i64,
    keys: Vec<String>,
) -> Result<(), AppError> {
    state.db.remove_indexed_files(&account_id, course_id, &keys)
}

#[tauri::command(async)]
fn search_course_files(
    state: State<'_, AppState>,
    account_id: String,
    course_id: i64,
    query: String,
) -> Result<FileSearchResult, AppError> {
    state.db.search_files(&account_id, course_id, &query)
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let builder = tauri::Builder::default();
    // The app keeps running in the tray, so opening it again should bring that window back.
    // Off in development, where the installed app may be running at the same time.
    #[cfg(not(debug_assertions))]
    let builder = builder.plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
        show_main_window(app);
    }));
    builder
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .register_asynchronous_uri_scheme_protocol("canvas-media", |ctx, request, responder| {
            let uri_str = request.uri().to_string();
            let range_header = request
                .headers()
                .get("range")
                .and_then(|v| v.to_str().ok())
                .map(|s| s.to_string());
            let app = ctx.app_handle().clone();
            tauri::async_runtime::spawn(async move {
                let parsed_uri = Url::parse(&uri_str).ok();
                let local_path = parsed_uri.as_ref().and_then(|u| {
                    u.query_pairs()
                        .find(|(k, _)| k == "local")
                        .map(|(_, v)| v.to_string())
                });
                if let Some(lp) = local_path {
                    let resp = serve_local_media_file(&lp, range_header.as_deref());
                    responder.respond(resp);
                    return;
                }

                let ext_url = parsed_uri.as_ref().and_then(|u| {
                    u.query_pairs()
                        .find(|(k, _)| k == "ext")
                        .map(|(_, v)| v.to_string())
                });
                if let Some(ext_target) = ext_url {
                    let state = app.state::<AppState>();
                    let Ok((parsed, host)) = validate_external_url(&ext_target) else {
                        let resp = tauri::http::Response::builder()
                            .status(400)
                            .body(b"Invalid external URL".to_vec())
                            .unwrap();
                        responder.respond(resp);
                        return;
                    };
                    let mut req = state.http.get(parsed.as_str());
                    if let Ok(Some(cred)) = state.db.get_site_credential(&host) {
                        req = req.basic_auth(cred.username, Some(cred.password));
                    }
                    if let Some(rh) = range_header.as_deref() {
                        req = req.header(reqwest::header::RANGE, rh);
                    }
                    match req.send().await {
                        Ok(r) => {
                            let status = r.status().as_u16();
                            let content_type = r
                                .headers()
                                .get(reqwest::header::CONTENT_TYPE)
                                .and_then(|v| v.to_str().ok())
                                .unwrap_or("application/octet-stream")
                                .to_string();
                            let accept_ranges = r
                                .headers()
                                .get(reqwest::header::ACCEPT_RANGES)
                                .and_then(|v| v.to_str().ok())
                                .map(|s| s.to_string());
                            let content_range = r
                                .headers()
                                .get(reqwest::header::CONTENT_RANGE)
                                .and_then(|v| v.to_str().ok())
                                .map(|s| s.to_string());
                            match r.bytes().await {
                                Ok(bytes) => {
                                    let vec = bytes.to_vec();
                                    let mut builder = tauri::http::Response::builder()
                                        .status(status)
                                        .header("Content-Type", content_type)
                                        .header("Content-Length", vec.len().to_string())
                                        .header("Access-Control-Allow-Origin", "*");
                                    if let Some(ar) = accept_ranges {
                                        builder = builder.header("Accept-Ranges", ar);
                                    }
                                    if let Some(cr) = content_range {
                                        builder = builder.header("Content-Range", cr);
                                    }
                                    responder.respond(builder.body(vec).unwrap());
                                }
                                Err(e) => {
                                    let resp = tauri::http::Response::builder()
                                        .status(502)
                                        .body(e.to_string().into_bytes())
                                        .unwrap();
                                    responder.respond(resp);
                                }
                            }
                        }
                        Err(e) => {
                            let resp = tauri::http::Response::builder()
                                .status(502)
                                .body(e.to_string().into_bytes())
                                .unwrap();
                            responder.respond(resp);
                        }
                    }
                    return;
                }

                let target_url = parsed_uri.as_ref().and_then(|u| {
                    u.query_pairs()
                        .find(|(k, _)| k == "url")
                        .map(|(_, v)| v.to_string())
                });

                let Some(target) = target_url else {
                    let resp = tauri::http::Response::builder()
                        .status(400)
                        .body(b"Missing url param".to_vec())
                        .unwrap();
                    responder.respond(resp);
                    return;
                };

                let state = app.state::<AppState>();
                match state
                    .api
                    .fetch_raw_authenticated(&target, range_header.as_deref())
                    .await
                {
                    Ok(media) => {
                        let mut builder = tauri::http::Response::builder()
                            .status(media.status)
                            .header("Content-Type", media.content_type)
                            .header("Content-Length", media.bytes.len().to_string())
                            .header("Access-Control-Allow-Origin", "*");
                        if let Some(ar) = media.accept_ranges {
                            builder = builder.header("Accept-Ranges", ar);
                        }
                        if let Some(cr) = media.content_range {
                            builder = builder.header("Content-Range", cr);
                        }
                        let resp = builder.body(media.bytes).unwrap();
                        responder.respond(resp);
                    }
                    Err(e) => {
                        let resp = tauri::http::Response::builder()
                            .status(502)
                            .body(e.to_string().into_bytes())
                            .unwrap();
                        responder.respond(resp);
                    }
                }
            });
        })
        .setup(|app| {
            let data_dir = app
                .path()
                .app_data_dir()
                .expect("Failed to resolve app data dir");
            std::fs::create_dir_all(&data_dir)?;
            let db_path = data_dir.join("canvas_desktop.db");
            let db = Arc::new(Database::open(&db_path)?);
            let http = reqwest::Client::builder()
                .user_agent("CanvasDesktop/0.1.0")
                .timeout(std::time::Duration::from_secs(45))
                .build()?;
            let auth = Arc::new(AuthManager::new(http.clone(), db.clone()));
            let api = Arc::new(CanvasClient::new(http.clone(), auth.clone()));

            let db_tray = db.clone();
            let api_tray = api.clone();
            let db_poll = db.clone();
            let api_poll = api.clone();

            app.manage(AppState {
                http,
                db,
                auth,
                api,
            });

            if let Err(e) = setup_tray(app.handle(), db_tray, api_tray) {
                eprintln!("Tray setup warning: {e}");
            }

            spawn_background_poller(app.handle().clone(), db_poll, api_poll);
            Ok(())
        })
        .on_window_event(|window, event| {
            if window.label() == "main" {
                if let WindowEvent::CloseRequested { api, .. } = event {
                    let minimize = window
                        .app_handle()
                        .state::<AppState>()
                        .db
                        .get_settings()
                        .map(|s| s.minimize_to_tray)
                        .unwrap_or(true);
                    if minimize {
                        api.prevent_close();
                        let _ = window.hide();
                    }
                }
            }
        })
        .invoke_handler(tauri::generate_handler![
            verify_school,
            start_mobile_oauth,
            get_oauth_state,
            login_with_manual_token,
            list_accounts,
            get_active_account,
            switch_account,
            sign_out,
            canvas_request,
            canvas_get_all_pages,
            upload_submission_file,
            upload_user_file,
            download_file,
            download_to_subfolder,
            open_file_with_system_app,
            reveal_in_folder,
            open_folder,
            check_files_exist,
            write_text_file,
            write_text_to_subfolder,
            remove_synced_files,
            save_annotated_pdf,
            delete_annotated_pdf,
            open_app_window,
            send_custom_notification,
            open_authenticated_window,
            transfers::cancel_transfer,
            video::resolve_video_stream,
            video::sign_in_video_service,
            video::download_lecture_video,
            transcribe::list_transcription_models,
            transcribe::get_lecture_transcript,
            transcribe::transcribe_lecture,
            transcribe::get_live_transcribe_state,
            transcribe::start_live_transcribe,
            transcribe::update_live_transcribe_cursor,
            transcribe::stop_live_transcribe,
            slides::index_slide_deck,
            slides::get_cached_slide_alignment,
            slides::start_slide_sync,
            slides::update_slide_sync_cursor,
            slides::stop_slide_sync,
            poll_now,
            send_test_notification,
            get_notifications,
            mark_notification_read,
            mark_all_notifications_read,
            clear_notifications,
            get_settings,
            update_settings,
            get_last_sync_at,
            save_site_credential,
            list_site_credentials,
            delete_site_credential,
            fetch_external_page,
            download_external_file,
            download_external_to_subfolder,
            open_external_file_with_system_app,
            index_course_file,
            list_indexed_files,
            remove_indexed_files,
            search_course_files,
        ])
        .build(tauri::generate_context!())
        .expect("error while building Canvas Desktop")
        .run(|_app, event| {
            if matches!(event, tauri::RunEvent::Exit) {
                transcribe::shutdown_all();
                slides::shutdown_all();
            }
        });
}
