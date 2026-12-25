use serde_json::{json, Value};
use std::fs::{File, OpenOptions};
use std::io::{Read, Write};
use std::sync::mpsc::{self, Receiver, Sender};
use std::thread;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

const CLIENT_ID: &str = "1258131430928547880";
const RECONNECT_INTERVAL: Duration = Duration::from_secs(5);
const RATE_CAPACITY: usize = 4;
const RATE_REFILL_MS: u128 = 5000;

#[derive(Debug, Clone, PartialEq)]
pub struct ActivityData {
    pub track_id: String,
    pub album_id: Option<String>,
    pub first_artist_id: Option<String>,
    pub track_title: String,
    pub track_artists: String,
    pub album_title: String,
    pub album_cover: String,
    pub media_type: String,
    pub playing: bool,
    pub song_time_ms: i64,
    pub time_left_ms: i64,
    pub status_name: String,
}

pub enum RpcCommand {
    Update(ActivityData),
    Clear,
    Shutdown,
}

pub struct DiscordRpc {
    tx: Sender<RpcCommand>,
}

impl DiscordRpc {
    pub fn start() -> Self {
        let (tx, rx) = mpsc::channel();
        thread::spawn(move || run_loop(rx));
        Self { tx }
    }

    pub fn update(&self, data: ActivityData) {
        let _ = self.tx.send(RpcCommand::Update(data));
    }

    pub fn clear(&self) {
        let _ = self.tx.send(RpcCommand::Clear);
    }

    pub fn shutdown(&self) {
        let _ = self.tx.send(RpcCommand::Shutdown);
    }
}

struct IpcPipe {
    file: File,
}

impl IpcPipe {
    fn connect() -> Option<Self> {
        for i in 0..10 {
            let path = format!(r"\\.\pipe\discord-ipc-{i}");
            if let Ok(file) = OpenOptions::new().read(true).write(true).open(&path) {
                let mut pipe = Self { file };
                let handshake = json!({
                    "v": 1,
                    "client_id": CLIENT_ID
                });
                if pipe.send_frame(0, &handshake).is_ok() && pipe.read_frame().is_ok() {
                    return Some(pipe);
                }
            }
        }
        None
    }

    fn send_frame(&mut self, opcode: u32, payload: &Value) -> std::io::Result<()> {
        let body = serde_json::to_vec(payload)?;
        let mut buf = Vec::with_capacity(8 + body.len());
        buf.extend_from_slice(&opcode.to_le_bytes());
        buf.extend_from_slice(&(body.len() as u32).to_le_bytes());
        buf.extend_from_slice(&body);
        self.file.write_all(&buf)?;
        self.file.flush()
    }

    fn read_frame(&mut self) -> std::io::Result<(u32, Value)> {
        let mut header = [0u8; 8];
        self.file.read_exact(&mut header)?;
        let opcode = u32::from_le_bytes([header[0], header[1], header[2], header[3]]);
        let len = u32::from_le_bytes([header[4], header[5], header[6], header[7]]) as usize;
        if len > 1024 * 1024 {
            return Err(std::io::Error::new(
                std::io::ErrorKind::InvalidData,
                "IPC frame too large",
            ));
        }
        let mut body = vec![0u8; len];
        self.file.read_exact(&mut body)?;
        let val = serde_json::from_slice(&body).unwrap_or(Value::Null);
        Ok((opcode, val))
    }
}

fn now_ms() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

fn build_set_activity_payload(data: &ActivityData, nonce: u64) -> Value {
    let pid = std::process::id();
    if !data.playing {
        return json!({
            "cmd": "SET_ACTIVITY",
            "args": {
                "pid": pid,
                "activity": Value::Null
            },
            "nonce": nonce.to_string()
        });
    }

    let track_link = match data.media_type.as_str() {
        "song" => Some(format!("https://www.deezer.com/track/{}", data.track_id)),
        "episode" => Some(format!("https://www.deezer.com/episode/{}", data.track_id)),
        _ => None,
    };

    let track_title = if data.track_title.chars().count() == 1 {
        format!("{} ", data.track_title)
    } else {
        data.track_title.clone()
    };

    let (name, status_display_type) = match data.status_name.as_str() {
        "song_title" => ("Deezer".to_string(), 2u8),
        "artists_song" => ("Deezer".to_string(), 1u8),
        "artists_and_title" => (format!("{} - {}", data.track_artists, data.track_title), 0u8),
        "title_and_artists" => (format!("{} - {}", data.track_title, data.track_artists), 0u8),
        _ => ("Deezer".to_string(), 0u8),
    };

    let now = now_ms();
    let is_livestream = data.time_left_ms < 0;
    let start_ts = if is_livestream {
        now + data.time_left_ms
    } else {
        now + data.time_left_ms - data.song_time_ms
    };

    let mut timestamps = json!({ "start": start_ts });
    if !is_livestream && data.song_time_ms > 0 {
        timestamps["end"] = json!(now + data.time_left_ms);
    }

    let mut assets = json!({
        "large_image": data.album_cover,
        "large_text": data.album_title
    });
    if let Some(ref album_id) = data.album_id {
        if !album_id.is_empty() && album_id != "0" {
            assets["large_url"] = json!(format!("https://www.deezer.com/album/{album_id}"));
        }
    }

    let mut activity = json!({
        "type": 2, // ActivityType.Listening
        "name": name,
        "status_display_type": status_display_type,
        "details": track_title,
        "state": data.track_artists,
        "timestamps": timestamps,
        "assets": assets,
        "instance": false
    });

    if let Some(ref link) = track_link {
        activity["details_url"] = json!(link);
        if data.track_id.parse::<i64>().map(|v| v > 0).unwrap_or(false) {
            activity["buttons"] = json!([{
                "label": "Play on Deezer",
                "url": link
            }]);
        }
    }

    if let Some(ref artist_id) = data.first_artist_id {
        if !artist_id.is_empty() && artist_id != "0" {
            activity["state_url"] = json!(format!("https://www.deezer.com/artist/{artist_id}"));
        }
    }

    json!({
        "cmd": "SET_ACTIVITY",
        "args": {
            "pid": pid,
            "activity": activity
        },
        "nonce": nonce.to_string()
    })
}

fn build_clear_payload(nonce: u64) -> Value {
    json!({
        "cmd": "SET_ACTIVITY",
        "args": {
            "pid": std::process::id(),
            "activity": Value::Null
        },
        "nonce": nonce.to_string()
    })
}

fn run_loop(rx: Receiver<RpcCommand>) {
    let mut pipe: Option<IpcPipe> = IpcPipe::connect();
    let mut last_connect_attempt = Instant::now();
    let mut last_activity: Option<ActivityData> = None;
    let mut pending_send = false;
    let mut nonce: u64 = 1;

    let mut rate_tokens = RATE_CAPACITY;
    let mut rate_last_refill = Instant::now();

    loop {
        match rx.recv_timeout(Duration::from_millis(500)) {
            Ok(RpcCommand::Update(data)) => {
                last_activity = Some(data);
                pending_send = true;
            }
            Ok(RpcCommand::Clear) => {
                last_activity = None;
                pending_send = true;
            }
            Ok(RpcCommand::Shutdown) => {
                if let Some(ref mut p) = pipe {
                    nonce += 1;
                    let _ = p.send_frame(1, &build_clear_payload(nonce));
                }
                break;
            }
            Err(mpsc::RecvTimeoutError::Timeout) => {}
            Err(mpsc::RecvTimeoutError::Disconnected) => break,
        }

        // Reconnect if disconnected
        if pipe.is_none() && last_connect_attempt.elapsed() >= RECONNECT_INTERVAL {
            last_connect_attempt = Instant::now();
            pipe = IpcPipe::connect();
            if pipe.is_some() && last_activity.is_some() {
                pending_send = true;
            }
        }

        // Refill rate limiter tokens
        let elapsed_ms = rate_last_refill.elapsed().as_millis();
        let refills = (elapsed_ms / RATE_REFILL_MS) as usize;
        if refills > 0 {
            rate_tokens = (rate_tokens + refills).min(RATE_CAPACITY);
            rate_last_refill += Duration::from_millis((refills as u64) * (RATE_REFILL_MS as u64));
        }

        if pending_send && rate_tokens >= 1 {
            if let Some(ref mut p) = pipe {
                nonce += 1;
                let payload = match &last_activity {
                    Some(data) => build_set_activity_payload(data, nonce),
                    None => build_clear_payload(nonce),
                };
                match p.send_frame(1, &payload).and_then(|_| p.read_frame()) {
                    Ok(_) => {
                        rate_tokens -= 1;
                        pending_send = false;
                    }
                    Err(_) => {
                        // Pipe broke (Discord restarted/closed)
                        pipe = None;
                        last_connect_attempt = Instant::now();
                    }
                }
            }
        }
    }
}
