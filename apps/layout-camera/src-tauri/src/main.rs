#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    #[cfg(desktop)]
    let builder = tauri::Builder::default().plugin(
        tauri_plugin_single_instance::init(|_app, _args, _cwd| {})
    );

    #[cfg(not(desktop))]
    let builder = tauri::Builder::default();

    builder
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_deep_link::init())
        .run(tauri::generate_context!())
        .expect("Não foi possível iniciar a Câmera do Layout");
}
