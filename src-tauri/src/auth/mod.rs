use crate::db::{AccountRecord, Database};
use crate::error::AppError;
use chrono::Utc;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::sync::{Arc, RwLock};
use tauri::{AppHandle, Emitter, Manager, WebviewUrl, WebviewWindowBuilder};
use tokio::sync::Mutex;
use url::Url;
use uuid::Uuid;

pub const MOBILE_CALLBACK_URL: &str = "https://sso.canvaslms.com/canvas/login";
pub const MOBILE_VERIFY_URL: &str = "https://sso.canvaslms.com/api/v1/mobile_verify.json";
const KEYRING_SERVICE: &str = "com.canvasdesktop.app";

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum MobilePlatform {
    Android,
    Ios,
}

impl MobilePlatform {
    pub fn user_agent(self) -> &'static str {
        match self {
            MobilePlatform::Android => "candroid/8.7.1 (291)",
            MobilePlatform::Ios => "iCanvas/8.8.1 (30997) iPad/iPadOS 26.4",
        }
    }

    pub fn as_str(self) -> &'static str {
        match self {
            MobilePlatform::Android => "android",
            MobilePlatform::Ios => "ios",
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MobileVerifyResponse {
    pub authorized: bool,
    pub result: Option<i64>,
    pub client_id: Option<String>,
    pub client_secret: Option<String>,
    pub api_key: Option<String>,
    pub base_url: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AccountSecrets {
    pub access_token: String,
    pub refresh_token: Option<String>,
    pub client_id: Option<String>,
    pub client_secret: Option<String>,
    pub expires_at: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub enum OAuthCallback {
    Code(String),
    Error(String),
}

/// Parses an OAuth navigation URL and returns a callback only when a non-empty
/// `code` or `error` query parameter is present, so intermediate redirects to
/// `sso.canvaslms.com/canvas/login` never prematurely close the login popup.
pub fn extract_oauth_callback(url: &Url) -> Option<OAuthCallback> {
    let host = url.host_str().unwrap_or("").to_lowercase();
    let path = url.path();
    let is_callback = (host == "sso.canvaslms.com" && path.starts_with("/canvas/login"))
        || path.contains("/login/oauth2/login_success");
    if !is_callback {
        return None;
    }

    let mut code: Option<String> = None;
    let mut error: Option<String> = None;
    let mut error_desc: Option<String> = None;

    for (k, v) in url.query_pairs() {
        let val = v.trim();
        if val.is_empty() {
            continue;
        }
        match k.as_ref() {
            "code" => code = Some(val.to_string()),
            "error" => error = Some(val.to_string()),
            "error_description" => error_desc = Some(val.to_string()),
            _ => {}
        }
    }

    if let Some(c) = code {
        return Some(OAuthCallback::Code(c));
    }
    if let Some(e) = error {
        let msg = match error_desc {
            Some(desc) => format!("{e}: {desc}"),
            None => e,
        };
        return Some(OAuthCallback::Error(msg));
    }
    None
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct OAuthFlowState {
    pub status: String, // "idle" | "waiting" | "exchanging" | "complete" | "error"
    pub message: Option<String>,
    pub account: Option<AccountRecord>,
}

impl Default for OAuthFlowState {
    fn default() -> Self {
        Self {
            status: "idle".to_string(),
            message: None,
            account: None,
        }
    }
}

#[derive(Debug, Deserialize)]
struct TokenUser {
    id: i64,
    name: Option<String>,
}

#[derive(Debug, Deserialize)]
struct TokenResponse {
    access_token: String,
    refresh_token: Option<String>,
    expires_in: Option<f64>,
    user: Option<TokenUser>,
}

#[derive(Debug, Deserialize)]
struct CanvasSelfUser {
    id: i64,
    name: Option<String>,
    short_name: Option<String>,
    primary_email: Option<String>,
    email: Option<String>,
    avatar_url: Option<String>,
}

pub fn normalize_school_domain(input: &str) -> Result<String, AppError> {
    let trimmed = input.trim();
    if trimmed.is_empty() {
        return Err(AppError::InvalidDomain("Domain cannot be empty".into()));
    }
    let with_scheme = if trimmed.starts_with("http://") || trimmed.starts_with("https://") {
        trimmed.to_string()
    } else {
        format!("https://{trimmed}")
    };
    let parsed = Url::parse(&with_scheme)
        .map_err(|_| AppError::InvalidDomain(format!("Cannot parse '{trimmed}'")))?;
    let host = parsed
        .host_str()
        .ok_or_else(|| AppError::InvalidDomain(format!("Missing host in '{trimmed}'")))?;
    if !host.contains('.') || host.contains(' ') {
        return Err(AppError::InvalidDomain(format!(
            "'{host}' does not look like a valid Canvas domain"
        )));
    }
    Ok(host.to_lowercase())
}

pub async fn verify_school_domain(
    http: &reqwest::Client,
    input: &str,
    platform: MobilePlatform,
) -> Result<MobileVerifyResponse, AppError> {
    let domain = normalize_school_domain(input)?;
    let mut url = Url::parse(MOBILE_VERIFY_URL)?;
    url.query_pairs_mut().append_pair("domain", &domain);

    let resp = http
        .get(url)
        .header("User-Agent", platform.user_agent())
        .send()
        .await?;

    if !resp.status().is_success() {
        return Err(AppError::Api {
            status: resp.status().as_u16(),
            message: format!("mobile_verify.json returned HTTP {}", resp.status()),
        });
    }

    let mut data: MobileVerifyResponse = resp.json().await?;
    // Some Canvas instances populate `api_key` or `client_secret` identically
    if data.client_secret.is_none() {
        data.client_secret = data.api_key.clone();
    }
    if let Some(ref mut base) = data.base_url {
        *base = base.trim_end_matches('/').to_string();
    }
    Ok(data)
}

fn keyring_entry(account_id: &str) -> Result<keyring::Entry, AppError> {
    Ok(keyring::Entry::new(KEYRING_SERVICE, account_id)?)
}

pub fn store_secrets(account_id: &str, secrets: &AccountSecrets) -> Result<(), AppError> {
    let entry = keyring_entry(account_id)?;
    let json = serde_json::to_string(secrets)?;
    entry.set_password(&json)?;
    Ok(())
}

pub fn load_secrets(account_id: &str) -> Result<Option<AccountSecrets>, AppError> {
    let entry = keyring_entry(account_id)?;
    match entry.get_password() {
        Ok(raw) => Ok(Some(serde_json::from_str(&raw)?)),
        Err(keyring::Error::NoEntry) => Ok(None),
        Err(e) => Err(AppError::from(e)),
    }
}

pub fn delete_secrets(account_id: &str) -> Result<(), AppError> {
    let entry = keyring_entry(account_id)?;
    match entry.delete_credential() {
        Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
        Err(e) => Err(AppError::from(e)),
    }
}

pub struct AuthManager {
    pub http: reqwest::Client,
    pub db: Arc<Database>,
    secrets_cache: RwLock<HashMap<String, AccountSecrets>>,
    oauth_state: RwLock<OAuthFlowState>,
    refresh_lock: Mutex<()>,
}

impl AuthManager {
    pub fn new(http: reqwest::Client, db: Arc<Database>) -> Self {
        Self {
            http,
            db,
            secrets_cache: RwLock::new(HashMap::new()),
            oauth_state: RwLock::new(OAuthFlowState::default()),
            refresh_lock: Mutex::new(()),
        }
    }

    pub fn get_oauth_state(&self) -> OAuthFlowState {
        self.oauth_state
            .read()
            .map(|s| s.clone())
            .unwrap_or_default()
    }

    pub fn set_oauth_state(&self, state: OAuthFlowState) {
        if let Ok(mut s) = self.oauth_state.write() {
            *s = state;
        }
    }

    pub fn get_active_credentials(&self) -> Result<(AccountRecord, AccountSecrets), AppError> {
        let account = self
            .db
            .get_active_account()?
            .ok_or_else(|| AppError::Unauthorized("No active account signed in".into()))?;

        self.get_credentials_for_account(&account.id)
    }

    pub fn get_credentials_for_account(
        &self,
        account_id: &str,
    ) -> Result<(AccountRecord, AccountSecrets), AppError> {
        let account = self
            .db
            .list_accounts()?
            .into_iter()
            .find(|account| account.id == account_id)
            .ok_or_else(|| AppError::Unauthorized("Canvas account is no longer connected".into()))?;

        if let Ok(cache) = self.secrets_cache.read() {
            if let Some(sec) = cache.get(account_id) {
                return Ok((account, sec.clone()));
            }
        }

        let secrets = load_secrets(account_id)?
            .ok_or_else(|| AppError::Unauthorized("Stored credentials missing from keychain".into()))?;

        if let Ok(mut cache) = self.secrets_cache.write() {
            cache.insert(account_id.to_string(), secrets.clone());
        }
        Ok((account, secrets))
    }

    fn save_secrets_both(&self, account_id: &str, secrets: &AccountSecrets) -> Result<(), AppError> {
        store_secrets(account_id, secrets)?;
        if let Ok(mut cache) = self.secrets_cache.write() {
            cache.insert(account_id.to_string(), secrets.clone());
        }
        Ok(())
    }

    /// Single-flight token rotation refresh. Concurrent 401 callers wait on `refresh_lock`
    /// and skip redundant refreshes if the token already rotated while waiting.
    pub async fn refresh_token_single_flight(
        &self,
        account_id: &str,
        failed_access_token: &str,
    ) -> Result<String, AppError> {
        let _guard = self.refresh_lock.lock().await;

        let (account, current_secrets) = self.get_active_credentials()?;
        if account.id != account_id {
            return Err(AppError::Unauthorized("Active account changed during refresh".into()));
        }

        // Another concurrent task already rotated the token.
        if current_secrets.access_token != failed_access_token {
            return Ok(current_secrets.access_token);
        }

        let refresh_token = current_secrets
            .refresh_token
            .clone()
            .ok_or_else(|| AppError::Unauthorized("Session expired and no refresh token available".into()))?;
        let client_id = current_secrets
            .client_id
            .clone()
            .ok_or_else(|| AppError::Unauthorized("Missing OAuth client_id for token refresh".into()))?;
        let client_secret = current_secrets
            .client_secret
            .clone()
            .ok_or_else(|| AppError::Unauthorized("Missing OAuth client_secret for token refresh".into()))?;

        let token_url = format!("{}/login/oauth2/token", account.base_url.trim_end_matches('/'));
        let resp = self
            .http
            .post(&token_url)
            .form(&[
                ("grant_type", "refresh_token"),
                ("client_id", client_id.as_str()),
                ("client_secret", client_secret.as_str()),
                ("refresh_token", refresh_token.as_str()),
            ])
            .send()
            .await?;

        if !resp.status().is_success() {
            let status = resp.status().as_u16();
            let text = resp.text().await.unwrap_or_default();
            return Err(AppError::Unauthorized(format!(
                "Token refresh failed ({status}): {text}"
            )));
        }

        let token_data: TokenResponse = resp.json().await?;
        let expires_at = token_data
            .expires_in
            .map(|secs| (Utc::now() + chrono::Duration::seconds(secs.round() as i64)).to_rfc3339());

        let new_secrets = AccountSecrets {
            access_token: token_data.access_token.clone(),
            refresh_token: token_data.refresh_token.or(current_secrets.refresh_token),
            client_id: Some(client_id),
            client_secret: Some(client_secret),
            expires_at,
        };
        self.save_secrets_both(&account.id, &new_secrets)?;
        Ok(token_data.access_token)
    }

    pub async fn complete_oauth_exchange(
        &self,
        base_url: &str,
        client_id: &str,
        client_secret: &str,
        code: &str,
        platform: MobilePlatform,
    ) -> Result<AccountRecord, AppError> {
        let clean_base = base_url.trim_end_matches('/').to_string();
        let token_url = format!("{clean_base}/login/oauth2/token");

        let resp = self
            .http
            .post(&token_url)
            .header("User-Agent", platform.user_agent())
            .form(&[
                ("grant_type", "authorization_code"),
                ("client_id", client_id),
                ("client_secret", client_secret),
                ("redirect_uri", MOBILE_CALLBACK_URL),
                ("code", code),
            ])
            .send()
            .await?;

        if !resp.status().is_success() {
            let status = resp.status().as_u16();
            let body = resp.text().await.unwrap_or_default();
            return Err(AppError::Unauthorized(format!(
                "OAuth token exchange failed ({status}): {body}"
            )));
        }

        let token_data: TokenResponse = resp.json().await?;
        let expires_at = token_data
            .expires_in
            .map(|secs| (Utc::now() + chrono::Duration::seconds(secs.round() as i64)).to_rfc3339());

        let user = match self
            .fetch_self_user(&clean_base, &token_data.access_token, Some(platform))
            .await
        {
            Ok(u) => u,
            Err(e) => {
                eprintln!("[oauth] fetch_self_user failed, checking token user fallback: {e}");
                if let Some(tu) = token_data.user {
                    CanvasSelfUser {
                        id: tu.id,
                        name: tu.name,
                        short_name: None,
                        primary_email: None,
                        email: None,
                        avatar_url: None,
                    }
                } else {
                    return Err(e);
                }
            }
        };
        let account_id = format!("{}::{}", clean_base, user.id);

        let account = AccountRecord {
            id: account_id.clone(),
            base_url: clean_base,
            user_id: user.id,
            user_name: user
                .name
                .or(user.short_name)
                .unwrap_or_else(|| "Canvas User".into()),
            user_email: user.primary_email.or(user.email),
            avatar_url: user.avatar_url,
            auth_mode: "oauth_mobile".into(),
            platform: platform.as_str().into(),
            is_active: true,
            created_at: Utc::now().to_rfc3339(),
        };

        let secrets = AccountSecrets {
            access_token: token_data.access_token,
            refresh_token: token_data.refresh_token,
            client_id: Some(client_id.to_string()),
            client_secret: Some(client_secret.to_string()),
            expires_at,
        };

        self.save_secrets_both(&account_id, &secrets)?;
        self.db.upsert_account(&account, true)?;
        Ok(account)
    }

    pub async fn login_with_manual_token(
        &self,
        input_url: &str,
        token: &str,
    ) -> Result<AccountRecord, AppError> {
        let domain = normalize_school_domain(input_url)?;
        let clean_base = format!("https://{domain}");
        let trimmed_token = token.trim();
        if trimmed_token.is_empty() {
            return Err(AppError::Unauthorized("Access token cannot be empty".into()));
        }

        let user = self.fetch_self_user(&clean_base, trimmed_token, None).await?;
        let account_id = format!("{}::{}", clean_base, user.id);

        let account = AccountRecord {
            id: account_id.clone(),
            base_url: clean_base,
            user_id: user.id,
            user_name: user
                .name
                .or(user.short_name)
                .unwrap_or_else(|| "Canvas User".into()),
            user_email: user.primary_email.or(user.email),
            avatar_url: user.avatar_url,
            auth_mode: "manual_token".into(),
            platform: "manual".into(),
            is_active: true,
            created_at: Utc::now().to_rfc3339(),
        };

        let secrets = AccountSecrets {
            access_token: trimmed_token.to_string(),
            refresh_token: None,
            client_id: None,
            client_secret: None,
            expires_at: None,
        };

        self.save_secrets_both(&account_id, &secrets)?;
        self.db.upsert_account(&account, true)?;
        Ok(account)
    }

    async fn fetch_self_user(
        &self,
        base_url: &str,
        access_token: &str,
        platform: Option<MobilePlatform>,
    ) -> Result<CanvasSelfUser, AppError> {
        let url = format!("{}/api/v1/users/self", base_url.trim_end_matches('/'));
        let mut req = self.http.get(&url).bearer_auth(access_token);
        if let Some(p) = platform {
            req = req.header("User-Agent", p.user_agent());
        }
        let resp = req.send().await?;

        if !resp.status().is_success() {
            let status = resp.status().as_u16();
            let text = resp.text().await.unwrap_or_default();
            return Err(AppError::Unauthorized(format!(
                "Failed to verify user profile ({status}): {text}"
            )));
        }
        Ok(resp.json().await?)
    }

    pub async fn sign_out(&self, account_id: &str) -> Result<(), AppError> {
        let accounts = self.db.list_accounts()?;
        if let Some(acc) = accounts.into_iter().find(|a| a.id == account_id) {
            if let Ok(Some(sec)) = load_secrets(&acc.id) {
                let url = format!("{}/login/oauth2/token", acc.base_url.trim_end_matches('/'));
                let _ = self
                    .http
                    .delete(&url)
                    .bearer_auth(&sec.access_token)
                    .send()
                    .await;
            }
        }
        let _ = delete_secrets(account_id);
        if let Ok(mut cache) = self.secrets_cache.write() {
            cache.remove(account_id);
        }
        self.db.delete_account(account_id)?;
        Ok(())
    }

    pub fn open_oauth_window(
        app: &AppHandle,
        verify: &MobileVerifyResponse,
        platform: MobilePlatform,
        auth_manager: Arc<AuthManager>,
    ) -> Result<(), AppError> {
        if !verify.authorized {
            return Err(AppError::Unauthorized(
                "This school is not authorized for Canvas mobile login.".into(),
            ));
        }
        let base_url = verify
            .base_url
            .clone()
            .ok_or_else(|| AppError::InvalidDomain("Missing base_url from mobile_verify".into()))?;
        let client_id = verify
            .client_id
            .clone()
            .ok_or_else(|| AppError::InvalidDomain("Missing client_id from mobile_verify".into()))?;
        let client_secret = verify
            .client_secret
            .clone()
            .or_else(|| verify.api_key.clone())
            .ok_or_else(|| AppError::InvalidDomain("Missing client_secret from mobile_verify".into()))?;

        let mut auth_url = Url::parse(&format!("{}/login/oauth2/auth", base_url.trim_end_matches('/')))?;
        auth_url
            .query_pairs_mut()
            .append_pair("client_id", &client_id)
            .append_pair("response_type", "code")
            .append_pair("redirect_uri", MOBILE_CALLBACK_URL)
            .append_pair("purpose", "Canvas Desktop")
            .append_pair("mobile", "1");

        // Close any existing oauth login windows before opening a fresh one
        for (label, win) in app.webview_windows() {
            if label.starts_with("oauth-login") {
                let _ = win.close();
            }
        }

        auth_manager.set_oauth_state(OAuthFlowState {
            status: "waiting".to_string(),
            message: Some("Waiting for sign-in in the school login window...".to_string()),
            account: None,
        });
        let _ = app.emit("oauth:status", "Waiting for sign-in in the school login window...");

        let app_handle = app.clone();
        let auth_for_nav = auth_manager.clone();
        let auth_for_close = auth_manager.clone();
        let handled = Arc::new(std::sync::atomic::AtomicBool::new(false));
        let handled_nav = handled.clone();
        let handled_close = handled.clone();
        let app_for_close = app.clone();

        let popup = WebviewWindowBuilder::new(
            app,
            format!("oauth-login-{}", Uuid::new_v4().simple()),
            WebviewUrl::External(auth_url),
        )
        .title("Sign in to Canvas")
        .inner_size(560.0, 740.0)
        .center()
        .on_navigation(move |nav_url| {
            if let Some(callback) = extract_oauth_callback(nav_url) {
                if !handled_nav.swap(true, std::sync::atomic::Ordering::SeqCst) {
                    let app_c = app_handle.clone();
                    let auth_c = auth_for_nav.clone();
                    let base_c = base_url.clone();
                    let cid_c = client_id.clone();
                    let csec_c = client_secret.clone();

                    tauri::async_runtime::spawn(async move {
                        // Close all oauth login windows and bring main window to focus
                        for (label, win) in app_c.webview_windows() {
                            if label.starts_with("oauth-login") {
                                let _ = win.close();
                            }
                        }
                        if let Some(main_win) = app_c.get_webview_window("main") {
                            let _ = main_win.show();
                            let _ = main_win.unminimize();
                            let _ = main_win.set_focus();
                        }

                        match callback {
                            OAuthCallback::Error(msg) => {
                                let full_msg = format!("Authorization cancelled or denied: {msg}");
                                eprintln!("[oauth] callback error: {full_msg}");
                                auth_c.set_oauth_state(OAuthFlowState {
                                    status: "error".to_string(),
                                    message: Some(full_msg.clone()),
                                    account: None,
                                });
                                let _ = app_c.emit("oauth:error", full_msg);
                            }
                            OAuthCallback::Code(code_val) => {
                                auth_c.set_oauth_state(OAuthFlowState {
                                    status: "exchanging".to_string(),
                                    message: Some("Completing sign-in with Canvas...".to_string()),
                                    account: None,
                                });
                                let _ = app_c.emit("oauth:status", "Completing sign-in with Canvas...");

                                match auth_c
                                    .complete_oauth_exchange(
                                        &base_c,
                                        &cid_c,
                                        &csec_c,
                                        &code_val,
                                        platform,
                                    )
                                    .await
                                {
                                    Ok(account) => {
                                        auth_c.set_oauth_state(OAuthFlowState {
                                            status: "complete".to_string(),
                                            message: None,
                                            account: Some(account.clone()),
                                        });
                                        let _ = app_c.emit("oauth:complete", &account);
                                    }
                                    Err(e) => {
                                        let msg = e.to_string();
                                        eprintln!("[oauth] exchange failed: {msg}");
                                        auth_c.set_oauth_state(OAuthFlowState {
                                            status: "error".to_string(),
                                            message: Some(msg.clone()),
                                            account: None,
                                        });
                                        let _ = app_c.emit("oauth:error", msg);
                                    }
                                }
                            }
                        }
                    });
                }
                return false;
            }
            true
        })
        .build()?;

        popup.on_window_event(move |event| {
            if matches!(event, tauri::WindowEvent::Destroyed)
                && !handled_close.load(std::sync::atomic::Ordering::SeqCst)
            {
                auth_for_close.set_oauth_state(OAuthFlowState::default());
                let _ = app_for_close.emit("oauth:cancelled", ());
            }
        });

        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn normalize_domain_handles_various_inputs() {
        assert_eq!(normalize_school_domain("canvas.ust.hk").unwrap(), "canvas.ust.hk");
        assert_eq!(
            normalize_school_domain("https://CANVAS.UST.HK/courses/1234/modules").unwrap(),
            "canvas.ust.hk"
        );
        assert_eq!(
            normalize_school_domain("  http://school.instructure.com/  ").unwrap(),
            "school.instructure.com"
        );
        assert!(normalize_school_domain("").is_err());
        assert!(normalize_school_domain("notadomain").is_err());
    }

    #[test]
    fn mobile_platform_user_agents_match_article() {
        assert_eq!(MobilePlatform::Android.user_agent(), "candroid/8.7.1 (291)");
        assert_eq!(
            MobilePlatform::Ios.user_agent(),
            "iCanvas/8.8.1 (30997) iPad/iPadOS 26.4"
        );
    }

    #[test]
    fn extract_oauth_callback_ignores_redirects_without_code_or_error() {
        let with_code = Url::parse("https://sso.canvaslms.com/canvas/login?code=abc123").unwrap();
        assert_eq!(
            extract_oauth_callback(&with_code),
            Some(OAuthCallback::Code("abc123".into()))
        );

        let with_error = Url::parse(
            "https://sso.canvaslms.com/canvas/login?error=access_denied&error_description=User+denied",
        )
        .unwrap();
        assert_eq!(
            extract_oauth_callback(&with_error),
            Some(OAuthCallback::Error("access_denied: User denied".into()))
        );

        let no_params = Url::parse("https://sso.canvaslms.com/canvas/login").unwrap();
        assert_eq!(extract_oauth_callback(&no_params), None);

        let auth_page = Url::parse("https://school.edu/login/oauth2/auth?client_id=123").unwrap();
        assert_eq!(extract_oauth_callback(&auth_page), None);
    }
}
