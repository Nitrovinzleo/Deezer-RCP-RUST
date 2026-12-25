use serde::Serialize;
use std::sync::mpsc::{self, Receiver, Sender};
use std::thread;
use tao::event_loop::EventLoopProxy;
use windows::core::PCWSTR;
use windows::Win32::Networking::WinHttp::{
    WinHttpCloseHandle, WinHttpConnect, WinHttpOpen, WinHttpOpenRequest, WinHttpQueryDataAvailable,
    WinHttpReadData, WinHttpReceiveResponse, WinHttpSendRequest, WINHTTP_ACCESS_TYPE_DEFAULT_PROXY,
    WINHTTP_FLAG_SECURE,
};

use crate::UserEvent;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ThemePalette {
    pub cover_url: String,
    pub accent_rgb: [u8; 3],
    pub ambient_rgb: [u8; 3],
    pub secondary_rgb: [u8; 3],
    pub accent_hex: String,
    pub ambient_hex: String,
    pub secondary_hex: String,
}

pub struct ThemeWorker {
    tx: Sender<String>,
}

impl ThemeWorker {
    pub fn start(proxy: EventLoopProxy<UserEvent>) -> Self {
        let (tx, rx) = mpsc::channel();
        thread::spawn(move || worker_loop(rx, proxy));
        Self { tx }
    }

    pub fn extract_for_cover(&self, cover_url: String) {
        if !cover_url.is_empty() {
            let _ = self.tx.send(cover_url);
        }
    }
}

fn worker_loop(rx: Receiver<String>, proxy: EventLoopProxy<UserEvent>) {
    let mut last_url = String::new();
    while let Ok(mut url) = rx.recv() {
        // Drain backlog so rapid track skips only fetch the latest cover
        while let Ok(newer) = rx.try_recv() {
            url = newer;
        }
        if url == last_url || url.is_empty() {
            continue;
        }
        if let Some(bytes) = fetch_https_bytes(&url) {
            if let Some(palette) = extract_palette(&url, &bytes) {
                last_url = url;
                let _ = proxy.send_event(UserEvent::ThemePaletteReady(palette));
            }
        }
    }
}

fn to_wide(s: &str) -> Vec<u16> {
    s.encode_utf16().chain(std::iter::once(0)).collect()
}

fn fetch_https_bytes(url: &str) -> Option<Vec<u8>> {
    let stripped = url.strip_prefix("https://")?;
    let (host, path_part) = match stripped.find('/') {
        Some(idx) => (&stripped[..idx], &stripped[idx..]),
        None => (stripped, "/"),
    };

    unsafe {
        let agent = to_wide("DeezerDiscordRPC/1.6");
        let h_session = WinHttpOpen(
            PCWSTR(agent.as_ptr()),
            WINHTTP_ACCESS_TYPE_DEFAULT_PROXY,
            PCWSTR::null(),
            PCWSTR::null(),
            0,
        );
        if h_session.is_null() {
            return None;
        }

        let host_w = to_wide(host);
        let h_connect = WinHttpConnect(h_session, PCWSTR(host_w.as_ptr()), 443, 0);
        if h_connect.is_null() {
            let _ = WinHttpCloseHandle(h_session);
            return None;
        }

        let verb = to_wide("GET");
        let path_w = to_wide(path_part);
        let h_request = WinHttpOpenRequest(
            h_connect,
            PCWSTR(verb.as_ptr()),
            PCWSTR(path_w.as_ptr()),
            PCWSTR::null(),
            PCWSTR::null(),
            std::ptr::null(),
            WINHTTP_FLAG_SECURE,
        );
        if h_request.is_null() {
            let _ = WinHttpCloseHandle(h_connect);
            let _ = WinHttpCloseHandle(h_session);
            return None;
        }

        let mut data = Vec::with_capacity(16 * 1024);
        let ok = WinHttpSendRequest(h_request, None, None, 0, 0, 0).is_ok()
            && WinHttpReceiveResponse(h_request, std::ptr::null_mut()).is_ok();

        if ok {
            loop {
                let mut avail: u32 = 0;
                if WinHttpQueryDataAvailable(h_request, &mut avail).is_err() || avail == 0 {
                    break;
                }
                let mut chunk = vec![0u8; avail as usize];
                let mut read: u32 = 0;
                if WinHttpReadData(
                    h_request,
                    chunk.as_mut_ptr() as *mut core::ffi::c_void,
                    avail,
                    &mut read,
                )
                .is_err()
                    || read == 0
                {
                    break;
                }
                data.extend_from_slice(&chunk[..read as usize]);
                if data.len() > 2 * 1024 * 1024 {
                    break;
                }
            }
        }

        let _ = WinHttpCloseHandle(h_request);
        let _ = WinHttpCloseHandle(h_connect);
        let _ = WinHttpCloseHandle(h_session);

        if data.is_empty() {
            None
        } else {
            Some(data)
        }
    }
}

fn rgb_to_hsl(r: u8, g: u8, b: u8) -> (f32, f32, f32) {
    let rf = r as f32 / 255.0;
    let gf = g as f32 / 255.0;
    let bf = b as f32 / 255.0;
    let max = rf.max(gf).max(bf);
    let min = rf.min(gf).min(bf);
    let l = (max + min) * 0.5;
    if (max - min).abs() < 1e-6 {
        return (0.0, 0.0, l);
    }
    let d = max - min;
    let s = if l > 0.5 {
        d / (2.0 - max - min)
    } else {
        d / (max + min)
    };
    let mut h = if (max - rf).abs() < 1e-6 {
        (gf - bf) / d + if gf < bf { 6.0 } else { 0.0 }
    } else if (max - gf).abs() < 1e-6 {
        (bf - rf) / d + 2.0
    } else {
        (rf - gf) / d + 4.0
    };
    h /= 6.0;
    (h, s, l)
}

fn hsl_to_rgb(h: f32, s: f32, l: f32) -> [u8; 3] {
    if s <= 1e-6 {
        let v = (l * 255.0).round().clamp(0.0, 255.0) as u8;
        return [v, v, v];
    }
    let q = if l < 0.5 { l * (1.0 + s) } else { l + s - l * s };
    let p = 2.0 * l - q;
    let hue2rgb = |mut t: f32| -> f32 {
        if t < 0.0 { t += 1.0; }
        if t > 1.0 { t -= 1.0; }
        if t < 1.0 / 6.0 { return p + (q - p) * 6.0 * t; }
        if t < 0.5 { return q; }
        if t < 2.0 / 3.0 { return p + (q - p) * (2.0 / 3.0 - t) * 6.0; }
        p
    };
    [
        (hue2rgb(h + 1.0 / 3.0) * 255.0).round().clamp(0.0, 255.0) as u8,
        (hue2rgb(h) * 255.0).round().clamp(0.0, 255.0) as u8,
        (hue2rgb(h - 1.0 / 3.0) * 255.0).round().clamp(0.0, 255.0) as u8,
    ]
}

fn to_hex(rgb: [u8; 3]) -> String {
    format!("#{:02x}{:02x}{:02x}", rgb[0], rgb[1], rgb[2])
}

fn extract_palette(cover_url: &str, bytes: &[u8]) -> Option<ThemePalette> {
    let img = image::load_from_memory(bytes).ok()?.to_rgb8();
    let (w, h) = img.dimensions();
    if w == 0 || h == 0 {
        return None;
    }

    // Quantize into 12 hue buckets (30 deg each) + neutral fallback
    let mut bucket_weight = [0.0f32; 12];
    let mut bucket_r = [0.0f32; 12];
    let mut bucket_g = [0.0f32; 12];
    let mut bucket_b = [0.0f32; 12];
    let mut sum_r = 0.0f32;
    let mut sum_g = 0.0f32;
    let mut sum_b = 0.0f32;
    let mut count = 0.0f32;

    let step = (w.min(h) / 32).max(1);
    for y in (0..h).step_by(step as usize) {
        for x in (0..w).step_by(step as usize) {
            let p = img.get_pixel(x, y);
            let (r, g, b) = (p[0], p[1], p[2]);
            sum_r += r as f32;
            sum_g += g as f32;
            sum_b += b as f32;
            count += 1.0;

            let (hue, sat, lum) = rgb_to_hsl(r, g, b);
            // Ignore near-black, near-white, or washed-out grays for vibrant accent
            if sat < 0.18 || lum < 0.10 || lum > 0.90 {
                continue;
            }
            let idx = ((hue * 12.0).floor() as usize).min(11);
            // Favor saturated, mid-luminance colors
            let weight = sat * sat * (1.0 - (lum - 0.5).abs() * 1.4).max(0.15);
            bucket_weight[idx] += weight;
            bucket_r[idx] += r as f32 * weight;
            bucket_g[idx] += g as f32 * weight;
            bucket_b[idx] += b as f32 * weight;
        }
    }

    let mut best_idx = None;
    let mut second_idx = None;
    for i in 0..12 {
        if bucket_weight[i] <= 0.0 {
            continue;
        }
        match best_idx {
            None => best_idx = Some(i),
            Some(bi) if bucket_weight[i] > bucket_weight[bi] => {
                second_idx = best_idx;
                best_idx = Some(i);
            }
            _ => match second_idx {
                None => second_idx = Some(i),
                Some(si) if bucket_weight[i] > bucket_weight[si] => second_idx = Some(i),
                _ => {}
            },
        }
    }

    let primary_raw = if let Some(bi) = best_idx {
        let w = bucket_weight[bi];
        [
            (bucket_r[bi] / w) as u8,
            (bucket_g[bi] / w) as u8,
            (bucket_b[bi] / w) as u8,
        ]
    } else if count > 0.0 {
        [(sum_r / count) as u8, (sum_g / count) as u8, (sum_b / count) as u8]
    } else {
        [162, 56, 255] // Deezer violet fallback
    };

    let (h1, s1, l1) = rgb_to_hsl(primary_raw[0], primary_raw[1], primary_raw[2]);
    // Accent: vibrant and readable on dark UI (luminance clamped 0.52..0.68)
    let accent_rgb = hsl_to_rgb(h1, s1.clamp(0.45, 0.90), l1.clamp(0.52, 0.68));
    // Ambient: rich, deep tint for background glow (luminance clamped 0.16..0.28)
    let ambient_rgb = hsl_to_rgb(h1, s1.clamp(0.35, 0.78), l1.clamp(0.16, 0.28));

    let secondary_rgb = if let Some(si) = second_idx {
        let w = bucket_weight[si];
        let (h2, s2, l2) = rgb_to_hsl(
            (bucket_r[si] / w) as u8,
            (bucket_g[si] / w) as u8,
            (bucket_b[si] / w) as u8,
        );
        hsl_to_rgb(h2, s2.clamp(0.35, 0.80), l2.clamp(0.24, 0.42))
    } else {
        // Harmonious analogous hue shift (+35 deg)
        hsl_to_rgb((h1 + 0.10) % 1.0, s1.clamp(0.35, 0.75), 0.28)
    };

    Some(ThemePalette {
        cover_url: cover_url.to_string(),
        accent_rgb,
        ambient_rgb,
        secondary_rgb,
        accent_hex: to_hex(accent_rgb),
        ambient_hex: to_hex(ambient_rgb),
        secondary_hex: to_hex(secondary_rgb),
    })
}
