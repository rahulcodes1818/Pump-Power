// Pump Power native shell (Tauri 2): one Rust codebase for Windows,
// macOS, Android and iOS. Business logic stays in the reused React client
// + the existing server action contract; this shell provides genuine OS
// integration: local SQLite, native file dialogs/filesystem, OS
// notifications, external-link opening and a persistent settings store.

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_sql::Builder::default().build())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_store::Builder::default().build())
        .plugin(tauri_plugin_process::init())
        .run(tauri::generate_context!())
        .expect("error while running Pump Power");
}
