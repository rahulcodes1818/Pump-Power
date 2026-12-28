// Pump Power native shell (Tauri 2): one Rust codebase for Windows,
// macOS, Android and iOS. Business logic stays in the reused React client
// + the existing server action contract; this shell provides genuine OS
// integration: local SQLite, native file dialogs/filesystem, OS
// notifications, external-link opening and a persistent settings store.

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let builder = tauri::Builder::default()
        .plugin(tauri_plugin_sql::Builder::default().build())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_store::Builder::default().build())
        .plugin(tauri_plugin_process::init());
    // Auto-update (desktop only): checks the signed GitHub Release
    // latest.json from tauri.conf.json plugins.updater; the frontend
    // triggers check/download_and_install and relaunches. Android/iOS
    // update through the store / user-confirmed install instead.
    #[cfg(desktop)]
    let builder = builder.plugin(tauri_plugin_updater::Builder::new().build());
    builder
        .run(tauri::generate_context!())
        .expect("error while running Pump Power");
}
