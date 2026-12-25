use serde::{Deserialize, Serialize};
use std::fs;
use std::path::PathBuf;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(default)]
pub struct AppConfig {
    pub window_width: u32,
    pub window_height: u32,
    pub window_maximized: bool,
    pub status_name: String,
    pub tooltip_text: String,
    pub dont_close_to_tray: bool,
    pub launch_at_startup: bool,
    pub dynamic_theme_mode: String,
    pub theme_intensity: u8,
    pub discord_username: String,
}

impl Default for AppConfig {
    fn default() -> Self {
        Self {
            window_width: 1280,
            window_height: 800,
            window_maximized: true,
            status_name: "app_name".to_string(),
            tooltip_text: "app_name".to_string(),
            dont_close_to_tray: false,
            launch_at_startup: true,
            dynamic_theme_mode: "subtle".to_string(),
            theme_intensity: 65,
            discord_username: String::new(),
        }
    }
}

impl AppConfig {
    pub fn data_dir() -> PathBuf {
        let base = std::env::var("APPDATA")
            .map(PathBuf::from)
            .unwrap_or_else(|_| PathBuf::from("."));
        let dir = base.join("deezer-discord-rpc-rs");
        let _ = fs::create_dir_all(&dir);
        dir
    }

    pub fn webview_data_dir() -> PathBuf {
        let dir = Self::data_dir().join("webview");
        let _ = fs::create_dir_all(&dir);
        dir
    }

    fn config_path() -> PathBuf {
        Self::data_dir().join("config.json")
    }

    pub fn load() -> Self {
        let path = Self::config_path();
        if let Ok(content) = fs::read_to_string(&path) {
            if let Ok(cfg) = serde_json::from_str::<AppConfig>(&content) {
                return cfg;
            }
        }
        let cfg = Self::default();
        cfg.save();
        cfg
    }

    pub fn save(&self) {
        let path = Self::config_path();
        if let Ok(json) = serde_json::to_string_pretty(self) {
            let _ = fs::write(path, json);
        }
    }
}
