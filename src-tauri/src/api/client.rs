use crate::auth::AuthManager;
use crate::error::AppError;
use futures_util::StreamExt;
use reqwest::header::{ACCEPT_RANGES, AUTHORIZATION, CONTENT_RANGE, CONTENT_TYPE, LINK, LOCATION, RANGE};
use reqwest::{Method, Response};
use serde::Serialize;
use serde_json::Value;
use std::path::Path;
use std::sync::Arc;
use tauri::{AppHandle, Emitter};
use tokio::io::AsyncWriteExt;
use url::Url;

#[derive(Clone, Serialize)]
pub struct TransferProgress {
    pub id: String,
    pub bytes: u64,
    pub total: Option<u64>,
    pub stage: String,
}

/// Parses RFC 5988 `Link` header and returns the URL for `rel="next"`, if any.
pub fn parse_next_link(link_header: &str) -> Option<String> {
    for part in link_header.split(',') {
        let trimmed = part.trim();
        if let Some(semi_idx) = trimmed.find(';') {
            let url_part = trimmed[..semi_idx].trim();
            let params_part = trimmed[semi_idx + 1..].trim();
            let has_next = params_part
                .split(';')
                .any(|p| p.trim().eq_ignore_ascii_case("rel=\"next\"") || p.trim().eq_ignore_ascii_case("rel=next"));
            if has_next && url_part.starts_with('<') && url_part.ends_with('>') {
                return Some(url_part[1..url_part.len() - 1].to_string());
            }
        }
    }
    None
}

pub struct CanvasClient {
    pub http: reqwest::Client,
    pub auth: Arc<AuthManager>,
}

const MEDIA_RANGE_CHUNK_BYTES: u64 = 2 * 1024 * 1024; // 2 MiB per Range chunk for instant MP4 startup & seeking

pub struct MediaProxyResponse {
    pub status: u16,
    pub bytes: Vec<u8>,
    pub content_type: String,
    pub content_range: Option<String>,
    pub accept_ranges: Option<String>,
}

/// Caps open-ended or oversized `Range: bytes=...` headers to a bounded chunk so Tauri's
/// custom URI scheme protocol can return `206 Partial Content` in milliseconds instead of
/// buffering an entire multi-hundred-MB MP4 file into memory before frame 1.
pub fn clamp_range_header(raw_range: &str, max_chunk: u64) -> String {
    let trimmed = raw_range.trim();
    let Some(spec) = trimmed
        .strip_prefix("bytes=")
        .or_else(|| trimmed.strip_prefix("BYTES="))
    else {
        return trimmed.to_string();
    };
    // Multiple ranges (comma-separated) or suffix ranges (`-500`) pass through verbatim.
    if spec.contains(',') || spec.starts_with('-') {
        return trimmed.to_string();
    }
    let Some((start_str, end_str)) = spec.split_once('-') else {
        return trimmed.to_string();
    };
    let Ok(start) = start_str.trim().parse::<u64>() else {
        return trimmed.to_string();
    };
    let max_end = start.saturating_add(max_chunk.saturating_sub(1));
    if end_str.trim().is_empty() {
        return format!("bytes={start}-{max_end}");
    }
    if let Ok(end) = end_str.trim().parse::<u64>() {
        if end >= start && end.saturating_sub(start).saturating_add(1) > max_chunk {
            return format!("bytes={start}-{max_end}");
        }
    }
    trimmed.to_string()
}

impl CanvasClient {
    pub fn new(http: reqwest::Client, auth: Arc<AuthManager>) -> Self {
        Self { http, auth }
    }

    fn build_url(&self, base_url: &str, path_or_url: &str, query: Option<&[(String, String)]>) -> Result<Url, AppError> {
        let mut url = if path_or_url.starts_with("http://") || path_or_url.starts_with("https://") {
            Url::parse(path_or_url)?
        } else {
            let p = if path_or_url.starts_with('/') {
                path_or_url.to_string()
            } else {
                format!("/{path_or_url}")
            };
            Url::parse(&format!("{}{p}", base_url.trim_end_matches('/')))?
        };
        if let Some(q) = query {
            let mut pairs = url.query_pairs_mut();
            for (k, v) in q {
                pairs.append_pair(k, v);
            }
        }
        Ok(url)
    }

    fn is_same_canvas_origin(base_url: &str, url: &Url) -> bool {
        let Ok(base) = Url::parse(base_url) else {
            return false;
        };

        base.scheme().eq_ignore_ascii_case(url.scheme())
            && base.host_str().map(str::to_ascii_lowercase)
                == url.host_str().map(str::to_ascii_lowercase)
            && base.port_or_known_default() == url.port_or_known_default()
    }

    async fn send_with_auth_for_account(
        &self,
        account_id: &str,
        method: Method,
        url: &Url,
        body: Option<&Value>,
    ) -> Result<Response, AppError> {
        let (account, secrets) = self.auth.get_credentials_for_account(account_id)?;
        let same_origin = Self::is_same_canvas_origin(&account.base_url, url);
        let token = secrets.access_token.clone();

        let resp = self
            .execute_once(method.clone(), url, same_origin.then_some(token.as_str()), body)
            .await?;
        if same_origin && resp.status() == reqwest::StatusCode::UNAUTHORIZED {
            // Attempt single-flight token rotation refresh (if refresh token exists)
            if secrets.refresh_token.is_some() {
                let new_token = self
                    .auth
                    .refresh_token_single_flight(&account.id, &token)
                    .await?;
                return self.execute_once(method, url, Some(&new_token), body).await;
            }
        }
        Ok(resp)
    }

    async fn execute_once(
        &self,
        method: Method,
        url: &Url,
        token: Option<&str>,
        body: Option<&Value>,
    ) -> Result<Response, AppError> {
        let mut req = self.http.request(method, url.clone());
        if let Some(token) = token {
            req = req.header(AUTHORIZATION, format!("Bearer {token}"));
        }
        if let Some(b) = body {
            req = req.json(b);
        }
        Ok(req.send().await?)
    }

    async fn handle_response_json(&self, resp: Response) -> Result<Value, AppError> {
        let status = resp.status();
        if status.is_success() {
            if status == reqwest::StatusCode::NO_CONTENT {
                return Ok(Value::Null);
            }
            let text = resp.text().await?;
            if text.trim().is_empty() {
                return Ok(Value::Null);
            }
            return Ok(serde_json::from_str(&text)?);
        }

        let code = status.as_u16();
        let retry_after = resp
            .headers()
            .get("Retry-After")
            .and_then(|v| v.to_str().ok())
            .and_then(|s| s.parse::<u64>().ok())
            .unwrap_or(5);
        let text = resp.text().await.unwrap_or_default();

        if code == 401 {
            return Err(AppError::Unauthorized(text));
        }
        if code == 403 && text.to_lowercase().contains("rate limit") {
            return Err(AppError::RateLimited {
                retry_after_secs: retry_after,
            });
        }
        if code == 403 {
            return Err(AppError::Forbidden {
                status: code,
                message: text,
            });
        }
        Err(AppError::Api {
            status: code,
            message: text,
        })
    }

    pub async fn request(
        &self,
        method: &str,
        path: &str,
        query: Option<Vec<(String, String)>>,
        body: Option<Value>,
    ) -> Result<Value, AppError> {
        let (account, _) = self.auth.get_active_credentials()?;
        self.request_for_account(&account.id, method, path, query, body)
            .await
    }

    pub async fn request_for_account(
        &self,
        account_id: &str,
        method: &str,
        path: &str,
        query: Option<Vec<(String, String)>>,
        body: Option<Value>,
    ) -> Result<Value, AppError> {
        let (account, _) = self.auth.get_credentials_for_account(account_id)?;
        let parsed_method = method
            .parse::<Method>()
            .map_err(|_| AppError::Other(format!("Invalid HTTP method: {method}")))?;
        let url = self.build_url(&account.base_url, path, query.as_deref())?;
        let resp = self
            .send_with_auth_for_account(account_id, parsed_method, &url, body.as_ref())
            .await?;
        self.handle_response_json(resp).await
    }

    pub async fn get_all_pages(
        &self,
        path: &str,
        query: Option<Vec<(String, String)>>,
        max_pages: usize,
    ) -> Result<Vec<Value>, AppError> {
        let (account, _) = self.auth.get_active_credentials()?;
        self.get_all_pages_for_account(&account.id, path, query, max_pages)
            .await
    }

    pub async fn get_all_pages_for_account(
        &self,
        account_id: &str,
        path: &str,
        query: Option<Vec<(String, String)>>,
        max_pages: usize,
    ) -> Result<Vec<Value>, AppError> {
        let (account, _) = self.auth.get_credentials_for_account(account_id)?;
        let mut next_url = Some(self.build_url(&account.base_url, path, query.as_deref())?);
        let mut all_items = Vec::new();
        let mut page_count = 0usize;

        while let Some(url) = next_url {
            if page_count >= max_pages {
                break;
            }
            page_count += 1;

            let resp = self
                .send_with_auth_for_account(account_id, Method::GET, &url, None)
                .await?;
            let link_hdr = resp
                .headers()
                .get(LINK)
                .and_then(|v| v.to_str().ok())
                .map(|s| s.to_string());

            let json = self.handle_response_json(resp).await?;
            match json {
                Value::Array(arr) => all_items.extend(arr),
                other => {
                    all_items.push(other);
                    break;
                }
            }

            next_url = link_hdr
                .as_deref()
                .and_then(parse_next_link)
                .and_then(|u| Url::parse(&u).ok());
        }

        Ok(all_items)
    }

    /// Implements Canvas's 3-step file upload protocol.
    async fn upload_file_three_step(
        &self,
        app: &AppHandle,
        init_path: &str,
        file_path: &str,
        extra_params: Vec<(String, String)>,
        progress_id: &str,
    ) -> Result<Value, AppError> {
        let path = Path::new(file_path);
        let file_name = path
            .file_name()
            .and_then(|n| n.to_str())
            .ok_or_else(|| AppError::Other("Invalid file name".into()))?
            .to_string();
        let bytes = tokio::fs::read(path).await?;
        let file_size = bytes.len() as u64;
        let content_type = mime_guess::from_path(path)
            .first_or_octet_stream()
            .to_string();

        let _ = app.emit(
            "upload:progress",
            TransferProgress {
                id: progress_id.to_string(),
                bytes: 0,
                total: Some(file_size),
                stage: "initiating".into(),
            },
        );

        // Step 1: Request upload slot from Canvas
        let mut init_body = serde_json::Map::new();
        init_body.insert("name".into(), Value::String(file_name.clone()));
        init_body.insert("size".into(), Value::Number(file_size.into()));
        init_body.insert("content_type".into(), Value::String(content_type.clone()));
        for (k, v) in extra_params {
            init_body.insert(k, Value::String(v));
        }

        let init_resp = self
            .request("POST", init_path, None, Some(Value::Object(init_body)))
            .await?;

        let upload_url = init_resp
            .get("upload_url")
            .and_then(|v| v.as_str())
            .ok_or_else(|| AppError::Other("Canvas did not return upload_url".into()))?
            .to_string();

        // Step 2: POST multipart form to upload_url with upload_params + file last
        let _ = app.emit(
            "upload:progress",
            TransferProgress {
                id: progress_id.to_string(),
                bytes: file_size / 3,
                total: Some(file_size),
                stage: "uploading".into(),
            },
        );

        let mut form = reqwest::multipart::Form::new();
        if let Some(params) = init_resp.get("upload_params").and_then(|v| v.as_object()) {
            for (k, v) in params {
                let val_str = match v {
                    Value::String(s) => s.clone(),
                    other => other.to_string(),
                };
                form = form.text(k.clone(), val_str);
            }
        }
        let file_part = reqwest::multipart::Part::bytes(bytes)
            .file_name(file_name)
            .mime_str(&content_type)
            .map_err(|e| AppError::Other(e.to_string()))?;
        form = form.part("file", file_part);

        // Use a non-redirecting client so we can handle Canvas's 3xx Location confirmation cleanly
        let no_redir_client = reqwest::Client::builder()
            .user_agent("CanvasDesktop/0.1.0")
            .redirect(reqwest::redirect::Policy::none())
            .build()?;

        let upload_resp = crate::transfers::race(progress_id, async {
            Ok(no_redir_client.post(&upload_url).multipart(form).send().await?)
        })
        .await?;
        let status = upload_resp.status();

        let _ = app.emit(
            "upload:progress",
            TransferProgress {
                id: progress_id.to_string(),
                bytes: file_size,
                total: Some(file_size),
                stage: "confirming".into(),
            },
        );

        // Step 3: Confirm uploaded file
        let result = if status.is_redirection() {
            let loc = upload_resp
                .headers()
                .get(LOCATION)
                .and_then(|v| v.to_str().ok())
                .ok_or_else(|| AppError::Other("Upload redirect missing Location header".into()))?;
            self.request("GET", loc, None, None).await?
        } else if status.is_success() {
            let text = upload_resp.text().await?;
            serde_json::from_str(&text)?
        } else {
            let text = upload_resp.text().await.unwrap_or_default();
            return Err(AppError::Api {
                status: status.as_u16(),
                message: format!("File upload failed: {text}"),
            });
        };

        let _ = app.emit(
            "upload:progress",
            TransferProgress {
                id: progress_id.to_string(),
                bytes: file_size,
                total: Some(file_size),
                stage: "done".into(),
            },
        );

        Ok(result)
    }

    pub async fn upload_submission_file(
        &self,
        app: &AppHandle,
        course_id: i64,
        assignment_id: i64,
        file_path: &str,
        progress_id: &str,
    ) -> Result<Value, AppError> {
        let init_path = format!(
            "/api/v1/courses/{course_id}/assignments/{assignment_id}/submissions/self/files"
        );
        self.upload_file_three_step(app, &init_path, file_path, Vec::new(), progress_id)
            .await
    }

    pub async fn upload_user_file(
        &self,
        app: &AppHandle,
        file_path: &str,
        parent_folder_path: Option<String>,
        progress_id: &str,
    ) -> Result<Value, AppError> {
        let mut extra = Vec::new();
        if let Some(p) = parent_folder_path {
            extra.push(("parent_folder_path".into(), p));
        }
        self.upload_file_three_step(
            app,
            "/api/v1/users/self/files",
            file_path,
            extra,
            progress_id,
        )
        .await
    }

    pub async fn download_file(
        &self,
        app: &AppHandle,
        file_url: &str,
        dest_path: &str,
        progress_id: &str,
    ) -> Result<String, AppError> {
        let downloaded = crate::transfers::race(progress_id, async {
            let (account, _) = self.auth.get_active_credentials()?;
            let url = self.build_url(&account.base_url, file_url, None)?;
            let resp = self
                .send_with_auth_for_account(&account.id, Method::GET, &url, None)
                .await?;
            if !resp.status().is_success() {
                return Err(AppError::Api {
                    status: resp.status().as_u16(),
                    message: format!("Failed to download file: HTTP {}", resp.status()),
                });
            }
            let total = resp.content_length();
            let mut stream = resp.bytes_stream();
            let mut file = tokio::fs::File::create(dest_path).await?;
            let mut downloaded: u64 = 0;

            while let Some(chunk) = stream.next().await {
                let data = chunk?;
                file.write_all(&data).await?;
                downloaded += data.len() as u64;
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
            Ok(downloaded)
        })
        .await;
        let downloaded = match downloaded {
            Ok(n) => n,
            Err(e) => {
                if crate::transfers::is_stopped_error(&e) {
                    let _ = tokio::fs::remove_file(dest_path).await;
                }
                return Err(e);
            }
        };
        let _ = app.emit(
            "download:progress",
            TransferProgress {
                id: progress_id.to_string(),
                bytes: downloaded,
                total: Some(downloaded),
                stage: "done".into(),
            },
        );
        Ok(dest_path.to_string())
    }

    pub async fn fetch_raw_authenticated(
        &self,
        target_url: &str,
        range_header: Option<&str>,
    ) -> Result<MediaProxyResponse, AppError> {
        let (account, secrets) = self.auth.get_active_credentials()?;
        let url = self.build_url(&account.base_url, target_url, None)?;

        // Only attach Bearer token when targeting the user's Canvas host
        let same_origin = Self::is_same_canvas_origin(&account.base_url, &url);

        let mut req = self.http.get(url.clone());
        if same_origin {
            req = req.bearer_auth(&secrets.access_token);
        }
        if let Some(range) = range_header {
            let clamped = clamp_range_header(range, MEDIA_RANGE_CHUNK_BYTES);
            req = req.header(RANGE, clamped);
        }

        let resp = req.send().await?;
        let status = resp.status();
        if !status.is_success() && status != reqwest::StatusCode::RANGE_NOT_SATISFIABLE {
            return Err(AppError::Api {
                status: status.as_u16(),
                message: format!("Media proxy failed: HTTP {}", status),
            });
        }
        let content_type = resp
            .headers()
            .get(CONTENT_TYPE)
            .and_then(|v| v.to_str().ok())
            .unwrap_or("application/octet-stream")
            .to_string();
        let content_range = resp
            .headers()
            .get(CONTENT_RANGE)
            .and_then(|v| v.to_str().ok())
            .map(|s| s.to_string());
        let accept_ranges = resp
            .headers()
            .get(ACCEPT_RANGES)
            .and_then(|v| v.to_str().ok())
            .map(|s| s.to_string())
            .or_else(|| Some("bytes".to_string()));
        let bytes = resp.bytes().await?.to_vec();
        Ok(MediaProxyResponse {
            status: status.as_u16(),
            bytes,
            content_type,
            content_range,
            accept_ranges,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_rfc5988_next_link() {
        let header = r#"<https://canvas.example.edu/api/v1/courses?page=2&per_page=50>; rel="next", <https://canvas.example.edu/api/v1/courses?page=1&per_page=50>; rel="current", <https://canvas.example.edu/api/v1/courses?page=4&per_page=50>; rel="last""#;
        assert_eq!(
            parse_next_link(header).as_deref(),
            Some("https://canvas.example.edu/api/v1/courses?page=2&per_page=50")
        );

        let last_page = r#"<https://canvas.example.edu/api/v1/courses?page=4&per_page=50>; rel="current", <https://canvas.example.edu/api/v1/courses?page=1&per_page=50>; rel="first""#;
        assert_eq!(parse_next_link(last_page), None);
    }

    #[test]
    fn only_canvas_origin_receives_bearer_credentials() {
        let base = "https://canvas.example.edu";
        let same = Url::parse("https://canvas.example.edu/api/v1/files/1").unwrap();
        let signed = Url::parse("https://storage.example.net/files/1?signature=abc").unwrap();
        let different_port = Url::parse("https://canvas.example.edu:8443/api/v1/files/1").unwrap();

        assert!(CanvasClient::is_same_canvas_origin(base, &same));
        assert!(!CanvasClient::is_same_canvas_origin(base, &signed));
        assert!(!CanvasClient::is_same_canvas_origin(base, &different_port));
    }

    #[test]
    fn clamps_open_and_oversized_range_headers() {
        let chunk = 1024;
        assert_eq!(clamp_range_header("bytes=0-", chunk), "bytes=0-1023");
        assert_eq!(clamp_range_header("bytes=2048-", chunk), "bytes=2048-3071");
        assert_eq!(clamp_range_header("bytes=0-500", chunk), "bytes=0-500");
        assert_eq!(clamp_range_header("bytes=0-999999", chunk), "bytes=0-1023");
        assert_eq!(clamp_range_header("bytes=-4096", chunk), "bytes=-4096");
    }
}
