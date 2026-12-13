mod auth;
mod commands;
mod download;
mod installer;
mod instances;
mod lan;
mod launcher;
mod logs;
mod mods;
mod model;
mod paths;
mod presets;
mod screenshots;
mod store;
mod system;
mod updater;
mod upnp;
mod versions;

use tauri::Emitter;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .setup(|app| {
            paths::ensure_all();
            // Warm the static system info so light metrics work immediately.
            tauri::async_runtime::spawn(async {
                let _ = system::get_system_info().await;
            });
            // Live metrics ticker for the dashboard / optimizer.
            let handle = app.handle().clone();
            tauri::async_runtime::spawn(async move {
                loop {
                    tokio::time::sleep(std::time::Duration::from_secs(3)).await;
                    let _ = system::detect_java(false).await;
                    let metrics = system::get_light_metrics();
                    let _ = handle.emit("metrics", metrics);
                }
            });

            if std::env::var("CLAUDEMINE_SMOKE").is_ok() {
                let handle = app.handle().clone();
                tauri::async_runtime::spawn(async move {
                    println!("SMOKE_START");
                    let versions_count = versions::list_versions(false).await.map(|x| x.len()).unwrap_or(0);
                    println!("SMOKE versions={versions_count}");
                    let sys = system::get_system_info().await;
                    println!(
                        "SMOKE cpu=\"{}\" gpu=\"{}\" ram_mb={} disks={} java={}",
                        sys.cpu.model,
                        sys.gpu.first().map(|g| g.model.clone()).unwrap_or_default(),
                        sys.memory.total_mb,
                        sys.disks.len(),
                        sys.java.detected.len()
                    );
                    let q = mods::ModSearchQuery {
                        query: "sodium".into(),
                        mc_version: Some("1.20.1".into()),
                        loader: Some("fabric".into()),
                        limit: Some(3),
                        ..Default::default()
                    };
                    let hits = mods::search(&q).await.map(|x| x.len()).unwrap_or(0);
                    println!("SMOKE mods={hits}");
                    println!("SMOKE presets={}", presets::list().len());
                    if let Some(c) = presets::list().into_iter().find(|p| p.id == "comfort") {
                        println!(
                            "SMOKE comfort mods={} shaders={} resources={} mc={:?} src={:?}",
                            c.mods.len(),
                            c.shaderpacks.len(),
                            c.resourcepacks.len(),
                            c.mc_version,
                            c.source_dir
                        );
                    }
                    let s = commands::settings_snapshot();
                    println!("SMOKE settings_java={:?}", s.java_path);
                    let jmajors: Vec<u32> = sys.java.detected.iter().map(|j| j.major).collect();
                    println!("SMOKE java_majors={:?}", jmajors);
                    println!("SMOKE_DONE");
                    handle.exit(0);
                });
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::app_info,
            commands::app_minimize,
            commands::app_maximize,
            commands::app_close,
            commands::app_open_external,
            commands::app_open_path,
            commands::app_reveal_path,
            commands::app_pick_directory,
            commands::app_pick_file,
            commands::app_save_file,
            commands::app_check_updates,
            commands::app_changelog,
            commands::settings_get,
            commands::settings_set,
            commands::accounts_list,
            commands::accounts_get_default,
            commands::accounts_add_offline,
            commands::accounts_ms_start,
            commands::accounts_ms_poll,
            commands::accounts_ms_cancel,
            commands::accounts_remove,
            commands::accounts_set_default,
            commands::accounts_refresh,
            commands::versions_list,
            commands::versions_loaders,
            commands::install_start,
            commands::install_pause,
            commands::install_resume,
            commands::install_cancel,
            commands::install_active,
            commands::install_verify,
            commands::install_repair,
            commands::instances_list,
            commands::instances_create,
            commands::instances_update,
            commands::instances_remove,
            commands::instances_duplicate,
            commands::instances_rename,
            commands::instances_export,
            commands::instances_import,
            commands::instances_launch,
            commands::instances_running,
            commands::instances_kill,
            commands::instances_add_local_folder,
            commands::mods_search,
            commands::mods_project,
            commands::mods_versions,
            commands::mods_install,
            commands::mods_uninstall,
            commands::mods_toggle,
            commands::mods_conflicts,
            commands::mods_presets,
            commands::mods_install_preset,
            commands::mods_install_local_preset,
            commands::lan_scan_start,
            commands::lan_scan_stop,
            commands::lan_detect,
            commands::lan_host,
            commands::lan_join,
            commands::lan_leave,
            commands::lan_get_room,
            commands::system_info,
            commands::system_metrics,
            commands::system_java,
            commands::system_recommend,
            commands::system_cleanup,
            commands::logs_list,
            commands::logs_read,
            commands::logs_analyze,
            commands::logs_clear,
            commands::screenshots_list,
            commands::screenshots_open_folder,
            commands::screenshots_reveal,
        ])
        .run(tauri::generate_context!())
        .expect("error while running CLAUDEMINE");
}
