pub mod api;
pub mod auth;
pub mod db;
pub mod error;
pub mod notifications;

use api::client::CanvasClient;
use auth::{verify_school_domain, AuthManager, MobilePlatform, MobileVerifyResponse, OAuthFlowState};
use db::{AccountRecord, Database, NotificationItem, NotificationSettings};
use error::AppError;
use notifications::poller::{run_poll_cycle, spawn_background_poller};
use serde_json::Value;
use std::sync::Arc;
use tauri::menu::{Menu, MenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Manager, State, WebviewUrl, WebviewWindowBuilder, WindowEvent};
use tauri_plugin_notification::NotificationExt;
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
    state
        .api
        .download_file(&app, &file_url, &dest_path, &progress_id)
        .await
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
fn mark_all_notifications_read(state: State<'_, AppState>) -> Result<(), AppError> {
    if let Some(account) = state.db.get_active_account()? {
        state.db.mark_all_notifications_read(&account.id)?;
    }
    Ok(())
}

#[tauri::command]
fn clear_notifications(state: State<'_, AppState>) -> Result<(), AppError> {
    if let Some(account) = state.db.get_active_account()? {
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

fn show_main_window(app: &AppHandle) {
    if let Some(win) = app.get_webview_window("main") {
        let _ = win.show();
        let _ = win.unminimize();
        let _ = win.set_focus();
    }
}

fn setup_tray(app: &AppHandle, db: Arc<Database>, api: Arc<CanvasClient>) -> Result<(), Box<dyn std::error::Error>> {
    let open_item = MenuItem::with_id(app, "open", "Open Canvas Desktop", true, None::<&str>)?;
    let poll_item = MenuItem::with_id(app, "poll", "Check for Updates Now", true, None::<&str>)?;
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

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .register_asynchronous_uri_scheme_protocol("canvas-media", |ctx, request, responder| {
            let uri_str = request.uri().to_string();
            let app = ctx.app_handle().clone();
            tauri::async_runtime::spawn(async move {
                let target_url = Url::parse(&uri_str)
                    .ok()
                    .and_then(|u| {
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
                match state.api.fetch_raw_authenticated(&target).await {
                    Ok((bytes, content_type)) => {
                        let resp = tauri::http::Response::builder()
                            .status(200)
                            .header("Content-Type", content_type)
                            .header("Access-Control-Allow-Origin", "*")
                            .body(bytes)
                            .unwrap();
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
            open_authenticated_window,
            poll_now,
            send_test_notification,
            get_notifications,
            mark_notification_read,
            mark_all_notifications_read,
            clear_notifications,
            get_settings,
            update_settings,
            get_last_sync_at,
        ])
        .run(tauri::generate_context!())
        .expect("error while running Canvas Desktop");
}
