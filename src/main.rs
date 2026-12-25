#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod autostart;
mod config;
mod discord_rpc;
mod memory;
mod theme;
mod thumbar;
mod tray;

use config::AppConfig;
use discord_rpc::{ActivityData, DiscordAccount, DiscordRpc};
use serde::Deserialize;
use theme::{ThemePalette, ThemeWorker};
use tao::dpi::LogicalSize;
use tao::event::{Event, WindowEvent};
use tao::event_loop::{ControlFlow, EventLoopBuilder};
use tao::platform::windows::WindowExtWindows;
use tao::window::{Icon as WindowIcon, WindowBuilder};
use tray::{
    AppTray, PlayerControls, ID_DONT_CLOSE_TO_TRAY, ID_LAUNCH_STARTUP, ID_NEXT, ID_PLAY_PAUSE,
    ID_PREV, ID_QUIT, ID_REPEAT_ALL, ID_REPEAT_OFF, ID_REPEAT_ONE, ID_SETTINGS, ID_SHOW,
    ID_SHUFFLE,
    ID_STATUS_APP, ID_STATUS_ARTISTS, ID_STATUS_ARTISTS_TITLE, ID_STATUS_TITLE,
    ID_STATUS_TITLE_ARTISTS, ID_TOOLTIP_APP, ID_TOOLTIP_APP_VER, ID_TOOLTIP_ARTISTS_TITLE,
    ID_TOOLTIP_TITLE_ARTISTS, ID_TOOLTIP_VER,
};
use tray_icon::menu::MenuEvent;
use tray_icon::{MouseButton, MouseButtonState, TrayIconEvent};
use windows::core::PCWSTR;
use windows::Win32::Foundation::{ERROR_ALREADY_EXISTS, GetLastError, HWND};
use windows::Win32::System::Threading::CreateMutexW;
use windows::Win32::UI::Shell::ShellExecuteW;
use windows::Win32::UI::WindowsAndMessaging::{
    FindWindowW, SetForegroundWindow, ShowWindow, SW_RESTORE, SW_SHOW,
};
use wry::{WebContext, WebViewBuilder, WebViewBuilderExtWindows};

const WINDOW_TITLE: &str = "Deezer Discord RPC";
const DEEZER_URL: &str = "https://account.deezer.com/login/";
const USER_AGENT: &str = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/144.0.0.0 Safari/537.36";
const APP_ICON_BYTES: &[u8] = include_bytes!("../assets/app.png");
const DEEZER_HOOK_JS: &str = include_str!("deezer_hook.js");

#[derive(Debug)]
pub enum UserEvent {
    IpcMessage(String),
    TrayClick,
    MenuAction(String),
    ThumbarClick(u32),
    TaskbarButtonCreated,
    ThemePaletteReady(ThemePalette),
    DiscordAccountsUpdated(Vec<DiscordAccount>),
}

#[derive(Debug, Deserialize)]
struct IpcEnvelope {
    #[serde(rename = "type")]
    msg_type: String,
    payload: serde_json::Value,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct JsActivity {
    #[serde(default)]
    album_id: String,
    #[serde(default)]
    track_id: String,
    #[serde(default)]
    media_type: String,
    #[serde(default)]
    player_type: String,
    #[serde(default)]
    track_name: String,
    #[serde(default)]
    album_name: String,
    #[serde(default)]
    artists: String,
    #[serde(default)]
    playing: bool,
    #[serde(default)]
    song_time: i64,
    #[serde(default)]
    time_left: i64,
    #[serde(default)]
    cover_url: String,
    #[serde(default)]
    first_artist_id: String,
    #[serde(default)]
    time_changed: bool,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct JsControls {
    playing: bool,
    has_previous: bool,
    has_next: bool,
    shuffle: bool,
    can_shuffle: bool,
    repeat: u8,
    can_repeat: bool,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct JsConfigPatch {
    dynamic_theme_mode: Option<String>,
    theme_intensity: Option<u8>,
    status_name: Option<String>,
    dont_close_to_tray: Option<bool>,
    launch_at_startup: Option<bool>,
    discord_username: Option<String>,
}

fn to_wide(s: &str) -> Vec<u16> {
    s.encode_utf16().chain(std::iter::once(0)).collect()
}

fn ensure_single_instance() -> bool {
    unsafe {
        let name = to_wide("Local\\DeezerDiscordRpcRsSingleInstance");
        let _handle = CreateMutexW(None, true, PCWSTR(name.as_ptr()));
        if GetLastError() == ERROR_ALREADY_EXISTS {
            let title = to_wide(WINDOW_TITLE);
            if let Ok(hwnd) = FindWindowW(PCWSTR::null(), PCWSTR(title.as_ptr())) {
                if hwnd != HWND::default() {
                    let _ = ShowWindow(hwnd, SW_RESTORE);
                    let _ = SetForegroundWindow(hwnd);
                }
            }
            return false;
        }
        true
    }
}

fn open_external_url(url: &str) {
    unsafe {
        let op = to_wide("open");
        let target = to_wide(url);
        ShellExecuteW(
            HWND::default(),
            PCWSTR(op.as_ptr()),
            PCWSTR(target.as_ptr()),
            PCWSTR::null(),
            PCWSTR::null(),
            SW_SHOW,
        );
    }
}

fn load_window_icon() -> Option<WindowIcon> {
    let img = image::load_from_memory(APP_ICON_BYTES).ok()?.to_rgba8();
    let (w, h) = img.dimensions();
    WindowIcon::from_rgba(img.into_raw(), w, h).ok()
}

fn capitalize_first(s: &str) -> String {
    let mut chars = s.chars();
    match chars.next() {
        None => String::new(),
        Some(c) => c.to_uppercase().collect::<String>() + chars.as_str(),
    }
}

fn main() {
    if !ensure_single_instance() {
        return;
    }

    let mut cfg = AppConfig::load();
    // Sync autostart registry entry with config on launch
    if cfg.launch_at_startup != autostart::is_enabled() {
        autostart::set_enabled(cfg.launch_at_startup);
    }

    let event_loop = EventLoopBuilder::<UserEvent>::with_user_event().build();
    let proxy = event_loop.create_proxy();

    let window = WindowBuilder::new()
        .with_title(WINDOW_TITLE)
        .with_inner_size(LogicalSize::new(cfg.window_width, cfg.window_height))
        .with_maximized(cfg.window_maximized)
        .with_window_icon(load_window_icon())
        .build(&event_loop)
        .expect("Failed to create window");

    let mut thumbar_ctl = thumbar::Thumbar::new(window.hwnd(), proxy.clone());
    let mut app_tray = AppTray::new(&cfg);
    let rpc = DiscordRpc::start(cfg.discord_username.clone(), proxy.clone());
    let theme_worker = ThemeWorker::start(proxy.clone());

    // Forward tray & menu events into the tao event loop
    let tray_proxy = proxy.clone();
    TrayIconEvent::set_event_handler(Some(move |event: TrayIconEvent| {
        if let TrayIconEvent::Click {
            button: MouseButton::Left,
            button_state: MouseButtonState::Up,
            ..
        } = event
        {
            let _ = tray_proxy.send_event(UserEvent::TrayClick);
        }
    }));

    let menu_proxy = proxy.clone();
    MenuEvent::set_event_handler(Some(move |event: MenuEvent| {
        let _ = menu_proxy.send_event(UserEvent::MenuAction(event.id.0));
    }));

    let mut web_context = WebContext::new(Some(AppConfig::webview_data_dir()));
    let ipc_proxy = proxy.clone();

    let webview = WebViewBuilder::with_web_context(&mut web_context)
        .with_additional_browser_args(
            "--disable-features=msEdgeSmartScreen,Translate,OptimizationHints,MediaRouter --disable-background-networking",
        )
        .with_url(DEEZER_URL)
        .with_user_agent(USER_AGENT)
        .with_initialization_script(DEEZER_HOOK_JS)
        .with_ipc_handler(move |req| {
            let _ = ipc_proxy.send_event(UserEvent::IpcMessage(req.body().to_string()));
        })
        .with_new_window_req_handler(|url| {
            if url.contains("accounts.google.com")
                || url.contains("apple.com")
                || url.contains("facebook.com")
                || url.contains("deezer.com")
            {
                true
            } else {
                open_external_url(&url);
                false
            }
        })
        .build(&window)
        .expect("Failed to create WebView2");

    let mut last_sent_key = String::new();
    let mut last_activity_data: Option<ActivityData> = None;
    let mut last_palette: Option<ThemePalette> = None;
    let mut discord_accounts: Vec<DiscordAccount> = Vec::new();

    // Trim initial React/WebView2 boot spike once Deezer finishes loading
    std::thread::spawn(|| {
        std::thread::sleep(std::time::Duration::from_secs(12));
        memory::trim_process_tree();
    });

    event_loop.run(move |event, _, control_flow| {
        *control_flow = ControlFlow::Wait;

        match event {
            Event::WindowEvent {
                event: WindowEvent::CloseRequested,
                ..
            } => {
                if cfg.dont_close_to_tray {
                    rpc.shutdown();
                    *control_flow = ControlFlow::Exit;
                } else {
                    window.set_visible(false);
                    std::thread::spawn(|| {
                        std::thread::sleep(std::time::Duration::from_millis(400));
                        memory::trim_process_tree();
                    });
                }
            }
            Event::WindowEvent {
                event: WindowEvent::Resized(size),
                ..
            } => {
                if !window.is_minimized() {
                    let maximized = window.is_maximized();
                    cfg.window_maximized = maximized;
                    if !maximized && size.width > 200 && size.height > 200 {
                        let scale = window.scale_factor();
                        cfg.window_width = (size.width as f64 / scale) as u32;
                        cfg.window_height = (size.height as f64 / scale) as u32;
                    }
                    cfg.save();
                }
            }
            Event::UserEvent(UserEvent::TrayClick) => {
                window.set_visible(true);
                window.set_minimized(false);
                window.set_focus();
            }
            Event::UserEvent(UserEvent::TaskbarButtonCreated) => {
                thumbar_ctl.on_taskbar_created();
            }
            Event::UserEvent(UserEvent::ThemePaletteReady(palette)) => {
                if let Ok(json) = serde_json::to_string(&palette) {
                    let _ = webview.evaluate_script(&format!(
                        "window.__deezerRpcApplyPalette?.({json})"
                    ));
                }
                last_palette = Some(palette);
            }
            Event::UserEvent(UserEvent::DiscordAccountsUpdated(accounts)) => {
                if let Ok(json) = serde_json::to_string(&accounts) {
                    let _ = webview.evaluate_script(&format!(
                        "window.__deezerRpcSyncAccounts?.({json})"
                    ));
                }
                discord_accounts = accounts;
            }
            Event::UserEvent(UserEvent::ThumbarClick(btn_id)) => {
                let js = match btn_id {
                    thumbar::BTN_PREV => Some("window.__deezerRpcControl?.('prev')"),
                    thumbar::BTN_PLAY_PAUSE => Some("window.__deezerRpcControl?.('toggle')"),
                    thumbar::BTN_NEXT => Some("window.__deezerRpcControl?.('next')"),
                    _ => None,
                };
                if let Some(code) = js {
                    let _ = webview.evaluate_script(code);
                }
            }
            Event::UserEvent(UserEvent::MenuAction(id)) => {
                match id.as_str() {
                    ID_SHOW => {
                        window.set_visible(true);
                        window.set_minimized(false);
                        window.set_focus();
                    }
                    ID_SETTINGS => {
                        window.set_visible(true);
                        window.set_minimized(false);
                        window.set_focus();
                        rpc.refresh_accounts();
                        if let Ok(json) = serde_json::to_string(&cfg) {
                            let _ = webview.evaluate_script(&format!(
                                "window.__deezerRpcSyncConfig?.({json}); window.__deezerRpcOpenSettings?.();"
                            ));
                        }
                    }
                    ID_PREV => {
                        let _ = webview.evaluate_script("window.__deezerRpcControl?.('prev')");
                    }
                    ID_PLAY_PAUSE => {
                        let _ = webview.evaluate_script("window.__deezerRpcControl?.('toggle')");
                    }
                    ID_NEXT => {
                        let _ = webview.evaluate_script("window.__deezerRpcControl?.('next')");
                    }
                    ID_SHUFFLE => {
                        let next_val = !app_tray
                            .current_controls()
                            .map(|c| c.shuffle)
                            .unwrap_or(false);
                        let _ = webview.evaluate_script(&format!(
                            "window.__deezerRpcControl?.('shuffle', {next_val})"
                        ));
                    }
                    ID_REPEAT_OFF => {
                        let _ = webview.evaluate_script("window.__deezerRpcControl?.('repeat', 0)");
                    }
                    ID_REPEAT_ALL => {
                        let _ = webview.evaluate_script("window.__deezerRpcControl?.('repeat', 1)");
                    }
                    ID_REPEAT_ONE => {
                        let _ = webview.evaluate_script("window.__deezerRpcControl?.('repeat', 2)");
                    }
                    ID_STATUS_APP
                    | ID_STATUS_TITLE
                    | ID_STATUS_ARTISTS
                    | ID_STATUS_ARTISTS_TITLE
                    | ID_STATUS_TITLE_ARTISTS => {
                        cfg.status_name = id.trim_start_matches("status_").to_string();
                        cfg.save();
                        app_tray.refresh_menu(&cfg, app_tray.current_controls(), true);
                        if let Some(mut act) = last_activity_data.clone() {
                            act.status_name = cfg.status_name.clone();
                            last_activity_data = Some(act.clone());
                            if act.playing {
                                rpc.update(act);
                            }
                        }
                    }
                    ID_TOOLTIP_APP
                    | ID_TOOLTIP_VER
                    | ID_TOOLTIP_APP_VER
                    | ID_TOOLTIP_ARTISTS_TITLE
                    | ID_TOOLTIP_TITLE_ARTISTS => {
                        cfg.tooltip_text = id.trim_start_matches("tooltip_").to_string();
                        cfg.save();
                        app_tray.refresh_menu(&cfg, app_tray.current_controls(), true);
                        let (artists, title) = last_activity_data
                            .as_ref()
                            .map(|a| (a.track_artists.as_str(), a.track_title.as_str()))
                            .unwrap_or(("", ""));
                        app_tray.update_tooltip(&cfg, artists, title);
                    }
                    ID_DONT_CLOSE_TO_TRAY => {
                        cfg.dont_close_to_tray = !cfg.dont_close_to_tray;
                        cfg.save();
                        app_tray.refresh_menu(&cfg, app_tray.current_controls(), true);
                    }
                    ID_LAUNCH_STARTUP => {
                        cfg.launch_at_startup = !cfg.launch_at_startup;
                        autostart::set_enabled(cfg.launch_at_startup);
                        cfg.save();
                        app_tray.refresh_menu(&cfg, app_tray.current_controls(), true);
                    }
                    ID_QUIT => {
                        rpc.shutdown();
                        *control_flow = ControlFlow::Exit;
                    }
                    _ => {}
                }
            }
            Event::UserEvent(UserEvent::IpcMessage(raw)) => {
                if let Ok(env) = serde_json::from_str::<IpcEnvelope>(&raw) {
                    match env.msg_type.as_str() {
                        "ready" => {
                            if let Ok(json) = serde_json::to_string(&cfg) {
                                let _ = webview.evaluate_script(&format!(
                                    "window.__deezerRpcSyncConfig?.({json})"
                                ));
                            }
                            if let Ok(json) = serde_json::to_string(&discord_accounts) {
                                let _ = webview.evaluate_script(&format!(
                                    "window.__deezerRpcSyncAccounts?.({json})"
                                ));
                            }
                            if let Some(ref pal) = last_palette {
                                if let Ok(json) = serde_json::to_string(pal) {
                                    let _ = webview.evaluate_script(&format!(
                                        "window.__deezerRpcApplyPalette?.({json})"
                                    ));
                                }
                            }
                        }
                        "refresh_accounts" => {
                            rpc.refresh_accounts();
                        }
                        "update_config" => {
                            if let Ok(patch) = serde_json::from_value::<JsConfigPatch>(env.payload) {
                                if let Some(mode) = patch.dynamic_theme_mode {
                                    cfg.dynamic_theme_mode = mode;
                                }
                                if let Some(intensity) = patch.theme_intensity {
                                    cfg.theme_intensity = intensity.clamp(20, 100);
                                }
                                if let Some(status) = patch.status_name {
                                    cfg.status_name = status;
                                    if let Some(mut act) = last_activity_data.clone() {
                                        act.status_name = cfg.status_name.clone();
                                        last_activity_data = Some(act.clone());
                                        if act.playing {
                                            rpc.update(act);
                                        }
                                    }
                                }
                                if let Some(dont_close) = patch.dont_close_to_tray {
                                    cfg.dont_close_to_tray = dont_close;
                                }
                                if let Some(autostart_val) = patch.launch_at_startup {
                                    cfg.launch_at_startup = autostart_val;
                                    autostart::set_enabled(autostart_val);
                                }
                                if let Some(discord_user) = patch.discord_username {
                                    cfg.discord_username = discord_user.clone();
                                    rpc.set_target_user(discord_user);
                                }
                                cfg.save();
                                app_tray.refresh_menu(&cfg, app_tray.current_controls(), true);
                                if let Ok(json) = serde_json::to_string(&cfg) {
                                    let _ = webview.evaluate_script(&format!(
                                        "window.__deezerRpcSyncConfig?.({json})"
                                    ));
                                }
                            }
                        }
                        "controls" => {
                            if let Ok(ctrl) = serde_json::from_value::<JsControls>(env.payload) {
                                thumbar_ctl.update(ctrl.playing, ctrl.has_previous, ctrl.has_next);
                                app_tray.refresh_menu(
                                    &cfg,
                                    Some(PlayerControls {
                                        playing: ctrl.playing,
                                        has_previous: ctrl.has_previous,
                                        has_next: ctrl.has_next,
                                        shuffle: ctrl.shuffle,
                                        can_shuffle: ctrl.can_shuffle,
                                        repeat: ctrl.repeat,
                                        can_repeat: ctrl.can_repeat,
                                    }),
                                    false,
                                );
                            }
                        }
                        "activity" => {
                            if let Ok(act) = serde_json::from_value::<JsActivity>(env.payload) {
                                let desired_key = if act.playing {
                                    format!("{}|{}|{}", act.track_id, act.track_name, act.song_time)
                                } else {
                                    "cleared".to_string()
                                };

                                if desired_key == last_sent_key && !act.time_changed {
                                    return;
                                }
                                last_sent_key = desired_key;

                                let artists = if act.player_type == "mod" && act.artists.is_empty() {
                                    "Unknown".to_string()
                                } else if !act.artists.is_empty() {
                                    act.artists.clone()
                                } else {
                                    capitalize_first(&act.player_type)
                                };

                                let album_title = if !act.album_name.is_empty() {
                                    act.album_name.clone()
                                } else {
                                    act.track_name.clone()
                                };

                                app_tray.update_tooltip(&cfg, &artists, &act.track_name);
                                if !act.cover_url.is_empty() {
                                    theme_worker.extract_for_cover(act.cover_url.clone());
                                }

                                if !act.playing {
                                    last_activity_data = None;
                                    rpc.clear();
                                } else {
                                    let data = ActivityData {
                                        track_id: act.track_id,
                                        album_id: if act.album_id.is_empty() {
                                            None
                                        } else {
                                            Some(act.album_id)
                                        },
                                        first_artist_id: if act.first_artist_id.is_empty() {
                                            None
                                        } else {
                                            Some(act.first_artist_id)
                                        },
                                        track_title: act.track_name,
                                        track_artists: artists,
                                        album_title,
                                        album_cover: act.cover_url,
                                        media_type: act.media_type,
                                        playing: true,
                                        song_time_ms: act.song_time,
                                        time_left_ms: act.time_left,
                                        status_name: cfg.status_name.clone(),
                                    };
                                    last_activity_data = Some(data.clone());
                                    rpc.update(data);
                                }
                            }
                        }
                        _ => {}
                    }
                }
            }
            _ => {}
        }
    });
}
