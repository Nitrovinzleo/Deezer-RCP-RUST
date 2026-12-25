use tray_icon::menu::{CheckMenuItem, Menu, MenuItem, PredefinedMenuItem, Submenu};
use tray_icon::{Icon, TrayIcon, TrayIconBuilder};

use crate::config::AppConfig;

const TRAY_ICON_BYTES: &[u8] = include_bytes!("../assets/tray.png");
pub const APP_VERSION: &str = "1.6.3-rs";

#[derive(Debug, Clone, PartialEq, Default)]
pub struct PlayerControls {
    pub playing: bool,
    pub has_previous: bool,
    pub has_next: bool,
    pub shuffle: bool,
    pub can_shuffle: bool,
    pub repeat: u8,
    pub can_repeat: bool,
}

pub const ID_SHOW: &str = "show";
pub const ID_SETTINGS: &str = "settings";
pub const ID_PREV: &str = "prev";
pub const ID_PLAY_PAUSE: &str = "play_pause";
pub const ID_NEXT: &str = "next";
pub const ID_SHUFFLE: &str = "shuffle";
pub const ID_REPEAT_OFF: &str = "repeat_0";
pub const ID_REPEAT_ALL: &str = "repeat_1";
pub const ID_REPEAT_ONE: &str = "repeat_2";

pub const ID_STATUS_APP: &str = "status_app_name";
pub const ID_STATUS_TITLE: &str = "status_song_title";
pub const ID_STATUS_ARTISTS: &str = "status_artists_song";
pub const ID_STATUS_ARTISTS_TITLE: &str = "status_artists_and_title";
pub const ID_STATUS_TITLE_ARTISTS: &str = "status_title_and_artists";

pub const ID_TOOLTIP_APP: &str = "tooltip_app_name";
pub const ID_TOOLTIP_VER: &str = "tooltip_app_version";
pub const ID_TOOLTIP_APP_VER: &str = "tooltip_app_name_and_version";
pub const ID_TOOLTIP_ARTISTS_TITLE: &str = "tooltip_artists_and_title";
pub const ID_TOOLTIP_TITLE_ARTISTS: &str = "tooltip_title_and_artists";

pub const ID_DONT_CLOSE_TO_TRAY: &str = "dont_close_to_tray";
pub const ID_LAUNCH_STARTUP: &str = "launch_at_startup";
pub const ID_QUIT: &str = "quit";

pub struct AppTray {
    tray: TrayIcon,
    last_controls: Option<PlayerControls>,
}

fn load_tray_icon() -> Icon {
    let img = image::load_from_memory(TRAY_ICON_BYTES)
        .expect("Failed to load tray icon")
        .to_rgba8();
    let (w, h) = img.dimensions();
    Icon::from_rgba(img.into_raw(), w, h).expect("Failed to create tray Icon")
}

fn build_menu(cfg: &AppConfig, controls: Option<&PlayerControls>) -> Menu {
    let menu = Menu::new();

    let item_show = MenuItem::with_id(ID_SHOW, "Deezer Discord RPC", true, None);
    let item_settings = MenuItem::with_id(ID_SETTINGS, "Paramètres…", true, None);
    let item_ver = MenuItem::new(format!("Version: {APP_VERSION}"), false, None);

    let has_prev = controls.map(|c| c.has_previous).unwrap_or(false);
    let has_next = controls.map(|c| c.has_next).unwrap_or(false);
    let playing = controls.map(|c| c.playing).unwrap_or(false);
    let has_player = controls.is_some();
    let can_shuffle = controls.map(|c| c.can_shuffle).unwrap_or(false);
    let shuffle = controls.map(|c| c.shuffle).unwrap_or(false);
    let can_repeat = controls.map(|c| c.can_repeat).unwrap_or(false);
    let repeat = controls.map(|c| c.repeat).unwrap_or(0);

    let item_prev = MenuItem::with_id(ID_PREV, "Previous", has_prev, None);
    let item_play = MenuItem::with_id(
        ID_PLAY_PAUSE,
        if playing { "Pause" } else { "Play" },
        has_player,
        None,
    );
    let item_next = MenuItem::with_id(ID_NEXT, "Next", has_next, None);
    let item_shuffle = CheckMenuItem::with_id(ID_SHUFFLE, "Shuffle", can_shuffle, shuffle, None);

    let repeat_menu = Submenu::new("Repeat", can_repeat);
    let r_off = CheckMenuItem::with_id(ID_REPEAT_OFF, "Off", can_repeat, repeat == 0, None);
    let r_all = CheckMenuItem::with_id(ID_REPEAT_ALL, "All", can_repeat, repeat == 1, None);
    let r_one = CheckMenuItem::with_id(ID_REPEAT_ONE, "One", can_repeat, repeat == 2, None);
    let _ = repeat_menu.append_items(&[&r_off, &r_all, &r_one]);

    let status_menu = Submenu::new("Status name", true);
    let status_items = [
        (ID_STATUS_APP, "Deezer", "app_name"),
        (ID_STATUS_TITLE, "Song title", "song_title"),
        (ID_STATUS_ARTISTS, "Artists song", "artists_song"),
        (ID_STATUS_ARTISTS_TITLE, "Artists song - Song title", "artists_and_title"),
        (ID_STATUS_TITLE_ARTISTS, "Song title - Artists song", "title_and_artists"),
    ];
    for (id, label, key) in status_items {
        let item = CheckMenuItem::with_id(id, label, true, cfg.status_name == key, None);
        let _ = status_menu.append(&item);
    }

    let tooltip_menu = Submenu::new("Tooltip text", true);
    let tooltip_items = [
        (ID_TOOLTIP_APP, "App name", "app_name"),
        (ID_TOOLTIP_VER, "App version", "app_version"),
        (ID_TOOLTIP_APP_VER, "App name and version", "app_name_and_version"),
        (ID_TOOLTIP_ARTISTS_TITLE, "Artists song - Song title", "artists_and_title"),
        (ID_TOOLTIP_TITLE_ARTISTS, "Song title - Artists song", "title_and_artists"),
    ];
    for (id, label, key) in tooltip_items {
        let item = CheckMenuItem::with_id(id, label, true, cfg.tooltip_text == key, None);
        let _ = tooltip_menu.append(&item);
    }

    let item_close_tray = CheckMenuItem::with_id(
        ID_DONT_CLOSE_TO_TRAY,
        "Don't close to tray",
        true,
        cfg.dont_close_to_tray,
        None,
    );
    let item_autostart = CheckMenuItem::with_id(
        ID_LAUNCH_STARTUP,
        "Launch at startup",
        true,
        cfg.launch_at_startup,
        None,
    );
    let item_quit = MenuItem::with_id(ID_QUIT, "Quit", true, None);

    let _ = menu.append_items(&[
        &item_show,
        &item_settings,
        &item_ver,
        &PredefinedMenuItem::separator(),
        &item_prev,
        &item_play,
        &item_next,
        &item_shuffle,
        &repeat_menu,
        &PredefinedMenuItem::separator(),
        &status_menu,
        &tooltip_menu,
        &item_close_tray,
        &item_autostart,
        &PredefinedMenuItem::separator(),
        &item_quit,
    ]);

    menu
}

impl AppTray {
    pub fn new(cfg: &AppConfig) -> Self {
        let menu = build_menu(cfg, None);
        let tray = TrayIconBuilder::new()
            .with_menu(Box::new(menu))
            .with_tooltip("Deezer Discord RPC")
            .with_icon(load_tray_icon())
            .build()
            .expect("Failed to create tray icon");

        Self {
            tray,
            last_controls: None,
        }
    }

    pub fn refresh_menu(&mut self, cfg: &AppConfig, controls: Option<PlayerControls>, force: bool) {
        if !force && self.last_controls == controls {
            return;
        }
        self.last_controls = controls;
        let menu = build_menu(cfg, self.last_controls.as_ref());
        self.tray.set_menu(Some(Box::new(menu)));
    }

    pub fn update_tooltip(&self, cfg: &AppConfig, artists: &str, title: &str) {
        let text = match cfg.tooltip_text.as_str() {
            "app_version" => format!("Version {APP_VERSION}"),
            "app_name_and_version" => format!("Deezer Discord RPC version {APP_VERSION}"),
            "artists_and_title" if !title.is_empty() => format!("{artists} - {title}"),
            "title_and_artists" if !title.is_empty() => format!("{title} - {artists}"),
            _ => "Deezer Discord RPC".to_string(),
        };
        let _ = self.tray.set_tooltip(Some(text));
    }

    pub fn current_controls(&self) -> Option<PlayerControls> {
        self.last_controls.clone()
    }
}
