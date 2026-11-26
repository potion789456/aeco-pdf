use std::sync::Mutex;

/// The PDF this window was launched with (double-click in Explorer / "Open with…").
struct LaunchFile(Mutex<Option<String>>);

/// Returns the launch file once; the web side reads it with `invoke("opened_file")`.
#[tauri::command]
fn opened_file(state: tauri::State<LaunchFile>) -> Option<String> {
    state.0.lock().ok().and_then(|mut f| f.take())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let launch = std::env::args()
        .skip(1)
        .find(|a| a.to_lowercase().ends_with(".pdf"));

    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .manage(LaunchFile(Mutex::new(launch)))
        .invoke_handler(tauri::generate_handler![opened_file])
        .run(tauri::generate_context!())
        .expect("error while running AECO PDF");
}
