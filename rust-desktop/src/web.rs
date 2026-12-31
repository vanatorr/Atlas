//! All WebView COM calls and callbacks run on the window's apartment.
use crate::{app, local};
use std::path::Path;
use webview2_com::{Microsoft::Web::WebView2::Win32::*, *};
use windows::{
    Win32::Foundation::{E_POINTER, HWND, RECT},
    Win32::UI::WindowsAndMessaging::{GetClientRect, SC_CLOSE, SC_MINIMIZE},
    core::{BOOL, HSTRING, Interface, PCWSTR, PWSTR, Result, w},
};

fn required<T>(obj: Option<T>) -> Result<T> {
    obj.ok_or_else(|| E_POINTER.into())
}

#[test]
fn webview_runtime_present_without_launching() {
    let version =
        read(|p| unsafe { GetAvailableCoreWebView2BrowserVersionString(PCWSTR::null(), p) })
            .unwrap();
    println!("WebView2 runtime {version}");
    assert!(!version.is_empty());
}
fn read(f: impl FnOnce(*mut PWSTR) -> Result<()>) -> Result<String> {
    let mut p = PWSTR::null();
    f(&mut p)?;
    Ok(take_pwstr(p))
}

pub struct Browser {
    controller: ICoreWebView2Controller,
    core: ICoreWebView2,
    native_drag: bool,
}

pub fn create(hwnd: HWND, profile: &Path) -> Result<()> {
    let path = HSTRING::from(profile.join("WebView2").as_os_str());
    unsafe {
        CreateCoreWebView2EnvironmentWithOptions(
            PCWSTR::null(),
            &path,
            None,
            &CreateCoreWebView2EnvironmentCompletedHandler::create(Box::new(move |result, env| {
                let start = || {
                    result?;
                    let env = required(env)?;
                    let keep = env.clone();
                    env.CreateCoreWebView2Controller(
                        hwnd,
                        &CreateCoreWebView2ControllerCompletedHandler::create(Box::new(
                            move |result, controller| {
                                if let Some(a) = app() {
                                    let ready = result
                                        .and_then(|_| required(controller))
                                        .and_then(|ctl| Browser::secure(ctl, keep));
                                    a.install(ready);
                                }
                                Ok(())
                            },
                        )),
                    )
                };
                if let Some(a) = app()
                    && let Err(err) = start()
                {
                    a.failed(&err.to_string());
                }
                Ok(())
            })),
        )
    }
}

impl Browser {
    fn secure(controller: ICoreWebView2Controller, env: ICoreWebView2Environment) -> Result<Self> {
        unsafe {
            controller.SetIsVisible(false)?;
            controller
                .cast::<ICoreWebView2Controller4>()?
                .SetAllowExternalDrop(false)?;
            let core = controller.CoreWebView2()?;
            let settings = core.Settings()?;
            settings.SetAreDevToolsEnabled(false)?;
            settings.SetAreDefaultContextMenusEnabled(false)?;
            settings.SetAreHostObjectsAllowed(false)?;
            settings.SetIsWebMessageEnabled(true)?;
            settings.SetIsStatusBarEnabled(false)?;
            let native_drag = settings
                .cast::<ICoreWebView2Settings9>()
                .and_then(|s| s.SetIsNonClientRegionSupportEnabled(true))
                .is_ok();
            let mut token = 0;
            core.add_NavigationStarting(
                &NavigationStartingEventHandler::create(Box::new(|_, arg| {
                    let arg = required(arg)?;
                    let allowed = read(|p| arg.Uri(p)).is_ok_and(|u| local::board(&u));
                    if allowed && let Some(a) = app() {
                        a.notifications_ready.set(false);
                        a.splash.navigation();
                    }
                    arg.SetCancel(!allowed)
                })),
                &mut token,
            )?;
            core.add_FrameNavigationStarting(
                &NavigationStartingEventHandler::create(Box::new(|_, e| {
                    required(e)?.SetCancel(true)
                })),
                &mut token,
            )?;
            core.add_NewWindowRequested(
                &NewWindowRequestedEventHandler::create(Box::new(|_, e| {
                    required(e)?.SetHandled(true)
                })),
                &mut token,
            )?;
            core.add_PermissionRequested(
                &PermissionRequestedEventHandler::create(Box::new(|_, e| {
                    required(e)?.SetState(COREWEBVIEW2_PERMISSION_STATE_DENY)
                })),
                &mut token,
            )?;
            core.cast::<ICoreWebView2_4>()?.add_DownloadStarting(
                &DownloadStartingEventHandler::create(Box::new(|_, e| {
                    required(e)?.SetCancel(true)
                })),
                &mut token,
            )?;
            core.cast::<ICoreWebView2_18>()?
                .add_LaunchingExternalUriScheme(
                    &LaunchingExternalUriSchemeEventHandler::create(Box::new(|_, e| {
                        required(e)?.SetCancel(true)
                    })),
                    &mut token,
                )?;
            core.cast::<ICoreWebView2_22>()?
                .AddWebResourceRequestedFilterWithRequestSourceKinds(
                    w!("*"),
                    COREWEBVIEW2_WEB_RESOURCE_CONTEXT_ALL,
                    COREWEBVIEW2_WEB_RESOURCE_REQUEST_SOURCE_KINDS_ALL,
                )?;
            core.add_WebResourceRequested(
                &WebResourceRequestedEventHandler::create(Box::new(move |_, e| {
                    let arg = required(e)?;
                    if !read(|p| arg.Request()?.Uri(p)).is_ok_and(|uri| local::allowed(&uri)) {
                        arg.SetResponse(&env.CreateWebResourceResponse(
                            None,
                            403,
                            w!("Denied"),
                            w!(""),
                        )?)?;
                    }
                    Ok(())
                })),
                &mut token,
            )?;
            core.add_WebMessageReceived(
                &WebMessageReceivedEventHandler::create(Box::new(|sender, arg| {
                    let arg = required(arg)?;
                    let src = required(sender)?;
                    if local::board(&read(|p| arg.Source(p))?)
                        && local::board(&read(|p| src.Source(p))?)
                        && let Some(a) = app()
                    {
                        match read(|p| arg.WebMessageAsJson(p))?.as_str() {
                            "\"atlas:state\"" => a.notify(),
                            "\"atlas:chrome-ready\"" => {
                                a.splash.chrome.set(true);
                                if !a.splash.active() {
                                    a.set_chrome(true);
                                }
                            }
                            "\"atlas:startup-ready\"" => {
                                a.splash.ready.set(true);
                                a.check_startup();
                            }
                            "\"atlas:notifications-ready\"" => {
                                a.notifications_ready.set(true);
                                a.send_pending_notification();
                            }
                            "\"atlas:minimize\"" => a.caption_command(SC_MINIMIZE),
                            "\"atlas:maximize\"" => a.caption_maximize(),
                            "\"atlas:close\"" => a.caption_command(SC_CLOSE),
                            "\"atlas:drag\"" => a.caption_drag(),
                            "\"atlas:toggle-pin\"" => a.toggle(),
                            "\"atlas:reload\"" => a.connect(),
                            "\"atlas:theme-dark\"" => a.set_theme(true),
                            "\"atlas:theme-light\"" => a.set_theme(false),
                            json if json.starts_with('{') => a.alerts.receive(a.hwnd, json),
                            _ => {}
                        }
                    }
                    Ok(())
                })),
                &mut token,
            )?;
            core.add_NavigationCompleted(
                &NavigationCompletedEventHandler::create(Box::new(|_, arg| {
                    let mut ok = BOOL::default();
                    if let Some(a) = app() {
                        if required(arg)?.IsSuccess(&mut ok).is_ok() && ok.as_bool() {
                            a.loaded()
                        } else {
                            a.failed("The local roadmap did not load.")
                        }
                    }
                    Ok(())
                })),
                &mut token,
            )?;
            Ok(Self {
                controller,
                core,
                native_drag,
            })
        }
    }
    pub fn resize(&self, hwnd: HWND) -> Result<()> {
        let mut bounds = RECT::default();
        unsafe {
            GetClientRect(hwnd, &mut bounds)?;
            self.controller.SetBounds(bounds)
        }
    }
    pub fn visible(&self, value: bool) -> Result<()> {
        unsafe { self.controller.SetIsVisible(value) }
    }
    pub fn focus(&self) -> Result<()> {
        unsafe {
            self.controller
                .MoveFocus(COREWEBVIEW2_MOVE_FOCUS_REASON_PROGRAMMATIC)
        }
    }
    pub fn notify(&self, pinned: bool, custom_chrome: bool, maximized: bool) -> Result<()> {
        unsafe {
            if local::board(&read(|p| self.core.Source(p))?) {
                let json = HSTRING::from(format!(
                    r#"{{"type":"atlas:state","pinned":{pinned},"customChrome":{custom_chrome},"maximized":{maximized},"nativeDrag":{}}}"#,
                    self.native_drag
                ));
                self.core.PostWebMessageAsJson(&json)?;
            }
            Ok(())
        }
    }
    pub fn open_notifications(&self) -> Result<()> {
        unsafe {
            if local::board(&read(|p| self.core.Source(p))?) {
                self.core
                    .PostWebMessageAsJson(w!("{\"type\":\"atlas:open-notifications\"}"))?;
            }
            Ok(())
        }
    }
    pub fn open_notification_task(&self, project: &str, task_id: &str) -> Result<()> {
        unsafe {
            if local::board(&read(|p| self.core.Source(p))?) {
                let message = serde_json::json!({"type":"atlas:open-notification","project":project,"task_id":task_id});
                self.core
                    .PostWebMessageAsJson(&HSTRING::from(message.to_string()))?;
            }
            Ok(())
        }
    }
    pub fn load(&self) -> Result<()> {
        unsafe {
            if local::board(&read(|p| self.core.Source(p))?) {
                self.core.Reload()
            } else {
                self.core.Navigate(&HSTRING::from(local::HOME))
            }
        }
    }
}
impl Drop for Browser {
    fn drop(&mut self) {
        unsafe {
            let _ = self.controller.Close();
        }
    }
}
