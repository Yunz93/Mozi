use std::sync::atomic::{AtomicBool, Ordering};
use tauri::{image::Image, Manager, WebviewWindow};

// 托盘可能在用户首次启用后台待办时才创建。
static DARK: AtomicBool = AtomicBool::new(true);

pub fn drag_icon() -> &'static [u8] {
    if DARK.load(Ordering::Relaxed) {
        include_bytes!("../icons/32x32.png")
    } else {
        include_bytes!("../icons/32x32-light.png")
    }
}

pub fn tray_icon() -> Image<'static> {
    if DARK.load(Ordering::Relaxed) {
        tauri::include_image!("icons/32x32.png")
    } else {
        tauri::include_image!("icons/32x32-light.png")
    }
}

#[tauri::command]
pub fn sync_app_icon(window: WebviewWindow, dark: bool) -> Result<(), String> {
    if window.label() == crate::tasks::TRAY_WINDOW_LABEL {
        return Ok(());
    }
    #[cfg(not(target_os = "macos"))]
    {
        let icon = if dark {
            tauri::include_image!("../src/app-icon.png")
        } else {
            tauri::include_image!("../src/app-icon-light.png")
        };
        window.set_icon(icon).map_err(|e| e.to_string())?;
    }
    #[cfg(target_os = "macos")]
    set_dock_icon(dark)?;

    DARK.store(dark, Ordering::Relaxed);
    if let Some(tray) = window.app_handle().tray_by_id("task-calendar") {
        tray.set_icon(Some(tray_icon()))
            .map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[cfg(target_os = "macos")]
fn set_dock_icon(dark: bool) -> Result<(), String> {
    use objc2::rc::{Allocated, Retained};
    use objc2::runtime::AnyObject;
    use objc2::{class, msg_send, MainThreadMarker};

    // 同步命令在主线程运行。Dock 使用应用级图标，窗口图标不会改变它。
    let _main = MainThreadMarker::new().ok_or("Dock 图标需要在主线程更新")?;
    // Dock 与安装包共用带留白的 macOS 图标，避免切换主题时换回满幅的界面图标。
    let icon: &[u8] = if dark {
        include_bytes!("../icons/icon.icns")
    } else {
        include_bytes!("../icons/icon-light.icns")
    };
    unsafe {
        let data: Retained<AnyObject> = msg_send![class!(NSData),
            dataWithBytes: icon.as_ptr().cast::<std::ffi::c_void>(), length: icon.len()];
        let alloc: Allocated<AnyObject> = msg_send![class!(NSImage), alloc];
        let image: Option<Retained<AnyObject>> = msg_send![alloc, initWithData: &*data];
        let image = image.ok_or("无法解码 Dock 图标")?;
        let app: &AnyObject = msg_send![class!(NSApplication), sharedApplication];
        let _: () = msg_send![app, setApplicationIconImage: &*image];
    }
    Ok(())
}
