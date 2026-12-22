//! Real-time and cached transcription of lecture recordings with whisper.cpp.
//!
//! A single `whisper-server` sidecar (built with Vulkan GPU acceleration by
//! `scripts/build-whisper.ps1`) stays warm across chunks and open tabs so the
//! speech model is loaded into VRAM once. Live sessions split the HLS playlist
//! into ~18 s chunks, prioritize the user's playhead/seek window first, stay
//! ahead of playback, and finish + cache the full lecture in the background.
//!
//! Process hygiene:
//! - Only one `whisper-server` process ever runs; switching models calls `/load`.
//! - On Windows, the sidecar is assigned to a Job Object with
//!   `JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE`, so it terminates even on hard crash.
//! - An idle watchdog shuts the server down after 3 minutes of inactivity.
//! - `shutdown_all()` terminates sessions and sidecar cleanly on app exit.

use std::collections::{BTreeMap, HashMap};
use std::net::TcpListener;
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::atomic::{AtomicBool, AtomicU64, AtomicUsize, Ordering};
use std::sync::{Arc, LazyLock, Mutex as StdMutex};
use std::time::{Duration, Instant};

use futures_util::StreamExt;
use reqwest::multipart;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use tauri::{AppHandle, Emitter, Manager, WebviewWindow};
use tokio::io::{AsyncBufReadExt, AsyncWriteExt};
use tokio::sync::{Mutex, Notify};

use crate::error::AppError;
use crate::video::{
    download_segments, ensure_hls_segment_cached, ffmpeg_command, resolve_hls_timeline,
    valid_media_path, HlsTimeline,
};

struct ModelInfo {
    id: &'static str,
    label: &'static str,
    file: &'static str,
    size: u64,
    sha256: &'static str,
}

const MODELS: &[ModelInfo] = &[
    ModelInfo {
        id: "large-v3-turbo",
        label: "Large v3 Turbo (most accurate)",
        file: "ggml-large-v3-turbo-q5_0.bin",
        size: 574_041_195,
        sha256: "394221709cd5ad1f40c46e6031ca61bce88931e6e088c188294c6d5a55ffa7e2",
    },
    ModelInfo {
        id: "small",
        label: "Small (faster)",
        file: "ggml-small-q5_1.bin",
        size: 190_085_487,
        sha256: "ae85e4a935d7a567bd102fe55afc16bb595bdb618e11b2fc7591bc08120411bb",
    },
];

const MODEL_BASE_URL: &str = "https://huggingface.co/ggerganov/whisper.cpp/resolve/main/";
const LANGUAGES: &[&str] = &["en", "auto", "zh", "yue"];
const PROGRESS_EVENT: &str = "transcribe:progress";
const LIVE_EVENT: &str = "transcribe:live";

/// Target chunk duration for real-time streaming (~2-3 HLS segments).
const CHUNK_TARGET_SECS: f64 = 18.0;
const CHUNK_MAX_SECS: f64 = 26.0;
/// Urgent lookahead window in chunks ahead of the playhead (~70-80s).
const URGENT_LOOKAHEAD_CHUNKS: usize = 4;
/// Exact PCM overlap lead prepended from the preceding chunk (1.2 s @ 16 kHz s16le).
const OVERLAP_LEAD_SECS: f64 = 1.2;
const PCM_BYTES_PER_SEC: usize = 16_000 * 2;
/// Unload warm `whisper-server` after 3 minutes of inactivity to free GPU VRAM.
const SERVER_IDLE_TIMEOUT: Duration = Duration::from_secs(180);

static LEGACY_BUSY: AtomicBool = AtomicBool::new(false);

struct LegacyBusyGuard;
impl Drop for LegacyBusyGuard {
    fn drop(&mut self) {
        LEGACY_BUSY.store(false, Ordering::SeqCst);
    }
}

fn default_true() -> bool {
    true
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct Segment {
    pub start: f64,
    pub end: f64,
    pub text: String,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct Transcript {
    pub model: String,
    pub language: Option<String>,
    pub segments: Vec<Segment>,
    #[serde(default = "default_true")]
    pub complete: bool,
    #[serde(default)]
    pub duration: Option<f64>,
    #[serde(default)]
    pub covered_ranges: Vec<(f64, f64)>,
}

#[derive(Serialize, Clone)]
pub struct ModelStatus {
    id: &'static str,
    label: &'static str,
    size: u64,
    downloaded: bool,
}

#[derive(Serialize, Clone)]
struct Progress<'a> {
    id: &'a str,
    /// "model" | "audio" | "converting" | "transcribing"
    stage: &'a str,
    /// 0–100, or None while unknown.
    percent: Option<f64>,
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct LiveTranscriptState {
    pub path: String,
    /// "idle" | "downloading_model" | "loading_model" | "running" | "complete" | "stopped" | "error"
    pub status: String,
    pub model: String,
    pub language: Option<String>,
    pub segments: Vec<Segment>,
    pub covered_ranges: Vec<(f64, f64)>,
    pub duration: f64,
    pub completed_chunks: usize,
    pub total_chunks: usize,
    pub model_download_pct: Option<f64>,
    pub error: Option<String>,
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
struct LiveTranscriptEvent {
    pub path: String,
    pub status: String,
    pub model: String,
    pub language: Option<String>,
    pub added_segments: Vec<Segment>,
    pub replace_all: bool,
    pub covered_ranges: Vec<(f64, f64)>,
    pub duration: f64,
    pub completed_chunks: usize,
    pub total_chunks: usize,
    pub model_download_pct: Option<f64>,
    pub error: Option<String>,
}

fn emit(app: &AppHandle, id: &str, stage: &str, percent: Option<f64>) {
    let _ = app.emit(PROGRESS_EVENT, Progress { id, stage, percent });
}

fn emit_live(app: &AppHandle, ev: LiveTranscriptEvent) {
    let _ = app.emit(LIVE_EVENT, ev);
}

fn data_dir(app: &AppHandle, sub: &str) -> Result<PathBuf, AppError> {
    Ok(app
        .path()
        .app_data_dir()
        .map_err(|e| AppError::Other(e.to_string()))?
        .join(sub))
}

fn model_info(id: &str) -> Result<&'static ModelInfo, AppError> {
    MODELS
        .iter()
        .find(|m| m.id == id)
        .ok_or_else(|| AppError::Other(format!("Unknown speech model: {id}")))
}

fn model_path(app: &AppHandle, m: &ModelInfo) -> Result<PathBuf, AppError> {
    Ok(data_dir(app, "whisper-models")?.join(m.file))
}

fn is_downloaded(path: &Path, m: &ModelInfo) -> bool {
    std::fs::metadata(path)
        .map(|md| md.len() == m.size)
        .unwrap_or(false)
}

pub(crate) fn transcript_path(app: &AppHandle, media_path: &str) -> Result<PathBuf, AppError> {
    Ok(data_dir(app, "transcripts")?.join(format!("{media_path}.json")))
}

fn find_sidecar(base: &str) -> Option<PathBuf> {
    let bundled = std::env::current_exe()
        .ok()
        .and_then(|exe| exe.parent().map(|d| d.join(format!("{base}.exe"))))
        .filter(|p| p.exists());
    #[cfg(debug_assertions)]
    let bundled = bundled.or_else(|| {
        Some(
            Path::new(env!("CARGO_MANIFEST_DIR"))
                .join("binaries")
                .join(format!("{base}-x86_64-pc-windows-msvc.exe")),
        )
        .filter(|p| p.exists())
    });
    bundled
}

fn whisper_exe() -> Result<PathBuf, AppError> {
    find_sidecar("whisper-cli")
        .ok_or_else(|| AppError::Other("The transcription engine (whisper-cli) is missing.".into()))
}

fn whisper_server_exe() -> Option<PathBuf> {
    find_sidecar("whisper-server")
}

fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

// ---------------- Windows Job Object (zero leaked sidecars) ----------------

#[cfg(windows)]
mod win_job {
    use std::ffi::c_void;
    use std::sync::OnceLock;

    type HANDLE = *mut c_void;

    const JOB_OBJECT_EXTENDED_LIMIT_INFORMATION_CLASS: i32 = 9;
    const JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE: u32 = 0x2000;
    const PROCESS_SET_QUOTA: u32 = 0x0100;
    const PROCESS_TERMINATE: u32 = 0x0001;

    #[repr(C)]
    #[derive(Default)]
    struct IoCounters {
        read_operation_count: u64,
        write_operation_count: u64,
        other_operation_count: u64,
        read_transfer_count: u64,
        write_transfer_count: u64,
        other_transfer_count: u64,
    }

    #[repr(C)]
    #[derive(Default)]
    struct JobObjectBasicLimitInformation {
        per_process_user_time_limit: i64,
        per_job_user_time_limit: i64,
        limit_flags: u32,
        minimum_working_set_size: usize,
        maximum_working_set_size: usize,
        active_process_limit: u32,
        affinity: usize,
        priority_class: u32,
        scheduling_class: u32,
    }

    #[repr(C)]
    #[derive(Default)]
    struct JobObjectExtendedLimitInformation {
        basic_limit_information: JobObjectBasicLimitInformation,
        io_info: IoCounters,
        process_memory_limit: usize,
        job_memory_limit: usize,
        peak_process_memory_used: usize,
        peak_job_memory_used: usize,
    }

    #[link(name = "kernel32")]
    extern "system" {
        fn CreateJobObjectW(lp_job_attributes: *mut c_void, lp_name: *const u16) -> HANDLE;
        fn SetInformationJobObject(
            h_job: HANDLE,
            job_object_information_class: i32,
            lp_job_object_information: *const c_void,
            cb_job_object_information_length: u32,
        ) -> i32;
        fn AssignProcessToJobObject(h_job: HANDLE, h_process: HANDLE) -> i32;
        fn OpenProcess(dw_desired_access: u32, b_inherit_handle: i32, dw_process_id: u32) -> HANDLE;
        fn CloseHandle(h_object: HANDLE) -> i32;
    }

    struct JobHandle(usize);

    static JOB: OnceLock<Option<JobHandle>> = OnceLock::new();

    fn get_job() -> Option<HANDLE> {
        let h = JOB.get_or_init(|| unsafe {
            let job = CreateJobObjectW(std::ptr::null_mut(), std::ptr::null());
            if job.is_null() {
                return None;
            }
            let mut info = JobObjectExtendedLimitInformation::default();
            info.basic_limit_information.limit_flags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
            let ok = SetInformationJobObject(
                job,
                JOB_OBJECT_EXTENDED_LIMIT_INFORMATION_CLASS,
                (&info as *const JobObjectExtendedLimitInformation).cast(),
                std::mem::size_of::<JobObjectExtendedLimitInformation>() as u32,
            );
            if ok == 0 {
                CloseHandle(job);
                return None;
            }
            Some(JobHandle(job as usize))
        });
        h.as_ref().map(|j| j.0 as HANDLE)
    }

    pub fn attach_pid(pid: u32) {
        let Some(job) = get_job() else {
            return;
        };
        unsafe {
            let proc = OpenProcess(PROCESS_SET_QUOTA | PROCESS_TERMINATE, 0, pid);
            if !proc.is_null() {
                let _ = AssignProcessToJobObject(job, proc);
                CloseHandle(proc);
            }
        }
    }
}

// ---------------- Model Download ----------------

/// Downloads the model once, verifying its SHA-256 before it is used.
async fn ensure_model_with_progress(
    app: &AppHandle,
    m: &ModelInfo,
    mut on_pct: impl FnMut(f64),
) -> Result<PathBuf, AppError> {
    let dest = model_path(app, m)?;
    if is_downloaded(&dest, m) {
        return Ok(dest);
    }
    if let Some(dir) = dest.parent() {
        tokio::fs::create_dir_all(dir).await?;
    }
    let part = dest.with_extension(format!("bin.{}.part", uuid::Uuid::new_v4().simple()));
    let result = async {
        let client = reqwest::Client::builder()
            .connect_timeout(Duration::from_secs(20))
            .build()?;
        let resp = client
            .get(format!("{MODEL_BASE_URL}{}", m.file))
            .send()
            .await?
            .error_for_status()?;
        let mut file = tokio::fs::File::create(&part).await?;
        let mut hasher = Sha256::new();
        let mut got: u64 = 0;
        let mut last_pct = -1.0;
        let mut body = resp.bytes_stream();
        while let Some(chunk) = body.next().await {
            let chunk = chunk?;
            hasher.update(&chunk);
            file.write_all(&chunk).await?;
            got += chunk.len() as u64;
            let pct = (got as f64 * 100.0 / m.size as f64).min(100.0).floor();
            if pct != last_pct {
                last_pct = pct;
                on_pct(pct);
            }
        }
        file.flush().await?;
        drop(file);
        if got != m.size || hex(&hasher.finalize()) != m.sha256 {
            return Err(AppError::Other(
                "The speech model download was corrupted. Please try again.".into(),
            ));
        }
        // If another task finished downloading first, rename fails harmlessly.
        if tokio::fs::rename(&part, &dest).await.is_err() && !is_downloaded(&dest, m) {
            tokio::fs::copy(&part, &dest).await?;
        }
        Ok(dest.clone())
    }
    .await;
    let _ = tokio::fs::remove_file(&part).await;
    result
}

async fn ensure_model(app: &AppHandle, job: &str, m: &ModelInfo) -> Result<PathBuf, AppError> {
    ensure_model_with_progress(app, m, |pct| emit(app, job, "model", Some(pct))).await
}

// ---------------- Audio Extraction & WAV Helpers ----------------

/// Extracts 16 kHz mono PCM audio, the input whisper expects.
async fn extract_audio(src: &Path, wav: &Path) -> Result<(), AppError> {
    let out = ffmpeg_command()
        .args(["-y", "-loglevel", "error", "-i"])
        .arg(src)
        .args(["-vn", "-ac", "1", "-ar", "16000", "-c:a", "pcm_s16le"])
        .arg(wav)
        .output()
        .await
        .map_err(|e| AppError::Other(format!("ffmpeg is not available: {e}")))?;
    if out.status.success() {
        Ok(())
    } else {
        let err = String::from_utf8_lossy(&out.stderr);
        Err(AppError::Other(format!(
            "Audio extraction failed: {}",
            err.lines().last().unwrap_or("unknown error")
        )))
    }
}

/// Extracts raw 16 kHz mono s16le PCM bytes from a TS file directly into memory.
async fn extract_pcm_s16le(src: &Path) -> Result<Vec<u8>, AppError> {
    let out = ffmpeg_command()
        .args(["-loglevel", "error", "-i"])
        .arg(src)
        .args(["-vn", "-ac", "1", "-ar", "16000", "-f", "s16le", "pipe:1"])
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .output()
        .await
        .map_err(|e| AppError::Other(format!("ffmpeg is not available: {e}")))?;
    if out.status.success() {
        Ok(out.stdout)
    } else {
        let err = String::from_utf8_lossy(&out.stderr);
        Err(AppError::Other(format!(
            "Audio extraction failed: {}",
            err.lines().last().unwrap_or("unknown error")
        )))
    }
}

/// Wraps raw 16 kHz mono 16-bit signed little-endian PCM into a valid RIFF WAV buffer.
fn wrap_pcm_as_wav(pcm: &[u8]) -> Vec<u8> {
    let data_len = pcm.len() as u32;
    let file_len = 36u32.saturating_add(data_len);
    let mut wav = Vec::with_capacity(44 + pcm.len());
    wav.extend_from_slice(b"RIFF");
    wav.extend_from_slice(&file_len.to_le_bytes());
    wav.extend_from_slice(b"WAVE");
    wav.extend_from_slice(b"fmt ");
    wav.extend_from_slice(&16u32.to_le_bytes()); // PCM chunk size
    wav.extend_from_slice(&1u16.to_le_bytes()); // PCM format
    wav.extend_from_slice(&1u16.to_le_bytes()); // mono
    wav.extend_from_slice(&16_000u32.to_le_bytes()); // sample rate
    wav.extend_from_slice(&(16_000u32 * 2).to_le_bytes()); // byte rate
    wav.extend_from_slice(&2u16.to_le_bytes()); // block align
    wav.extend_from_slice(&16u16.to_le_bytes()); // bits per sample
    wav.extend_from_slice(b"data");
    wav.extend_from_slice(&data_len.to_le_bytes());
    wav.extend_from_slice(pcm);
    wav
}

// ---------------- Persistent Warm `whisper-server` Manager ----------------

struct RunningWhisperServer {
    child: tokio::process::Child,
    port: u16,
    token: String,
    model_path: PathBuf,
    gpu: bool,
    last_used: Instant,
}

impl RunningWhisperServer {
    fn base_url(&self) -> String {
        format!("http://127.0.0.1:{}/{}", self.port, self.token)
    }

    fn is_alive(&mut self) -> bool {
        matches!(self.child.try_wait(), Ok(None))
    }

    async fn kill(&mut self) {
        let _ = self.child.kill().await;
        let _ = self.child.wait().await;
    }
}

struct WhisperServerManager {
    inner: Mutex<Option<RunningWhisperServer>>,
    http: reqwest::Client,
    watchdog_started: AtomicBool,
}

static WHISPER_SERVER: LazyLock<WhisperServerManager> = LazyLock::new(|| {
    let http = reqwest::Client::builder()
        .connect_timeout(Duration::from_secs(5))
        .timeout(Duration::from_secs(120))
        .no_proxy()
        .build()
        .expect("local whisper http client");
    WhisperServerManager {
        inner: Mutex::new(None),
        http,
        watchdog_started: AtomicBool::new(false),
    }
});

#[derive(Deserialize)]
struct ServerVerboseJson {
    language: Option<String>,
    #[serde(default)]
    segments: Vec<ServerSegment>,
}

#[derive(Deserialize)]
struct ServerSegment {
    #[serde(default)]
    start: f64,
    #[serde(default)]
    end: f64,
    #[serde(default)]
    text: String,
    #[serde(default)]
    no_speech_prob: Option<f64>,
}

fn pick_ephemeral_port() -> Result<u16, AppError> {
    let listener = TcpListener::bind("127.0.0.1:0")?;
    Ok(listener.local_addr()?.port())
}

impl WhisperServerManager {
    fn ensure_watchdog(&self) {
        if self.watchdog_started.swap(true, Ordering::SeqCst) {
            return;
        }
        tauri::async_runtime::spawn(async move {
            loop {
                tokio::time::sleep(Duration::from_secs(30)).await;
                if LIVE_HUB.has_running_sessions() {
                    continue;
                }
                let mut guard = WHISPER_SERVER.inner.lock().await;
                if let Some(srv) = guard.as_mut() {
                    if srv.last_used.elapsed() >= SERVER_IDLE_TIMEOUT {
                        srv.kill().await;
                        *guard = None;
                    }
                }
            }
        });
    }

    async fn spawn_server(
        exe: &Path,
        model: &Path,
        gpu: bool,
    ) -> Result<RunningWhisperServer, AppError> {
        let port = pick_ephemeral_port()?;
        let token = uuid::Uuid::new_v4().simple().to_string();
        let threads = std::thread::available_parallelism()
            .map(|n| n.get().min(8))
            .unwrap_or(4);
        let mut cmd = tokio::process::Command::new(exe);
        cmd.args([
            "--host",
            "127.0.0.1",
            "--port",
            &port.to_string(),
            "--request-path",
            &format!("/{token}"),
            "-t",
            &threads.to_string(),
            "-nlp",
            "-m",
        ])
        .arg(model)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .kill_on_drop(true);
        if !gpu {
            cmd.arg("-ng");
        }
        #[cfg(windows)]
        {
            const CREATE_NO_WINDOW: u32 = 0x0800_0000;
            cmd.creation_flags(CREATE_NO_WINDOW);
        }
        let child = cmd
            .spawn()
            .map_err(|e| AppError::Other(format!("Could not start whisper-server: {e}")))?;

        #[cfg(windows)]
        if let Some(pid) = child.id() {
            win_job::attach_pid(pid);
        }

        let mut server = RunningWhisperServer {
            child,
            port,
            token,
            model_path: model.to_path_buf(),
            gpu,
            last_used: Instant::now(),
        };

        // Wait for `/health` -> 200 OK (model loaded into Vulkan VRAM).
        let health_url = format!("{}/health", server.base_url());
        let deadline = Instant::now() + Duration::from_secs(60);
        loop {
            if !server.is_alive() {
                return Err(AppError::Other(
                    "whisper-server exited while loading the model.".into(),
                ));
            }
            if let Ok(resp) = WHISPER_SERVER.http.get(&health_url).send().await {
                if resp.status().is_success() {
                    server.last_used = Instant::now();
                    return Ok(server);
                }
            }
            if Instant::now() >= deadline {
                server.kill().await;
                return Err(AppError::Other("Timed out loading speech model.".into()));
            }
            tokio::time::sleep(Duration::from_millis(120)).await;
        }
    }

    /// Ensures the single warm `whisper-server` has `model` loaded, then runs
    /// inference on `wav_bytes`. Returns `(detected_language, segments)`.
    async fn transcribe_wav(
        &self,
        model: &Path,
        wav_bytes: Vec<u8>,
        language: &str,
        prompt: Option<&str>,
    ) -> Result<(Option<String>, Vec<Segment>), AppError> {
        self.ensure_watchdog();
        let Some(exe) = whisper_server_exe() else {
            return transcribe_wav_via_cli_fallback(model, &wav_bytes, language).await;
        };

        let mut guard = self.inner.lock().await;

        // Restart if not running or crashed; hot-swap model via `/load` if different.
        let needs_spawn = match guard.as_mut() {
            Some(srv) => {
                if !srv.is_alive() {
                    srv.kill().await;
                    *guard = None;
                    true
                } else if srv.model_path != model {
                    let load_url = format!("{}/load", srv.base_url());
                    let form = multipart::Form::new()
                        .text("model", model.to_string_lossy().into_owned());
                    let ok = self
                        .http
                        .post(&load_url)
                        .multipart(form)
                        .send()
                        .await
                        .map(|r| r.status().is_success())
                        .unwrap_or(false);
                    if ok {
                        srv.model_path = model.to_path_buf();
                        srv.last_used = Instant::now();
                        false
                    } else {
                        srv.kill().await;
                        *guard = None;
                        true
                    }
                } else {
                    false
                }
            }
            None => true,
        };

        if needs_spawn {
            let spawned = match Self::spawn_server(&exe, model, true).await {
                Ok(s) => s,
                Err(_) => Self::spawn_server(&exe, model, false).await?,
            };
            *guard = Some(spawned);
        }

        let srv = guard.as_mut().expect("server running");
        let url = format!("{}/inference", srv.base_url());

        let mut attempt = 0;
        loop {
            attempt += 1;
            let file_part = multipart::Part::bytes(wav_bytes.clone())
                .file_name("chunk.wav")
                .mime_str("audio/wav")
                .map_err(|e| AppError::Other(e.to_string()))?;
            let mut form = multipart::Form::new()
                .part("file", file_part)
                .text("response_format", "verbose_json")
                .text("language", language.to_string())
                .text("temperature", "0.0")
                .text("temperature_inc", "0.2");
            if let Some(p) = prompt.filter(|s| !s.trim().is_empty()) {
                form = form.text("prompt", p.to_string());
            }

            let resp = self.http.post(&url).multipart(form).send().await;
            match resp {
                Ok(r) if r.status().is_success() => {
                    srv.last_used = Instant::now();
                    let raw = r.bytes().await?;
                    return parse_server_verbose_json(&raw);
                }
                Ok(r) => {
                    let status = r.status();
                    let body = r.text().await.unwrap_or_default();
                    if attempt == 1 && srv.gpu {
                        // Retry once on CPU if GPU inference failed.
                        srv.kill().await;
                        let cpu_srv = Self::spawn_server(&exe, model, false).await?;
                        *guard = Some(cpu_srv);
                        let new_srv = guard.as_mut().expect("cpu server");
                        let _ = new_srv.base_url();
                        return Box::pin(self.transcribe_wav_on_running(
                            new_srv, wav_bytes, language, prompt,
                        ))
                        .await;
                    }
                    return Err(AppError::Other(format!(
                        "Transcription error ({status}): {}",
                        body.chars().take(160).collect::<String>()
                    )));
                }
                Err(_e) if attempt == 1 => {
                    // Server died mid-request: respawn once (preferring CPU if GPU crashed).
                    let was_gpu = srv.gpu;
                    srv.kill().await;
                    let respawned = Self::spawn_server(&exe, model, !was_gpu).await?;
                    *guard = Some(respawned);
                    let new_srv = guard.as_mut().expect("respawned server");
                    return self
                        .transcribe_wav_on_running(new_srv, wav_bytes, language, prompt)
                        .await;
                }
                Err(e) => return Err(e.into()),
            }
        }
    }

    async fn transcribe_wav_on_running(
        &self,
        srv: &mut RunningWhisperServer,
        wav_bytes: Vec<u8>,
        language: &str,
        prompt: Option<&str>,
    ) -> Result<(Option<String>, Vec<Segment>), AppError> {
        let url = format!("{}/inference", srv.base_url());
        let file_part = multipart::Part::bytes(wav_bytes)
            .file_name("chunk.wav")
            .mime_str("audio/wav")
            .map_err(|e| AppError::Other(e.to_string()))?;
        let mut form = multipart::Form::new()
            .part("file", file_part)
            .text("response_format", "verbose_json")
            .text("language", language.to_string())
            .text("temperature", "0.0")
            .text("temperature_inc", "0.2");
        if let Some(p) = prompt.filter(|s| !s.trim().is_empty()) {
            form = form.text("prompt", p.to_string());
        }
        let resp = self.http.post(&url).multipart(form).send().await?.error_for_status()?;
        srv.last_used = Instant::now();
        let raw = resp.bytes().await?;
        parse_server_verbose_json(&raw)
    }

    async fn shutdown(&self) {
        let mut guard = self.inner.lock().await;
        if let Some(srv) = guard.as_mut() {
            srv.kill().await;
        }
        *guard = None;
    }
}

fn is_noise_segment(text: &str, no_speech_prob: Option<f64>) -> bool {
    let t = text.trim();
    if t.is_empty() {
        return true;
    }
    let upper = t.to_ascii_uppercase();
    if upper == "[BLANK_AUDIO]"
        || upper == "(BLANK AUDIO)"
        || upper == "[SILENCE]"
        || upper == "(SILENCE)"
        || upper == "[MUSIC]"
        || upper == "(MUSIC)"
        || upper == "THANK YOU." && no_speech_prob.unwrap_or(0.0) > 0.7
    {
        return true;
    }
    if no_speech_prob.unwrap_or(0.0) > 0.88 {
        return true;
    }
    false
}

fn parse_server_verbose_json(raw: &[u8]) -> Result<(Option<String>, Vec<Segment>), AppError> {
    let text = String::from_utf8_lossy(raw);
    let parsed: ServerVerboseJson = serde_json::from_str(&text)?;
    let segments = parsed
        .segments
        .into_iter()
        .filter_map(|s| {
            let clean = s.text.trim().to_string();
            if is_noise_segment(&clean, s.no_speech_prob) {
                return None;
            }
            let start = s.start.max(0.0);
            let end = s.end.max(start + 0.05);
            Some(Segment {
                start,
                end,
                text: clean,
            })
        })
        .collect();
    Ok((parsed.language, segments))
}

async fn transcribe_wav_via_cli_fallback(
    model: &Path,
    wav_bytes: &[u8],
    language: &str,
) -> Result<(Option<String>, Vec<Segment>), AppError> {
    let tmp_dir = std::env::temp_dir().join(format!("canvas-wcli-{}", uuid::Uuid::new_v4().simple()));
    tokio::fs::create_dir_all(&tmp_dir).await?;
    let wav_path = tmp_dir.join("chunk.wav");
    let out_base = tmp_dir.join("out");
    tokio::fs::write(&wav_path, wav_bytes).await?;
    let res = async {
        let json = match run_whisper_cli_silent(model, &wav_path, &out_base, language, true).await {
            Ok(j) => j,
            Err(_) => run_whisper_cli_silent(model, &wav_path, &out_base, language, false).await?,
        };
        let t = parse_whisper_json(&tokio::fs::read(&json).await?, "cli")?;
        Ok((t.language, t.segments))
    }
    .await;
    let _ = tokio::fs::remove_dir_all(&tmp_dir).await;
    res
}

async fn run_whisper_cli_silent(
    model: &Path,
    wav: &Path,
    out_base: &Path,
    language: &str,
    gpu: bool,
) -> Result<PathBuf, AppError> {
    let threads = std::thread::available_parallelism()
        .map(|n| n.get().min(8))
        .unwrap_or(4);
    let mut cmd = tokio::process::Command::new(whisper_exe()?);
    cmd.arg("-m")
        .arg(model)
        .arg("-f")
        .arg(wav)
        .args(["-l", language, "-t", &threads.to_string(), "-oj", "-of"])
        .arg(out_base)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .kill_on_drop(true);
    if !gpu {
        cmd.arg("-ng");
    }
    #[cfg(windows)]
    {
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    let status = cmd.status().await?;
    let json = out_base.with_extension("json");
    if status.success() && json.exists() {
        Ok(json)
    } else {
        Err(AppError::Other("whisper-cli chunk failed".into()))
    }
}

// ---------------- Chunking, Priority Scheduling & Merging ----------------

#[derive(Clone, Debug, PartialEq)]
struct ChunkSpec {
    index: usize,
    seg_start_idx: usize,
    seg_end_idx: usize,
    start: f64,
    end: f64,
}

fn build_chunks(timeline: &HlsTimeline) -> Vec<ChunkSpec> {
    let mut chunks = Vec::new();
    let segs = &timeline.segments;
    let mut i = 0;
    while i < segs.len() {
        let start_idx = i;
        let start_time = segs[i].start;
        let mut dur = 0.0;
        while i < segs.len() {
            let next_dur = dur + segs[i].duration;
            if i > start_idx && next_dur > CHUNK_MAX_SECS {
                break;
            }
            dur = next_dur;
            i += 1;
            if dur >= CHUNK_TARGET_SECS {
                break;
            }
        }
        let end_time = start_time + dur;
        chunks.push(ChunkSpec {
            index: chunks.len(),
            seg_start_idx: start_idx,
            seg_end_idx: i,
            start: start_time,
            end: end_time,
        });
    }
    chunks
}

fn chunk_index_for_time(chunks: &[ChunkSpec], time_secs: f64) -> usize {
    if chunks.is_empty() {
        return 0;
    }
    let t = time_secs.max(0.0);
    for (idx, c) in chunks.iter().enumerate() {
        if t < c.end {
            return idx;
        }
    }
    chunks.len() - 1
}

/// Priority order:
/// 1. `[cursor .. cursor + URGENT_LOOKAHEAD_CHUNKS]` (urgent, immediately ahead of playhead)
/// 2. `[cursor + URGENT_LOOKAHEAD_CHUNKS .. total]` (forward continuation)
/// 3. `[0 .. cursor]` (background backfill so whole lecture finishes & caches)
fn pick_next_chunk(
    total: usize,
    cursor_chunk: usize,
    completed: &BTreeMap<usize, Vec<Segment>>,
) -> Option<(usize, bool)> {
    if total == 0 {
        return None;
    }
    let cursor = cursor_chunk.min(total - 1);
    let urgent_end = (cursor + URGENT_LOOKAHEAD_CHUNKS).min(total);
    for idx in cursor..urgent_end {
        if !completed.contains_key(&idx) {
            return Some((idx, true));
        }
    }
    for idx in urgent_end..total {
        if !completed.contains_key(&idx) {
            return Some((idx, false));
        }
    }
    for idx in 0..cursor {
        if !completed.contains_key(&idx) {
            return Some((idx, false));
        }
    }
    None
}

/// Adjusts chunk-local segments to lecture timeline and strips overlap-lead duplicates.
fn align_chunk_segments(
    raw: Vec<Segment>,
    chunk: &ChunkSpec,
    lead_secs: f64,
    prev_last_text: Option<&str>,
) -> Vec<Segment> {
    let base = chunk.start - lead_secs;
    let mut out = Vec::new();
    let prev_tail_norm = prev_last_text.map(normalize_for_dedup);

    for seg in raw {
        let start = base + seg.start;
        let end = base + seg.end;
        let mid = 0.5 * (start + end);
        // Drop segments whose midpoint belongs to the preceding chunk's overlap lead.
        if lead_secs > 0.0 && mid < chunk.start - 0.15 {
            continue;
        }
        // Skip duplicate boundary utterance already emitted by the preceding chunk.
        if out.is_empty() && start < chunk.start + 0.6 {
            if let Some(prev) = prev_tail_norm.as_deref() {
                let cur = normalize_for_dedup(&seg.text);
                if !cur.is_empty() && (cur == prev || prev.ends_with(&cur)) {
                    continue;
                }
            }
        }
        let clamped_start = start.max(chunk.start.max(0.0));
        let clamped_end = end.max(clamped_start + 0.05).min(chunk.end + 1.5);
        out.push(Segment {
            start: clamped_start,
            end: clamped_end,
            text: seg.text,
        });
    }
    out
}

fn normalize_for_dedup(s: &str) -> String {
    s.chars()
        .filter(|c| c.is_alphanumeric() || c.is_whitespace())
        .collect::<String>()
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
        .to_ascii_lowercase()
}

fn compute_covered_ranges(chunks: &[ChunkSpec], completed: &BTreeMap<usize, Vec<Segment>>) -> Vec<(f64, f64)> {
    let mut ranges: Vec<(f64, f64)> = Vec::new();
    for &idx in completed.keys() {
        let Some(c) = chunks.get(idx) else { continue };
        if let Some(last) = ranges.last_mut() {
            if (c.start - last.1).abs() <= 0.25 {
                last.1 = last.1.max(c.end);
                continue;
            }
        }
        ranges.push((c.start, c.end));
    }
    ranges
}

fn merge_completed_segments(completed: &BTreeMap<usize, Vec<Segment>>) -> Vec<Segment> {
    let mut out = Vec::new();
    for segs in completed.values() {
        out.extend(segs.iter().cloned());
    }
    out.sort_by(|a, b| a.start.total_cmp(&b.start));
    out
}

fn prompt_from_previous_chunk(completed: &BTreeMap<usize, Vec<Segment>>, chunk_idx: usize) -> Option<String> {
    if chunk_idx == 0 {
        return None;
    }
    let prev = completed.get(&(chunk_idx - 1))?;
    let mut joined = String::new();
    for seg in prev.iter().rev().take(3).rev() {
        if !joined.is_empty() {
            joined.push(' ');
        }
        joined.push_str(&seg.text);
    }
    let trimmed = joined.trim();
    if trimmed.is_empty() {
        return None;
    }
    // Keep prompt concise (~180 chars) so Whisper stays fast and focused.
    let chars: Vec<char> = trimmed.chars().collect();
    if chars.len() > 180 {
        Some(chars[chars.len() - 180..].iter().collect())
    } else {
        Some(trimmed.to_string())
    }
}

fn hydrate_completed_from_cached(
    chunks: &[ChunkSpec],
    cached: &Transcript,
) -> BTreeMap<usize, Vec<Segment>> {
    let mut map: BTreeMap<usize, Vec<Segment>> = BTreeMap::new();
    for c in chunks {
        let mid = 0.5 * (c.start + c.end);
        let covered = cached.complete
            || cached
                .covered_ranges
                .iter()
                .any(|(s, e)| mid >= *s - 0.1 && mid <= *e + 0.1);
        if covered {
            map.insert(c.index, Vec::new());
        }
    }
    for seg in &cached.segments {
        let idx = chunk_index_for_time(chunks, seg.start + 0.01);
        if let Some(bucket) = map.get_mut(&idx) {
            bucket.push(seg.clone());
        }
    }
    map
}

// ---------------- Live Session Coordinator (Multi-Tab Safe) ----------------

struct LiveSessionData {
    status: String,
    model: String,
    language: Option<String>,
    duration: f64,
    chunks: Vec<ChunkSpec>,
    completed: BTreeMap<usize, Vec<Segment>>,
    tail_pcm: HashMap<usize, Vec<u8>>,
    model_download_pct: Option<f64>,
    error: Option<String>,
}

struct LiveSession {
    path: String,
    cursor_bits: AtomicU64,
    cursor_epoch: AtomicU64,
    cancelled: AtomicBool,
    running: AtomicBool,
    subscribers: AtomicUsize,
    notify: Notify,
    data: StdMutex<LiveSessionData>,
}

impl LiveSession {
    fn cursor_secs(&self) -> f64 {
        f64::from_bits(self.cursor_bits.load(Ordering::Relaxed))
    }

    fn set_cursor(&self, secs: f64) {
        let clamped = if secs.is_finite() && secs >= 0.0 { secs } else { 0.0 };
        let prev = self.cursor_secs();
        self.cursor_bits.store(clamped.to_bits(), Ordering::Relaxed);
        if (clamped - prev).abs() >= 3.0 {
            self.cursor_epoch.fetch_add(1, Ordering::SeqCst);
            self.notify.notify_waiters();
        }
    }

    fn has_urgent_work(&self) -> bool {
        if !self.running.load(Ordering::Relaxed) || self.cancelled.load(Ordering::Relaxed) {
            return false;
        }
        let Ok(d) = self.data.lock() else { return false };
        if d.chunks.is_empty() {
            return true;
        }
        let cursor_chunk = chunk_index_for_time(&d.chunks, self.cursor_secs());
        matches!(pick_next_chunk(d.chunks.len(), cursor_chunk, &d.completed), Some((_, true)))
    }

    fn snapshot(&self) -> LiveTranscriptState {
        let d = self.data.lock().expect("session data lock");
        LiveTranscriptState {
            path: self.path.clone(),
            status: d.status.clone(),
            model: d.model.clone(),
            language: d.language.clone(),
            segments: merge_completed_segments(&d.completed),
            covered_ranges: compute_covered_ranges(&d.chunks, &d.completed),
            duration: d.duration,
            completed_chunks: d.completed.len(),
            total_chunks: d.chunks.len(),
            model_download_pct: d.model_download_pct,
            error: d.error.clone(),
        }
    }
}

struct LiveTranscriptionHub {
    sessions: StdMutex<HashMap<String, Arc<LiveSession>>>,
    focused_path: StdMutex<Option<String>>,
}

static LIVE_HUB: LazyLock<LiveTranscriptionHub> = LazyLock::new(|| LiveTranscriptionHub {
    sessions: StdMutex::new(HashMap::new()),
    focused_path: StdMutex::new(None),
});

impl LiveTranscriptionHub {
    fn has_running_sessions(&self) -> bool {
        self.sessions
            .lock()
            .map(|m| m.values().any(|s| s.running.load(Ordering::Relaxed)))
            .unwrap_or(false)
    }

    fn another_session_has_urgent_work(&self, self_path: &str) -> bool {
        let focused = self.focused_path.lock().ok().and_then(|g| g.clone());
        let Ok(map) = self.sessions.lock() else {
            return false;
        };
        if let Some(f) = focused {
            if f != self_path {
                if let Some(s) = map.get(&f) {
                    if s.has_urgent_work() {
                        return true;
                    }
                }
            }
        }
        map.iter()
            .any(|(k, s)| k != self_path && s.has_urgent_work())
    }

    fn get_segments_for_slides(&self, path: &str) -> Option<Vec<Segment>> {
        let map = self.sessions.lock().ok()?;
        let session = map.get(path)?;
        let d = session.data.lock().ok()?;
        let segs = merge_completed_segments(&d.completed);
        if segs.is_empty() {
            None
        } else {
            Some(segs)
        }
    }
}

/// Used by `slides.rs` to fuse live or cached transcript text with visual matching.
pub(crate) fn current_segments_for_lecture(app: &AppHandle, media_path: &str) -> Vec<Segment> {
    if let Some(live) = LIVE_HUB.get_segments_for_slides(media_path) {
        return live;
    }
    if let Ok(path) = transcript_path(app, media_path) {
        if let Ok(raw) = std::fs::read(path) {
            if let Ok(t) = serde_json::from_slice::<Transcript>(&raw) {
                return t.segments;
            }
        }
    }
    Vec::new()
}

fn read_cached_transcript(app: &AppHandle, media_path: &str) -> Result<Option<Transcript>, AppError> {
    match std::fs::read(transcript_path(app, media_path)?) {
        Ok(raw) => Ok(Some(serde_json::from_slice(&raw)?)),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(e.into()),
    }
}

async fn save_transcript_atomic(
    app: &AppHandle,
    media_path: &str,
    transcript: &Transcript,
) -> Result<(), AppError> {
    let dest = transcript_path(app, media_path)?;
    if let Some(dir) = dest.parent() {
        tokio::fs::create_dir_all(dir).await?;
    }
    let tmp = dest.with_extension(format!("json.{}.part", uuid::Uuid::new_v4().simple()));
    tokio::fs::write(&tmp, serde_json::to_vec(transcript)?).await?;
    if let Err(e) = tokio::fs::rename(&tmp, &dest).await {
        let _ = tokio::fs::remove_file(&tmp).await;
        return Err(e.into());
    }
    Ok(())
}

/// Runs the background real-time transcription loop for a single `LiveSession`.
async fn run_live_session(
    app: AppHandle,
    window: WebviewWindow,
    session: Arc<LiveSession>,
    model_info: &'static ModelInfo,
    language: String,
    force_restart: bool,
) {
    let result = async {
        // 1. Ensure speech model is downloaded.
        if !is_downloaded(&model_path(&app, model_info)?, model_info) {
            {
                let mut d = session.data.lock().expect("lock");
                d.status = "downloading_model".into();
                d.model_download_pct = Some(0.0);
            }
            emit_live_status(&app, &session, Vec::new(), false);
        }
        let app_dl = app.clone();
        let sess_dl = session.clone();
        let model_file = ensure_model_with_progress(&app, model_info, move |pct| {
            {
                let mut d = sess_dl.data.lock().expect("lock");
                d.status = "downloading_model".into();
                d.model_download_pct = Some(pct);
            }
            emit_live_status(&app_dl, &sess_dl, Vec::new(), false);
        })
        .await?;

        if session.cancelled.load(Ordering::SeqCst) {
            return Ok::<(), AppError>(());
        }

        // 2. Resolve HLS timeline (segments + exact #EXTINF timing).
        {
            let mut d = session.data.lock().expect("lock");
            d.status = "loading_model".into();
            d.model_download_pct = None;
        }
        emit_live_status(&app, &session, Vec::new(), false);

        let mut timeline = resolve_hls_timeline(&window, &session.path).await?;
        let chunks = build_chunks(&timeline);
        let total_chunks = chunks.len();

        // Hydrate partial progress if we have a matching cached transcript and not forcing redo.
        let cached = if force_restart {
            None
        } else {
            read_cached_transcript(&app, &session.path).ok().flatten()
        };
        let initial_completed = match cached {
            Some(ref t)
                if t.model == model_info.id
                    && (t.language.as_deref() == Some(language.as_str()) || language == "auto") =>
            {
                hydrate_completed_from_cached(&chunks, t)
            }
            _ => BTreeMap::new(),
        };

        {
            let mut d = session.data.lock().expect("lock");
            d.duration = timeline.total_duration;
            d.chunks = chunks.clone();
            d.completed = initial_completed;
            d.status = if d.completed.len() >= total_chunks && total_chunks > 0 {
                "complete".into()
            } else {
                "running".into()
            };
        }
        emit_live_status(&app, &session, session.snapshot().segments, true);

        let client = reqwest::Client::builder()
            .connect_timeout(Duration::from_secs(20))
            .timeout(Duration::from_secs(60))
            .build()?;

        let work_dir = app
            .path()
            .app_cache_dir()
            .map_err(|e| AppError::Other(e.to_string()))?
            .join("transcribe-live")
            .join(&session.path);
        tokio::fs::create_dir_all(&work_dir).await?;

        let mut chunks_since_checkpoint = 0usize;
        let mut refreshed_urls = false;

        loop {
            if session.cancelled.load(Ordering::SeqCst) {
                break;
            }

            let next = {
                let d = session.data.lock().expect("lock");
                let cur_chunk = chunk_index_for_time(&d.chunks, session.cursor_secs());
                pick_next_chunk(d.chunks.len(), cur_chunk, &d.completed)
            };

            let Some((chunk_idx, is_urgent)) = next else {
                // Every chunk is complete! Persist full cached transcript.
                let final_transcript = {
                    let mut d = session.data.lock().expect("lock");
                    d.status = "complete".into();
                    d.tail_pcm.clear();
                    Transcript {
                        model: d.model.clone(),
                        language: d.language.clone(),
                        segments: merge_completed_segments(&d.completed),
                        complete: true,
                        duration: Some(d.duration),
                        covered_ranges: vec![(0.0, d.duration)],
                    }
                };
                save_transcript_atomic(&app, &session.path, &final_transcript).await?;
                emit_live_status(&app, &session, Vec::new(), false);
                crate::slides::notify_transcript_updated(&app, &session.path);
                break;
            };

            // Yield GPU priority if another focused tab has urgent playhead chunks waiting.
            if !is_urgent && LIVE_HUB.another_session_has_urgent_work(&session.path) {
                tokio::select! {
                    _ = tokio::time::sleep(Duration::from_millis(180)) => {},
                    _ = session.notify.notified() => {},
                }
                continue;
            }

            let epoch_start = session.cursor_epoch.load(Ordering::SeqCst);
            let chunk = chunks[chunk_idx].clone();

            // Download this chunk's HLS segments (concurrently up to 3) into shared cache.
            let seg_indices: Vec<usize> = (chunk.seg_start_idx..chunk.seg_end_idx).collect();
            let mut ts_paths = Vec::with_capacity(seg_indices.len());
            let mut download_aborted = false;

            for seg_i in seg_indices {
                if session.cancelled.load(Ordering::SeqCst) {
                    download_aborted = true;
                    break;
                }
                if !is_urgent && session.cursor_epoch.load(Ordering::SeqCst) != epoch_start {
                    // User scrubbed to a new location while we were downloading a backfill chunk.
                    download_aborted = true;
                    break;
                }
                let seg = timeline.segments[seg_i].clone();
                let fetched = ensure_hls_segment_cached(&app, &client, &session.path, &seg).await;
                match fetched {
                    Ok(p) => ts_paths.push(p),
                    Err(_) if !refreshed_urls => {
                        // Signed rvcmedia stream URL likely expired: re-resolve once.
                        refreshed_urls = true;
                        timeline = resolve_hls_timeline(&window, &session.path).await?;
                        let seg2 = timeline.segments[seg_i].clone();
                        ts_paths.push(
                            ensure_hls_segment_cached(&app, &client, &session.path, &seg2).await?,
                        );
                    }
                    Err(e) => return Err(e),
                }
            }

            if download_aborted {
                continue;
            }

            // Concatenate chunk's TS segments into a tiny temp file and extract 16 kHz PCM.
            let chunk_ts = work_dir.join(format!("chunk_{chunk_idx}.ts"));
            {
                let mut out_f = tokio::fs::File::create(&chunk_ts).await?;
                for p in &ts_paths {
                    let bytes = tokio::fs::read(p).await?;
                    out_f.write_all(&bytes).await?;
                }
                out_f.flush().await?;
            }
            let pcm = extract_pcm_s16le(&chunk_ts).await?;
            let _ = tokio::fs::remove_file(&chunk_ts).await;

            if session.cancelled.load(Ordering::SeqCst) {
                break;
            }

            // Prepend exact 1.2s PCM overlap lead from chunk_idx - 1 if available in memory.
            let (combined_pcm, lead_secs, prompt, prev_last_text) = {
                let d = session.data.lock().expect("lock");
                let prev_tail = if chunk_idx > 0 {
                    d.tail_pcm.get(&(chunk_idx - 1)).cloned()
                } else {
                    None
                };
                let prompt = prompt_from_previous_chunk(&d.completed, chunk_idx);
                let prev_last = if chunk_idx > 0 {
                    d.completed
                        .get(&(chunk_idx - 1))
                        .and_then(|v| v.last())
                        .map(|s| s.text.clone())
                } else {
                    None
                };
                if let Some(tail) = prev_tail {
                    let lead = tail.len() as f64 / PCM_BYTES_PER_SEC as f64;
                    let mut buf = Vec::with_capacity(tail.len() + pcm.len());
                    buf.extend_from_slice(&tail);
                    buf.extend_from_slice(&pcm);
                    (buf, lead, prompt, prev_last)
                } else {
                    (pcm.clone(), 0.0, prompt, prev_last)
                }
            };

            // Save last 1.2s of this chunk's PCM for chunk_idx + 1 (keep memory bounded).
            let tail_bytes = (OVERLAP_LEAD_SECS * PCM_BYTES_PER_SEC as f64) as usize & !1;
            let this_tail = if pcm.len() > tail_bytes {
                pcm[pcm.len() - tail_bytes..].to_vec()
            } else {
                pcm.clone()
            };

            let wav = wrap_pcm_as_wav(&combined_pcm);
            let (detected_lang, raw_segs) = WHISPER_SERVER
                .transcribe_wav(&model_file, wav, &language, prompt.as_deref())
                .await?;

            let aligned =
                align_chunk_segments(raw_segs, &chunk, lead_secs, prev_last_text.as_deref());

            {
                let mut d = session.data.lock().expect("lock");
                if d.language.is_none() || language == "auto" {
                    if let Some(dl) = detected_lang {
                        d.language = Some(dl);
                    }
                }
                d.completed.insert(chunk_idx, aligned.clone());
                d.tail_pcm.insert(chunk_idx, this_tail);
                // Keep at most 16 tail buffers in memory (~600 KB max).
                if d.tail_pcm.len() > 16 {
                    let drop_keys: Vec<usize> = d
                        .tail_pcm
                        .keys()
                        .copied()
                        .filter(|&k| k + 4 < chunk_idx || k > chunk_idx + 4)
                        .take(8)
                        .collect();
                    for k in drop_keys {
                        d.tail_pcm.remove(&k);
                    }
                }
            }

            emit_live_status(&app, &session, aligned, false);
            crate::slides::notify_transcript_updated(&app, &session.path);

            chunks_since_checkpoint += 1;
            if chunks_since_checkpoint >= 5 {
                chunks_since_checkpoint = 0;
                let partial = {
                    let d = session.data.lock().expect("lock");
                    Transcript {
                        model: d.model.clone(),
                        language: d.language.clone(),
                        segments: merge_completed_segments(&d.completed),
                        complete: false,
                        duration: Some(d.duration),
                        covered_ranges: compute_covered_ranges(&d.chunks, &d.completed),
                    }
                };
                let _ = save_transcript_atomic(&app, &session.path, &partial).await;
            }
        }

        // Save partial checkpoint if stopped before completion.
        if session.cancelled.load(Ordering::SeqCst) {
            let partial = {
                let mut d = session.data.lock().expect("lock");
                if d.status != "complete" {
                    d.status = "stopped".into();
                }
                d.tail_pcm.clear();
                (!d.completed.is_empty()).then(|| Transcript {
                    model: d.model.clone(),
                    language: d.language.clone(),
                    segments: merge_completed_segments(&d.completed),
                    complete: d.completed.len() >= d.chunks.len() && !d.chunks.is_empty(),
                    duration: Some(d.duration),
                    covered_ranges: compute_covered_ranges(&d.chunks, &d.completed),
                })
            };
            if let Some(p) = partial {
                let _ = save_transcript_atomic(&app, &session.path, &p).await;
            }
            emit_live_status(&app, &session, Vec::new(), false);
        }

        let _ = tokio::fs::remove_dir_all(&work_dir).await;
        Ok::<(), AppError>(())
    }
    .await;

    session.running.store(false, Ordering::SeqCst);

    if let Err(e) = result {
        {
            let mut d = session.data.lock().expect("lock");
            d.status = "error".into();
            d.error = Some(e.to_string());
        }
        emit_live_status(&app, &session, Vec::new(), false);
    }
}

fn emit_live_status(
    app: &AppHandle,
    session: &LiveSession,
    added_segments: Vec<Segment>,
    replace_all: bool,
) {
    let ev = {
        let d = session.data.lock().expect("lock");
        LiveTranscriptEvent {
            path: session.path.clone(),
            status: d.status.clone(),
            model: d.model.clone(),
            language: d.language.clone(),
            added_segments,
            replace_all,
            covered_ranges: compute_covered_ranges(&d.chunks, &d.completed),
            duration: d.duration,
            completed_chunks: d.completed.len(),
            total_chunks: d.chunks.len(),
            model_download_pct: d.model_download_pct,
            error: d.error.clone(),
        }
    };
    emit_live(app, ev);
}

/// Cleanly shuts down all active transcription sessions and the warm `whisper-server`.
pub fn shutdown_all() {
    if let Ok(map) = LIVE_HUB.sessions.lock() {
        for s in map.values() {
            s.cancelled.store(true, Ordering::SeqCst);
            s.notify.notify_waiters();
        }
    }
    tauri::async_runtime::block_on(async {
        WHISPER_SERVER.shutdown().await;
    });
}

// ---------------- Legacy Offline Command Helpers ----------------

/// "whisper_print_progress_callback: progress =  41%" -> 41
fn parse_progress(line: &str) -> Option<f64> {
    let rest = line.split("progress =").nth(1)?;
    rest.trim().trim_end_matches('%').trim().parse().ok()
}

async fn run_whisper(
    app: &AppHandle,
    job: &str,
    model: &Path,
    wav: &Path,
    out_base: &Path,
    language: &str,
    gpu: bool,
) -> Result<PathBuf, AppError> {
    let threads = std::thread::available_parallelism()
        .map(|n| n.get().min(8))
        .unwrap_or(4);
    let mut cmd = tokio::process::Command::new(whisper_exe()?);
    cmd.arg("-m")
        .arg(model)
        .arg("-f")
        .arg(wav)
        .args(["-l", language, "-t", &threads.to_string(), "-pp", "-oj", "-of"])
        .arg(out_base)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::piped())
        .kill_on_drop(true);
    if !gpu {
        cmd.arg("-ng");
    }
    #[cfg(windows)]
    {
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    let mut child = cmd
        .spawn()
        .map_err(|e| AppError::Other(format!("Could not start the transcription engine: {e}")))?;

    let mut tail: Vec<String> = Vec::new();
    if let Some(stderr) = child.stderr.take() {
        let mut lines = tokio::io::BufReader::new(stderr).lines();
        while let Some(line) = lines.next_line().await? {
            if let Some(pct) = parse_progress(&line) {
                emit(app, job, "transcribing", Some(pct));
            } else {
                tail.push(line);
                if tail.len() > 5 {
                    tail.remove(0);
                }
            }
        }
    }
    let status = child.wait().await?;
    let json = out_base.with_extension("json");
    if status.success() && json.exists() {
        Ok(json)
    } else {
        Err(AppError::Other(format!(
            "Transcription failed: {}",
            tail.last().map(String::as_str).unwrap_or("unknown error")
        )))
    }
}

#[derive(Deserialize)]
struct WhisperJson {
    result: Option<WhisperResult>,
    transcription: Vec<WhisperSegment>,
}
#[derive(Deserialize)]
struct WhisperResult {
    language: Option<String>,
}
#[derive(Deserialize)]
struct WhisperSegment {
    offsets: WhisperOffsets,
    text: String,
}
#[derive(Deserialize)]
struct WhisperOffsets {
    from: u64,
    to: u64,
}

fn parse_whisper_json(raw: &[u8], model: &str) -> Result<Transcript, AppError> {
    let text = String::from_utf8_lossy(raw);
    let parsed: WhisperJson = serde_json::from_str(&text)?;
    let segments: Vec<Segment> = parsed
        .transcription
        .into_iter()
        .filter_map(|s| {
            let text = s.text.trim().to_string();
            let silent = text.is_empty() || text == "[BLANK_AUDIO]";
            (!silent).then(|| Segment {
                start: s.offsets.from as f64 / 1000.0,
                end: s.offsets.to as f64 / 1000.0,
                text,
            })
        })
        .collect();
    let end = segments.last().map(|s| s.end);
    Ok(Transcript {
        model: model.to_string(),
        language: parsed.result.and_then(|r| r.language),
        segments,
        complete: true,
        duration: end,
        covered_ranges: end.map(|d| vec![(0.0, d)]).unwrap_or_default(),
    })
}

// ---------------- Tauri Commands ----------------

#[tauri::command]
pub fn list_transcription_models(app: AppHandle) -> Result<Vec<ModelStatus>, AppError> {
    MODELS
        .iter()
        .map(|m| {
            Ok(ModelStatus {
                id: m.id,
                label: m.label,
                size: m.size,
                downloaded: is_downloaded(&model_path(&app, m)?, m),
            })
        })
        .collect()
}

#[tauri::command]
pub fn get_lecture_transcript(app: AppHandle, path: String) -> Result<Option<Transcript>, AppError> {
    if !valid_media_path(&path) {
        return Err(AppError::Other("Invalid recording id".into()));
    }
    read_cached_transcript(&app, &path)
}

#[tauri::command]
pub fn get_live_transcribe_state(
    app: AppHandle,
    path: String,
) -> Result<Option<LiveTranscriptState>, AppError> {
    if !valid_media_path(&path) {
        return Err(AppError::Other("Invalid recording id".into()));
    }
    if let Ok(map) = LIVE_HUB.sessions.lock() {
        if let Some(session) = map.get(&path) {
            return Ok(Some(session.snapshot()));
        }
    }
    if let Some(cached) = read_cached_transcript(&app, &path)? {
        let dur = cached
            .duration
            .or_else(|| cached.segments.last().map(|s| s.end))
            .unwrap_or(0.0);
        return Ok(Some(LiveTranscriptState {
            path,
            status: if cached.complete { "complete" } else { "stopped" }.into(),
            model: cached.model,
            language: cached.language,
            segments: cached.segments,
            covered_ranges: if cached.complete && dur > 0.0 {
                vec![(0.0, dur)]
            } else {
                cached.covered_ranges
            },
            duration: dur,
            completed_chunks: if cached.complete { 1 } else { 0 },
            total_chunks: 1,
            model_download_pct: None,
            error: None,
        }));
    }
    Ok(None)
}

/// Starts (or attaches to) real-time chunked transcription for a lecture recording.
/// Subtitles begin arriving around `cursor_secs` within a few seconds while the rest
/// of the lecture completes and caches in the background.
#[tauri::command]
pub async fn start_live_transcribe(
    app: AppHandle,
    window: WebviewWindow,
    path: String,
    model: String,
    language: String,
    cursor_secs: f64,
    force_restart: Option<bool>,
) -> Result<LiveTranscriptState, AppError> {
    if !valid_media_path(&path) {
        return Err(AppError::Other("Invalid recording id".into()));
    }
    if !LANGUAGES.contains(&language.as_str()) {
        return Err(AppError::Other(format!("Unsupported language: {language}")));
    }
    let m = model_info(&model)?;
    let force = force_restart.unwrap_or(false);

    // If a complete cached transcript already exists and user isn't forcing a redo, return immediately!
    if !force {
        if let Some(cached) = read_cached_transcript(&app, &path)? {
            if cached.complete {
                let dur = cached
                    .duration
                    .or_else(|| cached.segments.last().map(|s| s.end))
                    .unwrap_or(0.0);
                return Ok(LiveTranscriptState {
                    path,
                    status: "complete".into(),
                    model: cached.model,
                    language: cached.language,
                    segments: cached.segments,
                    covered_ranges: if dur > 0.0 { vec![(0.0, dur)] } else { vec![] },
                    duration: dur,
                    completed_chunks: 1,
                    total_chunks: 1,
                    model_download_pct: None,
                    error: None,
                });
            }
        }
    }

    if let Ok(mut f) = LIVE_HUB.focused_path.lock() {
        *f = Some(path.clone());
    }

    // Reuse an already-running session for the same recording (across duplicate tabs!).
    {
        let map = LIVE_HUB.sessions.lock().expect("sessions lock");
        if let Some(existing) = map.get(&path) {
            if existing.running.load(Ordering::SeqCst) && !force {
                existing.subscribers.fetch_add(1, Ordering::SeqCst);
                existing.set_cursor(cursor_secs);
                return Ok(existing.snapshot());
            }
            if force {
                existing.cancelled.store(true, Ordering::SeqCst);
                existing.notify.notify_waiters();
            }
        }
    }

    // Pre-check rvcmedia auth cleanly so the frontend can trigger SSO sign-in before spawning.
    let _ = resolve_hls_timeline(&window, &path).await?;

    let session = Arc::new(LiveSession {
        path: path.clone(),
        cursor_bits: AtomicU64::new(cursor_secs.max(0.0).to_bits()),
        cursor_epoch: AtomicU64::new(1),
        cancelled: AtomicBool::new(false),
        running: AtomicBool::new(true),
        subscribers: AtomicUsize::new(1),
        notify: Notify::new(),
        data: StdMutex::new(LiveSessionData {
            status: "loading_model".into(),
            model: m.id.to_string(),
            language: if language == "auto" {
                None
            } else {
                Some(language.clone())
            },
            duration: 0.0,
            chunks: Vec::new(),
            completed: BTreeMap::new(),
            tail_pcm: HashMap::new(),
            model_download_pct: None,
            error: None,
        }),
    });

    {
        let mut map = LIVE_HUB.sessions.lock().expect("sessions lock");
        map.insert(path.clone(), session.clone());
    }

    let snapshot = session.snapshot();
    tauri::async_runtime::spawn(run_live_session(
        app,
        window,
        session,
        m,
        language,
        force,
    ));

    Ok(snapshot)
}

/// Updates the playback/seek cursor for an active live transcription session.
#[tauri::command]
pub fn update_live_transcribe_cursor(path: String, cursor_secs: f64) -> Result<(), AppError> {
    if !valid_media_path(&path) {
        return Err(AppError::Other("Invalid recording id".into()));
    }
    if let Ok(mut f) = LIVE_HUB.focused_path.lock() {
        *f = Some(path.clone());
    }
    if let Ok(map) = LIVE_HUB.sessions.lock() {
        if let Some(session) = map.get(&path) {
            session.set_cursor(cursor_secs);
        }
    }
    Ok(())
}

/// Stops (or detaches one tab from) live transcription for `path`.
/// When `force` is true (user clicked Stop), cancels immediately; otherwise only
/// cancels when the last viewing tab detaches.
#[tauri::command]
pub fn stop_live_transcribe(path: String, force: Option<bool>) -> Result<(), AppError> {
    if !valid_media_path(&path) {
        return Err(AppError::Other("Invalid recording id".into()));
    }
    let force_stop = force.unwrap_or(true);
    if let Ok(map) = LIVE_HUB.sessions.lock() {
        if let Some(session) = map.get(&path) {
            let prev = session
                .subscribers
                .fetch_update(Ordering::SeqCst, Ordering::SeqCst, |v| Some(v.saturating_sub(1)))
                .unwrap_or(0);
            if force_stop || prev <= 1 {
                session.cancelled.store(true, Ordering::SeqCst);
                session.notify.notify_waiters();
            }
        }
    }
    Ok(())
}

/// Legacy whole-file batch transcription command (retained for backwards compatibility).
#[tauri::command]
pub async fn transcribe_lecture(
    app: AppHandle,
    window: WebviewWindow,
    path: String,
    model: String,
    language: String,
    job_id: String,
) -> Result<Transcript, AppError> {
    if !valid_media_path(&path) {
        return Err(AppError::Other("Invalid recording id".into()));
    }
    if !LANGUAGES.contains(&language.as_str()) {
        return Err(AppError::Other(format!("Unsupported language: {language}")));
    }
    let m = model_info(&model)?;
    if LEGACY_BUSY.swap(true, Ordering::SeqCst) {
        return Err(AppError::Other(
            "Another recording is being transcribed. Wait for it to finish or stop it first.".into(),
        ));
    }
    let _busy = LegacyBusyGuard;

    let work = app
        .path()
        .app_cache_dir()
        .map_err(|e| AppError::Other(e.to_string()))?
        .join("transcribe")
        .join(&job_id.replace(|c: char| !c.is_ascii_alphanumeric() && c != '-', "_"));
    tokio::fs::create_dir_all(&work).await?;

    let job = async {
        let model_file = ensure_model(&app, &job_id, m).await?;

        emit(&app, &job_id, "audio", Some(0.0));
        let ts = work.join("audio.ts");
        download_segments(&window, &path, &ts, |bytes, estimate| {
            let pct = (bytes as f64 * 100.0 / estimate.max(1) as f64)
                .min(100.0)
                .floor();
            emit(&app, &job_id, "audio", Some(pct));
        })
        .await?;

        emit(&app, &job_id, "converting", None);
        let wav = work.join("audio.wav");
        extract_audio(&ts, &wav).await?;
        let _ = tokio::fs::remove_file(&ts).await;

        emit(&app, &job_id, "transcribing", Some(0.0));
        let out_base = work.join("transcript");
        let json = match run_whisper(&app, &job_id, &model_file, &wav, &out_base, &language, true).await {
            Ok(json) => json,
            Err(_) => {
                emit(&app, &job_id, "transcribing", Some(0.0));
                run_whisper(&app, &job_id, &model_file, &wav, &out_base, &language, false).await?
            }
        };
        let transcript = parse_whisper_json(&tokio::fs::read(&json).await?, m.id)?;
        save_transcript_atomic(&app, &path, &transcript).await?;
        Ok(transcript)
    };
    let result = crate::transfers::race(&job_id, job).await;
    let _ = tokio::fs::remove_dir_all(&work).await;
    result
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::video::HlsSegment;

    #[test]
    fn parses_progress_lines() {
        assert_eq!(
            parse_progress("whisper_print_progress_callback: progress =  41%"),
            Some(41.0)
        );
        assert_eq!(
            parse_progress("whisper_print_progress_callback: progress = 100%"),
            Some(100.0)
        );
        assert_eq!(parse_progress("whisper_model_load: loading model"), None);
    }

    #[test]
    fn parses_whisper_json_and_drops_silence() {
        let raw = br#"{"result":{"language":"en"},"transcription":[
            {"timestamps":{"from":"00:00:00,000","to":"00:00:02,060"},"offsets":{"from":0,"to":2060},"text":" Good morning."},
            {"timestamps":{"from":"x","to":"y"},"offsets":{"from":2060,"to":5000},"text":" [BLANK_AUDIO]"},
            {"timestamps":{"from":"x","to":"y"},"offsets":{"from":5000,"to":7500},"text":"  Next topic. "}
        ]}"#;
        let t = parse_whisper_json(raw, "small").unwrap();
        assert_eq!(t.language.as_deref(), Some("en"));
        assert!(t.complete);
        assert_eq!(
            t.segments,
            vec![
                Segment {
                    start: 0.0,
                    end: 2.06,
                    text: "Good morning.".into()
                },
                Segment {
                    start: 5.0,
                    end: 7.5,
                    text: "Next topic.".into()
                },
            ]
        );
    }

    #[test]
    fn parses_server_verbose_json() {
        let raw = br#"{
            "language": "english",
            "segments": [
                {"id": 0, "start": 0.0, "end": 2.4, "text": " Welcome to class.", "no_speech_prob": 0.02},
                {"id": 1, "start": 2.5, "end": 4.0, "text": " [BLANK_AUDIO]", "no_speech_prob": 0.95},
                {"id": 2, "start": 4.2, "end": 6.1, "text": " Hallucination", "no_speech_prob": 0.94}
            ]
        }"#;
        let (lang, segs) = parse_server_verbose_json(raw).unwrap();
        assert_eq!(lang.as_deref(), Some("english"));
        assert_eq!(segs.len(), 1);
        assert_eq!(segs[0].text, "Welcome to class.");
    }

    #[test]
    fn builds_chunks_and_prioritizes_cursor_then_forward_then_backfill() {
        let timeline = HlsTimeline {
            segments: (0..10)
                .map(|i| HlsSegment {
                    index: i,
                    url: format!("https://x.ust.hk/s{i}.ts"),
                    start: i as f64 * 9.0,
                    duration: 9.0,
                })
                .collect(),
            total_duration: 90.0,
        };
        let chunks = build_chunks(&timeline);
        assert_eq!(chunks.len(), 5); // 2 segments (18s) per chunk
        assert_eq!(chunk_index_for_time(&chunks, 40.0), 2);

        let mut completed = BTreeMap::new();
        // Cursor at chunk 2 -> urgent picks 2, 3, 4; then backfill picks 0, 1.
        assert_eq!(pick_next_chunk(5, 2, &completed), Some((2, true)));
        completed.insert(2, vec![]);
        assert_eq!(pick_next_chunk(5, 2, &completed), Some((3, true)));
        completed.insert(3, vec![]);
        assert_eq!(pick_next_chunk(5, 2, &completed), Some((4, true)));
        completed.insert(4, vec![]);
        assert_eq!(pick_next_chunk(5, 2, &completed), Some((0, false)));
        completed.insert(0, vec![]);
        assert_eq!(pick_next_chunk(5, 2, &completed), Some((1, false)));
        completed.insert(1, vec![]);
        assert_eq!(pick_next_chunk(5, 2, &completed), None);
    }

    #[test]
    fn aligns_chunk_segments_and_deduplicates_overlap() {
        let chunk = ChunkSpec {
            index: 1,
            seg_start_idx: 2,
            seg_end_idx: 4,
            start: 18.0,
            end: 36.0,
        };
        let raw = vec![
            Segment { start: 0.0, end: 0.9, text: "previous sentence.".into() },
            Segment { start: 1.1, end: 3.5, text: "New topic begins.".into() },
        ];
        let aligned = align_chunk_segments(raw, &chunk, 1.2, Some("Previous sentence."));
        assert_eq!(aligned.len(), 1);
        assert_eq!(aligned[0].text, "New topic begins.");
        assert!((aligned[0].start - 18.0).abs() < 0.2);
    }

    #[test]
    fn wraps_valid_wav_header() {
        let wav = wrap_pcm_as_wav(&[0u8; 3200]);
        assert_eq!(&wav[0..4], b"RIFF");
        assert_eq!(&wav[8..12], b"WAVE");
        assert_eq!(wav.len(), 44 + 3200);
    }

    #[test]
    fn rejects_unknown_models() {
        assert!(model_info("large-v3-turbo").is_ok());
        assert!(model_info("../evil").is_err());
    }

    #[test]
    fn hashes_as_lowercase_hex() {
        assert_eq!(
            hex(&Sha256::digest(b"abc")),
            "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
        );
    }
}
