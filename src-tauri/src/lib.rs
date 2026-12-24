mod ai_provider;
mod ask_history;
mod image_hosting;
mod macos_update;
mod native_icon;
mod native_new_window;
mod native_window_close;
#[cfg(target_os = "macos")]
mod native_app_exit;
#[cfg(target_os = "macos")]
mod native_notification;
mod publishing;
mod release_channel;
mod sample_notes;
mod secure_settings;
mod sidebar;
mod updater_signature;
mod usage_statistics;
mod local_history;
mod system_fonts;
mod tasks;
mod vault_watch;
mod url_encode;
mod weread;
mod weread_skill;

use base64::{engine::general_purpose::STANDARD as BASE64_STANDARD, Engine as _};
use sample_notes::{CopySampleNotesResult, SAMPLE_NOTES_FOLDER_NAME};
use secure_settings::{get_secure_settings, set_secure_secret};
use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::Emitter;
use tauri::Manager;
use tauri_plugin_fs::FsExt;

#[derive(Debug, Clone)]
struct AllowedPathEntry {
    path: PathBuf,
    recursive: bool,
}

#[derive(Debug, Default)]
struct SecurityState {
    allowed_paths: Mutex<Vec<AllowedPathEntry>>,
}

#[derive(Debug, Default)]
struct OpenedFilesState {
    paths: Mutex<Vec<String>>,
}

fn canonicalize_existing_path(path: &str) -> Result<PathBuf, String> {
    fs::canonicalize(path).map_err(|e| format!("Failed to resolve path {}: {}", path, e))
}

fn canonicalize_scope_path(path: &str) -> Result<PathBuf, String> {
    match fs::canonicalize(path) {
        Ok(canonical) => Ok(canonical),
        Err(_) => {
            let candidate = PathBuf::from(path);
            let parent = candidate.parent().ok_or_else(|| {
                format!("Failed to resolve path {}: missing parent directory", path)
            })?;
            let canonical_parent = fs::canonicalize(parent)
                .map_err(|e| format!("Failed to resolve path {}: {}", path, e))?;
            let file_name = candidate.file_name().ok_or_else(|| {
                format!(
                    "Failed to resolve path {}: missing final path segment",
                    path
                )
            })?;
            Ok(canonical_parent.join(file_name))
        }
    }
}

fn is_path_allowed(state: &SecurityState, path: &Path) -> Result<bool, String> {
    let allowed_paths = state
        .allowed_paths
        .lock()
        .map_err(|_| "Failed to acquire security state lock.".to_string())?;

    Ok(allowed_paths.iter().any(|entry| {
        if entry.recursive {
            path == entry.path || path.starts_with(&entry.path)
        } else {
            path == entry.path
        }
    }))
}

fn ensure_path_allowed(state: &SecurityState, path: &Path) -> Result<(), String> {
    if is_path_allowed(state, path)? {
        return Ok(());
    }

    Err(format!(
        "Access denied for path outside the authorized workspace: {}",
        path.display()
    ))
}

fn is_markdown_file_path(path: &Path) -> bool {
    path.extension()
        .and_then(|extension| extension.to_str())
        .map(|extension| matches!(extension.to_ascii_lowercase().as_str(), "md" | "markdown"))
        .unwrap_or(false)
}

fn is_excalidraw_file_path(path: &Path) -> bool {
    let name = path
        .file_name()
        .and_then(|value| value.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();
    name.ends_with(".excalidraw")
        || name.ends_with(".excalidraw.json")
        || name.ends_with(".excalidraw.md")
}

/// Markdown notes and Excalidraw drawings can open in dedicated windows.
fn is_document_file_path(path: &Path) -> bool {
    is_excalidraw_file_path(path) || is_markdown_file_path(path)
}

fn normalize_opened_file_path(path: PathBuf) -> Option<String> {
    let canonical = fs::canonicalize(path).ok()?;
    if !canonical.is_file() || !is_document_file_path(&canonical) {
        return None;
    }
    Some(canonical.to_string_lossy().into_owned())
}

fn opened_file_paths_from_urls(urls: &[tauri::Url]) -> Vec<String> {
    urls.iter()
        .filter_map(|url| url.to_file_path().ok())
        .filter_map(normalize_opened_file_path)
        .collect()
}

fn opened_file_arg_path(arg: &str, cwd: &Path) -> Option<PathBuf> {
    let candidate = Path::new(arg);
    // 先识别原生绝对路径，避免 Windows 盘符被误认为 URL 协议。
    if candidate.is_absolute() {
        return Some(candidate.to_path_buf());
    }
    if let Ok(url) = tauri::Url::parse(arg) {
        return url.to_file_path().ok();
    }
    Some(cwd.join(candidate))
}

fn opened_file_paths_from_args(args: &[String], cwd: &str) -> Vec<String> {
    let cwd = Path::new(cwd);

    args.iter()
        .filter(|arg| !arg.starts_with('-'))
        .filter_map(|arg| opened_file_arg_path(arg, cwd))
        .filter_map(normalize_opened_file_path)
        .collect()
}

fn queue_opened_file_paths(app: &tauri::AppHandle, paths: Vec<String>) {
    if paths.is_empty() {
        return;
    }

    match app.state::<OpenedFilesState>().paths.lock() {
        Ok(mut queued_paths) => {
            for path in &paths {
                if !queued_paths.contains(path) {
                    queued_paths.push(path.clone());
                }
            }
        }
        Err(error) => {
            log::error!("Failed to acquire opened files lock: {}", error);
        }
    }

    let _ = app.emit_to("main", "opened-files", paths);
}

/// Matches `app.windows[main].width/height` in tauri.conf.json.
const DEFAULT_WINDOW_WIDTH: f64 = 1200.0;
const DEFAULT_WINDOW_HEIGHT: f64 = 800.0;
/// Keep windows usable — platform default without an explicit size, or a
/// window-state restore of physical pixels onto a higher-DPI display, is often
/// ~300–400 logical px and clips the sidebar + editor chrome.
const MIN_WINDOW_WIDTH: f64 = 960.0;
const MIN_WINDOW_HEIGHT: f64 = 640.0;

const SCALE_EPSILON: f64 = 0.01;
const LOGICAL_SIZE_EPSILON: f64 = 4.0;

#[derive(Clone, Copy, Debug)]
struct WindowSizeSnapshot {
    logical: (f64, f64),
    scale: f64,
    /// Scale before the latest monitor / DPI crossing. Stale `Resized`
    /// events after that crossing still report the old physical size.
    prior_scale: Option<f64>,
}

#[derive(Default)]
struct WindowLogicalSizeMemory {
    snapshots: Mutex<HashMap<String, WindowSizeSnapshot>>,
}

impl WindowLogicalSizeMemory {
    fn snapshot(&self, label: &str) -> Option<WindowSizeSnapshot> {
        self.snapshots.lock().ok()?.get(label).copied()
    }

    fn last(&self, label: &str) -> Option<(f64, f64)> {
        self.snapshot(label).map(|snapshot| snapshot.logical)
    }

    fn remember(&self, label: &str, size: (f64, f64), scale: f64) {
        if let Ok(mut snapshots) = self.snapshots.lock() {
            snapshots.insert(
                label.to_string(),
                WindowSizeSnapshot {
                    logical: size,
                    scale,
                    prior_scale: None,
                },
            );
        }
    }

    fn remember_scale_transition(&self, label: &str, new_scale: f64) {
        if new_scale <= 0.0 {
            return;
        }
        if let Ok(mut snapshots) = self.snapshots.lock() {
            if let Some(snapshot) = snapshots.get_mut(label) {
                if scales_differ(snapshot.scale, new_scale) {
                    snapshot.prior_scale = Some(snapshot.scale);
                    snapshot.scale = new_scale;
                }
            }
        }
    }

    fn any_in_scale_transition(&self) -> bool {
        self.snapshots
            .lock()
            .ok()
            .map(|snapshots| {
                snapshots
                    .values()
                    .any(|snapshot| snapshot.prior_scale.is_some())
            })
            .unwrap_or(false)
    }
}

fn clamp_window_size(width: f64, height: f64) -> (f64, f64) {
    (width.max(MIN_WINDOW_WIDTH), height.max(MIN_WINDOW_HEIGHT))
}

fn is_usable_logical_window_size(width: f64, height: f64) -> bool {
    width.is_finite()
        && height.is_finite()
        && width + 0.5 >= MIN_WINDOW_WIDTH
        && height + 0.5 >= MIN_WINDOW_HEIGHT
}

fn scales_differ(left: f64, right: f64) -> bool {
    (left - right).abs() > SCALE_EPSILON
}

fn logical_sizes_close(left: (f64, f64), right: (f64, f64)) -> bool {
    (left.0 - right.0).abs() <= LOGICAL_SIZE_EPSILON
        && (left.1 - right.1).abs() <= LOGICAL_SIZE_EPSILON
}

fn is_dpi_monitor_change(last_scale: Option<f64>, current_scale: f64) -> bool {
    match last_scale {
        Some(previous) if current_scale > 0.0 && scales_differ(previous, current_scale) => true,
        _ => false,
    }
}

/// True when the OS kept the same physical pixel size after a DPI change
/// (2× → 1× makes a 1200×800 window report as 2400×1600 logical).
fn is_physical_pixels_kept_across_scale(
    last_logical: (f64, f64),
    from_scale: f64,
    to_scale: f64,
    current_logical: (f64, f64),
) -> bool {
    if from_scale <= 0.0 || to_scale <= 0.0 || !scales_differ(from_scale, to_scale) {
        return false;
    }
    let expected = (
        last_logical.0 * from_scale / to_scale,
        last_logical.1 * from_scale / to_scale,
    );
    logical_sizes_close(current_logical, expected)
}

fn should_ignore_resize_after_monitor_move(
    snapshot: Option<WindowSizeSnapshot>,
    current_logical: (f64, f64),
    current_scale: f64,
) -> bool {
    let Some(snapshot) = snapshot else {
        return false;
    };
    if logical_sizes_close(current_logical, snapshot.logical) {
        return false;
    }
    if let Some(from_scale) = snapshot.prior_scale {
        if is_physical_pixels_kept_across_scale(
            snapshot.logical,
            from_scale,
            current_scale,
            current_logical,
        ) || is_physical_pixels_kept_across_scale(
            snapshot.logical,
            from_scale,
            snapshot.scale,
            current_logical,
        ) {
            return true;
        }
    }
    is_dpi_monitor_change(Some(snapshot.scale), current_scale)
        && is_physical_pixels_kept_across_scale(
            snapshot.logical,
            snapshot.scale,
            current_scale,
            current_logical,
        )
}

/// Pick a usable logical size after restore or a DPI / monitor change.
///
/// `tauri-plugin-window-state` persists `inner_size()` as **physical** pixels
/// and restores with `set_size(PhysicalSize)`. On a higher-DPI display that
/// shrinks the logical window (1200×800 physical on 2× → 600×400 logical) and
/// bypasses `minWidth`/`minHeight` from tauri.conf.json.
fn resolve_enforced_window_size(
    current_logical: Option<(f64, f64)>,
    scale: f64,
    last_good: Option<(f64, f64)>,
) -> (f64, f64) {
    if let Some((width, height)) = current_logical {
        if is_usable_logical_window_size(width, height) {
            return (width, height);
        }
        let recovered = (width * scale, height * scale);
        if scale > 1.0 && is_usable_logical_window_size(recovered.0, recovered.1) {
            return recovered;
        }
    }
    if let Some((width, height)) = last_good {
        if is_usable_logical_window_size(width, height) {
            return (width, height);
        }
    }
    (DEFAULT_WINDOW_WIDTH, DEFAULT_WINDOW_HEIGHT)
}

// 启动恢复与屏幕适配保持纯函数，便于覆盖不同缩放和负坐标显示器。
fn resolve_startup_window_size(
    current: Option<(f64, f64)>,
    scale: f64,
    saved_logical: Option<(f64, f64)>,
) -> (f64, f64) {
    saved_logical
        .filter(|(width, height)| is_usable_logical_window_size(*width, *height))
        .unwrap_or_else(|| resolve_enforced_window_size(current, scale, None))
}

fn fit_window_size_to_work_area(size: (f64, f64), available: (f64, f64)) -> (f64, f64) {
    (
        size.0.clamp(MIN_WINDOW_WIDTH.min(available.0), available.0),
        size.1
            .clamp(MIN_WINDOW_HEIGHT.min(available.1), available.1),
    )
}

fn fit_window_position_to_work_area(
    position: (i32, i32),
    outer_size: (u32, u32),
    area_position: (i32, i32),
    area_size: (u32, u32),
) -> (i32, i32) {
    let max_x = area_position.0 as i64 + area_size.0.saturating_sub(outer_size.0) as i64;
    let max_y = area_position.1 as i64 + area_size.1.saturating_sub(outer_size.1) as i64;
    (
        (position.0 as i64).clamp(area_position.0 as i64, max_x) as i32,
        (position.1 as i64).clamp(area_position.1 as i64, max_y) as i32,
    )
}

fn resolve_scale_change_logical_size(
    last_good: Option<(f64, f64)>,
    new_scale: f64,
    new_physical_width: u32,
    new_physical_height: u32,
) -> (f64, f64) {
    if let Some((width, height)) = last_good {
        if is_usable_logical_window_size(width, height) {
            return (width, height);
        }
    }
    if new_scale > 0.0 {
        let logical = (
            new_physical_width as f64 / new_scale,
            new_physical_height as f64 / new_scale,
        );
        if is_usable_logical_window_size(logical.0, logical.1) {
            return logical;
        }
    }
    (DEFAULT_WINDOW_WIDTH, DEFAULT_WINDOW_HEIGHT)
}

fn resolve_file_window_size(main_logical_size: Option<(f64, f64)>) -> (f64, f64) {
    match main_logical_size {
        Some((width, height))
            if width.is_finite() && height.is_finite() && width > 0.0 && height > 0.0 =>
        {
            clamp_window_size(width, height)
        }
        _ => (DEFAULT_WINDOW_WIDTH, DEFAULT_WINDOW_HEIGHT),
    }
}

fn window_logical_inner_size(window: &tauri::WebviewWindow) -> Option<(f64, f64)> {
    let scale = window.scale_factor().ok()?;
    if scale <= 0.0 {
        return None;
    }
    let size = window.inner_size().ok()?;
    Some((size.width as f64 / scale, size.height as f64 / scale))
}

fn window_uses_system_geometry(window: &tauri::WebviewWindow) -> bool {
    window.label() == tasks::TRAY_WINDOW_LABEL
        || window.is_fullscreen().unwrap_or(false)
        || window.is_maximized().unwrap_or(false)
}

fn window_work_area(window: &tauri::WebviewWindow) -> Option<tauri::Monitor> {
    window
        .current_monitor()
        .ok()
        .flatten()
        .or_else(|| window.primary_monitor().ok().flatten())
}

fn available_window_inner_size(
    window: &tauri::WebviewWindow,
    monitor: &tauri::Monitor,
) -> (f64, f64) {
    let scale = monitor.scale_factor().max(1.0);
    let frame = match (window.outer_size(), window.inner_size()) {
        (Ok(outer), Ok(inner)) => (
            outer.width.saturating_sub(inner.width),
            outer.height.saturating_sub(inner.height),
        ),
        _ => (0, 0),
    };
    (
        monitor
            .work_area()
            .size
            .width
            .saturating_sub(frame.0)
            .max(1) as f64
            / scale,
        monitor
            .work_area()
            .size
            .height
            .saturating_sub(frame.1)
            .max(1) as f64
            / scale,
    )
}

fn window_has_usable_logical_size(window: &tauri::WebviewWindow) -> bool {
    let Some((width, height)) = window_logical_inner_size(window) else {
        return false;
    };
    let available = window_work_area(window)
        .map(|monitor| available_window_inner_size(window, &monitor))
        .unwrap_or((MIN_WINDOW_WIDTH, MIN_WINDOW_HEIGHT));
    width.is_finite()
        && height.is_finite()
        && width + 0.5 >= MIN_WINDOW_WIDTH.min(available.0)
        && height + 0.5 >= MIN_WINDOW_HEIGHT.min(available.1)
}

fn apply_window_geometry(window: &tauri::WebviewWindow, requested: (f64, f64)) {
    // 托盘使用专门尺寸，全屏和最大化由系统管理，均不能套用普通窗口尺寸。
    if window_uses_system_geometry(window) {
        return;
    }
    let monitor = window_work_area(window);
    let available = monitor
        .as_ref()
        .map(|monitor| available_window_inner_size(window, monitor));
    let target = available
        .map(|area| fit_window_size_to_work_area(requested, area))
        .unwrap_or(requested);
    let _ = window.set_min_size(Some(tauri::LogicalSize::new(
        MIN_WINDOW_WIDTH.min(target.0),
        MIN_WINDOW_HEIGHT.min(target.1),
    )));
    let current = window_logical_inner_size(window);
    if !current
        .map(|current| logical_sizes_close(current, target))
        .unwrap_or(false)
    {
        let _ = window.set_size(tauri::LogicalSize::new(target.0, target.1));
    }
    if let (Some(monitor), Ok(position), Ok(size)) =
        (monitor, window.outer_position(), window.outer_size())
    {
        let area = monitor.work_area();
        let fitted = fit_window_position_to_work_area(
            (position.x, position.y),
            (size.width, size.height),
            (area.position.x, area.position.y),
            (area.size.width, area.size.height),
        );
        if fitted != (position.x, position.y) {
            let _ = window.set_position(tauri::PhysicalPosition::new(fitted.0, fitted.1));
        }
    }
}

fn ensure_usable_window_size(window: &tauri::WebviewWindow, last_good: Option<(f64, f64)>) {
    let scale = window
        .scale_factor()
        .ok()
        .filter(|value| *value > 0.0)
        .unwrap_or(1.0);
    let current = window_logical_inner_size(window);
    let target = if window_has_usable_logical_size(window) {
        current.unwrap()
    } else {
        resolve_enforced_window_size(current, scale, last_good)
    };
    apply_window_geometry(window, target);
}

const LOGICAL_WINDOW_SIZE_FILE: &str = "window-logical-size.json";
static INITIAL_WINDOW_GEOMETRY_READY: AtomicBool = AtomicBool::new(false);

fn read_saved_logical_window_size(app: &tauri::AppHandle) -> Option<(f64, f64)> {
    let path = app
        .path()
        .app_config_dir()
        .ok()?
        .join(LOGICAL_WINDOW_SIZE_FILE);
    serde_json::from_str(&fs::read_to_string(path).ok()?).ok()
}

fn persist_logical_window_size(app: &tauri::AppHandle) {
    if !INITIAL_WINDOW_GEOMETRY_READY.load(Ordering::SeqCst) {
        return;
    }
    let Some(size) = app.state::<WindowLogicalSizeMemory>().last("main") else {
        return;
    };
    let result = (|| -> Result<(), String> {
        let directory = app
            .path()
            .app_config_dir()
            .map_err(|error| error.to_string())?;
        fs::create_dir_all(&directory).map_err(|error| error.to_string())?;
        let content = serde_json::to_string(&size).map_err(|error| error.to_string())?;
        write_text_file_atomic_at(&directory.join(LOGICAL_WINDOW_SIZE_FILE), &content)
    })();
    if let Err(error) = result {
        log::warn!("Failed to persist logical window size: {error}");
    }
}

fn restore_initial_window_geometry(app: &tauri::AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let current = window_logical_inner_size(&window);
        let scale = window.scale_factor().unwrap_or(1.0);
        let saved = read_saved_logical_window_size(app);
        let target = resolve_startup_window_size(current, scale, saved);
        if cfg!(debug_assertions) {
            log::info!("窗口初始化：当前={current:?}，缩放={scale}，已存逻辑尺寸={saved:?}，目标={target:?}");
        }
        apply_window_geometry(&window, target);
    }
    enforce_all_window_sizes(app);
    INITIAL_WINDOW_GEOMETRY_READY.store(true, Ordering::SeqCst);
    persist_logical_window_size(app);
}

fn remember_usable_window_size(app: &tauri::AppHandle, window: &tauri::WebviewWindow) {
    if window_uses_system_geometry(window) {
        return;
    }
    let Some(size) = window_logical_inner_size(window) else {
        return;
    };
    let Ok(scale) = window.scale_factor() else {
        return;
    };
    if scale > 0.0 && window_has_usable_logical_size(window) {
        app.state::<WindowLogicalSizeMemory>()
            .remember(window.label(), size, scale);
    }
}

fn restore_remembered_logical_size(window: &tauri::WebviewWindow, last_good: Option<(f64, f64)>) {
    let Some((width, height)) =
        last_good.filter(|(width, height)| is_usable_logical_window_size(*width, *height))
    else {
        return;
    };
    apply_window_geometry(window, (width, height));
}

fn preserve_logical_size_on_monitor_change(window: &tauri::WebviewWindow) -> bool {
    if window_uses_system_geometry(window) {
        return false;
    }
    let Ok(scale) = window.scale_factor() else {
        return false;
    };
    if scale <= 0.0 {
        return false;
    }
    let memory = window.app_handle().state::<WindowLogicalSizeMemory>();
    let snapshot = memory.snapshot(window.label());
    let current_logical = window_logical_inner_size(window);
    let dpi_changed = is_dpi_monitor_change(snapshot.map(|item| item.scale), scale);
    let stale_resize = current_logical
        .map(|size| should_ignore_resize_after_monitor_move(snapshot, size, scale))
        .unwrap_or(false);
    if !dpi_changed && !stale_resize {
        return false;
    }
    restore_remembered_logical_size(window, snapshot.map(|item| item.logical));
    memory.remember_scale_transition(window.label(), scale);
    true
}

fn enforce_all_window_sizes(app: &tauri::AppHandle) {
    let memory = app.state::<WindowLogicalSizeMemory>();
    for window in app.webview_windows().values() {
        let last_good = memory.last(window.label());
        ensure_usable_window_size(window, last_good);
        remember_usable_window_size(app, window);
    }
}

fn main_window_logical_size(app: &tauri::AppHandle) -> Option<(f64, f64)> {
    let main = app.get_webview_window("main")?;
    window_logical_inner_size(&main)
}

fn next_window_label(prefix: &str) -> Result<String, String> {
    let now_ms = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_err(|_| "Failed to read system time.".to_string())?
        .as_millis();
    Ok(format!("{}-{}-{}", prefix, now_ms, uuid::Uuid::new_v4()))
}

fn build_secondary_window(
    app: &tauri::AppHandle,
    label: String,
    url: tauri::WebviewUrl,
) -> Result<tauri::WebviewWindow, String> {
    if macos_update::update_installation_locked() {
        return Err("正在保存窗口，请稍后再新建窗口。".to_string());
    }
    let (width, height) = resolve_file_window_size(main_window_logical_size(app));

    // Match main window chrome. Overlay titlebar APIs are macOS-only.
    let mut builder = tauri::WebviewWindowBuilder::new(app, label, url)
        .title("")
        .inner_size(width, height)
        .min_inner_size(MIN_WINDOW_WIDTH, MIN_WINDOW_HEIGHT)
        .resizable(true);

    #[cfg(target_os = "macos")]
    {
        builder = builder
            .hidden_title(true)
            .title_bar_style(tauri::TitleBarStyle::Overlay);
    }

    let window = builder
        .build()
        .map_err(|e| format!("Failed to create window: {}", e))?;

    if macos_update::update_installation_locked() {
        let _ = window.destroy();
        return Err("正在保存窗口，请稍后再新建窗口。".to_string());
    }

    let last_good = app.state::<WindowLogicalSizeMemory>().last(window.label());
    ensure_usable_window_size(&window, last_good);
    remember_usable_window_size(app, &window);

    let _ = window.show();
    let _ = window.set_focus();
    Ok(window)
}

/// Must stay `async`: window-creating commands executed synchronously run on
/// the main thread and can deadlock the whole app (all windows stop reacting
/// to input) — see the Tauri docs on creating windows from commands.
#[tauri::command]
async fn open_file_in_new_window(
    app: tauri::AppHandle,
    path: String,
    with_vault: Option<bool>,
) -> Result<(), String> {
    let normalized = tauri::async_runtime::spawn_blocking(move || {
        normalize_opened_file_path(PathBuf::from(path))
    })
    .await
    .map_err(|e| format!("Failed to join path normalization task: {}", e))?;
    let Some(normalized) = normalized else {
        return Err("Only existing Markdown or Excalidraw files can be opened.".to_string());
    };

    let label = next_window_label("file")?;
    let encoded = urlencoding::encode(&normalized);
    // `with_vault=1` is set by in-app "Open in New Window". OS / system file
    // launches omit it so the window opens the document alone (no vault restore).
    let url = if with_vault.unwrap_or(false) {
        tauri::WebviewUrl::App(format!("index.html?openFile={}&withVault=1", encoded).into())
    } else {
        tauri::WebviewUrl::App(format!("index.html?openFile={}", encoded).into())
    };
    let _ = build_secondary_window(&app, label, url)?;
    Ok(())
}

/// Shared window-create path for the IPC command and native Dock menu.
///
/// The Tauri command cannot be `pub` in `lib.rs`: `#[tauri::command]` glue
/// reimports `__cmd__open_new_window` and fails rustc with E0255. Dock
/// therefore calls this ordinary helper instead of the command.
pub(crate) async fn create_empty_window(app: tauri::AppHandle) -> Result<(), String> {
    let label = next_window_label("win")?;
    let url = tauri::WebviewUrl::App("index.html".into());
    let _ = build_secondary_window(&app, label, url)?;
    Ok(())
}

/// Open an empty secondary window (restores the last knowledge base on boot).
/// Must stay private in `lib.rs` — see `create_empty_window`.
#[tauri::command]
async fn open_new_window(app: tauri::AppHandle) -> Result<(), String> {
    create_empty_window(app).await
}

#[tauri::command]
async fn force_close_window(window: tauri::WebviewWindow) -> Result<(), String> {
    if window.label() == tasks::TRAY_WINDOW_LABEL {
        return window.hide().map_err(|error| error.to_string());
    }
    native_window_close::leave_fullscreen(&window).await?;
    window.destroy().map_err(|error| error.to_string())
}

#[tauri::command]
fn force_exit_app(app: tauri::AppHandle) {
    app.exit(0);
}

fn exit_coordinator_label(labels: &[String]) -> Option<&str> {
    labels.iter().find(|label| label.as_str() == "main")
        .or_else(|| labels.iter().filter(|label| label.as_str() != tasks::TRAY_WINDOW_LABEL).min())
        .map(String::as_str)
}

fn request_app_exit(app: &tauri::AppHandle) -> bool {
    let labels = app.webview_windows().keys().cloned().collect::<Vec<_>>();
    if let Some(label) = exit_coordinator_label(&labels) {
        if let Err(error) = app.emit_to(label, "app-close-requested", "exit") {
            log::error!("分发退出前保存请求失败: {error}");
        }
        true
    } else {
        false
    }
}

fn webview_for_window_event(window: &tauri::Window) -> Option<tauri::WebviewWindow> {
    window.app_handle().get_webview_window(window.label())
}

fn persist_window_state(app: &tauri::AppHandle, require_settled: bool) {
    use tauri_plugin_window_state::{AppHandleExt, StateFlags};
    // 销毁阶段查询窗口可能已失败，逻辑尺寸应先从已验证的内存快照落盘。
    if !require_settled {
        persist_logical_window_size(app);
    }
    // The plugin writes physical pixels. Skip mid-DPI-move frames so a ~400px
    // or blown-up transitional size is not what the next launch restores.
    if require_settled
        && app
            .state::<WindowLogicalSizeMemory>()
            .any_in_scale_transition()
    {
        return;
    }
    if app
        .webview_windows()
        .values()
        .any(|window| window.label() != tasks::TRAY_WINDOW_LABEL && !window_has_usable_logical_size(window))
    {
        return;
    }
    // 稳定调整后也保存，避免原生退出未经过窗口关闭回调时丢失最后的尺寸。
    if require_settled {
        persist_logical_window_size(app);
    }
    if let Err(error) = app.save_window_state(StateFlags::all()) {
        log::warn!("Failed to persist window state: {error}");
    }
}

const MAX_UPLOAD_IMAGE_BYTES: usize = 20 * 1024 * 1024;

#[tauri::command]
async fn upload_image_to_hosting(
    provider: String,
    config_json: String,
    image_base64: String,
    filename: String,
) -> Result<image_hosting::ImageUploadResponse, String> {
    let trimmed = image_base64.trim();
    let estimated_decoded_len = trimmed.len().saturating_mul(3).saturating_div(4);
    if estimated_decoded_len > MAX_UPLOAD_IMAGE_BYTES {
        return Err(format!(
            "Image data exceeds maximum upload size of {} bytes.",
            MAX_UPLOAD_IMAGE_BYTES
        ));
    }

    let image_bytes = BASE64_STANDARD
        .decode(trimmed)
        .map_err(|e| format!("Failed to decode image data: {}", e))?;
    if image_bytes.len() > MAX_UPLOAD_IMAGE_BYTES {
        return Err(format!(
            "Image data exceeds maximum upload size of {} bytes.",
            MAX_UPLOAD_IMAGE_BYTES
        ));
    }
    image_hosting::upload_image(&provider, &config_json, &image_bytes, &filename).await
}

fn allow_app_webview_navigation(url: &tauri::Url) -> bool {
    // 本地文件由应用的打开/导入流程接收，不能通过浏览器默认拖放替换应用页面。
    url.scheme() != "file"
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let mut builder = tauri::Builder::default();

    #[cfg(feature = "desktop-e2e")]
    {
        builder = builder.plugin(tauri_plugin_wdio_webdriver::init());
    }

    #[cfg(desktop)]
    {
        builder = builder.plugin(tauri_plugin_single_instance::init(|app, args, cwd| {
            tasks::show_window(app, false);

            let paths = opened_file_paths_from_args(&args, &cwd);
            queue_opened_file_paths(app, paths);
        }));
    }

    builder
        .plugin(
            tauri::plugin::Builder::<_, ()>::new("file-navigation-guard")
                .on_navigation(|_, url| allow_app_webview_navigation(url))
                .build(),
        )
        .manage(SecurityState::default())
        .manage(usage_statistics::UsageStatistics::default())
        .manage(OpenedFilesState::default())
        .manage(WindowLogicalSizeMemory::default())
        .plugin(tauri_plugin_shell::init())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(
            tauri_plugin_window_state::Builder::default()
                .with_denylist(&[tasks::TRAY_WINDOW_LABEL])
                .build(),
        )
        .invoke_handler(tauri::generate_handler![
            native_icon::sync_app_icon,
            local_history::local_history,
            ping,
            usage_statistics::usage_statistics_status,
            usage_statistics::set_usage_statistics_enabled,
            usage_statistics::record_usage_statistics_activity,
            vault_watch::vault_watch_mode,
            vault_watch::subscribe_vault,
            vault_watch::get_vault_changes,
            vault_watch::unsubscribe_vault,
            vault_watch::vault_watch_stats,
            take_opened_files,
            open_default_apps_settings,
            open_file_in_new_window,
            open_new_window,
            get_secure_settings,
            secure_settings::list_wechat_accounts,
            secure_settings::save_wechat_account,
            ai_provider::ai_provider_request,
            set_secure_secret,
            list_system_fonts,
            register_allowed_path,
            sidebar::sidebar_file_metadata,
            sidebar::sidebar_start_file_drag,
            delete_path_recursively,
            reveal_in_explorer,
            open_local_attachment,
            copy_sample_notes,
            publishing::publish_simple_blog,
            publishing::check_simple_blog_connection,
            publishing::publish_wechat_draft,
            weread::weread_gateway,
            weread::weread_download_cover,
            weread_skill::weread_update_skill,
            upload_image_to_hosting,
            check_macos_update,
            check_beta_update,
            prepare_macos_update,
            set_update_install_lock,
            install_macos_update,
            discard_macos_update,
            write_text_file_atomic,
            read_file_prefix,
            ask_history::merge_ask_vault_history,
            force_close_window,
            force_exit_app,
            tasks::task_calendar_snapshot,
            tasks::task_calendar_register_vault,
            tasks::task_calendar_unregister_vault,
            tasks::task_calendar_refresh,
            tasks::task_calendar_set_preferences,
            tasks::task_calendar_set_language,
            tasks::task_calendar_test_notification,
            tasks::task_calendar_macos_access,
            tasks::task_calendar_flush,
            tasks::task_calendar_keep_background,
            tasks::task_calendar_open_app
        ])
        .on_page_load(|webview, payload| {
            if payload.event() == tauri::webview::PageLoadEvent::Started {
                vault_watch::release_window(webview.app_handle(), webview.window().label());
            }
        })
        .on_window_event(|window, event| {
            if window.label() == tasks::TRAY_WINDOW_LABEL {
                match event {
                    tauri::WindowEvent::CloseRequested { api, .. } => {
                        api.prevent_close();
                        let _ = window.hide();
                    }
                    tauri::WindowEvent::Focused(false) => {
                        let _ = window.hide();
                    }
                    _ => {}
                }
                return;
            }
            match event {
                tauri::WindowEvent::Destroyed => {
                    vault_watch::release_window(window.app_handle(), window.label());
                }
                tauri::WindowEvent::CloseRequested { api, .. } => {
                    if let Some(webview) = webview_for_window_event(window) {
                        let _ = preserve_logical_size_on_monitor_change(&webview);
                    }
                    persist_window_state(window.app_handle(), false);
                    // 插件默认只在 RunEvent::Exit 落盘；本应用会 preventClose
                    // 再 destroy，必须在 CloseRequested 时显式保存。
                    // 只通知被关闭的那个窗口自己去刷盘并 destroy；
                    // 用 emit 会广播到所有窗口，导致其它窗口也把自己关掉。
                    api.prevent_close();
                    let _ = window.emit_to(window.label(), "app-close-requested", "window");
                }
                tauri::WindowEvent::ScaleFactorChanged {
                    scale_factor,
                    new_inner_size,
                    ..
                } => {
                    if let Some(webview) = webview_for_window_event(window) {
                        if window_uses_system_geometry(&webview) {
                            return;
                        }
                    }
                    let memory = window.app_handle().state::<WindowLogicalSizeMemory>();
                    let last_good = memory.last(window.label());
                    let (width, height) = resolve_scale_change_logical_size(
                        last_good,
                        *scale_factor,
                        new_inner_size.width,
                        new_inner_size.height,
                    );
                    if let Some(webview) = webview_for_window_event(window) {
                        apply_window_geometry(&webview, (width, height));
                    }
                    if last_good.is_some() {
                        memory.remember_scale_transition(window.label(), *scale_factor);
                    } else {
                        memory.remember(window.label(), (width, height), *scale_factor);
                    }
                }
                tauri::WindowEvent::Resized(_) => {
                    let Some(webview) = webview_for_window_event(window) else {
                        return;
                    };
                    if preserve_logical_size_on_monitor_change(&webview) {
                        return;
                    }
                    let memory = webview.app_handle().state::<WindowLogicalSizeMemory>();
                    match window_logical_inner_size(&webview) {
                        Some(size) if window_has_usable_logical_size(&webview) => {
                            let scale = webview.scale_factor().ok().filter(|value| *value > 0.0);
                            if let Some(scale) = scale {
                                if !window_uses_system_geometry(&webview) {
                                    memory.remember(webview.label(), size, scale);
                                }
                            }
                            persist_window_state(webview.app_handle(), true);
                        }
                        Some(_) if memory.last(webview.label()).is_none() => {
                            // First paint after a tiny window-state restore.
                            ensure_usable_window_size(&webview, None);
                            remember_usable_window_size(webview.app_handle(), &webview);
                        }
                        _ => {}
                    }
                }
                tauri::WindowEvent::Moved(_) => {
                    if let Some(webview) = webview_for_window_event(window) {
                        if preserve_logical_size_on_monitor_change(&webview) {
                            return;
                        }
                    }
                    persist_window_state(window.app_handle(), true);
                }
                _ => {}
            }
        })
        .setup(|app| {
            #[cfg(target_os = "macos")]
            if let Err(error) = native_notification::install() {
                log::warn!("启用通知前台展示失败：{error}");
            }
            if let Err(error) = vault_watch::initialize(app.handle()) {
                log::warn!("Native watch service unavailable; keeping polling: {error}");
            }
            tasks::initialize(app.handle()).map_err(std::io::Error::other)?;
            if cfg!(debug_assertions) {
                app.handle().plugin(
                    tauri_plugin_log::Builder::default()
                        .level(log::LevelFilter::Info)
                        .build(),
                )?;
            }
            #[cfg(target_os = "macos")]
            {
                if let Err(error) = native_new_window::install_dock_new_window_menu(app.handle()) {
                    log::error!("Failed to install Dock new-window menu: {error}");
                }
            }
            #[cfg(not(target_os = "macos"))]
            {
                let args: Vec<String> = std::env::args().skip(1).collect();
                if let Ok(cwd) = std::env::current_dir() {
                    let cwd = cwd.to_string_lossy().into_owned();
                    queue_opened_file_paths(app.handle(), opened_file_paths_from_args(&args, &cwd));
                }
            }
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("error while building tauri application")
        .run(|app, event| {
            if let tauri::RunEvent::Ready = &event {
                // Plugin restore runs on window-ready and can override conf.json
                // min sizes with a physical-pixel snapshot from another display.
                #[cfg(target_os = "macos")]
                if let Err(error) = native_app_exit::install(app) {
                    log::error!("安装原生退出保护失败: {error}");
                    app.exit(1);
                    return;
                }
                restore_initial_window_geometry(app);
            }
            if let tauri::RunEvent::WindowEvent { event: tauri::WindowEvent::Destroyed, .. } = &event {
                // 等原生窗口真正移除后再清理，兼容多个文档窗口同时关闭。
                let windows = app.webview_windows();
                if windows.len() == 1 {
                    if let Some(popover) = windows.get(tasks::TRAY_WINDOW_LABEL) {
                        let _ = popover.destroy();
                    }
                }
            }
            if let tauri::RunEvent::ExitRequested { api, code, .. } = &event {
                enforce_all_window_sizes(app);
                persist_window_state(app, false);
                // 仅拦截系统触发的退出（Cmd+Q / 任务栏关闭）；前端在保存完成后调用 exit(0)
                // 会带 code，直接放行。最后一个窗口已经 destroy 时也不能再拦，否则进程会变成僵尸。
                // 托盘浮窗不协调文档保存，仅由主窗口或笔记窗口发起退出。
                if code.is_none() && request_app_exit(app) {
                    api.prevent_exit();
                }
            }
            #[cfg(any(target_os = "macos", target_os = "ios", target_os = "android"))]
            {
                #[cfg(target_os = "macos")]
                if let tauri::RunEvent::Reopen { .. } = &event {
                    tasks::show_window(app, false);
                }
                if let tauri::RunEvent::Opened { urls } = event {
                    let paths = opened_file_paths_from_urls(&urls);
                    queue_opened_file_paths(app, paths);
                }
            }
        });
}

fn write_text_file_atomic_at(path: &Path, content: &str) -> Result<(), String> {
    use std::io::Write;

    let existing_permissions = match fs::metadata(path) {
        Ok(metadata) => {
            let permissions = metadata.permissions();
            if permissions.readonly() {
                return Err(format!("Cannot write read-only file {}", path.display()));
            }
            Some(permissions)
        }
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => None,
        Err(error) => return Err(format!("Failed to inspect {}: {error}", path.display())),
    };
    let parent = path
        .parent()
        .ok_or_else(|| format!("Failed to resolve parent directory for {}", path.display()))?;
    let basename = path
        .file_name()
        .and_then(|name| name.to_str())
        .unwrap_or("file");
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|duration| duration.as_nanos())
        .unwrap_or(0);
    let temp_path = parent.join(format!(
        ".{}.tmp-{}-{}",
        basename,
        std::process::id(),
        nanos
    ));

    let mut temporary_created = false;
    let write_result = (|| {
        let mut temporary = fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&temp_path)
            .map_err(|error| {
                format!("Failed to create temporary file {}: {error}", temp_path.display())
            })?;
        temporary_created = true;
        // 写入正文前恢复原权限，避免私人笔记的内容短暂暴露在默认权限的临时文件中。
        if let Some(permissions) = existing_permissions {
            temporary.set_permissions(permissions).map_err(|error| {
                format!("Failed to preserve permissions for {}: {error}", path.display())
            })?;
        }
        temporary.write_all(content.as_bytes()).map_err(|error| {
            format!(
                "Failed to write temporary file {}: {}",
                temp_path.display(),
                error
            )
        })?;
        drop(temporary);
        fs::rename(&temp_path, path).map_err(|error| {
            format!(
                "Failed to replace {} with temporary file: {}",
                path.display(),
                error
            )
        })?;
        Ok(())
    })();

    if write_result.is_err() && temporary_created {
        let _ = fs::remove_file(&temp_path);
    }
    write_result
}

static DOCUMENT_WRITE_LOCK: Mutex<()> = Mutex::new(());

fn normalized_document_text(content: &str) -> String {
    content
        .strip_prefix('\u{feff}')
        .unwrap_or(content)
        .replace("\r\n", "\n")
        .replace('\r', "\n")
}

/// 普通保存与条件写入共用锁，防止其他窗口在比较后插入一次保存。
fn write_text_file_checked_at(
    path: &Path,
    content: &str,
    expected_content: Option<&str>,
) -> Result<bool, String> {
    let _guard = DOCUMENT_WRITE_LOCK
        .lock()
        .map_err(|_| "Document write lock is unavailable".to_string())?;
    if let Some(expected) = expected_content {
        let current = match fs::read_to_string(path) {
            Ok(current) => current,
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(false),
            Err(error) => return Err(format!("Failed to read {}: {error}", path.display())),
        };
        if normalized_document_text(&current) != normalized_document_text(expected) {
            return Ok(false);
        }
    }
    write_text_file_atomic_at(path, content)?;
    Ok(true)
}

/// Must stay `async`: disk I/O on the main thread freezes every window.
#[tauri::command]
async fn write_text_file_atomic(
    app: tauri::AppHandle,
    path: String,
    content: String,
    expected_content: Option<String>,
) -> Result<bool, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let canonical = canonicalize_scope_path(&path)?;
        ensure_path_allowed(app.state::<SecurityState>().inner(), &canonical)?;
        write_text_file_checked_at(&canonical, &content, expected_content.as_deref())
    })
    .await
    .map_err(|error| format!("Failed to join atomic write task: {}", error))?
}

/// 固定大小的只读元数据探测，避免迁移发布归属时读入整篇大笔记。
fn read_file_prefix_at(path: &str, security_state: &SecurityState) -> Result<String, String> {
    use std::io::Read;
    const PREFIX_LIMIT: usize = 64 * 1024;
    let canonical = canonicalize_existing_path(path)?;
    ensure_path_allowed(security_state, &canonical)?;
    let mut options = fs::OpenOptions::new();
    options.read(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        // 替换成符号链接或 FIFO 时不能越权读取或阻塞工作线程。
        options.custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK);
    }
    let file = options
        .open(&canonical)
        .map_err(|error| format!("Failed to open note header: {error}"))?;
    if !file
        .metadata()
        .map_err(|error| format!("Failed to inspect note header: {error}"))?
        .is_file()
    {
        return Err("Note header must be a regular file".to_string());
    }
    let mut bytes = Vec::new();
    file.take(PREFIX_LIMIT as u64)
        .read_to_end(&mut bytes)
        .map_err(|error| format!("Failed to read note header: {error}"))?;
    if bytes.starts_with(&[0xff, 0xfe]) || bytes.starts_with(&[0xfe, 0xff]) {
        return Err("Note header encoding must be UTF-8".to_string());
    }
    if bytes.len() == PREFIX_LIMIT {
        // 不完整末行可能恰好停在 YAML 闭合符或多字节字符中间，整行丢弃再交给解析器。
        let complete_line_end = bytes
            .iter()
            .rposition(|byte| *byte == b'\n')
            .map(|index| index + 1)
            .unwrap_or(0);
        bytes.truncate(complete_line_end);
    }
    let header_start = if bytes.starts_with(&[0xef, 0xbb, 0xbf]) {
        3
    } else {
        0
    };
    let header = &bytes[header_start..];
    // 没有 YAML 开头的正文不包含发布归属，无需按 UTF-8 解码 GBK 或其他二进制正文。
    if !header.starts_with(b"---\n") && !header.starts_with(b"---\r\n") {
        return Ok(String::new());
    }
    let mut end = 0;
    for (index, line) in header.split_inclusive(|byte| *byte == b'\n').enumerate() {
        end += line.len();
        let value = line.strip_suffix(b"\n").unwrap_or(line);
        let value = value.strip_suffix(b"\r").unwrap_or(value);
        if index > 0 && value == b"---" {
            // 只解码元数据，正文的编码和体积不能影响归属检查。
            return String::from_utf8(header[..end].to_vec())
                .map_err(|_| "Note header encoding must be UTF-8".to_string());
        }
    }
    String::from_utf8(header.to_vec()).map_err(|_| "Note header encoding must be UTF-8".to_string())
}

#[tauri::command]
async fn read_file_prefix(app: tauri::AppHandle, path: String) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        read_file_prefix_at(&path, app.state::<SecurityState>().inner())
    })
    .await
    .map_err(|error| format!("Failed to join note header read: {error}"))?
}

#[tauri::command]
fn ping() -> Result<String, String> {
    Ok("pong".to_string())
}

#[tauri::command]
fn open_default_apps_settings() -> Result<(), String> {
    #[cfg(target_os = "windows")]
    {
        Command::new("explorer.exe")
            .arg("ms-settings:defaultapps")
            .spawn()
            .map_err(|error| format!("Failed to open Windows Default Apps settings: {error}"))?;
        Ok(())
    }
    #[cfg(not(target_os = "windows"))]
    {
        Err("Default Apps settings is only available on Windows.".to_string())
    }
}

#[tauri::command]
fn take_opened_files(app: tauri::AppHandle) -> Result<Vec<String>, String> {
    let opened_files_state = app.state::<OpenedFilesState>();
    let mut paths = opened_files_state
        .paths
        .lock()
        .map_err(|_| "Failed to acquire opened files lock.".to_string())?;

    Ok(paths.drain(..).collect())
}

#[tauri::command]
async fn list_system_fonts() -> Result<Vec<String>, String> {
    tauri::async_runtime::spawn_blocking(system_fonts::collect_system_fonts)
        .await
        .map_err(|e| format!("Failed to join system font query task: {}", e))?
}

/// Must stay `async`: `fs::canonicalize` can block for a long time on slow or
/// disconnected volumes (network drives, cloud placeholders). Running that on
/// the main thread freezes input handling for every window.
#[tauri::command]
async fn register_allowed_path(
    path: String,
    recursive: bool,
    app: tauri::AppHandle,
) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let canonical = canonicalize_scope_path(&path)?;
        let fs_scope = app.fs_scope();

        if canonical.is_dir() {
            fs_scope
                .allow_directory(&canonical, recursive)
                .map_err(|e| format!("Failed to register fs scope for directory: {}", e))?;
        } else {
            fs_scope
                .allow_file(&canonical)
                .map_err(|e| format!("Failed to register fs scope for file: {}", e))?;
        }

        let security_state = app.state::<SecurityState>();
        let mut allowed_paths = security_state
            .allowed_paths
            .lock()
            .map_err(|_| "Failed to acquire security state lock.".to_string())?;

        if let Some(existing) = allowed_paths
            .iter_mut()
            .find(|entry| entry.path == canonical)
        {
            existing.recursive = existing.recursive || recursive;
            return Ok(());
        }

        allowed_paths.push(AllowedPathEntry {
            path: canonical,
            recursive,
        });

        Ok(())
    })
    .await
    .map_err(|e| format!("Failed to join path registration task: {}", e))?
}

/// Must stay `async`: deleting large directory trees blocks for the whole
/// duration; on the main thread that freezes input handling for every window.
#[tauri::command]
async fn delete_path_recursively(path: String, app: tauri::AppHandle) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        delete_path_recursively_at(&path, app.state::<SecurityState>().inner())
    })
    .await
    .map_err(|e| format!("Failed to join delete task: {}", e))?
}

fn delete_path_recursively_at(path: &str, security_state: &SecurityState) -> Result<(), String> {
    let candidate = Path::new(path);
    let parent = candidate
        .parent()
        .filter(|parent| !parent.as_os_str().is_empty())
        .unwrap_or_else(|| Path::new("."));
    let file_name = candidate
        .file_name()
        .ok_or_else(|| format!("Failed to resolve deletion entry {}", path))?;
    // 只解析父目录，最终目录项若是符号链接，必须删除链接本身而非其目标。
    let entry_path = fs::canonicalize(parent)
        .map_err(|e| format!("Failed to resolve parent directory {}: {}", path, e))?
        .join(file_name);
    ensure_path_allowed(security_state, &entry_path)?;
    let metadata = fs::symlink_metadata(&entry_path)
        .map_err(|e| format!("Failed to inspect deletion entry {}: {}", path, e))?;

    #[cfg(windows)]
    {
        use std::os::windows::fs::FileTypeExt;
        if metadata.file_type().is_symlink_dir() {
            return fs::remove_dir(&entry_path)
                .map_err(|e| format!("Failed to delete directory link {}: {}", path, e));
        }
    }

    let result = if metadata.is_dir() {
        fs::remove_dir_all(&entry_path)
    } else {
        fs::remove_file(&entry_path)
    };
    result.map_err(|e| format!("Failed to delete entry {}: {}", path, e))
}

#[tauri::command]
async fn open_local_attachment(path: String, app: tauri::AppHandle) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let canonical = canonicalize_existing_path(&path)?;
        ensure_path_allowed(app.state::<SecurityState>().inner(), &canonical)?;
        // 只向系统交付授权目录内的普通附件，避免通过笔记链接启动程序或脚本。
        let extension = canonical
            .extension()
            .and_then(|ext| ext.to_str())
            .unwrap_or_default()
            .to_ascii_lowercase();
        let allowed = concat!(
            "png jpg jpeg gif webp svg bmp ico avif heic heif tiff tif ",
            "pdf txt log text csv tsv rtf doc docx odt pages xls xlsx ods numbers ",
            "ppt pptx odp key epub html htm zip rar 7z tar gz tgz bz2 xz lz4 zst ",
            "mp3 wav flac aac ogg m4a wma opus aiff alac mp4 webm mkv mov avi m4v wmv mpeg mpg ogv"
        );
        if !canonical.is_file() || !allowed.split_ascii_whitespace().any(|ext| ext == extension) {
            return Err("Unsupported attachment".into());
        }

        use tauri_plugin_shell::ShellExt;
        #[allow(deprecated)]
        app.shell()
            .open(canonical.to_string_lossy(), None)
            .map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| format!("Failed to join attachment task: {e}"))?
}

/// Must stay `async`: this waits for a child process (`open` / `explorer` /
/// `xdg-open`) to exit, which can block indefinitely; on the main thread that
/// freezes input handling for every window.
#[tauri::command]
async fn reveal_in_explorer(path: String, app: tauri::AppHandle) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || reveal_in_explorer_blocking(&app, &path))
        .await
        .map_err(|e| format!("Failed to join reveal task: {}", e))?
}

fn reveal_in_explorer_blocking(app: &tauri::AppHandle, path: &str) -> Result<(), String> {
    let canonical = canonicalize_existing_path(path)?;
    ensure_path_allowed(app.state::<SecurityState>().inner(), &canonical)?;

    #[cfg(target_os = "macos")]
    {
        let status = Command::new("open")
            .arg("-R")
            .arg(&canonical)
            .status()
            .map_err(|e| format!("Failed to reveal path in Finder: {}", e))?;
        if !status.success() {
            return Err(format!(
                "Finder failed to reveal path: {}",
                canonical.display()
            ));
        }
    }

    #[cfg(target_os = "windows")]
    {
        let status = Command::new("explorer")
            .arg(format!("/select,{}", canonical.display()))
            .status()
            .map_err(|e| format!("Failed to reveal path in Explorer: {}", e))?;
        if !status.success() {
            return Err(format!(
                "Explorer failed to reveal path: {}",
                canonical.display()
            ));
        }
    }

    #[cfg(all(unix, not(target_os = "macos")))]
    {
        let parent = canonical.parent().unwrap_or(&canonical);
        let status = Command::new("xdg-open")
            .arg(parent)
            .status()
            .map_err(|e| format!("Failed to reveal path in file manager: {}", e))?;
        if !status.success() {
            return Err(format!(
                "File manager failed to reveal path: {}",
                canonical.display()
            ));
        }
    }

    Ok(())
}

/// Copy sample notes from resources to the target directory
#[tauri::command]
async fn copy_sample_notes(
    app_handle: tauri::AppHandle,
    target_dir: String,
    security_state: tauri::State<'_, SecurityState>,
) -> Result<CopySampleNotesResult, String> {
    use tauri::Manager;

    let target_root = canonicalize_existing_path(&target_dir)?;
    ensure_path_allowed(security_state.inner(), &target_root)?;

    // Get the resource directory
    let resource_dir = app_handle
        .path()
        .resolve(
            "resources/sample-notes",
            tauri::path::BaseDirectory::Resource,
        )
        .map_err(|e| format!("Failed to resolve sample notes resource directory: {}", e))?;

    let source = Path::new(&resource_dir);
    let target = target_root.join(SAMPLE_NOTES_FOLDER_NAME);
    let resolved_target = canonicalize_scope_path(&target.to_string_lossy())?;
    if !resolved_target.starts_with(&target_root) {
        return Err(
            "Sample notes directory redirects outside the authorized workspace".to_string(),
        );
    }

    println!("[copy_sample_notes] Source: {:?}", source);
    println!("[copy_sample_notes] Target: {:?}", target);
    println!("[copy_sample_notes] Source exists: {}", source.exists());

    if !source.exists() {
        return Err(format!(
            "Sample notes source directory not found: {:?}",
            source
        ));
    }

    // Ensure target directory exists
    if !target.exists() {
        fs::create_dir_all(&target)
            .map_err(|e| format!("Failed to create target directory: {}", e))?;
    }

    sample_notes::sync_sample_notes(source, &target)
}

#[tauri::command]
async fn check_macos_update(
    app: tauri::AppHandle,
    accept_beta_updates: Option<bool>,
) -> Result<Option<macos_update::MacosUpdateInfo>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        macos_update::check_macos_update_command(app, accept_beta_updates.unwrap_or(false))
    })
    .await
    .map_err(|error| format!("Failed to join macOS update check: {error}"))?
}

#[tauri::command]
async fn check_beta_update(
    webview: tauri::Webview,
) -> Result<Option<release_channel::UpdateMetadata>, String> {
    release_channel::check_beta_update(webview).await
}

#[tauri::command]
fn set_update_install_lock(request_id: String, locked: bool) -> Result<(), String> {
    macos_update::set_update_install_lock(request_id, locked)
}

#[tauri::command]
async fn prepare_macos_update(
    tag: String,
    on_event: tauri::ipc::Channel<macos_update::MacosUpdateProgressEvent>,
) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || macos_update::prepare_macos_update(&tag, on_event))
        .await
        .map_err(|error| format!("Failed to join macOS update download: {error}"))?
}

#[tauri::command]
async fn discard_macos_update(download_id: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || macos_update::discard_macos_update(&download_id))
        .await
        .map_err(|error| format!("Failed to join macOS update cleanup: {error}"))?
}

#[tauri::command]
async fn install_macos_update(app: tauri::AppHandle, download_id: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        macos_update::install_macos_update_command(app, download_id)
    })
    .await
    .map_err(|error| format!("Failed to join macOS update install: {error}"))?
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicU64, Ordering};

    static TEST_DIR_COUNTER: AtomicU64 = AtomicU64::new(0);

    #[test]
    fn file_drop_cannot_navigate_away_from_the_application_document() {
        for url in [
            "file:///vault/note.md",
            "file:///vault/slides.pptx",
            "file://localhost/vault/note.md",
            "file:/tmp/note.md",
        ] {
            assert!(!allow_app_webview_navigation(&tauri::Url::parse(url).unwrap()));
        }
        for url in [
            "tauri://localhost/index.html",
            "http://tauri.localhost/index.html",
            "http://127.0.0.1:3002",
            "asset://localhost/vault/note.pdf",
            "about:blank",
        ] {
            assert!(allow_app_webview_navigation(&tauri::Url::parse(url).unwrap()));
        }
    }

    #[test]
    fn read_file_prefix_bounds_large_files_and_preserves_utf8() {
        let root = create_test_directory("prefix-bounds");
        let path = root.join("large.md");
        let state = SecurityState {
            allowed_paths: Mutex::new(vec![AllowedPathEntry {
                path: fs::canonicalize(&root).unwrap(),
                recursive: true,
            }]),
        };
        fs::write(
            &path,
            format!("---\nname: test\n---\n{}中", "x".repeat(65516)),
        )
        .unwrap();
        let prefix = read_file_prefix_at(path.to_str().unwrap(), &state).unwrap();
        assert!(prefix.len() <= 65536);
        assert!(prefix.starts_with("---\nname: test\n---\n"));
        // 截断不能把半个多字节字符或不完整的末行作为有效元数据返回。
        assert!(prefix.ends_with('\n'));
        fs::write(&path, [0xff, 0xfe, 0x61, 0]).unwrap();
        assert!(read_file_prefix_at(path.to_str().unwrap(), &state).is_err());
        cleanup_test_directory(&root);
    }

    #[test]
    fn read_file_prefix_ignores_non_utf8_body_but_keeps_metadata_strict() {
        let root = create_test_directory("prefix-body-encoding");
        let path = root.join("note.md");
        let state = SecurityState {
            allowed_paths: Mutex::new(vec![AllowedPathEntry {
                path: fs::canonicalize(&root).unwrap(),
                recursive: true,
            }]),
        };
        fs::write(&path, [0xc4, 0xe3, 0xba, 0xc3]).unwrap();
        assert_eq!(
            read_file_prefix_at(path.to_str().unwrap(), &state).unwrap(),
            ""
        );
        let header = b"---\nmozi_blog_id: original\n---\n";
        fs::write(
            &path,
            [header.as_slice(), &[0xc4, 0xe3, 0xba, 0xc3]].concat(),
        )
        .unwrap();
        assert_eq!(
            read_file_prefix_at(path.to_str().unwrap(), &state).unwrap(),
            String::from_utf8(header.to_vec()).unwrap()
        );
        fs::write(
            &path,
            [b"---\nname: ".as_slice(), &[0xff], b"\n---\n"].concat(),
        )
        .unwrap();
        assert!(read_file_prefix_at(path.to_str().unwrap(), &state).is_err());
        cleanup_test_directory(&root);
    }

    #[test]
    fn read_file_prefix_rejects_unauthorized_paths_and_nonfiles() {
        let root = create_test_directory("prefix-scope");
        let vault = root.join("vault");
        fs::create_dir(&vault).unwrap();
        let outside = root.join("outside.md");
        fs::write(&outside, "secret").unwrap();
        let state = SecurityState {
            allowed_paths: Mutex::new(vec![AllowedPathEntry {
                path: fs::canonicalize(&vault).unwrap(),
                recursive: true,
            }]),
        };
        assert!(read_file_prefix_at(outside.to_str().unwrap(), &state).is_err());
        assert!(read_file_prefix_at(vault.to_str().unwrap(), &state).is_err());
        #[cfg(unix)]
        {
            use std::os::unix::fs::symlink;
            let link = vault.join("outside.md");
            symlink(&outside, &link).unwrap();
            assert!(read_file_prefix_at(link.to_str().unwrap(), &state).is_err());
            use std::ffi::CString;
            use std::os::unix::ffi::OsStrExt;
            let fifo = vault.join("pipe.md");
            let name = CString::new(fifo.as_os_str().as_bytes()).unwrap();
            assert_eq!(unsafe { libc::mkfifo(name.as_ptr(), 0o600) }, 0);
            assert!(read_file_prefix_at(fifo.to_str().unwrap(), &state).is_err());
        }
        cleanup_test_directory(&root);
    }
    #[test]
    fn delete_path_regular_entries_keeps_the_authorized_boundary() {
        let temp_dir = create_test_directory("delete-regular");
        let allowed = temp_dir.join("vault");
        fs::create_dir(&allowed).expect("create vault");
        let note = allowed.join("note.md");
        fs::write(&note, "delete me").expect("write note");
        let folder = allowed.join("folder");
        fs::create_dir(&folder).expect("create folder");
        fs::write(folder.join("nested.md"), "delete nested").expect("write nested");
        let outside = temp_dir.join("outside.md");
        fs::write(&outside, "keep outside").expect("write outside");
        let state = SecurityState {
            allowed_paths: Mutex::new(vec![AllowedPathEntry {
                path: fs::canonicalize(&allowed).expect("canonical vault"),
                recursive: true,
            }]),
        };
        delete_path_recursively_at(note.to_str().expect("note path"), &state).expect("delete file");
        delete_path_recursively_at(folder.to_str().expect("folder path"), &state)
            .expect("delete folder");
        assert!(!note.exists());
        assert!(!folder.exists());
        assert!(
            delete_path_recursively_at(outside.to_str().expect("outside path"), &state).is_err()
        );
        assert!(outside.exists());
        cleanup_test_directory(&temp_dir);
    }

    #[cfg(unix)]
    #[test]
    fn delete_path_symlink_removes_only_the_link() {
        use std::os::unix::fs::symlink;
        let temp_dir = create_test_directory("delete-symlink");
        let target = temp_dir.join("important.md");
        let link = temp_dir.join("alias.md");
        fs::write(&target, "keep original").expect("write target");
        symlink(&target, &link).expect("create link");
        let state = SecurityState {
            allowed_paths: Mutex::new(vec![AllowedPathEntry {
                path: fs::canonicalize(&temp_dir).expect("canonical root"),
                recursive: true,
            }]),
        };

        delete_path_recursively_at(link.to_str().expect("link path"), &state).expect("delete link");

        assert_eq!(
            fs::read_to_string(&target).expect("target survives"),
            "keep original"
        );
        assert!(fs::symlink_metadata(&link).is_err());
        cleanup_test_directory(&temp_dir);
    }

    #[cfg(unix)]
    #[test]
    fn delete_path_symlink_can_remove_dangling_and_outside_links() {
        use std::os::unix::fs::symlink;
        let temp_dir = create_test_directory("delete-outside-symlink");
        let allowed = temp_dir.join("vault");
        fs::create_dir(&allowed).expect("create vault");
        let outside = temp_dir.join("outside.md");
        fs::write(&outside, "keep outside").expect("write outside");
        let state = SecurityState {
            allowed_paths: Mutex::new(vec![AllowedPathEntry {
                path: fs::canonicalize(&allowed).expect("canonical vault"),
                recursive: true,
            }]),
        };
        for (name, target) in [
            ("outside.md", outside.clone()),
            ("dangling.md", temp_dir.join("missing")),
        ] {
            let link = allowed.join(name);
            symlink(target, &link).expect("create link");
            delete_path_recursively_at(link.to_str().expect("link path"), &state)
                .expect("delete link");
            assert!(fs::symlink_metadata(&link).is_err());
        }
        assert_eq!(
            fs::read_to_string(&outside).expect("outside survives"),
            "keep outside"
        );
        cleanup_test_directory(&temp_dir);
    }

    #[cfg(unix)]
    #[test]
    fn delete_path_directory_symlink_preserves_its_target_contents() {
        use std::os::unix::fs::symlink;
        let temp_dir = create_test_directory("delete-directory-symlink");
        let target = temp_dir.join("notes");
        fs::create_dir(&target).expect("create target");
        fs::write(target.join("note.md"), "keep note").expect("write note");
        let link = temp_dir.join("alias");
        symlink(&target, &link).expect("create directory link");
        let state = SecurityState {
            allowed_paths: Mutex::new(vec![AllowedPathEntry {
                path: fs::canonicalize(&temp_dir).expect("canonical root"),
                recursive: true,
            }]),
        };
        delete_path_recursively_at(link.to_str().expect("link path"), &state).expect("delete link");
        assert_eq!(
            fs::read_to_string(target.join("note.md")).expect("note survives"),
            "keep note"
        );
        assert!(fs::symlink_metadata(&link).is_err());
        cleanup_test_directory(&temp_dir);
    }

    #[test]
    fn opened_file_paths_from_args_resolves_relative_markdown_paths() {
        let temp_dir = create_test_directory("opened-file-args");
        let note_path = temp_dir.join("note.md");
        let text_path = temp_dir.join("note.txt");
        fs::write(&note_path, "# note\n").expect("write note");
        fs::write(&text_path, "plain text\n").expect("write text");

        let paths = opened_file_paths_from_args(
            &[
                "note.md".to_string(),
                "note.txt".to_string(),
                "--flag".to_string(),
            ],
            temp_dir.to_str().expect("temp dir path"),
        );

        assert_eq!(
            paths,
            vec![fs::canonicalize(&note_path)
                .expect("canonical note path")
                .to_string_lossy()
                .into_owned()]
        );

        cleanup_test_directory(&temp_dir);
    }

    #[test]
    fn opened_file_paths_from_args_preserves_unicode_and_spaces() {
        let temp_dir = create_test_directory("opened-file-unicode");
        let note_path = temp_dir.join("中文 空格 note.md");
        fs::write(&note_path, "# Unicode\\n").expect("write unicode note");
        let paths = opened_file_paths_from_args(
            &[note_path.to_string_lossy().into_owned()],
            temp_dir.to_str().expect("temp dir"),
        );
        assert_eq!(
            paths,
            vec![fs::canonicalize(&note_path)
                .expect("canonical note path")
                .to_string_lossy()
                .into_owned()]
        );
        cleanup_test_directory(&temp_dir);
    }

    #[cfg(target_os = "windows")]
    #[test]
    fn opened_file_arg_path_preserves_native_windows_absolute_paths() {
        let cwd = Path::new(r"D:\workspace");
        for arg in [
            r"C:\文档\空 格.md",
            r"C:/文档/空 格.md",
            r"\\server\share\空 格.md",
            r"\\?\C:\文档\空 格.md",
            r"\\?\UNC\server\share\空 格.md",
        ] {
            assert_eq!(opened_file_arg_path(arg, cwd), Some(PathBuf::from(arg)));
        }
    }

    #[test]
    fn opened_file_paths_from_args_accepts_file_urls_but_not_other_urls() {
        let temp_dir = create_test_directory("opened-file-arg-url");
        let note_path = temp_dir.join("中文 空格 note.markdown");
        fs::write(&note_path, "# note\n").expect("write note");
        let file_url = tauri::Url::from_file_path(&note_path).expect("file url");

        let paths = opened_file_paths_from_args(
            &[
                "https://example.com/note.md".to_string(),
                file_url.to_string(),
            ],
            temp_dir.to_str().expect("temp dir"),
        );

        assert_eq!(
            paths,
            vec![fs::canonicalize(&note_path)
                .expect("canonical note path")
                .to_string_lossy()
                .into_owned()]
        );
        assert!(opened_file_arg_path("https://example.com/note.md", &temp_dir).is_none());

        cleanup_test_directory(&temp_dir);
    }

    #[test]
    fn opened_file_paths_from_urls_accepts_file_urls() {
        let temp_dir = create_test_directory("opened-file-url");
        let note_path = temp_dir.join("note.markdown");
        fs::write(&note_path, "# note\n").expect("write note");
        let url = tauri::Url::from_file_path(&note_path).expect("file url");

        let paths = opened_file_paths_from_urls(&[url]);

        assert_eq!(
            paths,
            vec![fs::canonicalize(&note_path)
                .expect("canonical note path")
                .to_string_lossy()
                .into_owned()]
        );

        cleanup_test_directory(&temp_dir);
    }

    #[test]
    fn window_state_plugin_is_registered_and_linked() {
        use tauri_plugin_window_state::StateFlags;
        let src = include_str!("lib.rs");
        assert!(
            src.contains("tauri_plugin_window_state::Builder::default()"),
            "window-state plugin must be registered on the Tauri builder"
        );
        assert!(
            src.contains("save_window_state"),
            "CloseRequested path must flush window state explicitly"
        );
        let flags = StateFlags::all();
        assert!(flags.contains(StateFlags::SIZE));
        assert!(flags.contains(StateFlags::POSITION));
    }

    #[test]
    fn startup_restores_logical_size_independently_of_monitor_scale() {
        assert_eq!(
            resolve_startup_window_size(Some((2400.0, 1600.0)), 1.0, Some((1200.0, 800.0))),
            (1200.0, 800.0)
        );
        assert_eq!(
            resolve_startup_window_size(Some((1000.0, 700.0)), 2.0, Some((2000.0, 1400.0))),
            (2000.0, 1400.0)
        );
        assert_eq!(
            resolve_startup_window_size(Some((1000.0, 700.0)), 2.0, Some((0.0, f64::NAN))),
            (1000.0, 700.0)
        );
    }

    #[test]
    fn restored_window_fits_the_current_monitor_work_area() {
        assert_eq!(
            fit_window_size_to_work_area((2400.0, 1600.0), (1440.0, 870.0)),
            (1440.0, 870.0)
        );
        assert_eq!(
            fit_window_size_to_work_area((1200.0, 800.0), (1920.0, 1040.0)),
            (1200.0, 800.0)
        );
        assert_eq!(
            fit_window_size_to_work_area((1200.0, 800.0), (800.0, 600.0)),
            (800.0, 600.0)
        );
    }

    #[test]
    fn restored_window_position_keeps_the_entire_frame_visible() {
        assert_eq!(
            fit_window_position_to_work_area((1700, 100), (1200, 800), (0, 24), (1920, 1016)),
            (720, 100)
        );
        assert_eq!(
            fit_window_position_to_work_area((2400, -800), (1200, 800), (0, 24), (1920, 1016)),
            (720, 24)
        );
        assert_eq!(
            fit_window_position_to_work_area((-1700, 100), (1200, 800), (-1920, 24), (1920, 1016)),
            (-1700, 100)
        );
        assert_eq!(
            fit_window_position_to_work_area((-500, 500), (1200, 800), (-1920, 24), (1920, 1016)),
            (-1200, 240)
        );
    }

    #[test]
    fn resolve_file_window_size_uses_defaults_when_main_size_is_missing() {
        assert_eq!(
            resolve_file_window_size(None),
            (DEFAULT_WINDOW_WIDTH, DEFAULT_WINDOW_HEIGHT)
        );
        assert_eq!(
            resolve_file_window_size(Some((0.0, 100.0))),
            (DEFAULT_WINDOW_WIDTH, DEFAULT_WINDOW_HEIGHT)
        );
    }

    #[test]
    fn checked_write_rejects_newer_saved_content_and_missing_files() {
        let dir = create_test_directory("checked-write-conflict");
        let target = dir.join("note.md");
        fs::write(&target, "new paragraph [[old]]").unwrap();
        assert!(!write_text_file_checked_at(&target, "old [[new]]", Some("old [[old]]")).unwrap());
        assert_eq!(fs::read_to_string(&target).unwrap(), "new paragraph [[old]]");
        assert!(!write_text_file_checked_at(&dir.join("missing.md"), "new", Some("old")).unwrap());
        assert!(!dir.join("missing.md").exists());
        cleanup_test_directory(&dir);
    }

    #[test]
    fn checked_write_accepts_editor_normalized_bom_and_line_endings() {
        let dir = create_test_directory("checked-write-format");
        let target = dir.join("note.md");
        fs::write(&target, "\u{feff}first\r\nsecond\rthird").unwrap();
        assert!(write_text_file_checked_at(&target, "replacement", Some("first\nsecond\nthird")).unwrap());
        assert_eq!(fs::read_to_string(&target).unwrap(), "replacement");
        assert!(write_text_file_checked_at(&target, "manual save", None).unwrap());
        assert_eq!(fs::read_to_string(&target).unwrap(), "manual save");
        cleanup_test_directory(&dir);
    }

    #[test]
    fn concurrent_checked_writes_have_only_one_winner() {
        use std::sync::{Arc, Barrier};
        let dir = create_test_directory("checked-write-concurrent");
        let target = dir.join("note.md");
        fs::write(&target, "baseline").unwrap();
        let barrier = Arc::new(Barrier::new(2));
        let workers: Vec<_> = ["first", "second"].into_iter().map(|content| {
            let target = target.clone();
            let barrier = barrier.clone();
            std::thread::spawn(move || {
                barrier.wait();
                write_text_file_checked_at(&target, content, Some("baseline")).unwrap()
            })
        }).collect();
        let wins = workers.into_iter().map(|worker| worker.join().unwrap()).filter(|won| *won).count();
        assert_eq!(wins, 1);
        let saved = fs::read_to_string(&target).unwrap();
        assert!(saved == "first" || saved == "second");
        cleanup_test_directory(&dir);
    }

    #[test]
    fn write_text_file_atomic_at_writes_content_and_leaves_no_tmp() {
        let temp_dir = create_test_directory("atomic-write");
        let target = temp_dir.join("note.md");

        write_text_file_atomic_at(&target, "# hello\n").expect("atomic write");

        let written = fs::read_to_string(&target).expect("read written file");
        assert_eq!(written, "# hello\n");

        let leftover_tmp = fs::read_dir(&temp_dir)
            .expect("read temp dir")
            .filter_map(|entry| entry.ok())
            .any(|entry| entry.file_name().to_string_lossy().contains(".tmp-"));
        assert!(
            !leftover_tmp,
            "temporary file should be removed after rename"
        );

        cleanup_test_directory(&temp_dir);
    }

    #[cfg(unix)]
    #[test]
    fn write_text_file_atomic_at_preserves_private_permissions() {
        use std::os::unix::fs::PermissionsExt;

        let temp_dir = create_test_directory("atomic-write-private");
        let target = temp_dir.join("note.md");
        fs::write(&target, "private note").expect("write original");
        fs::set_permissions(&target, fs::Permissions::from_mode(0o600)).expect("private permissions");

        write_text_file_atomic_at(&target, "updated private note").expect("save private note");

        assert_eq!(fs::read_to_string(&target).unwrap(), "updated private note");
        assert_eq!(
            fs::metadata(&target).unwrap().permissions().mode() & 0o777,
            0o600
        );
        assert_eq!(fs::read_dir(&temp_dir).unwrap().count(), 1);
        cleanup_test_directory(&temp_dir);
    }

    #[test]
    fn write_text_file_atomic_at_rejects_readonly_targets_without_replacing_content() {
        let temp_dir = create_test_directory("atomic-write-readonly");
        let target = temp_dir.join("note.md");
        fs::write(&target, "read-only note").expect("write original");
        let original_permissions = fs::metadata(&target).unwrap().permissions();
        let mut readonly_permissions = original_permissions.clone();
        readonly_permissions.set_readonly(true);
        fs::set_permissions(&target, readonly_permissions).expect("read-only permissions");

        let result = write_text_file_atomic_at(&target, "must not overwrite");

        assert!(result.is_err(), "原子替换不能绕过只读文件保护");
        assert_eq!(fs::read_to_string(&target).unwrap(), "read-only note");
        assert!(fs::metadata(&target).unwrap().permissions().readonly());
        assert_eq!(fs::read_dir(&temp_dir).unwrap().count(), 1);
        fs::set_permissions(&target, original_permissions).expect("restore fixture permissions");
        cleanup_test_directory(&temp_dir);
    }

    #[test]
    fn app_exit_uses_exactly_one_available_coordinator() {
        assert_eq!(exit_coordinator_label(&["win-b".into(), "main".into(), "file-a".into()]), Some("main"));
        assert_eq!(exit_coordinator_label(&["win-b".into(), "file-a".into()]), Some("file-a"));
        assert_eq!(exit_coordinator_label(&[tasks::TRAY_WINDOW_LABEL.into(), "win-b".into()]), Some("win-b"));
        assert_eq!(exit_coordinator_label(&[tasks::TRAY_WINDOW_LABEL.into()]), None);
        assert_eq!(exit_coordinator_label(&[]), None);
    }

    #[test]
    fn close_commands_destroy_only_the_requested_window_without_a_shared_bypass() {
        let src = include_str!("lib.rs").split("#[cfg(test)]").next().expect("implementation");
        assert!(src.contains("force_close_window,"));
        assert!(src.contains("force_exit_app"));
        assert!(src.contains("window.destroy()"));
        assert!(!src.contains("ALLOW_NEXT_WINDOW_CLOSE"));
        assert!(!src.contains("allow_next_window_close"));
    }

    #[test]
    fn resolve_file_window_size_clamps_tiny_main_window_sizes() {
        assert_eq!(
            resolve_file_window_size(Some((400.0, 300.0))),
            (MIN_WINDOW_WIDTH, MIN_WINDOW_HEIGHT)
        );
        assert_eq!(
            resolve_file_window_size(Some((1400.0, 900.0))),
            (1400.0, 900.0)
        );
    }

    #[test]
    fn resolve_enforced_window_size_keeps_usable_logical_sizes() {
        assert_eq!(
            resolve_enforced_window_size(Some((1400.0, 900.0)), 2.0, None),
            (1400.0, 900.0)
        );
        assert_eq!(
            resolve_enforced_window_size(Some((960.0, 640.0)), 1.0, None),
            (MIN_WINDOW_WIDTH, MIN_WINDOW_HEIGHT)
        );
    }

    #[test]
    fn resolve_enforced_window_size_recovers_physical_restore_on_retina() {
        // window-state saved 1200×800 physical on a 1× display, then restored
        // that PhysicalSize onto a 2× display → 600×400 logical.
        assert_eq!(
            resolve_enforced_window_size(Some((600.0, 400.0)), 2.0, None),
            (1200.0, 800.0)
        );
        assert_eq!(
            resolve_enforced_window_size(Some((400.0, 800.0 / 3.0)), 3.0, None),
            (1200.0, 800.0)
        );
    }

    #[test]
    fn resolve_enforced_window_size_defaults_when_size_is_genuinely_tiny() {
        assert_eq!(
            resolve_enforced_window_size(None, 1.0, None),
            (DEFAULT_WINDOW_WIDTH, DEFAULT_WINDOW_HEIGHT)
        );
        assert_eq!(
            resolve_enforced_window_size(Some((400.0, 300.0)), 1.0, None),
            (DEFAULT_WINDOW_WIDTH, DEFAULT_WINDOW_HEIGHT)
        );
        assert_eq!(
            resolve_enforced_window_size(Some((400.0, 300.0)), 2.0, None),
            (DEFAULT_WINDOW_WIDTH, DEFAULT_WINDOW_HEIGHT)
        );
        assert_eq!(
            resolve_enforced_window_size(
                Some((400.0, 300.0)),
                1.0,
                Some((DEFAULT_WINDOW_WIDTH, DEFAULT_WINDOW_HEIGHT))
            ),
            (DEFAULT_WINDOW_WIDTH, DEFAULT_WINDOW_HEIGHT)
        );
    }

    #[test]
    fn resolve_scale_change_logical_size_keeps_last_good_size() {
        assert_eq!(
            resolve_scale_change_logical_size(Some((1200.0, 800.0)), 2.0, 1200, 800),
            (1200.0, 800.0)
        );
        assert_eq!(
            resolve_scale_change_logical_size(Some((1400.0, 900.0)), 1.0, 2800, 1800),
            (1400.0, 900.0)
        );
        assert_eq!(
            resolve_scale_change_logical_size(None, 2.0, 2400, 1600),
            (1200.0, 800.0)
        );
        assert_eq!(
            resolve_scale_change_logical_size(None, 2.0, 800, 600),
            (DEFAULT_WINDOW_WIDTH, DEFAULT_WINDOW_HEIGHT)
        );
    }

    #[test]
    fn is_usable_logical_window_size_rejects_sidebar_clipping_widths() {
        assert!(!is_usable_logical_window_size(400.0, 300.0));
        assert!(!is_usable_logical_window_size(767.0, 640.0));
        assert!(is_usable_logical_window_size(960.0, 640.0));
    }

    #[test]
    fn physical_pixels_kept_across_scale_detects_2x_to_1x_blowup() {
        assert!(is_physical_pixels_kept_across_scale(
            (1200.0, 800.0),
            2.0,
            1.0,
            (2400.0, 1600.0),
        ));
        assert!(is_physical_pixels_kept_across_scale(
            (1200.0, 800.0),
            1.0,
            2.0,
            (600.0, 400.0),
        ));
        assert!(!is_physical_pixels_kept_across_scale(
            (1200.0, 800.0),
            2.0,
            1.0,
            (1300.0, 820.0),
        ));
        assert!(!is_physical_pixels_kept_across_scale(
            (1200.0, 800.0),
            2.0,
            2.0,
            (2400.0, 1600.0),
        ));
    }

    #[test]
    fn ignore_resize_after_monitor_move_until_logical_size_matches() {
        let snapshot = WindowSizeSnapshot {
            logical: (1200.0, 800.0),
            scale: 2.0,
            prior_scale: None,
        };
        assert!(should_ignore_resize_after_monitor_move(
            Some(snapshot),
            (2400.0, 1600.0),
            1.0,
        ));
        assert!(!should_ignore_resize_after_monitor_move(
            Some(snapshot),
            (1200.0, 800.0),
            1.0,
        ));

        let after_transition = WindowSizeSnapshot {
            logical: (1200.0, 800.0),
            scale: 1.0,
            prior_scale: Some(2.0),
        };
        assert!(should_ignore_resize_after_monitor_move(
            Some(after_transition),
            (2400.0, 1600.0),
            1.0,
        ));
        assert!(!should_ignore_resize_after_monitor_move(
            Some(after_transition),
            (1400.0, 900.0),
            1.0,
        ));
    }

    #[test]
    fn dpi_monitor_change_ignores_first_reading_and_same_scale() {
        assert!(!is_dpi_monitor_change(None, 2.0));
        assert!(!is_dpi_monitor_change(Some(2.0), 2.0));
        assert!(is_dpi_monitor_change(Some(2.0), 1.0));
        assert!(is_dpi_monitor_change(Some(1.0), 2.0));
    }

    fn create_test_directory(prefix: &str) -> PathBuf {
        let mut path = std::env::temp_dir();
        let unique = TEST_DIR_COUNTER.fetch_add(1, Ordering::Relaxed);
        path.push(format!(
            "markdown-press-{}-{}-{}",
            prefix,
            std::process::id(),
            unique
        ));

        if path.exists() {
            fs::remove_dir_all(&path).expect("cleanup existing test dir");
        }

        fs::create_dir_all(&path).expect("create test dir");
        path
    }

    fn cleanup_test_directory(path: &Path) {
        if path.exists() {
            fs::remove_dir_all(path).expect("cleanup test dir");
        }
    }
}
