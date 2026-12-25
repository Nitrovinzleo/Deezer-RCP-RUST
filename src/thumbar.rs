use std::sync::OnceLock;
use tao::event_loop::EventLoopProxy;
use windows::core::PCWSTR;
use windows::Win32::Foundation::{HWND, LPARAM, LRESULT, WPARAM};
use windows::Win32::Graphics::Gdi::{
    CreateBitmap, CreateDIBSection, DeleteObject, BITMAPINFO, BITMAPINFOHEADER, BI_RGB,
    DIB_RGB_COLORS, HBITMAP,
};
use windows::Win32::System::Com::{CoCreateInstance, CoInitializeEx, CLSCTX_ALL, COINIT_APARTMENTTHREADED};
use windows::Win32::UI::Shell::{
    DefSubclassProc, ITaskbarList3, SetWindowSubclass, TaskbarList, THUMBBUTTON, THUMBBUTTONFLAGS,
    THUMBBUTTONMASK, THBF_DISABLED, THBF_ENABLED, THB_FLAGS, THB_ICON, THB_TOOLTIP, THBN_CLICKED,
};
use windows::Win32::UI::WindowsAndMessaging::{
    CreateIconIndirect, RegisterWindowMessageW, HICON, ICONINFO, WM_COMMAND,
};

use crate::UserEvent;

pub const BTN_PREV: u32 = 1001;
pub const BTN_PLAY_PAUSE: u32 = 1002;
pub const BTN_NEXT: u32 = 1003;

const ICON_PREV: &[u8] = include_bytes!("../assets/previous.png");
const ICON_PREV_INACTIVE: &[u8] = include_bytes!("../assets/previous_inactive.png");
const ICON_PLAY: &[u8] = include_bytes!("../assets/play.png");
const ICON_PAUSE: &[u8] = include_bytes!("../assets/pause.png");
const ICON_NEXT: &[u8] = include_bytes!("../assets/next.png");
const ICON_NEXT_INACTIVE: &[u8] = include_bytes!("../assets/next_inactive.png");

static TASKBAR_CREATED_MSG: OnceLock<u32> = OnceLock::new();
static EVENT_PROXY: OnceLock<EventLoopProxy<UserEvent>> = OnceLock::new();

struct ThumbarIcons {
    prev: HICON,
    prev_inactive: HICON,
    play: HICON,
    pause: HICON,
    next: HICON,
    next_inactive: HICON,
}

pub struct Thumbar {
    hwnd: HWND,
    taskbar: Option<ITaskbarList3>,
    icons: ThumbarIcons,
    added: bool,
    last_state: Option<(bool, bool, bool)>,
}

fn png_to_hicon(png_bytes: &[u8]) -> HICON {
    let img = image::load_from_memory(png_bytes)
        .expect("Failed to decode thumbar PNG")
        .to_rgba8();
    let (w, h) = img.dimensions();

    unsafe {
        let mut bmi = BITMAPINFO::default();
        bmi.bmiHeader.biSize = std::mem::size_of::<BITMAPINFOHEADER>() as u32;
        bmi.bmiHeader.biWidth = w as i32;
        bmi.bmiHeader.biHeight = -(h as i32); // top-down
        bmi.bmiHeader.biPlanes = 1;
        bmi.bmiHeader.biBitCount = 32;
        bmi.bmiHeader.biCompression = BI_RGB.0;

        let mut bits: *mut core::ffi::c_void = std::ptr::null_mut();
        let hbm_color: HBITMAP =
            CreateDIBSection(None, &bmi, DIB_RGB_COLORS, &mut bits, None, 0)
                .unwrap_or_default();

        if !bits.is_null() {
            let dst = std::slice::from_raw_parts_mut(bits as *mut u8, (w * h * 4) as usize);
            let src = img.as_raw();
            for (d, s) in dst.chunks_exact_mut(4).zip(src.chunks_exact(4)) {
                // Convert RGBA -> BGRA
                d[0] = s[2];
                d[1] = s[1];
                d[2] = s[0];
                d[3] = s[3];
            }
        }

        let hbm_mask = CreateBitmap(w as i32, h as i32, 1, 1, None);
        let icon_info = ICONINFO {
            fIcon: true.into(),
            xHotspot: 0,
            yHotspot: 0,
            hbmMask: hbm_mask,
            hbmColor: hbm_color,
        };
        let hicon = CreateIconIndirect(&icon_info).unwrap_or_default();
        let _ = DeleteObject(hbm_color);
        let _ = DeleteObject(hbm_mask);
        hicon
    }
}

fn fill_tooltip(dst: &mut [u16; 260], text: &str) {
    dst.fill(0);
    for (i, u) in text.encode_utf16().take(259).enumerate() {
        dst[i] = u;
    }
}

unsafe extern "system" fn subclass_proc(
    hwnd: HWND,
    umsg: u32,
    wparam: WPARAM,
    lparam: LPARAM,
    _uidsubclass: usize,
    _dwrefdata: usize,
) -> LRESULT {
    if let Some(&tb_msg) = TASKBAR_CREATED_MSG.get() {
        if umsg == tb_msg {
            if let Some(proxy) = EVENT_PROXY.get() {
                let _ = proxy.send_event(UserEvent::TaskbarButtonCreated);
            }
        }
    }

    if umsg == WM_COMMAND {
        let hi = ((wparam.0 >> 16) & 0xFFFF) as u32;
        let lo = (wparam.0 & 0xFFFF) as u32;
        if hi == THBN_CLICKED {
            if let Some(proxy) = EVENT_PROXY.get() {
                let _ = proxy.send_event(UserEvent::ThumbarClick(lo));
            }
            return LRESULT(0);
        }
    }

    DefSubclassProc(hwnd, umsg, wparam, lparam)
}

impl Thumbar {
    pub fn new(hwnd_raw: isize, proxy: EventLoopProxy<UserEvent>) -> Self {
        let hwnd = HWND(hwnd_raw as *mut core::ffi::c_void);
        let _ = EVENT_PROXY.set(proxy);

        unsafe {
            let _ = CoInitializeEx(None, COINIT_APARTMENTTHREADED);
            let msg_name: Vec<u16> = "TaskbarButtonCreated\0".encode_utf16().collect();
            let msg_id = RegisterWindowMessageW(PCWSTR(msg_name.as_ptr()));
            let _ = TASKBAR_CREATED_MSG.set(msg_id);
            let _ = SetWindowSubclass(hwnd, Some(subclass_proc), 1, 0);
        }

        let taskbar: Option<ITaskbarList3> = unsafe {
            CoCreateInstance(&TaskbarList, None, CLSCTX_ALL)
                .ok()
                .and_then(|tb: ITaskbarList3| tb.HrInit().ok().map(|_| tb))
        };

        let icons = ThumbarIcons {
            prev: png_to_hicon(ICON_PREV),
            prev_inactive: png_to_hicon(ICON_PREV_INACTIVE),
            play: png_to_hicon(ICON_PLAY),
            pause: png_to_hicon(ICON_PAUSE),
            next: png_to_hicon(ICON_NEXT),
            next_inactive: png_to_hicon(ICON_NEXT_INACTIVE),
        };

        Self {
            hwnd,
            taskbar,
            icons,
            added: false,
            last_state: None,
        }
    }

    pub fn on_taskbar_created(&mut self) {
        self.added = false;
        let (playing, has_prev, has_next) = self.last_state.unwrap_or((false, false, false));
        self.last_state = None;
        self.update(playing, has_prev, has_next);
    }

    pub fn update(&mut self, playing: bool, has_prev: bool, has_next: bool) {
        let state = (playing, has_prev, has_next);
        if self.added && self.last_state == Some(state) {
            return;
        }
        let Some(ref tb) = self.taskbar else { return };

        let mask: THUMBBUTTONMASK = THB_ICON | THB_TOOLTIP | THB_FLAGS;

        let mut b_prev = THUMBBUTTON {
            dwMask: mask,
            iId: BTN_PREV,
            hIcon: if has_prev { self.icons.prev } else { self.icons.prev_inactive },
            dwFlags: if has_prev { THBF_ENABLED } else { THBF_DISABLED } as THUMBBUTTONFLAGS,
            ..Default::default()
        };
        fill_tooltip(&mut b_prev.szTip, "Previous");

        let mut b_play = THUMBBUTTON {
            dwMask: mask,
            iId: BTN_PLAY_PAUSE,
            hIcon: if playing { self.icons.pause } else { self.icons.play },
            dwFlags: THBF_ENABLED,
            ..Default::default()
        };
        fill_tooltip(&mut b_play.szTip, if playing { "Pause" } else { "Play" });

        let mut b_next = THUMBBUTTON {
            dwMask: mask,
            iId: BTN_NEXT,
            hIcon: if has_next { self.icons.next } else { self.icons.next_inactive },
            dwFlags: if has_next { THBF_ENABLED } else { THBF_DISABLED } as THUMBBUTTONFLAGS,
            ..Default::default()
        };
        fill_tooltip(&mut b_next.szTip, "Next");

        let buttons = [b_prev, b_play, b_next];
        unsafe {
            if !self.added {
                if tb.ThumbBarAddButtons(self.hwnd, &buttons).is_ok() {
                    self.added = true;
                    self.last_state = Some(state);
                }
            } else if tb.ThumbBarUpdateButtons(self.hwnd, &buttons).is_ok() {
                self.last_state = Some(state);
            }
        }
    }
}
