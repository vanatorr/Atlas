#![windows_subsystem = "windows"]

mod alerts;
mod local;
mod startup;
mod web;

use std::{
    cell::{Cell, OnceCell, RefCell},
    fs,
    path::PathBuf,
    rc::Rc,
    sync::mpsc::{Receiver, Sender},
};
use windows::{
    Win32::{
        Foundation::*,
        Graphics::{
            Dwm::{
                DWMWA_BORDER_COLOR, DWMWA_CAPTION_COLOR, DWMWA_TEXT_COLOR, DwmSetWindowAttribute,
            },
            Gdi::{COLOR_WINDOW, GetSysColorBrush},
        },
        Storage::EnhancedStorage::{
            PKEY_AppUserModel_ID, PKEY_AppUserModel_RelaunchCommand,
            PKEY_AppUserModel_RelaunchDisplayNameResource, PKEY_AppUserModel_RelaunchIconResource,
        },
        System::{Com::*, LibraryLoader::GetModuleHandleW, Threading::*},
        UI::{
            HiDpi::*,
            Input::KeyboardAndMouse::ReleaseCapture,
            Shell::{
                PropertiesSystem::{IPropertyStore, SHGetPropertyStoreForWindow},
                SetCurrentProcessExplicitAppUserModelID,
            },
            WindowsAndMessaging::*,
        },
    },
    core::{HSTRING, PCWSTR, w},
};

const PIN: u32 = 0x1700;
const RELOAD: u32 = 0x1710;
const CLASS: PCWSTR = w!("AtlasRust");
const TITLE: PCWSTR = w!("Atlas");
const APP_ID: PCWSTR = w!("Atlas.Portable");
// Win32 MAKEINTRESOURCEW(1) is a resource identifier, never dereferenced.
const ICON: PCWSTR = PCWSTR(std::ptr::without_provenance(1));

// Install DPI-sized icons on the window itself so the taskbar uses Atlas's
// approved resource instead of a cached icon from an older executable identity.
struct WindowIcon(HICON);
impl Drop for WindowIcon {
    fn drop(&mut self) {
        unsafe {
            let _ = DestroyIcon(self.0);
        }
    }
}
/// Native caption, text and border colours. The Tactical theme asks for the dark set so no light
/// frame shows around the window; every other appearance keeps the original light set.
fn frame_colors(hwnd: HWND, dark: bool) {
    let (caption, text, border) = if dark {
        (0x0006_0403u32, 0x00d0_c9c3u32, 0x0029_221du32)
    } else {
        (0x00f9_fbfcu32, 0x0031_231cu32, 0x00d6_d7dcu32)
    };
    for (attribute, color) in [
        (DWMWA_CAPTION_COLOR, caption),
        (DWMWA_TEXT_COLOR, text),
        (DWMWA_BORDER_COLOR, border),
    ] {
        unsafe {
            let _ = DwmSetWindowAttribute(
                hwnd,
                attribute,
                (&color as *const u32).cast(),
                std::mem::size_of::<u32>() as u32,
            );
        }
    }
}

fn window_icon(module: HINSTANCE, hwnd: HWND, small: bool) -> windows::core::Result<WindowIcon> {
    unsafe {
        let dpi = GetDpiForWindow(hwnd);
        let (width, height, kind) = if small {
            (SM_CXSMICON, SM_CYSMICON, ICON_SMALL)
        } else {
            (SM_CXICON, SM_CYICON, ICON_BIG)
        };
        let icon = WindowIcon(HICON(
            LoadImageW(
                Some(module),
                ICON,
                IMAGE_ICON,
                GetSystemMetricsForDpi(width, dpi),
                GetSystemMetricsForDpi(height, dpi),
                IMAGE_FLAGS(0),
            )?
            .0,
        ));
        SendMessageW(
            hwnd,
            WM_SETICON,
            Some(WPARAM(kind as usize)),
            Some(LPARAM(icon.0.0 as isize)),
        );
        Ok(icon)
    }
}

// The window exposes the same explicit icon resource as the pinned shortcut.
// Keep the AppUserModelID stable so a brand update doesn't create a second pin.
fn window_taskbar_icon(hwnd: HWND) -> Result<(), Box<dyn std::error::Error>> {
    use windows::Win32::System::Com::StructuredStorage::PROPVARIANT;
    let icon = local::root()?.join("desktop/Atlas.ico");
    if !icon.is_file() {
        return Ok(());
    }
    let resource = format!("{},0", icon.display());
    unsafe {
        let store: IPropertyStore = SHGetPropertyStoreForWindow(hwnd)?;
        store.SetValue(
            &PKEY_AppUserModel_RelaunchIconResource,
            &PROPVARIANT::from(resource.as_str()),
        )?;
        let command = format!("\"{}\"", std::env::current_exe()?.display());
        store.SetValue(
            &PKEY_AppUserModel_RelaunchCommand,
            &PROPVARIANT::from(command.as_str()),
        )?;
        store.SetValue(
            &PKEY_AppUserModel_RelaunchDisplayNameResource,
            &PROPVARIANT::from("Atlas"),
        )?;
        store.SetValue(&PKEY_AppUserModel_ID, &PROPVARIANT::from("Atlas.Portable"))?;
        store.Commit()?;
    }
    Ok(())
}

struct Atlas {
    hwnd: HWND,
    splash: startup::Splash,
    event: HANDLE,
    profile: PathBuf,
    browser: OnceCell<web::Browser>,
    alerts: alerts::Host,
    notifications_ready: Cell<bool>,
    pending_notification: RefCell<Option<NotificationTarget>>,
    pinned: Cell<bool>,
    custom_chrome: Cell<bool>,
    busy: Cell<bool>,
    run: Sender<()>,
    result: Receiver<std::io::Result<()>>,
}
enum NotificationTarget {
    Center,
    Task { project: String, task_id: String },
}
// Clone the Rc before Win32/COM calls, which can synchronously re-enter the message loop.
thread_local! { static APP: RefCell<Option<Rc<Atlas>>> = const {RefCell::new(None)}; }
fn app() -> Option<Rc<Atlas>> {
    APP.with_borrow(Clone::clone)
}

impl Atlas {
    fn connect(&self) {
        if self.busy.replace(true) {
            return;
        }
        if startup::cold_start(self.browser.get().is_some(), self.splash.failed()) {
            self.splash.begin(self.hwnd);
        }
        if self.run.send(()).is_err() {
            self.failed("Connection worker stopped. Restart Atlas.")
        }
    }
    fn loaded(&self) {
        if self.splash.failed() {
            return;
        }
        if let Some(b) = self.browser.get() {
            // Keep React's animation frames running behind a native child window.
            if let Err(e) = b.resize(self.hwnd).and_then(|_| b.visible(true)) {
                self.failed(&e.to_string());
                return;
            }
            if !self.splash.active() {
                // Follow in-app project changes without replaying the splash.
                self.busy.set(false);
                self.notify();
                return;
            }
            self.splash.cover(self.hwnd);
            self.splash.loaded.set(true);
            self.check_startup();
        }
    }
    fn check_startup(&self) {
        match self.splash.stage() {
            startup::Stage::Reveal => {
                self.busy.set(false);
                self.splash.finish();
                self.set_chrome(self.splash.chrome.get());
                if let Some(b) = self.browser.get()
                    && unsafe { GetForegroundWindow() == self.hwnd }
                {
                    let _ = b.focus();
                }
            }
            startup::Stage::TimedOut => self.failed("The workspace took too long to respond."),
            startup::Stage::Waiting => self.splash.tick(),
            startup::Stage::Idle => {}
        }
    }
    fn failed(&self, msg: &str) {
        self.busy.set(false);
        self.splash.fail(self.hwnd, msg);
        self.set_chrome(false);
        if let Some(b) = self.browser.get() {
            let _ = b.visible(false);
        }
    }
    fn install(&self, result: windows::core::Result<web::Browser>) {
        match result {
            Ok(b) => {
                let _ = self.browser.set(b);
                if let Some(b) = self.browser.get()
                    && let Err(e) = b.resize(self.hwnd).and_then(|_| b.load())
                {
                    self.failed(&e.to_string())
                }
            }
            Err(e) => self.failed(&e.to_string()),
        }
    }
    fn tick(&self) {
        self.alerts.tick(self.hwnd);
        self.check_startup();
        unsafe {
            if WaitForSingleObject(self.event, 0) == WAIT_OBJECT_0 {
                if IsIconic(self.hwnd).as_bool() {
                    let _ = ShowWindow(self.hwnd, SW_RESTORE);
                }
                let _ = SetForegroundWindow(self.hwnd);
                let _ = BringWindowToTop(self.hwnd);
            }
        }
        if let Ok(outcome) = self.result.try_recv() {
            match outcome {
                Err(err) => self.failed(&err.to_string()),
                Ok(()) => {
                    let load = match self.browser.get() {
                        Some(b) => b.load(),
                        None => web::create(self.hwnd, &self.profile),
                    };
                    if let Err(e) = load {
                        self.failed(&e.to_string())
                    }
                }
            }
        }
    }
    fn notify(&self) {
        if let Some(b) = self.browser.get() {
            let maximized = unsafe { IsZoomed(self.hwnd).as_bool() };
            let _ = b.notify(self.pinned.get(), self.custom_chrome.get(), maximized);
        }
    }
    fn focus_notification_window(&self) {
        unsafe {
            if IsIconic(self.hwnd).as_bool() {
                let _ = ShowWindow(self.hwnd, SW_RESTORE);
            } else if !IsWindowVisible(self.hwnd).as_bool() {
                let _ = ShowWindow(self.hwnd, SW_SHOW);
            }
            let _ = BringWindowToTop(self.hwnd);
            let activated = SetForegroundWindow(self.hwnd).as_bool();
            if activated || GetForegroundWindow() == self.hwnd {
                if let Some(browser) = self.browser.get() {
                    let _ = browser.focus();
                }
            } else {
                let flash = FLASHWINFO {
                    cbSize: std::mem::size_of::<FLASHWINFO>() as u32,
                    hwnd: self.hwnd,
                    dwFlags: FLASHW_TRAY,
                    uCount: 3,
                    dwTimeout: 0,
                };
                let _ = FlashWindowEx(&flash);
            }
        }
    }
    fn open_notifications(&self) {
        self.focus_notification_window();
        self.pending_notification
            .replace(Some(NotificationTarget::Center));
        self.send_pending_notification();
    }
    fn open_notification_task(&self, project: &str, task_id: &str) {
        self.focus_notification_window();
        self.pending_notification
            .replace(Some(NotificationTarget::Task {
                project: project.into(),
                task_id: task_id.into(),
            }));
        self.send_pending_notification();
    }
    fn send_pending_notification(&self) {
        if !self.notifications_ready.get() {
            return;
        }
        let Some(browser) = self.browser.get() else {
            return;
        };
        let Some(target) = self.pending_notification.take() else {
            return;
        };
        let result = match &target {
            NotificationTarget::Center => browser.open_notifications(),
            NotificationTarget::Task { project, task_id } => {
                browser.open_notification_task(project, task_id)
            }
        };
        if result.is_err() {
            self.pending_notification.replace(Some(target));
        }
    }
    // The WebView opts in after its accessible caption controls have mounted.
    // Preserve the standard resize frame, system menu and OS window behavior.
    fn set_chrome(&self, enabled: bool) {
        if self.custom_chrome.get() == enabled {
            self.notify();
            return;
        }
        unsafe {
            let current = GetWindowLongPtrW(self.hwnd, GWL_STYLE);
            let style = if enabled {
                current & !(WS_CAPTION.0 as isize)
            } else {
                current | WS_CAPTION.0 as isize
            };
            if current != style && SetWindowLongPtrW(self.hwnd, GWL_STYLE, style) == 0 {
                return;
            }
            self.custom_chrome.set(enabled);
            let _ = SetWindowPos(
                self.hwnd,
                None,
                0,
                0,
                0,
                0,
                SWP_FRAMECHANGED | SWP_NOMOVE | SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE,
            );
        }
        self.resize();
        self.notify();
    }
    fn set_theme(&self, dark: bool) {
        frame_colors(self.hwnd, dark);
    }

    fn caption_command(&self, command: u32) {
        if !self.custom_chrome.get() {
            return;
        }
        unsafe {
            let _ = PostMessageW(
                Some(self.hwnd),
                WM_SYSCOMMAND,
                WPARAM(command as usize),
                LPARAM(0),
            );
        }
    }
    fn caption_maximize(&self) {
        let command = if unsafe { IsZoomed(self.hwnd).as_bool() } {
            SC_RESTORE
        } else {
            SC_MAXIMIZE
        };
        self.caption_command(command);
    }
    fn caption_drag(&self) {
        if !self.custom_chrome.get() {
            return;
        }
        unsafe {
            let mut cursor = POINT::default();
            if GetCursorPos(&mut cursor).is_err() {
                return;
            }
            let _ = ReleaseCapture();
            let coords = (cursor.x as u16 as u32) | ((cursor.y as u16 as u32) << 16);
            let _ = PostMessageW(
                Some(self.hwnd),
                WM_NCLBUTTONDOWN,
                WPARAM(HTCAPTION as usize),
                LPARAM(coords as i32 as isize),
            );
        }
    }
    fn save_pin(&self) {
        if let Err(e) = fs::write(
            self.profile.join("pinned.txt"),
            if self.pinned.get() { b"1" } else { b"0" },
        ) {
            unsafe {
                let _ = MessageBoxW(
                    Some(self.hwnd),
                    &HSTRING::from(e.to_string()),
                    TITLE,
                    MB_ICONWARNING,
                );
            }
        }
    }
    fn pin(&self, value: bool) -> windows::core::Result<()> {
        unsafe {
            SetWindowPos(
                self.hwnd,
                Some(if value { HWND_TOPMOST } else { HWND_NOTOPMOST }),
                0,
                0,
                0,
                0,
                SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE,
            )?;
            CheckMenuItem(
                GetSystemMenu(self.hwnd, false),
                PIN,
                if value { MF_CHECKED.0 } else { 0 },
            );
        }
        self.pinned.set(value);
        self.notify();
        Ok(())
    }
    fn toggle(&self) {
        if self.pin(!self.pinned.get()).is_ok() {
            self.save_pin();
        }
    }
    fn resize(&self) {
        self.splash.cover(self.hwnd);
        if let Some(b) = self.browser.get() {
            let _ = b.resize(self.hwnd);
        }
    }
}

unsafe extern "system" fn wndproc(hwnd: HWND, msg: u32, wp: WPARAM, lp: LPARAM) -> LRESULT {
    unsafe {
        if msg == WM_GETMINMAXINFO {
            let info = &mut *(lp.0 as *mut MINMAXINFO);
            info.ptMinTrackSize = POINT { x: 640, y: 480 };
            return LRESULT(0);
        }
        if let Some(a) = app() {
            match msg {
                WM_TIMER => a.tick(),
                WM_SIZE => {
                    a.resize();
                    a.notify();
                }
                WM_DPICHANGED => {
                    let rect = &*(lp.0 as *const RECT);
                    let _ = SetWindowPos(
                        hwnd,
                        None,
                        rect.left,
                        rect.top,
                        rect.right - rect.left,
                        rect.bottom - rect.top,
                        SWP_NOZORDER | SWP_NOACTIVATE,
                    );
                }
                WM_SYSCOMMAND if wp.0 as u32 & 0xfff0 == PIN => a.toggle(),
                WM_SYSCOMMAND if wp.0 as u32 & 0xfff0 == RELOAD => a.connect(),
                WM_CLOSE => {
                    a.save_pin();
                    APP.take();
                    drop(a);
                    let _ = DestroyWindow(hwnd);
                    PostQuitMessage(0);
                }
                _ => return DefWindowProcW(hwnd, msg, wp, lp),
            }
            return LRESULT(0);
        }
        DefWindowProcW(hwnd, msg, wp, lp)
    }
}

fn window(event: HANDLE) -> Result<(), Box<dyn std::error::Error>> {
    let profile = local::profile()?;
    fs::create_dir_all(&profile)?;
    let pinned = local::pinned(&profile, std::env::args().nth(1).as_deref());
    unsafe {
        let module = HINSTANCE(GetModuleHandleW(None)?.0);
        let class = WNDCLASSW {
            hInstance: module,
            lpszClassName: CLASS,
            lpfnWndProc: Some(wndproc),
            hIcon: LoadIconW(Some(module), ICON)?,
            hCursor: LoadCursorW(None, IDC_ARROW)?,
            hbrBackground: GetSysColorBrush(COLOR_WINDOW),
            ..Default::default()
        };
        if RegisterClassW(&class) == 0 {
            return Err(windows::core::Error::from_thread().into());
        }
        let mut r = RECT::default();
        SystemParametersInfoW(
            SPI_GETWORKAREA,
            0,
            Some((&mut r as *mut RECT).cast()),
            Default::default(),
        )?;
        let width = 1250.min(r.right - r.left);
        let height = 815.min(r.bottom - r.top);
        let hwnd = CreateWindowExW(
            Default::default(),
            CLASS,
            TITLE,
            WS_OVERLAPPEDWINDOW | WS_CLIPCHILDREN,
            (r.left + r.right - width) / 2,
            (r.top + r.bottom - height) / 2,
            width,
            height,
            None,
            None,
            Some(module),
            None,
        )?;
        let _big_icon = window_icon(module, hwnd, false)?;
        let _small_icon = window_icon(module, hwnd, true)?;
        // Shortcut metadata is the fallback if the optional Shell property store fails.
        let _ = window_taskbar_icon(hwnd);
        // Match the Atlas header and keep the native drag, snap, resize and caption controls.
        frame_colors(hwnd, false);
        let splash = startup::Splash::create(hwnd, module)?;
        let menu = GetSystemMenu(hwnd, false);
        AppendMenuW(menu, MF_SEPARATOR, 0, None)?;
        AppendMenuW(menu, MF_STRING, PIN as usize, w!("Always on &top"))?;
        AppendMenuW(menu, MF_STRING, RELOAD as usize, w!("Reload &Atlas"))?;
        let (run, result) = local::worker();
        let a = Rc::new(Atlas {
            hwnd,
            splash,
            event,
            profile,
            run,
            result,
            browser: OnceCell::new(),
            alerts: alerts::Host::default(),
            notifications_ready: Cell::new(false),
            pending_notification: RefCell::new(None),
            pinned: Cell::new(false),
            custom_chrome: Cell::new(false),
            busy: Cell::new(false),
        });
        APP.set(Some(a.clone()));
        a.pin(pinned)?;
        if SetTimer(Some(hwnd), 1, 100, None) == 0 {
            return Err("Unable to start Atlas timer".into());
        }
        let _ = ShowWindow(hwnd, SW_SHOW);
        a.connect();
        drop(a);
        let mut msg = MSG::default();
        loop {
            match GetMessageW(&mut msg, None, 0, 0).0 {
                0 => break,
                -1 => return Err(windows::core::Error::from_thread().into()),
                _ => {
                    let _ = TranslateMessage(&msg);
                    DispatchMessageW(&msg);
                }
            }
        }
    }
    Ok(())
}

fn run() -> Result<(), Box<dyn std::error::Error>> {
    unsafe {
        let event = CreateEventW(
            None,
            false,
            false,
            w!("Local\\Portable.Atlas.Activate.47833"),
        )?;
        if GetLastError() == ERROR_ALREADY_EXISTS {
            SetEvent(event)?;
            CloseHandle(event)?;
            return Ok(());
        }
        let _ = SetProcessDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);
        SetCurrentProcessExplicitAppUserModelID(APP_ID)?;
        CoInitializeEx(None, COINIT_APARTMENTTHREADED).ok()?;
        let result = window(event);
        APP.take();
        CoUninitialize();
        CloseHandle(event)?;
        result
    }
}
fn main() {
    if let Err(e) = run() {
        unsafe {
            let _ = MessageBoxW(None, &HSTRING::from(e.to_string()), TITLE, MB_ICONERROR);
        }
    }
}

#[test]
fn icon_and_activation_without_a_window() {
    unsafe {
        let module = HINSTANCE(GetModuleHandleW(None).unwrap().0);
        LoadIconW(Some(module), ICON).unwrap();
        let name = HSTRING::from(format!("Local\\Portable.Atlas.Test.{}", std::process::id()));
        let first = CreateEventW(None, false, false, &name).unwrap();
        let second = CreateEventW(None, false, false, &name).unwrap();
        assert_eq!(GetLastError(), ERROR_ALREADY_EXISTS);
        SetEvent(second).unwrap();
        assert_eq!(WaitForSingleObject(first, 0), WAIT_OBJECT_0);
        assert_eq!(WaitForSingleObject(first, 0), WAIT_TIMEOUT);
        CloseHandle(second).unwrap();
        CloseHandle(first).unwrap();
    }
}
