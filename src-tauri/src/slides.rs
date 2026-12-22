//! Real-time multimodal lecture-to-slide matching (CV + transcript fusion + HMM).
//!
//! Handles both clean screen captures and wide-angle classroom-camera recordings
//! (such as a small angled projector screen next to a whiteboard and lecturer):
//! - Adaptive bright-quad projector screen detection finds stationary rectangular
//!   projection regions (even when the screen is only 8–20% of the camera frame)
//!   and dewarps them directly to canonical slide coordinates.
//! - Corner coordinate-descent refinement + oriented FAST-9 / rBRIEF-256 + 4-point
//!   RANSAC homography locks accurately onto the projected slide under perspective
//!   skew, camera pans, and zoom changes.
//! - Cross-slide template weighting downweights repeated headers/footers/logos
//!   present on every slide so body & title differences drive discrimination.
//! - Integral-image local contrast normalization (LCN) + occlusion-robust upper-
//!   trimmed patch NCC + 12x9 edge-layout correlation handles glare, blurry text,
//!   annotations, and lecturers walking across the screen.
//! - Incremental bullet-reveal diff masks distinguish consecutive build slides.
//! - Cutaways drop visual confidence so rolling BM25 transcript matching + Viterbi
//!   HMM smoothing bridge the gap without flickering or defaulting to Slide 1.

use std::collections::{BTreeMap, HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, LazyLock, Mutex as StdMutex};
use std::time::Duration;

use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use tauri::{AppHandle, Emitter, Manager, WebviewWindow};
use tokio::io::AsyncWriteExt;
use tokio::sync::Notify;

use crate::error::AppError;
use crate::transcribe::{current_segments_for_lecture, Segment};
use crate::video::{
    ensure_hls_segment_cached, ffmpeg_command, resolve_hls_timeline, valid_media_path, HlsTimeline,
};

const SLIDE_EVENT: &str = "slides:sync";
/// Bump whenever the alignment algorithm changes so stale caches recompute cleanly.
const ALIGNMENT_CACHE_VERSION: u32 = 2;
/// Video frame extraction cadence (1 frame every 2 seconds).
const FRAME_STEP_SECS: f64 = 2.0;
/// Width of extracted video frames: high enough that a 20%-area classroom projector
/// screen still has ~200px width for readable layout & keypoint matching.
const VIDEO_FRAME_W: usize = 640;
/// Chunk duration for slide frame analysis (~18 s, aligned with transcription HLS chunks).
const SLIDE_CHUNK_TARGET_SECS: f64 = 18.0;
const SLIDE_CHUNK_MAX_SECS: f64 = 26.0;
const URGENT_LOOKAHEAD_CHUNKS: usize = 4;

// ---------------- Public Types & Events ----------------

#[derive(Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct SlidePageInput {
    pub page: usize,
    pub width: usize,
    pub height: usize,
    /// Base64-encoded 8-bit grayscale raster (`width * height` bytes).
    pub gray_b64: String,
    pub text: String,
    #[serde(default)]
    pub title: String,
}

#[derive(Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct SlideDeckInput {
    pub deck_id: String,
    pub pages: Vec<SlidePageInput>,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct SlideSpan {
    pub page: usize,
    pub start: f64,
    pub end: f64,
    pub confidence: f64,
    /// "visual" | "transcript" | "fused"
    pub source: String,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct SlideAlignment {
    #[serde(default)]
    pub version: u32,
    pub video_path: String,
    pub deck_id: String,
    pub page_count: usize,
    pub status: String, // "indexing" | "running" | "complete" | "stopped" | "error"
    pub complete: bool,
    pub duration: f64,
    pub completed_chunks: usize,
    pub total_chunks: usize,
    pub spans: Vec<SlideSpan>,
    /// For reverse jump: `page_index -> [(start, end), ...]` ordered by time.
    pub page_timestamps: HashMap<usize, Vec<(f64, f64)>>,
    pub error: Option<String>,
}

// ---------------- Base64 Decoder (zero external deps) ----------------

fn decode_base64(input: &str) -> Result<Vec<u8>, AppError> {
    let mut out = Vec::with_capacity((input.len() * 3) / 4);
    let mut buf: u32 = 0;
    let mut bits: u8 = 0;
    for b in input.bytes() {
        let val = match b {
            b'A'..=b'Z' => b - b'A',
            b'a'..=b'z' => b - b'a' + 26,
            b'0'..=b'9' => b - b'0' + 52,
            b'+' => 62,
            b'/' => 63,
            b'=' | b'\n' | b'\r' | b' ' | b'\t' => continue,
            _ => return Err(AppError::Other("Invalid base64 in slide raster".into())),
        };
        buf = (buf << 6) | (val as u32);
        bits += 6;
        if bits >= 8 {
            bits -= 8;
            out.push(((buf >> bits) & 0xFF) as u8);
        }
    }
    Ok(out)
}

// ---------------- Image Processing & CV Primitives ----------------

/// Grayscale image stored row-major.
#[derive(Clone)]
struct GrayImage {
    w: usize,
    h: usize,
    data: Vec<u8>,
}

impl GrayImage {
    #[inline]
    fn get(&self, x: usize, y: usize) -> u8 {
        self.data[y * self.w + x]
    }

    /// Bilinear sample at floating coordinates; returns None if out of bounds.
    #[inline]
    fn sample_bilinear(&self, x: f32, y: f32) -> Option<f32> {
        if x < 0.0 || y < 0.0 || x >= (self.w - 1) as f32 || y >= (self.h - 1) as f32 {
            return None;
        }
        let x0 = x as usize;
        let y0 = y as usize;
        let fx = x - x0 as f32;
        let fy = y - y0 as f32;
        let row0 = y0 * self.w;
        let row1 = row0 + self.w;
        let v00 = self.data[row0 + x0] as f32;
        let v10 = self.data[row0 + x0 + 1] as f32;
        let v01 = self.data[row1 + x0] as f32;
        let v11 = self.data[row1 + x0 + 1] as f32;
        let top = v00 + (v10 - v00) * fx;
        let bot = v01 + (v11 - v01) * fx;
        Some(top + (bot - top) * fy)
    }

    fn downsample_factor(&self, factor: usize) -> GrayImage {
        let f = factor.max(1);
        let nw = (self.w / f).max(1);
        let nh = (self.h / f).max(1);
        let mut out = vec![0u8; nw * nh];
        let area = (f * f) as u32;
        for y in 0..nh {
            let y0 = y * f;
            for x in 0..nw {
                let x0 = x * f;
                let mut sum = 0u32;
                for dy in 0..f {
                    let row = (y0 + dy).min(self.h - 1) * self.w;
                    for dx in 0..f {
                        sum += self.data[row + (x0 + dx).min(self.w - 1)] as u32;
                    }
                }
                out[y * nw + x] = (sum / area) as u8;
            }
        }
        GrayImage {
            w: nw,
            h: nh,
            data: out,
        }
    }
}

/// Fast O(W*H) Local Contrast Normalization using integral images.
/// Neutralizes classroom projector washout, glare gradients, and exposure shifts.
fn local_contrast_normalize(img: &GrayImage, radius: usize) -> GrayImage {
    let w = img.w;
    let h = img.h;
    if w == 0 || h == 0 {
        return img.clone();
    }
    let stride = w + 1;
    let mut sum = vec![0.0f64; stride * (h + 1)];
    let mut sq = vec![0.0f64; stride * (h + 1)];

    for y in 0..h {
        let mut row_s = 0.0f64;
        let mut row_sq = 0.0f64;
        let prev = y * stride;
        let cur = (y + 1) * stride;
        for x in 0..w {
            let v = img.data[y * w + x] as f64;
            row_s += v;
            row_sq += v * v;
            sum[cur + x + 1] = sum[prev + x + 1] + row_s;
            sq[cur + x + 1] = sq[prev + x + 1] + row_sq;
        }
    }

    let mut out = vec![128u8; w * h];
    for y in 0..h {
        let y0 = y.saturating_sub(radius);
        let y1 = (y + radius + 1).min(h);
        for x in 0..w {
            let x0 = x.saturating_sub(radius);
            let x1 = (x + radius + 1).min(w);
            let area = ((x1 - x0) * (y1 - y0)) as f64;
            let s = sum[y1 * stride + x1] - sum[y0 * stride + x1] - sum[y1 * stride + x0]
                + sum[y0 * stride + x0];
            let s2 = sq[y1 * stride + x1] - sq[y0 * stride + x1] - sq[y1 * stride + x0]
                + sq[y0 * stride + x0];
            let mean = s / area;
            let var = (s2 / area - mean * mean).max(0.0);
            let std = var.sqrt().max(12.0);
            let v = img.data[y * w + x] as f64;
            let norm = ((v - mean) / std * 46.0 + 128.0).clamp(0.0, 255.0);
            out[y * w + x] = norm as u8;
        }
    }
    GrayImage { w, h, data: out }
}

/// Computes a 3x3 box-smoothed image for stable BRIEF descriptor sampling.
fn box_blur_3x3(img: &GrayImage) -> GrayImage {
    let w = img.w;
    let h = img.h;
    if w < 3 || h < 3 {
        return img.clone();
    }
    let mut out = img.data.clone();
    for y in 1..h - 1 {
        for x in 1..w - 1 {
            let mut s = 0u32;
            for dy in 0..3 {
                let row = (y + dy - 1) * w;
                s += img.data[row + x - 1] as u32
                    + img.data[row + x] as u32
                    + img.data[row + x + 1] as u32;
            }
            out[y * w + x] = (s / 9) as u8;
        }
    }
    GrayImage { w, h, data: out }
}

/// Computes a `gx x gy` grid of per-cell edge energy (tolerant to blur and small shift!).
fn edge_energy_grid(img: &GrayImage, gx: usize, gy: usize) -> Vec<f32> {
    let mut grid = vec![0.0f32; gx * gy];
    let mut counts = vec![0u32; gx * gy];
    if img.w < 3 || img.h < 3 {
        return grid;
    }
    for y in 1..img.h - 1 {
        let cy = (y * gy / img.h).min(gy - 1);
        for x in 1..img.w - 1 {
            let cx = (x * gx / img.w).min(gx - 1);
            let dx = img.get(x + 1, y) as i32 - img.get(x - 1, y) as i32;
            let dy = img.get(x, y + 1) as i32 - img.get(x, y - 1) as i32;
            let mag = (dx.abs() + dy.abs()) as f32;
            let idx = cy * gx + cx;
            grid[idx] += mag;
            counts[idx] += 1;
        }
    }
    for i in 0..grid.len() {
        if counts[i] > 0 {
            grid[i] /= counts[i] as f32;
        }
    }
    grid
}

/// Computes a `gx x gy` grid of mean brightness (captures dark/light block layout).
fn luma_grid(img: &GrayImage, gx: usize, gy: usize) -> Vec<f32> {
    let mut grid = vec![0.0f32; gx * gy];
    let mut counts = vec![0u32; gx * gy];
    if img.w == 0 || img.h == 0 {
        return grid;
    }
    for y in 0..img.h {
        let cy = (y * gy / img.h).min(gy - 1);
        let row = y * img.w;
        for x in 0..img.w {
            let cx = (x * gx / img.w).min(gx - 1);
            let idx = cy * gx + cx;
            grid[idx] += img.data[row + x] as f32;
            counts[idx] += 1;
        }
    }
    for i in 0..grid.len() {
        if counts[i] > 0 {
            grid[i] /= counts[i] as f32;
        }
    }
    grid
}

/// Weighted Pearson correlation between two equal-length vectors.
/// Using cross-slide variance weights suppresses repeated headers/footers/logos!
fn weighted_corr(a: &[f32], b: &[f32], weights: &[f32]) -> f32 {
    if a.len() != b.len() || a.len() != weights.len() || a.is_empty() {
        return 0.0;
    }
    let mut w_sum = 0.0f32;
    let mut mean_a = 0.0f32;
    let mut mean_b = 0.0f32;
    for i in 0..a.len() {
        let w = weights[i];
        w_sum += w;
        mean_a += w * a[i];
        mean_b += w * b[i];
    }
    if w_sum <= 1e-6 {
        return 0.0;
    }
    mean_a /= w_sum;
    mean_b /= w_sum;
    let mut va = 0.0f32;
    let mut vb = 0.0f32;
    let mut cov = 0.0f32;
    for i in 0..a.len() {
        let w = weights[i];
        let da = a[i] - mean_a;
        let db = b[i] - mean_b;
        va += w * da * da;
        vb += w * db * db;
        cov += w * da * db;
    }
    let denom = (va * vb).sqrt();
    if denom > 1e-4 {
        (cov / denom).clamp(-1.0, 1.0)
    } else {
        0.0
    }
}

// ---------------- Oriented FAST-9 + rBRIEF-256 Keypoints ----------------

#[derive(Clone, Debug)]
struct Keypoint {
    x: f32,
    y: f32,
    desc: [u64; 4],
}

const FAST_CIRCLE: [(i32, i32); 16] = [
    (0, -3),
    (1, -3),
    (2, -2),
    (3, -1),
    (3, 0),
    (3, 1),
    (2, 2),
    (1, 3),
    (0, 3),
    (-1, 3),
    (-2, 2),
    (-3, 1),
    (-3, 0),
    (-3, -1),
    (-2, -2),
    (-1, -3),
];

static BRIEF_PAIRS: LazyLock<[(i8, i8, i8, i8); 256]> = LazyLock::new(|| {
    let mut pairs = [(0i8, 0i8, 0i8, 0i8); 256];
    let mut state: u64 = 0x517cc1b727220a95;
    let mut next_coord = || -> i8 {
        state = state
            .wrapping_mul(6364136223846793005)
            .wrapping_add(1442695040888963407);
        let r = ((state >> 33) as i32) % 23 - 11;
        r as i8
    };
    for p in &mut pairs {
        let x1 = next_coord();
        let y1 = next_coord();
        let mut x2 = next_coord();
        let y2 = next_coord();
        if x1 == x2 && y1 == y2 {
            x2 = (x2 + 3).clamp(-11, 11);
        }
        *p = (x1, y1, x2, y2);
    }
    pairs
});

fn fast9_score(img: &GrayImage, x: usize, y: usize, thresh: i32) -> i32 {
    let center = img.get(x, y) as i32;
    let hi = center + thresh;
    let lo = center - thresh;

    let p0 = img.get(x, y - 3) as i32;
    let p4 = img.get(x + 3, y) as i32;
    let p8 = img.get(x, y + 3) as i32;
    let p12 = img.get(x - 3, y) as i32;
    let b_hi = (p0 > hi) as u8 + (p4 > hi) as u8 + (p8 > hi) as u8 + (p12 > hi) as u8;
    let b_lo = (p0 < lo) as u8 + (p4 < lo) as u8 + (p8 < lo) as u8 + (p12 < lo) as u8;
    if b_hi < 3 && b_lo < 3 {
        return 0;
    }

    let mut diffs = [0i32; 16];
    for (i, &(dx, dy)) in FAST_CIRCLE.iter().enumerate() {
        let px = (x as i32 + dx) as usize;
        let py = (y as i32 + dy) as usize;
        diffs[i] = img.get(px, py) as i32 - center;
    }

    let mut run_hi = 0;
    let mut run_lo = 0;
    let mut is_corner = false;
    for k in 0..25 {
        let d = diffs[k & 15];
        if d > thresh {
            run_hi += 1;
            run_lo = 0;
        } else if d < -thresh {
            run_lo += 1;
            run_hi = 0;
        } else {
            run_hi = 0;
            run_lo = 0;
        }
        if run_hi >= 9 || run_lo >= 9 {
            is_corner = true;
            break;
        }
    }
    if !is_corner {
        return 0;
    }
    diffs.iter().map(|d| d.abs()).sum()
}

fn extract_keypoints_single_scale(
    lcn: &GrayImage,
    scale_to_base: f32,
    max_kps: usize,
) -> Vec<Keypoint> {
    let w = lcn.w;
    let h = lcn.h;
    let margin = 12usize;
    if w <= margin * 2 + 2 || h <= margin * 2 + 2 {
        return Vec::new();
    }

    let mut score_map = vec![0i32; w * h];
    for y in margin..h - margin {
        for x in margin..w - margin {
            score_map[y * w + x] = fast9_score(lcn, x, y, 22);
        }
    }

    let grid_x = 6usize;
    let grid_y = 4usize;
    let mut buckets: Vec<Vec<(usize, usize, i32)>> = vec![Vec::new(); grid_x * grid_y];

    for y in margin..h - margin {
        for x in margin..w - margin {
            let s = score_map[y * w + x];
            if s <= 0 {
                continue;
            }
            let mut is_max = true;
            'nms: for dy in -2i32..=2 {
                let ny = (y as i32 + dy) as usize;
                let row = ny * w;
                for dx in -2i32..=2 {
                    if dx == 0 && dy == 0 {
                        continue;
                    }
                    let nx = (x as i32 + dx) as usize;
                    if score_map[row + nx] > s {
                        is_max = false;
                        break 'nms;
                    }
                }
            }
            if is_max {
                let bx = (x * grid_x / w).min(grid_x - 1);
                let by = (y * grid_y / h).min(grid_y - 1);
                buckets[by * grid_x + bx].push((x, y, s));
            }
        }
    }

    let per_bucket = (max_kps / (grid_x * grid_y)).max(5);
    let mut selected = Vec::with_capacity(max_kps);
    for b in &mut buckets {
        b.sort_unstable_by(|a, c| c.2.cmp(&a.2));
        for &cand in b.iter().take(per_bucket) {
            selected.push(cand);
        }
    }
    selected.sort_unstable_by(|a, b| b.2.cmp(&a.2));
    selected.truncate(max_kps);

    let blurred = box_blur_3x3(lcn);
    let pairs = &*BRIEF_PAIRS;
    let mut out = Vec::with_capacity(selected.len());

    for (x, y, _s) in selected {
        let mut m10 = 0.0f32;
        let mut m01 = 0.0f32;
        for dy in -4i32..=4 {
            let ny = (y as i32 + dy) as usize;
            let row = ny * w;
            for dx in -4i32..=4 {
                let nx = (x as i32 + dx) as usize;
                let v = blurred.data[row + nx] as f32;
                m10 += dx as f32 * v;
                m01 += dy as f32 * v;
            }
        }
        let angle = m01.atan2(m10);
        let cos_a = angle.cos();
        let sin_a = angle.sin();

        let mut desc = [0u64; 4];
        for (bit, &(x1, y1, x2, y2)) in pairs.iter().enumerate() {
            let rx1 = (x as f32 + x1 as f32 * cos_a - y1 as f32 * sin_a).round() as i32;
            let ry1 = (y as f32 + x1 as f32 * sin_a + y1 as f32 * cos_a).round() as i32;
            let rx2 = (x as f32 + x2 as f32 * cos_a - y2 as f32 * sin_a).round() as i32;
            let ry2 = (y as f32 + x2 as f32 * sin_a + y2 as f32 * cos_a).round() as i32;
            let v1 = blurred.get(
                rx1.clamp(0, w as i32 - 1) as usize,
                ry1.clamp(0, h as i32 - 1) as usize,
            );
            let v2 = blurred.get(
                rx2.clamp(0, w as i32 - 1) as usize,
                ry2.clamp(0, h as i32 - 1) as usize,
            );
            if v1 < v2 {
                desc[bit >> 6] |= 1u64 << (bit & 63);
            }
        }
        out.push(Keypoint {
            x: x as f32 * scale_to_base,
            y: y as f32 * scale_to_base,
            desc,
        });
    }
    out
}

fn extract_multiscale_keypoints(lcn: &GrayImage, max_total: usize) -> Vec<Keypoint> {
    let n0 = (max_total * 2) / 3;
    let n1 = max_total.saturating_sub(n0);
    let mut kps = extract_keypoints_single_scale(lcn, 1.0, n0);
    if lcn.w >= 140 && lcn.h >= 80 && n1 > 0 {
        let half = lcn.downsample_factor(2);
        kps.extend(extract_keypoints_single_scale(&half, 2.0, n1));
    }
    kps
}

#[inline]
fn hamming_distance(a: &[u64; 4], b: &[u64; 4]) -> u32 {
    (a[0] ^ b[0]).count_ones()
        + (a[1] ^ b[1]).count_ones()
        + (a[2] ^ b[2]).count_ones()
        + (a[3] ^ b[3]).count_ones()
}

fn match_keypoints_ratio(
    slide_kps: &[Keypoint],
    frame_kps: &[Keypoint],
    max_dist: u32,
    ratio: f32,
) -> Vec<(usize, usize)> {
    if slide_kps.is_empty() || frame_kps.len() < 2 {
        return Vec::new();
    }
    let mut matches = Vec::new();
    for (si, sk) in slide_kps.iter().enumerate() {
        let mut best_d = u32::MAX;
        let mut second_d = u32::MAX;
        let mut best_fi = 0usize;
        for (fi, fk) in frame_kps.iter().enumerate() {
            let d = hamming_distance(&sk.desc, &fk.desc);
            if d < best_d {
                second_d = best_d;
                best_d = d;
                best_fi = fi;
            } else if d < second_d {
                second_d = d;
            }
        }
        if best_d <= max_dist && (best_d as f32) <= ratio * (second_d.max(1) as f32) {
            matches.push((si, best_fi));
        }
    }
    matches
}

// ---------------- 3x3 Planar Homography, Bright-Quad Detector & RANSAC ----------------

/// Projective homography H mapping slide coords `(sx, sy)` -> video frame coords `(fx, fy)`.
#[derive(Clone, Copy, Debug)]
struct Homography {
    h: [f64; 9],
}

impl Homography {
    fn aspect_fit(slide_w: usize, slide_h: usize, frame_w: usize, frame_h: usize) -> Self {
        let sx = frame_w as f64 / slide_w.max(1) as f64;
        let sy = frame_h as f64 / slide_h.max(1) as f64;
        let s = sx.min(sy);
        let ox = (frame_w as f64 - slide_w as f64 * s) * 0.5;
        let oy = (frame_h as f64 - slide_h as f64 * s) * 0.5;
        Self {
            h: [s, 0.0, ox, 0.0, s, oy, 0.0, 0.0, 1.0],
        }
    }

    #[inline]
    fn project(&self, x: f64, y: f64) -> Option<(f64, f64)> {
        let w = self.h[6] * x + self.h[7] * y + self.h[8];
        if w.abs() < 1e-8 {
            return None;
        }
        let px = (self.h[0] * x + self.h[1] * y + self.h[2]) / w;
        let py = (self.h[3] * x + self.h[4] * y + self.h[5]) / w;
        Some((px, py))
    }

    /// Validates that the projected slide rectangle forms a non-degenerate convex
    /// quadrilateral covering a realistic portion of the video frame (supports small
    /// classroom projector screens down to 3.5% of frame area).
    fn is_valid_screen_quad(
        &self,
        slide_w: usize,
        slide_h: usize,
        frame_w: usize,
        frame_h: usize,
    ) -> bool {
        let sw = slide_w as f64;
        let sh = slide_h as f64;
        let corners = [
            self.project(0.0, 0.0),
            self.project(sw, 0.0),
            self.project(sw, sh),
            self.project(0.0, sh),
        ];
        let [Some(c0), Some(c1), Some(c2), Some(c3)] = corners else {
            return false;
        };
        let pts = [c0, c1, c2, c3];
        let fw = frame_w as f64;
        let fh = frame_h as f64;
        for &(x, y) in &pts {
            if !x.is_finite()
                || !y.is_finite()
                || x < -fw * 0.5
                || x > fw * 1.5
                || y < -fh * 0.5
                || y > fh * 1.5
            {
                return false;
            }
        }
        let mut area2 = 0.0;
        for i in 0..4 {
            let a = pts[i];
            let b = pts[(i + 1) % 4];
            let c = pts[(i + 2) % 4];
            let cross = (b.0 - a.0) * (c.1 - b.1) - (b.1 - a.1) * (c.0 - b.0);
            if cross <= 0.0 {
                return false;
            }
            area2 += a.0 * b.1 - b.0 * a.1;
        }
        let area = 0.5 * area2.abs();
        let frame_area = fw * fh;
        area >= frame_area * 0.035 && area <= frame_area * 2.2
    }
}

fn solve_8x8(mut a: [[f64; 9]; 8]) -> Option<[f64; 8]> {
    for col in 0..8 {
        let mut pivot = col;
        let mut max_val = a[col][col].abs();
        for row in (col + 1)..8 {
            if a[row][col].abs() > max_val {
                max_val = a[row][col].abs();
                pivot = row;
            }
        }
        if max_val < 1e-10 {
            return None;
        }
        if pivot != col {
            a.swap(col, pivot);
        }
        let diag = a[col][col];
        for j in col..9 {
            a[col][j] /= diag;
        }
        for row in 0..8 {
            if row == col {
                continue;
            }
            let factor = a[row][col];
            if factor.abs() < 1e-12 {
                continue;
            }
            for j in col..9 {
                a[row][j] -= factor * a[col][j];
            }
        }
    }
    let mut x = [0.0; 8];
    for i in 0..8 {
        x[i] = a[i][8];
    }
    Some(x)
}

fn compute_homography_4pt(src: [(f64, f64); 4], dst: [(f64, f64); 4]) -> Option<Homography> {
    let mut m = [[0.0f64; 9]; 8];
    for i in 0..4 {
        let (x, y) = src[i];
        let (u, v) = dst[i];
        let r0 = 2 * i;
        let r1 = r0 + 1;
        m[r0] = [x, y, 1.0, 0.0, 0.0, 0.0, -u * x, -u * y, u];
        m[r1] = [0.0, 0.0, 0.0, x, y, 1.0, -v * x, -v * y, v];
    }
    let x = solve_8x8(m)?;
    Some(Homography {
        h: [x[0], x[1], x[2], x[3], x[4], x[5], x[6], x[7], 1.0],
    })
}

/// Detects bright rectangular/trapezoidal regions in a classroom video frame
/// (projector screens, smartboards, whiteboards) and returns candidate 4-corner quads
/// `(TL, TR, BR, BL)` in full-frame pixel coordinates.
fn detect_bright_screen_quads(frame: &GrayImage) -> Vec<[(f64, f64); 4]> {
    let factor = if frame.w >= 480 { 4 } else { 2 };
    let small = frame.downsample_factor(factor);
    let w = small.w;
    let h = small.h;
    if w < 24 || h < 16 {
        return Vec::new();
    }

    // Build intensity histogram for adaptive percentile thresholds.
    let mut hist = [0usize; 256];
    for &p in &small.data {
        hist[p as usize] += 1;
    }
    let total = small.data.len();
    let percentile = |pct: usize| -> u8 {
        let target = (total * pct) / 100;
        let mut acc = 0usize;
        for (v, &c) in hist.iter().enumerate() {
            acc += c;
            if acc >= target {
                return v as u8;
            }
        }
        200
    };

    // Test two brightness cutoffs (handles dim halls + bright rooms with whiteboards).
    let t1 = percentile(72).max(115);
    let t2 = percentile(84).max(135);
    let thresholds = if (t2 as i32 - t1 as i32).abs() < 8 {
        vec![t1]
    } else {
        vec![t1, t2]
    };

    let mut quads: Vec<[(f64, f64); 4]> = Vec::new();
    let min_area = (total * 35) / 1000; // >= 3.5% of frame
    let max_area = (total * 85) / 100; // <= 85% of frame

    for thresh in thresholds {
        let mut visited = vec![false; total];
        let mut queue = Vec::with_capacity(512);
        let mut comps: Vec<(usize, f64, [(f64, f64); 4])> = Vec::new();

        for sy in 0..h {
            for sx in 0..w {
                let start = sy * w + sx;
                if visited[start] || small.data[start] < thresh {
                    continue;
                }
                visited[start] = true;
                queue.clear();
                queue.push((sx, sy));
                let mut qi = 0;

                let mut min_x = sx;
                let mut max_x = sx;
                let mut min_y = sy;
                let mut max_y = sy;
                let mut lum_sum = 0u64;

                let mut best_tl = (i32::MAX, sx, sy); // min (x + y)
                let mut best_br = (i32::MIN, sx, sy); // max (x + y)
                let mut best_tr = (i32::MIN, sx, sy); // max (x - y)
                let mut best_bl = (i32::MAX, sx, sy); // min (x - y)

                while qi < queue.len() {
                    let (cx, cy) = queue[qi];
                    qi += 1;
                    lum_sum += small.data[cy * w + cx] as u64;
                    if cx < min_x { min_x = cx; }
                    if cx > max_x { max_x = cx; }
                    if cy < min_y { min_y = cy; }
                    if cy > max_y { max_y = cy; }

                    let s_xy = cx as i32 + cy as i32;
                    let d_xy = cx as i32 - cy as i32;
                    if s_xy < best_tl.0 { best_tl = (s_xy, cx, cy); }
                    if s_xy > best_br.0 { best_br = (s_xy, cx, cy); }
                    if d_xy > best_tr.0 { best_tr = (d_xy, cx, cy); }
                    if d_xy < best_bl.0 { best_bl = (d_xy, cx, cy); }

                    let nbrs = [
                        (cx.wrapping_sub(1), cy),
                        (cx + 1, cy),
                        (cx, cy.wrapping_sub(1)),
                        (cx, cy + 1),
                    ];
                    for (nx, ny) in nbrs {
                        if nx < w && ny < h {
                            let idx = ny * w + nx;
                            if !visited[idx] && small.data[idx] >= thresh {
                                visited[idx] = true;
                                queue.push((nx, ny));
                            }
                        }
                    }
                }

                let area = queue.len();
                if area < min_area || area > max_area {
                    continue;
                }
                let bw = (max_x - min_x + 1) as f64;
                let bh = (max_y - min_y + 1) as f64;
                let aspect = bw / bh.max(1.0);
                // Projector screens are roughly 4:3 to 16:9 (with skew: 0.85..2.6).
                if !(0.85..=2.6).contains(&aspect) {
                    continue;
                }
                let fill = area as f64 / (bw * bh).max(1.0);
                if fill < 0.45 {
                    continue;
                }

                let f = factor as f64;
                let quad = [
                    (best_tl.1 as f64 * f, best_tl.2 as f64 * f),
                    (best_tr.1 as f64 * f, best_tr.2 as f64 * f),
                    (best_br.1 as f64 * f, best_br.2 as f64 * f),
                    (best_bl.1 as f64 * f, best_bl.2 as f64 * f),
                ];
                let mean_lum = lum_sum as f64 / area as f64;
                comps.push((area, mean_lum, quad));
            }
        }

        // Prefer brighter, solid rectangular components (projector screens beat dim walls).
        comps.sort_by(|a, b| (b.1 * (b.0 as f64).sqrt()).total_cmp(&(a.1 * (a.0 as f64).sqrt())));
        for (_, _, q) in comps.into_iter().take(3) {
            // Skip near-duplicate quads already found by the other threshold.
            let dup = quads.iter().any(|ex| {
                let d: f64 = (0..4)
                    .map(|i| (ex[i].0 - q[i].0).hypot(ex[i].1 - q[i].1))
                    .sum();
                d < 28.0
            });
            if !dup {
                quads.push(q);
                // Also add a 4%-inset copy in case the projector screen has a bright border/bezel.
                let cx = 0.25 * (q[0].0 + q[1].0 + q[2].0 + q[3].0);
                let cy = 0.25 * (q[0].1 + q[1].1 + q[2].1 + q[3].1);
                let inset = [
                    (cx + (q[0].0 - cx) * 0.94, cy + (q[0].1 - cy) * 0.94),
                    (cx + (q[1].0 - cx) * 0.94, cy + (q[1].1 - cy) * 0.94),
                    (cx + (q[2].0 - cx) * 0.94, cy + (q[2].1 - cy) * 0.94),
                    (cx + (q[3].0 - cx) * 0.94, cy + (q[3].1 - cy) * 0.94),
                ];
                quads.push(inset);
            }
        }
    }
    quads
}

fn ransac_homography(
    slide_kps: &[Keypoint],
    frame_kps: &[Keypoint],
    matches: &[(usize, usize)],
    slide_w: usize,
    slide_h: usize,
    frame_w: usize,
    frame_h: usize,
) -> Option<(Homography, usize, usize)> {
    let n = matches.len();
    if n < 6 {
        return None;
    }

    let mut rng: u64 = 0x9e3779b97f4a7c15 ^ (n as u64);
    let mut next_idx = |bound: usize| -> usize {
        rng = rng.wrapping_mul(6364136223846793005).wrapping_add(1);
        ((rng >> 33) as usize) % bound
    };

    let thresh_sq = 6.0 * 6.0;
    let mut best: Option<(Homography, usize, usize)> = None;

    for _ in 0..90 {
        let i0 = next_idx(n);
        let mut i1 = next_idx(n);
        let mut i2 = next_idx(n);
        let mut i3 = next_idx(n);
        if i1 == i0 { i1 = (i1 + 1) % n; }
        if i2 == i0 || i2 == i1 { i2 = (i2 + 2) % n; }
        if i3 == i0 || i3 == i1 || i3 == i2 { i3 = (i3 + 3) % n; }
        if i0 == i1 || i0 == i2 || i0 == i3 || i1 == i2 || i1 == i3 || i2 == i3 {
            continue;
        }
        let idxs = [i0, i1, i2, i3];
        let mut src = [(0.0, 0.0); 4];
        let mut dst = [(0.0, 0.0); 4];
        for (k, &mi) in idxs.iter().enumerate() {
            let (si, fi) = matches[mi];
            src[k] = (slide_kps[si].x as f64, slide_kps[si].y as f64);
            dst[k] = (frame_kps[fi].x as f64, frame_kps[fi].y as f64);
        }
        let Some(h) = compute_homography_4pt(src, dst) else {
            continue;
        };
        if !h.is_valid_screen_quad(slide_w, slide_h, frame_w, frame_h) {
            continue;
        }
        let mut inliers = 0usize;
        let mut cell_mask: u32 = 0;
        for &(si, fi) in matches {
            let sk = &slide_kps[si];
            let fk = &frame_kps[fi];
            if let Some((px, py)) = h.project(sk.x as f64, sk.y as f64) {
                let dx = px - fk.x as f64;
                let dy = py - fk.y as f64;
                if dx * dx + dy * dy <= thresh_sq {
                    inliers += 1;
                    let cx = ((sk.x as usize * 4) / slide_w.max(1)).min(3);
                    let cy = ((sk.y as usize * 4) / slide_h.max(1)).min(3);
                    cell_mask |= 1u32 << (cy * 4 + cx);
                }
            }
        }
        let cells = cell_mask.count_ones() as usize;
        let better = match best {
            None => true,
            Some((_, bi, bc)) => inliers > bi || (inliers == bi && cells > bc),
        };
        if better {
            best = Some((h, inliers, cells));
        }
    }

    best.filter(|&(_, inliers, cells)| inliers >= 8 && cells >= 3)
}

/// Warps the raw video frame into canonical slide space (`slide_w x slide_h`) via `H`.
fn warp_frame_to_slide(
    frame: &GrayImage,
    h: &Homography,
    slide_w: usize,
    slide_h: usize,
) -> GrayImage {
    let mut data = vec![128u8; slide_w * slide_h];
    for y in 0..slide_h {
        let yf = y as f64;
        for x in 0..slide_w {
            if let Some((fx, fy)) = h.project(x as f64, yf) {
                if let Some(v) = frame.sample_bilinear(fx as f32, fy as f32) {
                    data[y * slide_w + x] = v.clamp(0.0, 255.0) as u8;
                }
            }
        }
    }
    GrayImage {
        w: slide_w,
        h: slide_h,
        data,
    }
}

/// Occlusion-robust upper-trimmed patch-wise Normalized Cross-Correlation on an 8x6 grid.
///
/// Drops the lowest 40% of active patches so lecturers standing across the projector,
/// laser pointers, annotations, or localized glare do not pull down the match score.
fn occlusion_robust_patch_ncc(
    slide_lcn: &GrayImage,
    warped_lcn: &GrayImage,
    patch_weights: &[f32],
) -> f32 {
    if slide_lcn.w != warped_lcn.w
        || slide_lcn.h != warped_lcn.h
        || slide_lcn.w < 16
        || slide_lcn.h < 12
    {
        return 0.0;
    }
    let gx = 8usize;
    let gy = 6usize;
    let cw = slide_lcn.w / gx;
    let ch = slide_lcn.h / gy;
    let mut scores: Vec<(f32, f32)> = Vec::with_capacity(gx * gy);

    for py in 0..gy {
        let y0 = py * ch;
        let y1 = (y0 + ch).min(slide_lcn.h);
        for px in 0..gx {
            let cell_idx = py * gx + px;
            let weight = patch_weights.get(cell_idx).copied().unwrap_or(1.0);
            if weight < 0.08 {
                continue;
            }
            let x0 = px * cw;
            let x1 = (x0 + cw).min(slide_lcn.w);
            let mut sum_a = 0.0f32;
            let mut sum_b = 0.0f32;
            let mut n = 0.0f32;
            for y in (y0..y1).step_by(2) {
                let row = y * slide_lcn.w;
                for x in (x0..x1).step_by(2) {
                    sum_a += slide_lcn.data[row + x] as f32;
                    sum_b += warped_lcn.data[row + x] as f32;
                    n += 1.0;
                }
            }
            if n < 8.0 {
                continue;
            }
            let mean_a = sum_a / n;
            let mean_b = sum_b / n;
            let mut var_a = 0.0f32;
            let mut var_b = 0.0f32;
            let mut cov = 0.0f32;
            for y in (y0..y1).step_by(2) {
                let row = y * slide_lcn.w;
                for x in (x0..x1).step_by(2) {
                    let da = slide_lcn.data[row + x] as f32 - mean_a;
                    let db = warped_lcn.data[row + x] as f32 - mean_b;
                    var_a += da * da;
                    var_b += db * db;
                    cov += da * db;
                }
            }
            if var_a / n < 24.0 {
                continue;
            }
            let denom = (var_a * var_b).sqrt();
            let ncc = if denom > 1e-3 {
                (cov / denom).clamp(-1.0, 1.0)
            } else {
                0.0
            };
            scores.push((ncc, weight));
        }
    }

    if scores.is_empty() {
        return 0.0;
    }
    scores.sort_by(|a, b| a.0.total_cmp(&b.0));
    let start = (scores.len() * 40) / 100;
    let mut num = 0.0f32;
    let mut den = 0.0f32;
    for &(s, w) in &scores[start..] {
        num += s * w;
        den += w;
    }
    if den > 1e-4 {
        (num / den).max(0.0)
    } else {
        0.0
    }
}

// ---------------- Lexical BM25 Index (Transcript <-> Slides) ----------------

const STOPWORDS: &[&str] = &[
    "the", "and", "for", "that", "this", "with", "from", "are", "was", "were", "have", "has",
    "had", "not", "but", "what", "when", "where", "which", "who", "will", "would", "can", "could",
    "should", "there", "their", "they", "them", "then", "than", "into", "onto", "about", "above",
    "below", "between", "through", "during", "before", "after", "here", "just", "like", "also",
    "very", "some", "more", "most", "other", "such", "only", "same", "each", "both", "all", "any",
    "our", "your", "you", "one", "two", "three", "okay", "right", "yeah", "well", "now", "let",
    "see", "look", "going", "know", "think", "actually", "basically", "really", "kind", "sort",
];

fn tokenize_text(input: &str) -> Vec<String> {
    let mut tokens = Vec::new();
    let mut cur = String::new();
    let flush = |cur: &mut String, tokens: &mut Vec<String>| {
        if cur.len() >= 2 {
            let lower = cur.to_ascii_lowercase();
            if !STOPWORDS.contains(&lower.as_str()) {
                tokens.push(lower);
            }
        }
        cur.clear();
    };
    let mut prev_lower = false;
    for ch in input.chars() {
        if ch.is_alphanumeric() {
            if ch.is_uppercase() && prev_lower && cur.len() >= 2 {
                flush(&mut cur, &mut tokens);
            }
            cur.push(ch);
            prev_lower = ch.is_lowercase();
        } else {
            flush(&mut cur, &mut tokens);
            prev_lower = false;
        }
    }
    flush(&mut cur, &mut tokens);
    tokens
}

struct SlideTextIndex {
    doc_tf: Vec<HashMap<String, f32>>,
    doc_len: Vec<f32>,
    avg_len: f32,
    idf: HashMap<String, f32>,
}

impl SlideTextIndex {
    fn build(pages: &[SlidePageInput]) -> Self {
        let n = pages.len().max(1) as f32;
        let mut doc_tf = Vec::with_capacity(pages.len());
        let mut doc_len = Vec::with_capacity(pages.len());
        let mut df: HashMap<String, usize> = HashMap::new();

        for p in pages {
            let mut tf: HashMap<String, f32> = HashMap::new();
            let body_toks = tokenize_text(&p.text);
            for t in &body_toks {
                *tf.entry(t.clone()).or_insert(0.0) += 1.0;
            }
            for w in body_toks.windows(2) {
                let bi = format!("{}_{}", w[0], w[1]);
                *tf.entry(bi).or_insert(0.0) += 0.6;
            }
            let title_toks = tokenize_text(&p.title);
            for t in &title_toks {
                *tf.entry(t.clone()).or_insert(0.0) += 2.2;
            }
            for k in tf.keys() {
                *df.entry(k.clone()).or_insert(0) += 1;
            }
            let len: f32 = tf.values().sum();
            doc_len.push(len.max(1.0));
            doc_tf.push(tf);
        }

        let avg_len = (doc_len.iter().sum::<f32>() / n).max(1.0);
        let mut idf = HashMap::with_capacity(df.len());
        for (term, count) in df {
            let val = ((n - count as f32 + 0.5) / (count as f32 + 0.5) + 1.0).ln();
            idf.insert(term, val.max(0.05));
        }

        Self {
            doc_tf,
            doc_len,
            avg_len,
            idf,
        }
    }

    fn score_query(&self, text: &str) -> Vec<f32> {
        let n = self.doc_tf.len();
        if n == 0 || text.trim().is_empty() {
            return vec![0.0; n];
        }
        let toks = tokenize_text(text);
        if toks.is_empty() {
            return vec![0.0; n];
        }
        let mut q_terms: HashMap<String, f32> = HashMap::new();
        for t in &toks {
            *q_terms.entry(t.clone()).or_insert(0.0) += 1.0;
        }
        for w in toks.windows(2) {
            let bi = format!("{}_{}", w[0], w[1]);
            *q_terms.entry(bi).or_insert(0.0) += 0.7;
        }

        let k1 = 1.5f32;
        let b = 0.65f32;
        let mut scores = vec![0.0f32; n];
        let mut max_s = 0.0f32;

        for (i, tf_map) in self.doc_tf.iter().enumerate() {
            let dl = self.doc_len[i];
            let norm = k1 * (1.0 - b + b * (dl / self.avg_len));
            let mut s = 0.0f32;
            for (term, qf) in &q_terms {
                let Some(&tf) = tf_map.get(term) else { continue };
                let idf = self.idf.get(term).copied().unwrap_or(0.5);
                s += idf * ((tf * (k1 + 1.0)) / (tf + norm)) * qf.min(3.0);
            }
            scores[i] = s;
            if s > max_s {
                max_s = s;
            }
        }
        if max_s > 1.5 {
            for s in &mut scores {
                *s /= max_s;
            }
        } else {
            for s in &mut scores {
                *s = (*s / 3.0).min(1.0);
            }
        }
        scores
    }
}

// ---------------- Indexed Slide Deck ----------------

struct IncrementalBuild {
    parent: usize,
    new_cells: Vec<usize>,
}

struct IndexedSlide {
    lcn: GrayImage,
    /// 8x6 edge energy grid (for incremental bullet detection).
    edge_grid_8x6: Vec<f32>,
    /// 12x9 edge energy + luma grids (blur- and slight-skew-tolerant slide layout fingerprint!).
    edge_grid_12x9: Vec<f32>,
    luma_grid_12x9: Vec<f32>,
    keypoints: Vec<Keypoint>,
    build_from_prev: Option<IncrementalBuild>,
}

struct IndexedDeck {
    deck_id: String,
    slides: Vec<IndexedSlide>,
    /// Cross-slide discriminative weights (downweights shared headers/footers/logos!).
    weights_8x6: Vec<f32>,
    weights_12x9: Vec<f32>,
    text_index: SlideTextIndex,
}

fn compute_cross_slide_weights(grids: &[Vec<f32>], len: usize) -> Vec<f32> {
    if grids.len() < 3 {
        return vec![1.0; len];
    }
    let n = grids.len() as f32;
    let mut stds = vec![0.0f32; len];
    let mut max_std = 0.0f32;
    for cell in 0..len {
        let mean = grids.iter().map(|g| g[cell]).sum::<f32>() / n;
        let var = grids
            .iter()
            .map(|g| {
                let d = g[cell] - mean;
                d * d
            })
            .sum::<f32>()
            / n;
        let s = var.sqrt();
        stds[cell] = s;
        if s > max_std {
            max_std = s;
        }
    }
    if max_std < 1e-3 {
        return vec![1.0; len];
    }
    // Cells that barely vary across slides (shared footer/margins/logo) get low weight (~0.15),
    // while cells where slide content changes get full weight (1.0).
    stds.into_iter()
        .map(|s| (0.15 + 0.85 * (s / max_std).sqrt()).clamp(0.15, 1.0))
        .collect()
}

impl IndexedDeck {
    fn build(input: SlideDeckInput) -> Result<Self, AppError> {
        if input.pages.is_empty() {
            return Err(AppError::Other("Slide deck has no pages.".into()));
        }
        let mut sorted = input.pages;
        sorted.sort_by_key(|p| p.page);
        let text_index = SlideTextIndex::build(&sorted);

        let mut slides: Vec<IndexedSlide> = Vec::with_capacity(sorted.len());
        for p in &sorted {
            let raw = decode_base64(&p.gray_b64)?;
            let expected = p.width * p.height;
            if raw.len() != expected || expected == 0 {
                return Err(AppError::Other(format!(
                    "Invalid slide {} raster size ({} != {}x{})",
                    p.page,
                    raw.len(),
                    p.width,
                    p.height
                )));
            }
            let gray = GrayImage {
                w: p.width,
                h: p.height,
                data: raw,
            };
            let lcn = local_contrast_normalize(&gray, 8);
            let edge_grid_8x6 = edge_energy_grid(&lcn, 8, 6);
            let edge_grid_12x9 = edge_energy_grid(&lcn, 12, 9);
            let luma_grid_12x9 = luma_grid(&lcn, 12, 9);
            let keypoints = extract_multiscale_keypoints(&lcn, 180);

            let build_from_prev = slides.last().and_then(|prev| {
                if prev.lcn.w != lcn.w || prev.lcn.h != lcn.h {
                    return None;
                }
                let mut kept = 0usize;
                let mut prev_active = 0usize;
                let mut new_cells = Vec::new();
                for i in 0..edge_grid_8x6.len() {
                    let pe = prev.edge_grid_8x6[i];
                    let ce = edge_grid_8x6[i];
                    if pe > 18.0 {
                        prev_active += 1;
                        if ce >= pe * 0.72 {
                            kept += 1;
                        }
                    } else if ce > 24.0 && ce > pe + 14.0 {
                        new_cells.push(i);
                    }
                }
                let keep_ratio = if prev_active > 0 {
                    kept as f32 / prev_active as f32
                } else {
                    0.0
                };
                if keep_ratio >= 0.78 && !new_cells.is_empty() && new_cells.len() <= 20 {
                    Some(IncrementalBuild {
                        parent: slides.len() - 1,
                        new_cells,
                    })
                } else {
                    None
                }
            });

            slides.push(IndexedSlide {
                lcn,
                edge_grid_8x6,
                edge_grid_12x9,
                luma_grid_12x9,
                keypoints,
                build_from_prev,
            });
        }

        let all_8x6: Vec<Vec<f32>> = slides.iter().map(|s| s.edge_grid_8x6.clone()).collect();
        let all_12x9: Vec<Vec<f32>> = slides.iter().map(|s| s.edge_grid_12x9.clone()).collect();
        let weights_8x6 = compute_cross_slide_weights(&all_8x6, 8 * 6);
        let weights_12x9 = compute_cross_slide_weights(&all_12x9, 12 * 9);

        Ok(Self {
            deck_id: input.deck_id,
            slides,
            weights_8x6,
            weights_12x9,
            text_index,
        })
    }
}

// ---------------- Frame-to-Deck Visual Matcher ----------------

#[derive(Clone)]
struct FrameVisualObs {
    time: f64,
    scores: Vec<f32>,
    confidence: f32,
}

#[derive(Clone)]
struct GeometryTracker {
    homography: Option<Homography>,
    quad_corners: Option<[(f64, f64); 4]>,
    frames_since_search: usize,
    last_best_page: usize,
}

impl GeometryTracker {
    fn new() -> Self {
        Self {
            homography: None,
            quad_corners: None,
            frames_since_search: 99,
            last_best_page: 0,
        }
    }
}

fn apply_incremental_build_refinement(
    deck: &IndexedDeck,
    warped_lcn: &GrayImage,
    scores: &mut [f32],
) {
    let frame_edges = edge_energy_grid(warped_lcn, 8, 6);
    for (child_idx, slide) in deck.slides.iter().enumerate() {
        let Some(ref build) = slide.build_from_prev else {
            continue;
        };
        let parent_idx = build.parent;
        if scores[parent_idx] < 0.25 && scores[child_idx] < 0.25 {
            continue;
        }
        if (scores[parent_idx] - scores[child_idx]).abs() > 0.14 {
            continue;
        }
        let mut revealed_hits = 0usize;
        for &cell in &build.new_cells {
            if frame_edges[cell] > 16.0 {
                revealed_hits += 1;
            }
        }
        let revealed_ratio = revealed_hits as f32 / build.new_cells.len().max(1) as f32;
        if revealed_ratio >= 0.55 {
            scores[child_idx] += 0.08 * revealed_ratio;
            scores[parent_idx] -= 0.05 * revealed_ratio;
        } else {
            scores[parent_idx] += 0.07 * (1.0 - revealed_ratio);
            scores[child_idx] -= 0.05 * (1.0 - revealed_ratio);
        }
    }
}

/// Evaluates a candidate dewarped slide image against the whole deck using BOTH:
/// 1. Occlusion-robust 8x6 patch NCC (exact pixel/contrast structure)
/// 2. Template-weighted 12x9 edge-density & luma layout correlation (survives camera blur & ~5px skew!)
///
/// Returns `(scores, best_page, best_score, separation_over_median)`.
fn score_warped_against_deck(
    warped_raw: &GrayImage,
    deck: &IndexedDeck,
) -> (Vec<f32>, usize, f32, f32) {
    let warped_lcn = local_contrast_normalize(warped_raw, 8);
    let w_edge = edge_energy_grid(&warped_lcn, 12, 9);
    let w_luma = luma_grid(&warped_lcn, 12, 9);

    let n = deck.slides.len();
    let mut scores = vec![0.0f32; n];
    for (i, slide) in deck.slides.iter().enumerate() {
        let ncc = occlusion_robust_patch_ncc(&slide.lcn, &warped_lcn, &deck.weights_8x6);
        let edge_c = weighted_corr(&slide.edge_grid_12x9, &w_edge, &deck.weights_12x9).max(0.0);
        let luma_c = weighted_corr(&slide.luma_grid_12x9, &w_luma, &deck.weights_12x9).max(0.0);
        // Combined visual similarity: works on crisp captures AND blurry classroom cameras!
        scores[i] = 0.50 * ncc + 0.34 * edge_c + 0.16 * luma_c;
    }
    apply_incremental_build_refinement(deck, &warped_lcn, &mut scores);

    let mut best_page = 0usize;
    let mut best_score = 0.0f32;
    for (i, &s) in scores.iter().enumerate() {
        if s > best_score {
            best_score = s;
            best_page = i;
        }
    }
    let mut sorted = scores.clone();
    sorted.sort_by(|a, b| a.total_cmp(b));
    let median = sorted[sorted.len() / 2];
    let separation = (best_score - median).max(0.0);
    (scores, best_page, best_score, separation)
}

/// Quick coordinate-ascent corner micro-refinement for a detected bright projector quad.
/// Nudges each corner slightly (±8px, ±3px) to snap onto the projected slide's exact borders.
fn refine_quad_corners(
    frame: &GrayImage,
    initial_quad: [(f64, f64); 4],
    slide: &IndexedSlide,
    deck: &IndexedDeck,
) -> ([(f64, f64); 4], Homography, f32) {
    let sw = slide.lcn.w;
    let sh = slide.lcn.h;
    let src = [
        (0.0, 0.0),
        (sw as f64, 0.0),
        (sw as f64, sh as f64),
        (0.0, sh as f64),
    ];
    let eval_quad = |q: [(f64, f64); 4]| -> Option<(Homography, f32)> {
        let h = compute_homography_4pt(src, q)?;
        if !h.is_valid_screen_quad(sw, sh, frame.w, frame.h) {
            return None;
        }
        let warped = warp_frame_to_slide(frame, &h, sw, sh);
        let wlcn = local_contrast_normalize(&warped, 8);
        let we = edge_energy_grid(&wlcn, 12, 9);
        let ncc = occlusion_robust_patch_ncc(&slide.lcn, &wlcn, &deck.weights_8x6);
        let ec = weighted_corr(&slide.edge_grid_12x9, &we, &deck.weights_12x9).max(0.0);
        Some((h, 0.55 * ncc + 0.45 * ec))
    };

    let mut best_q = initial_quad;
    let (mut best_h, mut best_s) = eval_quad(best_q)
        .unwrap_or_else(|| (Homography::aspect_fit(sw, sh, frame.w, frame.h), 0.0));

    for step in [8.0f64, 3.0f64] {
        for corner in 0..4 {
            for (dx, dy) in [(-step, 0.0), (step, 0.0), (0.0, -step), (0.0, step)] {
                let mut cand = best_q;
                cand[corner].0 += dx;
                cand[corner].1 += dy;
                if let Some((h, s)) = eval_quad(cand) {
                    if s > best_s + 0.004 {
                        best_q = cand;
                        best_h = h;
                        best_s = s;
                    }
                }
            }
        }
    }
    (best_q, best_h, best_s)
}

fn match_frame_to_deck(
    frame: &GrayImage,
    time: f64,
    deck: &IndexedDeck,
    tracker: &mut GeometryTracker,
) -> FrameVisualObs {
    let n = deck.slides.len();
    let sw = deck.slides[0].lcn.w;
    let sh = deck.slides[0].lcn.h;
    let slide_corners = [
        (0.0, 0.0),
        (sw as f64, 0.0),
        (sw as f64, sh as f64),
        (0.0, sh as f64),
    ];

    // 1. Fast path: evaluate locked homography OR aspect-fit (clean screen capture).
    let active_h = tracker
        .homography
        .unwrap_or_else(|| Homography::aspect_fit(sw, sh, frame.w, frame.h));
    let warped_fast = warp_frame_to_slide(frame, &active_h, sw, sh);
    let (mut scores, mut best_page, mut best_score, mut best_sep) =
        score_warped_against_deck(&warped_fast, deck);

    tracker.frames_since_search += 1;

    // 2. If geometry isn't locked yet OR score/separation is weak (camera panned / zoomed /
    //    angled classroom projector screen), run bright-quad screen localization + RANSAC!
    let strong_fast_lock = best_score >= 0.46 && best_sep >= 0.14;
    let need_search = (tracker.homography.is_none() && !strong_fast_lock)
        || (best_score < 0.36 || best_sep < 0.08)
        || tracker.frames_since_search >= 20;

    if need_search {
        // 2a. Bright-quad classroom projector screen localization (finds angled screens
        //     even when they occupy only 8–20% of the camera view next to a whiteboard!).
        let quads = detect_bright_screen_quads(frame);
        let mut best_quad_hit: Option<([(f64, f64); 4], Homography, Vec<f32>, usize, f32, f32)> =
            None;

        for q in quads {
            let Some(h) = compute_homography_4pt(slide_corners, q) else {
                continue;
            };
            if !h.is_valid_screen_quad(sw, sh, frame.w, frame.h) {
                continue;
            }
            let warped = warp_frame_to_slide(frame, &h, sw, sh);
            let (q_scores, q_page, q_best, q_sep) = score_warped_against_deck(&warped, deck);
            let q_rank = q_best + q_sep * 0.8;
            let better = match &best_quad_hit {
                None => true,
                Some((_, _, _, _, b_best, b_sep)) => q_rank > (*b_best + *b_sep * 0.8),
            };
            if better {
                best_quad_hit = Some((q, h, q_scores, q_page, q_best, q_sep));
            }
        }

        if let Some((q_raw, _h_raw, mut q_scores, mut q_page, mut q_best, mut q_sep)) =
            best_quad_hit
        {
            // Refine the winning bright quad corners to lock crisply onto the slide borders.
            if q_best >= 0.28 && q_sep >= 0.07 {
                let (refined_q, refined_h, _) =
                    refine_quad_corners(frame, q_raw, &deck.slides[q_page], deck);
                let warped_ref = warp_frame_to_slide(frame, &refined_h, sw, sh);
                let (r_scores, r_page, r_best, r_sep) =
                    score_warped_against_deck(&warped_ref, deck);
                if r_best + r_sep * 0.5 >= q_best + q_sep * 0.5 {
                    q_scores = r_scores;
                    q_page = r_page;
                    q_best = r_best;
                    q_sep = r_sep;
                }
                if q_best + q_sep * 0.7 > best_score + best_sep * 0.7 {
                    scores = q_scores;
                    best_page = q_page;
                    best_score = q_best;
                    best_sep = q_sep;
                    if best_score >= 0.34 && best_sep >= 0.10 {
                        tracker.homography = Some(refined_h);
                        tracker.quad_corners = Some(refined_q);
                        tracker.frames_since_search = 0;
                    }
                }
            }
        }

        // 2b. Full-frame / keypoint RANSAC fallback (handles dark-mode slides or extreme skew
        //     where brightness segmentation doesn't isolate the screen cleanly).
        if best_score < 0.44 || best_sep < 0.11 {
            let frame_lcn = local_contrast_normalize(frame, 10);
            let frame_kps = extract_multiscale_keypoints(&frame_lcn, 360);
            if frame_kps.len() >= 12 {
                let mut candidate_matches: Vec<(usize, Vec<(usize, usize)>)> =
                    Vec::with_capacity(n);
                for (i, slide) in deck.slides.iter().enumerate() {
                    let m = match_keypoints_ratio(&slide.keypoints, &frame_kps, 58, 0.80);
                    if m.len() >= 6 {
                        candidate_matches.push((i, m));
                    }
                }
                candidate_matches.sort_by(|a, b| b.1.len().cmp(&a.1.len()));

                let mut best_ransac: Option<(usize, Homography, f32, usize)> = None;
                for (slide_idx, m) in candidate_matches.into_iter().take(5) {
                    let slide = &deck.slides[slide_idx];
                    if let Some((h, inliers, cells)) = ransac_homography(
                        &slide.keypoints,
                        &frame_kps,
                        &m,
                        sw,
                        sh,
                        frame.w,
                        frame.h,
                    ) {
                        let warped = warp_frame_to_slide(frame, &h, sw, sh);
                        let wlcn = local_contrast_normalize(&warped, 8);
                        let ncc =
                            occlusion_robust_patch_ncc(&slide.lcn, &wlcn, &deck.weights_8x6);
                        let combined = ncc * 0.70
                            + ((inliers as f32 / 30.0).min(1.0) * 0.30)
                            + (if cells >= 4 { 0.05 } else { 0.0 });
                        let better = match best_ransac {
                            None => true,
                            Some((_, _, bc, _)) => combined > bc,
                        };
                        if better && (ncc >= 0.24 || inliers >= 14) {
                            best_ransac = Some((slide_idx, h, combined, inliers));
                        }
                    }
                }

                if let Some((r_page, r_h, r_combined, inliers)) = best_ransac {
                    let warped_r = warp_frame_to_slide(frame, &r_h, sw, sh);
                    let (mut r_scores, _, _, r_sep) = score_warped_against_deck(&warped_r, deck);
                    r_scores[r_page] = r_scores[r_page].max(r_combined.min(0.98));
                    let r_best = r_scores[r_page];
                    if r_best + r_sep * 0.5 > best_score + best_sep * 0.5 {
                        scores = r_scores;
                        best_page = r_page;
                        best_score = r_best;
                        best_sep = r_sep.max(0.14);
                        if inliers >= 10 {
                            tracker.homography = Some(r_h);
                            tracker.frames_since_search = 0;
                        }
                    }
                }
            }
        }
    } else if tracker.homography.is_none() && strong_fast_lock {
        tracker.homography = Some(active_h);
        tracker.frames_since_search = 0;
    }

    // Confidence requires BOTH decent absolute similarity AND clear separation above
    // the median slide in the deck (prevents shared headers/footers from faking a match).
    let confidence = if best_score >= 0.27 && best_sep >= 0.06 {
        let abs_c = ((best_score - 0.24) / 0.45).clamp(0.0, 1.0);
        let sep_c = ((best_sep - 0.05) / 0.18).clamp(0.0, 1.0);
        (0.55 * abs_c + 0.45 * sep_c).clamp(0.0, 1.0)
    } else {
        0.0
    };

    if confidence > 0.25 {
        tracker.last_best_page = best_page;
    }

    FrameVisualObs {
        time,
        scores,
        confidence,
    }
}

// ---------------- Multimodal Fusion & Viterbi HMM Smoothing ----------------

fn transcript_window_text(segments: &[Segment], center_time: f64, half_window: f64) -> String {
    if segments.is_empty() {
        return String::new();
    }
    let lo_t = center_time - half_window;
    let hi_t = center_time + half_window;
    let mut out = String::new();
    for s in segments {
        if s.end < lo_t {
            continue;
        }
        if s.start > hi_t {
            break;
        }
        if !out.is_empty() {
            out.push(' ');
        }
        out.push_str(&s.text);
    }
    out
}

/// Runs Viterbi HMM decoding over sorted visual observations fused with transcript BM25.
/// If NO observations have visual or transcript evidence, returns empty spans instead
/// of falsely locking the whole lecture onto Slide 1.
fn solve_slide_timeline(
    obs: &[FrameVisualObs],
    deck: &IndexedDeck,
    transcript: &[Segment],
    duration: f64,
) -> (Vec<SlideSpan>, HashMap<usize, Vec<(f64, f64)>>) {
    let t_len = obs.len();
    let p_len = deck.slides.len();
    if t_len == 0 || p_len == 0 {
        return (Vec::new(), HashMap::new());
    }

    let mut dp = vec![vec![f32::NEG_INFINITY; p_len]; t_len];
    let mut back = vec![vec![0usize; p_len]; t_len];
    let mut sample_source = vec!["visual"; t_len];
    let mut sample_conf = vec![0.0f32; t_len];
    let mut any_evidence = false;

    for t in 0..t_len {
        let o = &obs[t];
        let win_text = transcript_window_text(transcript, o.time, 18.0);
        let txt_scores = deck.text_index.score_query(&win_text);
        let txt_peak = txt_scores.iter().copied().fold(0.0f32, f32::max);
        let has_txt = txt_peak > 0.18;

        let (w_vis, w_txt, src) = if o.confidence >= 0.15 {
            any_evidence = true;
            if has_txt {
                (3.0f32, 0.90f32, "fused")
            } else {
                (3.0f32, 0.0f32, "visual")
            }
        } else if has_txt {
            any_evidence = true;
            (0.0f32, 1.50f32, "transcript")
        } else {
            (0.0f32, 0.0f32, "visual")
        };
        sample_source[t] = src;

        let vis_max = o.scores.iter().copied().fold(0.0f32, f32::max);
        let vis_mean = o.scores.iter().sum::<f32>() / p_len as f32;
        let vis_span = (vis_max - vis_mean).max(0.05);

        let mut emit = vec![0.0f32; p_len];
        for p in 0..p_len {
            let v_norm = if w_vis > 0.0 {
                // Squared peak emphasis helps the true slide stand out cleanly over similar layouts.
                let z = ((o.scores[p] - vis_mean) / vis_span).clamp(0.0, 1.5);
                z * z * o.confidence
            } else {
                0.0
            };
            let t_norm = txt_scores[p];
            emit[p] = w_vis * v_norm + w_txt * t_norm;
        }
        sample_conf[t] = if o.confidence >= 0.15 {
            o.confidence
        } else if has_txt {
            (txt_peak * 0.75).min(0.8)
        } else {
            0.0
        };

        if t == 0 {
            for p in 0..p_len {
                dp[0][p] = emit[p];
            }
        } else {
            let dt = (o.time - obs[t - 1].time).max(1.0) as f32;
            let gap_scale = if dt > 8.0 { 0.30 } else { 1.0 };
            for cur in 0..p_len {
                let mut best_val = f32::NEG_INFINITY;
                let mut best_prev = cur;
                for prev in 0..p_len {
                    let trans = if cur == prev {
                        0.0
                    } else if cur == prev + 1 {
                        -0.55 * gap_scale
                    } else if cur > prev && cur <= prev + 3 {
                        -1.20 * gap_scale
                    } else if cur + 1 == prev {
                        -1.30 * gap_scale
                    } else {
                        -2.30 * gap_scale
                    };
                    let val = dp[t - 1][prev] + trans + emit[cur];
                    if val > best_val {
                        best_val = val;
                        best_prev = prev;
                    }
                }
                dp[t][cur] = best_val;
                back[t][cur] = best_prev;
            }
        }
    }

    if !any_evidence {
        return (Vec::new(), HashMap::new());
    }

    let mut path = vec![0usize; t_len];
    let mut best_last = 0usize;
    let mut best_last_val = f32::NEG_INFINITY;
    for p in 0..p_len {
        if dp[t_len - 1][p] > best_last_val {
            best_last_val = dp[t_len - 1][p];
            best_last = p;
        }
    }
    path[t_len - 1] = best_last;
    for t in (1..t_len).rev() {
        path[t - 1] = back[t][path[t]];
    }

    // Anti-flicker dwell filter: collapse isolated 1-sample blips unless very high confidence.
    if t_len >= 3 {
        for t in 1..t_len - 1 {
            if path[t - 1] == path[t + 1] && path[t] != path[t - 1] && sample_conf[t] < 0.85 {
                path[t] = path[t - 1];
            }
        }
    }

    let mut spans: Vec<SlideSpan> = Vec::new();
    let mut i = 0;
    while i < t_len {
        let page = path[i];
        let start = if i == 0 && obs[0].time < FRAME_STEP_SECS * 1.5 {
            0.0
        } else {
            obs[i].time
        };
        let mut j = i + 1;
        while j < t_len
            && path[j] == page
            && (obs[j].time - obs[j - 1].time) <= FRAME_STEP_SECS * 3.0
        {
            j += 1;
        }
        let end = if j < t_len && (obs[j].time - obs[j - 1].time) <= FRAME_STEP_SECS * 3.0 {
            obs[j].time
        } else {
            (obs[j - 1].time + FRAME_STEP_SECS)
                .min(duration.max(obs[j - 1].time + FRAME_STEP_SECS))
        };
        let avg_conf = (i..j).map(|k| sample_conf[k] as f64).sum::<f64>() / (j - i) as f64;
        let vis_count = (i..j).filter(|&k| sample_source[k] == "visual").count();
        let txt_count = (i..j).filter(|&k| sample_source[k] == "transcript").count();
        let source = if vis_count > 0 && txt_count > 0 {
            "fused"
        } else if txt_count > vis_count {
            "transcript"
        } else if (i..j).any(|k| sample_source[k] == "fused") {
            "fused"
        } else {
            "visual"
        };

        if let Some(last) = spans.last_mut() {
            if last.page == page && (start - last.end).abs() <= FRAME_STEP_SECS * 2.5 {
                last.end = end;
                last.confidence = (last.confidence + avg_conf) * 0.5;
                i = j;
                continue;
            }
        }

        spans.push(SlideSpan {
            page,
            start,
            end,
            confidence: (avg_conf * 100.0).round() / 100.0,
            source: source.into(),
        });
        i = j;
    }

    let mut page_timestamps: HashMap<usize, Vec<(f64, f64)>> = HashMap::new();
    for s in &spans {
        page_timestamps
            .entry(s.page)
            .or_default()
            .push((s.start, s.end));
    }
    (spans, page_timestamps)
}

// ---------------- Video Frame Extraction via ffmpeg ----------------

async fn extract_chunk_frames(
    ts_path: &Path,
    chunk_start: f64,
    chunk_duration: f64,
) -> Result<Vec<(f64, GrayImage)>, AppError> {
    let fps_arg = format!("fps={},scale={}:-2", 1.0 / FRAME_STEP_SECS, VIDEO_FRAME_W);
    let out = ffmpeg_command()
        .args(["-loglevel", "error", "-i"])
        .arg(ts_path)
        .args([
            "-an",
            "-vf",
            &fps_arg,
            "-f",
            "image2pipe",
            "-vcodec",
            "pgm",
            "pipe:1",
        ])
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .output()
        .await
        .map_err(|e| AppError::Other(format!("ffmpeg frame extraction failed: {e}")))?;

    if !out.status.success() {
        let err = String::from_utf8_lossy(&out.stderr);
        return Err(AppError::Other(format!(
            "Frame extraction failed: {}",
            err.lines().last().unwrap_or("unknown error")
        )));
    }

    let images = parse_pgm_stream(&out.stdout);
    let mut result = Vec::with_capacity(images.len());
    for (i, img) in images.into_iter().enumerate() {
        let t = chunk_start + (i as f64) * FRAME_STEP_SECS;
        if t <= chunk_start + chunk_duration + 0.5 {
            result.push((t, img));
        }
    }
    Ok(result)
}

fn parse_pgm_stream(mut bytes: &[u8]) -> Vec<GrayImage> {
    let mut frames = Vec::new();
    while bytes.len() > 8 {
        if &bytes[0..2] != b"P5" {
            break;
        }
        let mut pos = 2usize;
        let mut nums = [0usize; 3];
        let mut count = 0usize;
        while count < 3 && pos < bytes.len() {
            while pos < bytes.len() {
                if bytes[pos] == b'#' {
                    while pos < bytes.len() && bytes[pos] != b'\n' {
                        pos += 1;
                    }
                } else if bytes[pos].is_ascii_whitespace() {
                    pos += 1;
                } else {
                    break;
                }
            }
            let start = pos;
            while pos < bytes.len() && bytes[pos].is_ascii_digit() {
                pos += 1;
            }
            if start == pos {
                break;
            }
            if let Ok(v) = std::str::from_utf8(&bytes[start..pos])
                .unwrap_or("")
                .parse::<usize>()
            {
                nums[count] = v;
                count += 1;
            } else {
                break;
            }
        }
        if count < 3 || pos >= bytes.len() {
            break;
        }
        if bytes[pos].is_ascii_whitespace() {
            pos += 1;
        }
        let w = nums[0];
        let h = nums[1];
        let len = w.saturating_mul(h);
        if w == 0 || h == 0 || pos + len > bytes.len() {
            break;
        }
        frames.push(GrayImage {
            w,
            h,
            data: bytes[pos..pos + len].to_vec(),
        });
        bytes = &bytes[pos + len..];
    }
    frames
}

// ---------------- Session Manager & Persistence ----------------

#[derive(Clone, Debug)]
struct SlideChunkSpec {
    seg_start_idx: usize,
    seg_end_idx: usize,
    start: f64,
    end: f64,
}

fn build_slide_chunks(timeline: &HlsTimeline) -> Vec<SlideChunkSpec> {
    let mut chunks = Vec::new();
    let segs = &timeline.segments;
    let mut i = 0;
    while i < segs.len() {
        let start_idx = i;
        let start_time = segs[i].start;
        let mut dur = 0.0;
        while i < segs.len() {
            let next_dur = dur + segs[i].duration;
            if i > start_idx && next_dur > SLIDE_CHUNK_MAX_SECS {
                break;
            }
            dur = next_dur;
            i += 1;
            if dur >= SLIDE_CHUNK_TARGET_SECS {
                break;
            }
        }
        chunks.push(SlideChunkSpec {
            seg_start_idx: start_idx,
            seg_end_idx: i,
            start: start_time,
            end: start_time + dur,
        });
    }
    chunks
}

fn pick_next_slide_chunk(
    total: usize,
    cursor_chunk: usize,
    done: &HashSet<usize>,
) -> Option<usize> {
    if total == 0 {
        return None;
    }
    let cursor = cursor_chunk.min(total - 1);
    let urgent_end = (cursor + URGENT_LOOKAHEAD_CHUNKS).min(total);
    for idx in cursor..urgent_end {
        if !done.contains(&idx) {
            return Some(idx);
        }
    }
    for idx in urgent_end..total {
        if !done.contains(&idx) {
            return Some(idx);
        }
    }
    for idx in 0..cursor {
        if !done.contains(&idx) {
            return Some(idx);
        }
    }
    None
}

struct SlideSyncSessionData {
    status: String,
    complete: bool,
    duration: f64,
    chunks: Vec<SlideChunkSpec>,
    done_chunks: HashSet<usize>,
    observations: BTreeMap<i64, FrameVisualObs>,
    spans: Vec<SlideSpan>,
    page_timestamps: HashMap<usize, Vec<(f64, f64)>>,
    error: Option<String>,
}

struct SlideSyncSession {
    video_path: String,
    deck: Arc<IndexedDeck>,
    cursor_bits: AtomicU64,
    cursor_epoch: AtomicU64,
    cancelled: AtomicBool,
    running: AtomicBool,
    notify: Notify,
    data: StdMutex<SlideSyncSessionData>,
}

impl SlideSyncSession {
    fn cursor_secs(&self) -> f64 {
        f64::from_bits(self.cursor_bits.load(Ordering::Relaxed))
    }

    fn set_cursor(&self, secs: f64) {
        let clamped = if secs.is_finite() && secs >= 0.0 {
            secs
        } else {
            0.0
        };
        let prev = self.cursor_secs();
        self.cursor_bits.store(clamped.to_bits(), Ordering::Relaxed);
        if (clamped - prev).abs() >= 3.0 {
            self.cursor_epoch.fetch_add(1, Ordering::SeqCst);
            self.notify.notify_waiters();
        }
    }

    fn snapshot(&self) -> SlideAlignment {
        let d = self.data.lock().expect("slide session lock");
        SlideAlignment {
            version: ALIGNMENT_CACHE_VERSION,
            video_path: self.video_path.clone(),
            deck_id: self.deck.deck_id.clone(),
            page_count: self.deck.slides.len(),
            status: d.status.clone(),
            complete: d.complete,
            duration: d.duration,
            completed_chunks: d.done_chunks.len(),
            total_chunks: d.chunks.len(),
            spans: d.spans.clone(),
            page_timestamps: d.page_timestamps.clone(),
            error: d.error.clone(),
        }
    }
}

struct SlideSyncHub {
    decks: StdMutex<HashMap<String, Arc<IndexedDeck>>>,
    sessions: StdMutex<HashMap<(String, String), Arc<SlideSyncSession>>>,
}

static SLIDE_HUB: LazyLock<SlideSyncHub> = LazyLock::new(|| SlideSyncHub {
    decks: StdMutex::new(HashMap::new()),
    sessions: StdMutex::new(HashMap::new()),
});

fn slide_map_cache_path(
    app: &AppHandle,
    video_path: &str,
    deck_id: &str,
) -> Result<PathBuf, AppError> {
    let mut hasher = Sha256::new();
    hasher.update(deck_id.as_bytes());
    let deck_hash: String = hasher
        .finalize()
        .iter()
        .take(12)
        .map(|b| format!("{b:02x}"))
        .collect();
    Ok(app
        .path()
        .app_data_dir()
        .map_err(|e| AppError::Other(e.to_string()))?
        .join("slide-maps")
        .join(format!("{video_path}__{deck_hash}.json")))
}

fn read_cached_alignment(
    app: &AppHandle,
    video_path: &str,
    deck_id: &str,
) -> Result<Option<SlideAlignment>, AppError> {
    match std::fs::read(slide_map_cache_path(app, video_path, deck_id)?) {
        Ok(raw) => {
            let parsed: SlideAlignment = serde_json::from_slice(&raw)?;
            if parsed.version != ALIGNMENT_CACHE_VERSION {
                return Ok(None);
            }
            Ok(Some(parsed))
        }
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(e.into()),
    }
}

async fn save_alignment_atomic(
    app: &AppHandle,
    alignment: &SlideAlignment,
) -> Result<(), AppError> {
    let dest = slide_map_cache_path(app, &alignment.video_path, &alignment.deck_id)?;
    if let Some(dir) = dest.parent() {
        tokio::fs::create_dir_all(dir).await?;
    }
    let tmp = dest.with_extension(format!("json.{}.part", uuid::Uuid::new_v4().simple()));
    tokio::fs::write(&tmp, serde_json::to_vec(alignment)?).await?;
    if let Err(e) = tokio::fs::rename(&tmp, &dest).await {
        let _ = tokio::fs::remove_file(&tmp).await;
        return Err(e.into());
    }
    Ok(())
}

pub(crate) fn notify_transcript_updated(app: &AppHandle, video_path: &str) {
    let matching: Vec<Arc<SlideSyncSession>> = SLIDE_HUB
        .sessions
        .lock()
        .map(|m| {
            m.iter()
                .filter(|((vp, _), _)| vp == video_path)
                .map(|(_, s)| s.clone())
                .collect()
        })
        .unwrap_or_default();
    if matching.is_empty() {
        return;
    }
    let transcript = current_segments_for_lecture(app, video_path);
    for session in matching {
        let updated = {
            let mut d = session.data.lock().expect("slide lock");
            if d.observations.is_empty() {
                None
            } else {
                let obs: Vec<FrameVisualObs> = d.observations.values().cloned().collect();
                let (spans, page_ts) =
                    solve_slide_timeline(&obs, &session.deck, &transcript, d.duration);
                d.spans = spans;
                d.page_timestamps = page_ts;
                Some(SlideAlignment {
                    version: ALIGNMENT_CACHE_VERSION,
                    video_path: session.video_path.clone(),
                    deck_id: session.deck.deck_id.clone(),
                    page_count: session.deck.slides.len(),
                    status: d.status.clone(),
                    complete: d.complete,
                    duration: d.duration,
                    completed_chunks: d.done_chunks.len(),
                    total_chunks: d.chunks.len(),
                    spans: d.spans.clone(),
                    page_timestamps: d.page_timestamps.clone(),
                    error: d.error.clone(),
                })
            }
        };
        if let Some(align) = updated {
            let _ = app.emit(SLIDE_EVENT, align.clone());
            if align.complete {
                let app_c = app.clone();
                tauri::async_runtime::spawn(async move {
                    let _ = save_alignment_atomic(&app_c, &align).await;
                });
            }
        }
    }
}

async fn run_slide_sync_session(
    app: AppHandle,
    window: WebviewWindow,
    session: Arc<SlideSyncSession>,
) {
    let res = async {
        let mut timeline = resolve_hls_timeline(&window, &session.video_path).await?;
        let chunks = build_slide_chunks(&timeline);
        {
            let mut d = session.data.lock().expect("slide lock");
            d.duration = timeline.total_duration;
            d.chunks = chunks.clone();
            d.status = "running".into();
        }
        let _ = app.emit(SLIDE_EVENT, session.snapshot());

        let client = reqwest::Client::builder()
            .connect_timeout(Duration::from_secs(20))
            .timeout(Duration::from_secs(60))
            .build()?;

        let work_dir = app
            .path()
            .app_cache_dir()
            .map_err(|e| AppError::Other(e.to_string()))?
            .join("slide-sync")
            .join(&session.video_path);
        tokio::fs::create_dir_all(&work_dir).await?;

        let mut tracker = GeometryTracker::new();
        let mut refreshed_urls = false;

        loop {
            if session.cancelled.load(Ordering::SeqCst) {
                break;
            }
            let next_idx = {
                let d = session.data.lock().expect("slide lock");
                let cur_time = session.cursor_secs();
                let cur_chunk = d
                    .chunks
                    .iter()
                    .position(|c| cur_time < c.end)
                    .unwrap_or_else(|| d.chunks.len().saturating_sub(1));
                pick_next_slide_chunk(d.chunks.len(), cur_chunk, &d.done_chunks)
            };

            let Some(chunk_idx) = next_idx else {
                let final_align = {
                    let mut d = session.data.lock().expect("slide lock");
                    d.status = "complete".into();
                    d.complete = true;
                    let obs: Vec<FrameVisualObs> = d.observations.values().cloned().collect();
                    let transcript = current_segments_for_lecture(&app, &session.video_path);
                    let (spans, page_ts) =
                        solve_slide_timeline(&obs, &session.deck, &transcript, d.duration);
                    d.spans = spans;
                    d.page_timestamps = page_ts;
                    SlideAlignment {
                        version: ALIGNMENT_CACHE_VERSION,
                        video_path: session.video_path.clone(),
                        deck_id: session.deck.deck_id.clone(),
                        page_count: session.deck.slides.len(),
                        status: d.status.clone(),
                        complete: true,
                        duration: d.duration,
                        completed_chunks: d.done_chunks.len(),
                        total_chunks: d.chunks.len(),
                        spans: d.spans.clone(),
                        page_timestamps: d.page_timestamps.clone(),
                        error: None,
                    }
                };
                if !final_align.spans.is_empty() {
                    save_alignment_atomic(&app, &final_align).await?;
                }
                let _ = app.emit(SLIDE_EVENT, final_align);
                break;
            };

            let chunk = chunks[chunk_idx].clone();
            let mut ts_paths = Vec::with_capacity(chunk.seg_end_idx - chunk.seg_start_idx);
            for seg_i in chunk.seg_start_idx..chunk.seg_end_idx {
                if session.cancelled.load(Ordering::SeqCst) {
                    break;
                }
                let seg = timeline.segments[seg_i].clone();
                match ensure_hls_segment_cached(&app, &client, &session.video_path, &seg).await {
                    Ok(p) => ts_paths.push(p),
                    Err(_) if !refreshed_urls => {
                        refreshed_urls = true;
                        timeline = resolve_hls_timeline(&window, &session.video_path).await?;
                        let seg2 = timeline.segments[seg_i].clone();
                        ts_paths.push(
                            ensure_hls_segment_cached(&app, &client, &session.video_path, &seg2)
                                .await?,
                        );
                    }
                    Err(e) => return Err(e),
                }
            }
            if session.cancelled.load(Ordering::SeqCst) {
                break;
            }

            let chunk_ts = work_dir.join(format!("s_{chunk_idx}.ts"));
            {
                let mut out_f = tokio::fs::File::create(&chunk_ts).await?;
                for p in &ts_paths {
                    let bytes = tokio::fs::read(p).await?;
                    out_f.write_all(&bytes).await?;
                }
                out_f.flush().await?;
            }

            let frames =
                extract_chunk_frames(&chunk_ts, chunk.start, chunk.end - chunk.start).await?;
            let _ = tokio::fs::remove_file(&chunk_ts).await;

            if session.cancelled.load(Ordering::SeqCst) {
                break;
            }

            let deck_c = session.deck.clone();
            let tracker_in = tracker.clone();
            let (new_obs, tracker_out) = tauri::async_runtime::spawn_blocking(move || {
                let mut tr = tracker_in;
                let mut out = Vec::with_capacity(frames.len());
                for (t, img) in frames {
                    out.push(match_frame_to_deck(&img, t, &deck_c, &mut tr));
                }
                (out, tr)
            })
            .await
            .map_err(|e| AppError::Other(e.to_string()))?;
            tracker = tracker_out;

            let transcript = current_segments_for_lecture(&app, &session.video_path);
            let snapshot = {
                let mut d = session.data.lock().expect("slide lock");
                for o in new_obs {
                    let key = (o.time * 10.0).round() as i64;
                    d.observations.insert(key, o);
                }
                d.done_chunks.insert(chunk_idx);
                let obs: Vec<FrameVisualObs> = d.observations.values().cloned().collect();
                let (spans, page_ts) =
                    solve_slide_timeline(&obs, &session.deck, &transcript, d.duration);
                d.spans = spans;
                d.page_timestamps = page_ts;
                SlideAlignment {
                    version: ALIGNMENT_CACHE_VERSION,
                    video_path: session.video_path.clone(),
                    deck_id: session.deck.deck_id.clone(),
                    page_count: session.deck.slides.len(),
                    status: d.status.clone(),
                    complete: d.complete,
                    duration: d.duration,
                    completed_chunks: d.done_chunks.len(),
                    total_chunks: d.chunks.len(),
                    spans: d.spans.clone(),
                    page_timestamps: d.page_timestamps.clone(),
                    error: d.error.clone(),
                }
            };
            let _ = app.emit(SLIDE_EVENT, snapshot);
        }

        if session.cancelled.load(Ordering::SeqCst) {
            {
                let mut d = session.data.lock().expect("slide lock");
                if d.status != "complete" {
                    d.status = "stopped".into();
                }
            }
            let _ = app.emit(SLIDE_EVENT, session.snapshot());
        }

        let _ = tokio::fs::remove_dir_all(&work_dir).await;
        Ok::<(), AppError>(())
    }
    .await;

    session.running.store(false, Ordering::SeqCst);
    if let Err(e) = res {
        {
            let mut d = session.data.lock().expect("slide lock");
            d.status = "error".into();
            d.error = Some(e.to_string());
        }
        let _ = app.emit(SLIDE_EVENT, session.snapshot());
    }
}

pub fn shutdown_all() {
    if let Ok(map) = SLIDE_HUB.sessions.lock() {
        for s in map.values() {
            s.cancelled.store(true, Ordering::SeqCst);
            s.notify.notify_waiters();
        }
    }
}

// ---------------- Tauri Commands ----------------

#[tauri::command]
pub async fn index_slide_deck(deck: SlideDeckInput) -> Result<usize, AppError> {
    let deck_id = deck.deck_id.clone();
    let indexed = tauri::async_runtime::spawn_blocking(move || IndexedDeck::build(deck))
        .await
        .map_err(|e| AppError::Other(e.to_string()))??;
    let count = indexed.slides.len();
    let mut map = SLIDE_HUB.decks.lock().expect("decks lock");
    if map.len() >= 6 && !map.contains_key(&deck_id) {
        if let Some(first_key) = map.keys().next().cloned() {
            map.remove(&first_key);
        }
    }
    map.insert(deck_id, Arc::new(indexed));
    Ok(count)
}

#[tauri::command]
pub fn get_cached_slide_alignment(
    app: AppHandle,
    video_path: String,
    deck_id: String,
) -> Result<Option<SlideAlignment>, AppError> {
    if !valid_media_path(&video_path) {
        return Err(AppError::Other("Invalid recording id".into()));
    }
    if let Ok(map) = SLIDE_HUB.sessions.lock() {
        if let Some(s) = map.get(&(video_path.clone(), deck_id.clone())) {
            return Ok(Some(s.snapshot()));
        }
    }
    read_cached_alignment(&app, &video_path, &deck_id)
}

#[tauri::command]
pub async fn start_slide_sync(
    app: AppHandle,
    window: WebviewWindow,
    video_path: String,
    deck_id: String,
    cursor_secs: f64,
    force_restart: Option<bool>,
) -> Result<SlideAlignment, AppError> {
    if !valid_media_path(&video_path) {
        return Err(AppError::Other("Invalid recording id".into()));
    }
    let force = force_restart.unwrap_or(false);

    if !force {
        if let Some(cached) = read_cached_alignment(&app, &video_path, &deck_id)? {
            if cached.complete && !cached.spans.is_empty() {
                return Ok(cached);
            }
        }
    }

    let deck = SLIDE_HUB
        .decks
        .lock()
        .expect("decks lock")
        .get(&deck_id)
        .cloned()
        .ok_or_else(|| AppError::Other("Slide deck is not indexed yet.".into()))?;

    let key = (video_path.clone(), deck_id.clone());
    {
        let map = SLIDE_HUB.sessions.lock().expect("sessions lock");
        if let Some(existing) = map.get(&key) {
            if existing.running.load(Ordering::SeqCst) && !force {
                existing.set_cursor(cursor_secs);
                return Ok(existing.snapshot());
            }
            if force {
                existing.cancelled.store(true, Ordering::SeqCst);
                existing.notify.notify_waiters();
            }
        }
    }

    let _ = resolve_hls_timeline(&window, &video_path).await?;

    let session = Arc::new(SlideSyncSession {
        video_path: video_path.clone(),
        deck,
        cursor_bits: AtomicU64::new(cursor_secs.max(0.0).to_bits()),
        cursor_epoch: AtomicU64::new(1),
        cancelled: AtomicBool::new(false),
        running: AtomicBool::new(true),
        notify: Notify::new(),
        data: StdMutex::new(SlideSyncSessionData {
            status: "running".into(),
            complete: false,
            duration: 0.0,
            chunks: Vec::new(),
            done_chunks: HashSet::new(),
            observations: BTreeMap::new(),
            spans: Vec::new(),
            page_timestamps: HashMap::new(),
            error: None,
        }),
    });

    {
        let mut map = SLIDE_HUB.sessions.lock().expect("sessions lock");
        map.insert(key, session.clone());
    }

    let snapshot = session.snapshot();
    tauri::async_runtime::spawn(run_slide_sync_session(app, window, session));
    Ok(snapshot)
}

#[tauri::command]
pub fn update_slide_sync_cursor(
    video_path: String,
    deck_id: String,
    cursor_secs: f64,
) -> Result<(), AppError> {
    if !valid_media_path(&video_path) {
        return Err(AppError::Other("Invalid recording id".into()));
    }
    if let Ok(map) = SLIDE_HUB.sessions.lock() {
        if let Some(s) = map.get(&(video_path, deck_id)) {
            s.set_cursor(cursor_secs);
        }
    }
    Ok(())
}

#[tauri::command]
pub fn stop_slide_sync(video_path: String, deck_id: String) -> Result<(), AppError> {
    if !valid_media_path(&video_path) {
        return Err(AppError::Other("Invalid recording id".into()));
    }
    if let Ok(map) = SLIDE_HUB.sessions.lock() {
        if let Some(s) = map.get(&(video_path, deck_id)) {
            s.cancelled.store(true, Ordering::SeqCst);
            s.notify.notify_waiters();
        }
    }
    Ok(())
}

// ---------------- Unit Tests ----------------

#[cfg(test)]
mod tests {
    use super::*;

    fn make_synthetic_slide(w: usize, h: usize, seed: usize) -> GrayImage {
        let mut data = vec![245u8; w * h];
        // Shared template footer (mimicking Silberschatz OS slides!)
        for y in (h - 10)..h {
            for x in 0..w {
                data[y * w + x] = if y == h - 10 { 60 } else { 225 };
            }
        }
        // Slide-specific title & bullets/diagrams.
        let header_h = 18 + (seed % 4) * 3;
        for y in 10..header_h.min(h) {
            for x in 14..(w - 20 - (seed * 19) % 70).min(w) {
                data[y * w + x] = 35;
            }
        }
        for k in 0..5 {
            let rx = 16 + ((seed * 41 + k * 43) % (w - 56));
            let ry = 32 + ((seed * 29 + k * 23) % (h - 56));
            let rw = 24 + ((seed * 5 + k * 7) % 24);
            let rh = 12 + ((seed * 3 + k * 5) % 14);
            for y in ry..(ry + rh).min(h - 12) {
                for x in rx..(rx + rw).min(w - 4) {
                    let border = x == rx || x + 1 == rx + rw || y == ry || y + 1 == ry + rh;
                    data[y * w + x] = if border || ((x + y) % 4 == 0) { 25 } else { 185 };
                }
            }
        }
        GrayImage { w, h, data }
    }

    fn encode_base64(bytes: &[u8]) -> String {
        const LUT: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
        let mut out = String::with_capacity((bytes.len() + 2) / 3 * 4);
        for chunk in bytes.chunks(3) {
            let b0 = chunk[0] as u32;
            let b1 = if chunk.len() > 1 { chunk[1] as u32 } else { 0 };
            let b2 = if chunk.len() > 2 { chunk[2] as u32 } else { 0 };
            let n = (b0 << 16) | (b1 << 8) | b2;
            out.push(LUT[((n >> 18) & 63) as usize] as char);
            out.push(LUT[((n >> 12) & 63) as usize] as char);
            out.push(if chunk.len() > 1 { LUT[((n >> 6) & 63) as usize] as char } else { '=' });
            out.push(if chunk.len() > 2 { LUT[(n & 63) as usize] as char } else { '=' });
        }
        out
    }

    /// Renders a realistic wide-angle classroom frame: dark lecture hall, whiteboard on the left,
    /// and a small (~15% area) perspective-skewed projector screen in the top-right showing `slide`!
    fn render_classroom_frame(slide: &GrayImage) -> GrayImage {
        let fw = 640usize;
        let fh = 360usize;
        let mut data = vec![72u8; fw * fh];
        // Whiteboard on left (bright uniform gray-white with a couple scribbles)
        for y in 95..235 {
            for x in 20..285 {
                data[y * fw + x] = 188;
            }
        }
        // Perspective-skewed projector screen on right (~15% of frame area, like HKUST LT!)
        let screen_quad = [
            (415.0, 56.0),  // TL
            (618.0, 44.0),  // TR
            (624.0, 198.0), // BR
            (408.0, 192.0), // BL
        ];
        let slide_corners = [
            (0.0, 0.0),
            (slide.w as f64, 0.0),
            (slide.w as f64, slide.h as f64),
            (0.0, slide.h as f64),
        ];
        // Inverse map: frame pixel -> slide pixel
        let inv_h = compute_homography_4pt(screen_quad, slide_corners).unwrap();
        for y in 40..205 {
            for x in 400..630 {
                if let Some((sx, sy)) = inv_h.project(x as f64, y as f64) {
                    if let Some(v) = slide.sample_bilinear(sx as f32, sy as f32) {
                        // Add mild projector washout/glare
                        let washed = (v * 0.65 + 75.0).clamp(0.0, 255.0) as u8;
                        data[y * fw + x] = washed;
                    }
                }
            }
        }
        GrayImage {
            w: fw,
            h: fh,
            data,
        }
    }

    #[test]
    fn locates_and_matches_small_angled_classroom_projector_screen() {
        let slides: Vec<GrayImage> = (0..8).map(|i| make_synthetic_slide(240, 180, i)).collect();
        let pages: Vec<SlidePageInput> = slides
            .iter()
            .enumerate()
            .map(|(i, img)| SlidePageInput {
                page: i,
                width: img.w,
                height: img.h,
                gray_b64: encode_base64(&img.data),
                text: format!("Slide {i} topic_{i}"),
                title: format!("Title {i}"),
            })
            .collect();
        let deck = IndexedDeck::build(SlideDeckInput {
            deck_id: "classroom-test".into(),
            pages,
        })
        .unwrap();

        let mut tracker = GeometryTracker::new();
        // Test slide 5 projected in top-right corner next to a bright whiteboard!
        let frame5 = render_classroom_frame(&slides[5]);
        let obs5 = match_frame_to_deck(&frame5, 100.0, &deck, &mut tracker);
        let best5 = obs5
            .scores
            .iter()
            .enumerate()
            .max_by(|a, b| a.1.total_cmp(b.1))
            .unwrap()
            .0;
        assert_eq!(best5, 5, "expected slide 5, got {best5}, conf={}, scores={:?}", obs5.confidence, obs5.scores);
        assert!(obs5.confidence > 0.3, "expected strong confidence, got {}", obs5.confidence);

        // Next frame switches to slide 6: locked homography should track it immediately!
        let frame6 = render_classroom_frame(&slides[6]);
        let obs6 = match_frame_to_deck(&frame6, 102.0, &deck, &mut tracker);
        let best6 = obs6
            .scores
            .iter()
            .enumerate()
            .max_by(|a, b| a.1.total_cmp(b.1))
            .unwrap()
            .0;
        assert_eq!(best6, 6, "expected slide 6, got {best6}, scores={:?}", obs6.scores);
    }

    #[test]
    fn does_not_default_to_slide_1_when_all_observations_have_zero_evidence() {
        let pages: Vec<SlidePageInput> = (0..3)
            .map(|i| SlidePageInput {
                page: i,
                width: 240,
                height: 135,
                gray_b64: encode_base64(&make_synthetic_slide(240, 135, i).data),
                text: format!("Slide {i}"),
                title: format!("Title {i}"),
            })
            .collect();
        let deck = IndexedDeck::build(SlideDeckInput {
            deck_id: "empty-ev".into(),
            pages,
        })
        .unwrap();
        let obs = vec![
            FrameVisualObs { time: 0.0, scores: vec![0.1, 0.1, 0.1], confidence: 0.0 },
            FrameVisualObs { time: 2.0, scores: vec![0.1, 0.1, 0.1], confidence: 0.0 },
        ];
        let (spans, _) = solve_slide_timeline(&obs, &deck, &[], 10.0);
        assert!(spans.is_empty(), "should not emit fake Slide 1 spans with zero evidence");
    }

    #[test]
    fn parses_concatenated_pgm_stream() {
        let mut stream = Vec::new();
        stream.extend_from_slice(b"P5\n4 3\n255\n");
        stream.extend_from_slice(&[10u8; 12]);
        stream.extend_from_slice(b"P5\n# comment\n2 2\n255\n");
        stream.extend_from_slice(&[20u8; 4]);
        let frames = parse_pgm_stream(&stream);
        assert_eq!(frames.len(), 2);
        assert_eq!((frames[0].w, frames[0].h, frames[0].data[0]), (4, 3, 10));
        assert_eq!((frames[1].w, frames[1].h, frames[1].data[0]), (2, 2, 20));
    }

    #[test]
    fn homography_recovers_perspective_skew() {
        let src = [(0.0, 0.0), (240.0, 0.0), (240.0, 135.0), (0.0, 135.0)];
        let dst = [(45.0, 28.0), (315.0, 18.0), (332.0, 185.0), (30.0, 172.0)];
        let h = compute_homography_4pt(src, dst).unwrap();
        assert!(h.is_valid_screen_quad(240, 135, 360, 202));
        let (x, y) = h.project(240.0, 135.0).unwrap();
        assert!((x - 332.0).abs() < 1e-4 && (y - 185.0).abs() < 1e-4);
    }

    #[test]
    fn patch_ncc_survives_heavy_lecturer_occlusion_and_glare() {
        let slide = make_synthetic_slide(240, 135, 2);
        let other = make_synthetic_slide(240, 135, 7);
        let mut cam = slide.clone();
        for y in 0..cam.h {
            for x in 0..cam.w {
                let idx = y * cam.w + x;
                if x < 84 {
                    cam.data[idx] = 40;
                } else {
                    cam.data[idx] = ((cam.data[idx] as f32) * 0.45 + 115.0).min(255.0) as u8;
                }
            }
        }
        let s_lcn = local_contrast_normalize(&slide, 8);
        let o_lcn = local_contrast_normalize(&other, 8);
        let c_lcn = local_contrast_normalize(&cam, 8);
        let w = vec![1.0f32; 48];

        let score_same = occlusion_robust_patch_ncc(&s_lcn, &c_lcn, &w);
        let score_diff = occlusion_robust_patch_ncc(&o_lcn, &c_lcn, &w);
        assert!(
            score_same > 0.70 && score_same > score_diff + 0.35,
            "same={score_same}, diff={score_diff}"
        );
    }

    #[test]
    fn bm25_and_viterbi_bridge_cutaway_without_flicker() {
        let pages = vec![
            SlidePageInput {
                page: 0,
                width: 240,
                height: 135,
                gray_b64: encode_base64(&make_synthetic_slide(240, 135, 0).data),
                text: "Virtual Memory Page Tables TLB Translation Lookaside Buffer".into(),
                title: "Virtual Memory".into(),
            },
            SlidePageInput {
                page: 1,
                width: 240,
                height: 135,
                gray_b64: encode_base64(&make_synthetic_slide(240, 135, 1).data),
                text: "Deadlock Prevention Bankers Algorithm Resource Allocation Graph".into(),
                title: "Deadlock".into(),
            },
            SlidePageInput {
                page: 2,
                width: 240,
                height: 135,
                gray_b64: encode_base64(&make_synthetic_slide(240, 135, 2).data),
                text: "File Systems Inodes Ext4 Journaling Directory Tree".into(),
                title: "File Systems".into(),
            },
        ];
        let deck = IndexedDeck::build(SlideDeckInput {
            deck_id: "test-deck".into(),
            pages,
        })
        .unwrap();

        let obs = vec![
            FrameVisualObs { time: 0.0, scores: vec![0.85, 0.1, 0.1], confidence: 0.9 },
            FrameVisualObs { time: 2.0, scores: vec![0.82, 0.1, 0.1], confidence: 0.9 },
            FrameVisualObs { time: 4.0, scores: vec![0.1, 0.1, 0.72], confidence: 0.5 },
            FrameVisualObs { time: 6.0, scores: vec![0.84, 0.1, 0.1], confidence: 0.9 },
            FrameVisualObs { time: 8.0, scores: vec![0.1, 0.1, 0.1], confidence: 0.0 },
            FrameVisualObs { time: 10.0, scores: vec![0.1, 0.1, 0.1], confidence: 0.0 },
            FrameVisualObs { time: 12.0, scores: vec![0.1, 0.1, 0.1], confidence: 0.0 },
            FrameVisualObs { time: 14.0, scores: vec![0.1, 0.85, 0.1], confidence: 0.9 },
            FrameVisualObs { time: 16.0, scores: vec![0.1, 0.88, 0.1], confidence: 0.9 },
        ];
        let transcript = vec![
            Segment { start: 0.0, end: 6.0, text: "Let us review virtual memory and page tables in the TLB.".into() },
            Segment { start: 8.0, end: 16.0, text: "Now moving to deadlock prevention and the bankers algorithm resource allocation graph.".into() },
        ];

        let (spans, page_ts) = solve_slide_timeline(&obs, &deck, &transcript, 18.0);
        assert!(spans.iter().all(|s| s.page != 2), "unexpected flicker to slide 2: {spans:?}");
        assert_eq!(spans.first().unwrap().page, 0);
        assert_eq!(spans.last().unwrap().page, 1);
        assert!(page_ts.contains_key(&0) && page_ts.contains_key(&1));
    }
}
