use crate::auth;
use crate::download::DownloadControl;
use crate::installer::{self, InstallCtx};
use crate::model::*;
use crate::paths::{self, now_ms};
use crate::store::Store;
use crate::{instances, launcher, lan, logs, mods, presets, screenshots, system, updater, versions};
use serde::Serialize;
use serde_json::{json, Value};
use std::collections::HashMap;
use std::sync::{Arc, LazyLock, Mutex};
use tauri::{AppHandle, Emitter};
use tauri_plugin_dialog::DialogExt;
use tauri_plugin_opener::OpenerExt;

pub static STORE: LazyLock<Mutex<Store>> = LazyLock::new(|| Mutex::new(Store::load()));

pub struct InstallTask {
    pub control: DownloadControl,
    pub progress: InstallProgress,
}

pub static INSTALLS: LazyLock<Mutex<HashMap<String, InstallTask>>> = LazyLock::new(|| Mutex::new(HashMap::new()));

pub fn settings_snapshot() -> AppSettings {
    STORE.lock().unwrap().settings().clone()
}

fn upsert_account(account: Account, tokens: Option<TokenBundle>) {
    let mut store = STORE.lock().unwrap();
    store.data.accounts.retain(|a| a.account.id != account.id);
    store.data.accounts.insert(0, StoredAccount { account: account.clone(), tokens });
    store.data.default_account_id = Some(account.id.clone());
    store.save();
}

fn write_back_account(id: &str, account: Account, tokens: TokenBundle) {
    let mut store = STORE.lock().unwrap();
    if let Some(i) = store.data.accounts.iter().position(|a| a.account.id == id) {
        store.data.accounts[i] = StoredAccount { account, tokens: Some(tokens) };
    } else {
        store.data.accounts.insert(0, StoredAccount { account, tokens: Some(tokens) });
    }
    store.save();
}

/// Resolve a valid Minecraft access token, refreshing if needed (no lock held across await).
async fn resolve_access_token(id: &str) -> Result<String, String> {
    let (kind, tokens) = {
        let store = STORE.lock().unwrap();
        let a = auth::find(&store, id).ok_or("Аккаунт не найден")?;
        (a.account.kind.clone(), a.tokens.clone())
    };
    if kind == "offline" {
        return Ok("0".into());
    }
    let tokens = tokens.ok_or("Токены отсутствуют, войдите заново")?;
    let skew = 5 * 60 * 1000;
    if !tokens.mc_access_token.is_empty() && tokens.mc_expires_at - skew > now_ms() {
        return Ok(tokens.mc_access_token);
    }
    let refresh = tokens.ms_refresh_token.ok_or("Сессия истекла, войдите заново")?;
    let (account, new_tokens) = auth::refresh_tokens(&refresh).await?;
    write_back_account(id, account, new_tokens.clone());
    Ok(new_tokens.mc_access_token)
}

fn persist_mods(instance_id: &str, new_mods: Vec<InstalledMod>) {
    let mut store = STORE.lock().unwrap();
    if let Some(inst) = store.data.instances.iter_mut().find(|i| i.id == instance_id) {
        for m in new_mods {
            inst.mods.retain(|x| x.id != m.id);
            inst.mods.push(m);
        }
        inst.updated_at = now_ms();
    }
    store.save();
}

fn notify(app: &AppHandle, kind: &str, title: &str, message: &str) {
    let _ = app.emit(
        "notification",
        json!({ "id": uuid::Uuid::new_v4().to_string(), "kind": kind, "title": title, "message": message, "at": now_ms() }),
    );
}

// ---------------------------------------------------------------------------
// App
// ---------------------------------------------------------------------------
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AppInfo {
    name: String,
    version: String,
    electron: String,
    node: String,
    chrome: String,
    platform: String,
    is_dev: bool,
    user_data: String,
}

#[tauri::command]
pub fn app_info() -> AppInfo {
    AppInfo {
        name: "CLAUDEMINE".into(),
        version: env!("CARGO_PKG_VERSION").into(),
        electron: tauri::VERSION.into(),
        node: "tauri".into(),
        chrome: "webview2".into(),
        platform: "win32".into(),
        is_dev: cfg!(debug_assertions),
        user_data: paths::user_data().to_string_lossy().to_string(),
    }
}

#[tauri::command]
pub fn app_minimize(window: tauri::Window) {
    let _ = window.minimize();
}
#[tauri::command]
pub fn app_maximize(window: tauri::Window) {
    if window.is_maximized().unwrap_or(false) {
        let _ = window.unmaximize();
    } else {
        let _ = window.maximize();
    }
}
#[tauri::command]
pub fn app_close(window: tauri::Window) {
    let _ = window.close();
}
#[tauri::command]
pub fn app_open_external(app: AppHandle, url: String) {
    if url.starts_with("http://") || url.starts_with("https://") {
        let _ = app.opener().open_url(url, None::<&str>);
    }
}
#[tauri::command]
pub fn app_open_path(app: AppHandle, path: String) {
    let _ = app.opener().open_path(path, None::<&str>);
}
#[tauri::command]
pub fn app_reveal_path(app: AppHandle, path: String) {
    let _ = app.opener().reveal_item_in_dir(path);
}
#[tauri::command]
pub async fn app_pick_directory(app: AppHandle, title: Option<String>, default_path: Option<String>) -> Option<String> {
    let mut builder = app.dialog().file();
    if let Some(t) = title {
        builder = builder.set_title(t);
    }
    if let Some(d) = default_path.or_else(|| Some(settings_snapshot().install_root.clone())) {
        builder = builder.set_directory(d);
    }
    builder.blocking_pick_folder().map(|p| p.to_string())
}
#[tauri::command]
pub async fn app_pick_file(app: AppHandle, filters: Option<Value>) -> Option<String> {
    let mut builder = app.dialog().file();
    if let Some(arr) = filters.as_ref().and_then(|f| f.as_array()) {
        for f in arr {
            let name = f.get("name").and_then(|v| v.as_str()).unwrap_or("Все файлы");
            let exts: Vec<String> = f
                .get("extensions")
                .and_then(|v| v.as_array())
                .map(|a| a.iter().filter_map(|x| x.as_str().map(|s| s.to_string())).collect())
                .unwrap_or_default();
            let ext_refs: Vec<&str> = exts.iter().map(|s| s.as_str()).collect();
            builder = builder.add_filter(name, &ext_refs);
        }
    }
    builder.blocking_pick_file().map(|p| p.to_string())
}
#[tauri::command]
pub async fn app_save_file(app: AppHandle, default_name: Option<String>) -> Option<String> {
    let mut builder = app.dialog().file();
    if let Some(d) = default_name {
        builder = builder.set_file_name(d);
    }
    builder.blocking_save_file().map(|p| p.to_string())
}
#[tauri::command]
pub async fn app_check_updates() -> Value {
    updater::check().await
}
#[tauri::command]
pub fn app_changelog() -> Value {
    updater::changelog()
}

// ---------------------------------------------------------------------------
// Settings
// ---------------------------------------------------------------------------
#[tauri::command]
pub fn settings_get() -> AppSettings {
    settings_snapshot()
}

#[tauri::command]
pub fn settings_set(patch: Value) -> AppSettings {
    let mut store = STORE.lock().unwrap();
    let mut current = serde_json::to_value(store.data.settings.clone()).unwrap_or(json!({}));
    if let (Some(cur), Some(p)) = (current.as_object_mut(), patch.as_object()) {
        for (k, v) in p {
            cur.insert(k.clone(), v.clone());
        }
    }
    if let Ok(next) = serde_json::from_value::<AppSettings>(current) {
        store.data.settings = next;
    }
    store.save();
    store.data.settings.clone()
}

// ---------------------------------------------------------------------------
// Accounts
// ---------------------------------------------------------------------------
#[tauri::command]
pub fn accounts_list() -> Vec<Account> {
    auth::list(&STORE.lock().unwrap())
}
#[tauri::command]
pub fn accounts_get_default() -> Option<Account> {
    auth::get_default(&STORE.lock().unwrap())
}
#[tauri::command]
pub fn accounts_add_offline(app: AppHandle, username: String) -> Result<Account, String> {
    let acc = auth::add_offline(&mut STORE.lock().unwrap(), &username)?;
    let _ = app.emit("accountsChanged", auth::list(&STORE.lock().unwrap()));
    Ok(acc)
}
#[tauri::command]
pub async fn accounts_ms_start() -> Result<Value, String> {
    let ch = auth::ms_start().await?;
    serde_json::to_value(ch).map_err(|e| e.to_string())
}
#[tauri::command]
pub async fn accounts_ms_poll(app: AppHandle, flow_id: String) -> Result<Option<Account>, String> {
    match auth::ms_poll(&flow_id).await? {
        Some((account, tokens)) => {
            upsert_account(account.clone(), Some(tokens));
            let _ = app.emit("accountsChanged", auth::list(&STORE.lock().unwrap()));
            Ok(Some(account))
        }
        None => Ok(None),
    }
}
#[tauri::command]
pub fn accounts_ms_cancel(flow_id: String) {
    auth::ms_cancel(&flow_id);
}
#[tauri::command]
pub fn accounts_remove(app: AppHandle, id: String) {
    auth::remove(&mut STORE.lock().unwrap(), &id);
    let _ = app.emit("accountsChanged", auth::list(&STORE.lock().unwrap()));
}
#[tauri::command]
pub fn accounts_set_default(app: AppHandle, id: String) {
    auth::set_default(&mut STORE.lock().unwrap(), &id);
    let _ = app.emit("accountsChanged", auth::list(&STORE.lock().unwrap()));
}
#[tauri::command]
pub async fn accounts_refresh(app: AppHandle, id: String) -> Result<Account, String> {
    let refresh_token = {
        let store = STORE.lock().unwrap();
        let a = auth::find(&store, &id).ok_or("Аккаунт не найден")?;
        if a.account.kind != "microsoft" {
            return Err("Можно обновить только Microsoft-аккаунт".into());
        }
        a.tokens.and_then(|t| t.ms_refresh_token).ok_or("Нет refresh-токена")?
    };
    let (account, tokens) = auth::refresh_tokens(&refresh_token).await?;
    write_back_account(&id, account.clone(), tokens);
    let _ = app.emit("accountsChanged", auth::list(&STORE.lock().unwrap()));
    Ok(account)
}

// ---------------------------------------------------------------------------
// Versions
// ---------------------------------------------------------------------------
#[tauri::command]
pub async fn versions_list() -> Result<Vec<McVersion>, String> {
    let show = settings_snapshot().show_snapshots;
    versions::list_versions(show).await
}
#[tauri::command]
pub async fn versions_loaders(kind: String, mc_version: String) -> Result<Vec<LoaderVersionInfo>, String> {
    versions::list_loader_versions(&kind, &mc_version).await
}

// ---------------------------------------------------------------------------
// Install
// ---------------------------------------------------------------------------
#[tauri::command]
pub fn install_start(app: AppHandle, input: Value) -> Result<String, String> {
    let parsed: instances::CreateInstanceInput = serde_json::from_value(input).map_err(|e| e.to_string())?;
    let instance = instances::create(&mut STORE.lock().unwrap(), parsed);
    let task_id = uuid::Uuid::new_v4().to_string();
    let control = DownloadControl::new();
    INSTALLS.lock().unwrap().insert(
        task_id.clone(),
        InstallTask {
            control: DownloadControl { paused: control.paused.clone(), cancelled: control.cancelled.clone() },
            progress: InstallProgress { task_id: task_id.clone(), instance_id: instance.id.clone(), phase: "queued".into(), progress: 0.0, message: "Подготовка...".into(), ..Default::default() },
        },
    );

    let concurrency = settings_snapshot().max_concurrent_downloads.max(1) as usize;
    let app2 = app.clone();
    let task_id2 = task_id.clone();
    tauri::async_runtime::spawn(async move {
        let inst = instance.clone();
        let emit = {
            let app = app2.clone();
            let task_id = task_id2.clone();
            Arc::new(move |p: InstallProgress| {
                if let Some(t) = INSTALLS.lock().unwrap().get_mut(&task_id) {
                    t.progress = p.clone();
                }
                let _ = app.emit("installProgress", p);
            }) as Arc<dyn Fn(InstallProgress) + Send + Sync>
        };
        let log = Arc::new(|_l: String| {}) as Arc<dyn Fn(String) + Send + Sync>;
        let ctx = InstallCtx { task_id: task_id2.clone(), instance_id: inst.id.clone(), control, emit: emit.clone(), log };
        match installer::install_instance(&inst, &ctx, concurrency).await {
            Ok((launch_version, java)) => {
                let managed_root = paths::user_data().join("runtime").to_string_lossy().replace('\\', "/");
                if let Some(i) = STORE.lock().unwrap().data.instances.iter_mut().find(|i| i.id == inst.id) {
                    i.installed = true;
                    i.launch_version = Some(launch_version);
                    // Only pin a launcher-downloaded runtime; never pin a system Java,
                    // so the user's global "Путь к Java" setting keeps priority.
                    if let Some(j) = java {
                        if j.replace('\\', "/").starts_with(&managed_root) {
                            i.java_path = Some(j);
                        }
                    }
                }
                STORE.lock().unwrap().save();
                (emit)(InstallProgress { task_id: task_id2.clone(), instance_id: inst.id.clone(), phase: "done".into(), progress: 1.0, message: "Установка завершена".into(), ..Default::default() });
                notify(&app2, "success", "Установка завершена", &format!("{} готова к запуску.", inst.name));
                let _ = app2.emit("instancesChanged", json!([]));
            }
            Err(e) => {
                let cancelled = e == "cancelled";
                (emit)(InstallProgress {
                    task_id: task_id2.clone(),
                    instance_id: inst.id.clone(),
                    phase: if cancelled { "cancelled".into() } else { "error".into() },
                    progress: 0.0,
                    message: if cancelled { "Установка отменена".into() } else { "Ошибка установки".into() },
                    error: if cancelled { None } else { Some(e.clone()) },
                    ..Default::default()
                });
                if !cancelled {
                    notify(&app2, "error", "Ошибка установки", &e);
                }
                let _ = app2.emit("instancesChanged", json!([]));
            }
        }
        tokio::time::sleep(std::time::Duration::from_secs(6)).await;
        INSTALLS.lock().unwrap().remove(&task_id2);
    });

    Ok(task_id)
}

#[tauri::command]
pub fn install_pause(task_id: String) {
    if let Some(t) = INSTALLS.lock().unwrap().get(&task_id) {
        t.control.pause();
    }
}
#[tauri::command]
pub fn install_resume(task_id: String) {
    if let Some(t) = INSTALLS.lock().unwrap().get(&task_id) {
        t.control.resume();
    }
}
#[tauri::command]
pub fn install_cancel(task_id: String) {
    if let Some(t) = INSTALLS.lock().unwrap().get(&task_id) {
        t.control.cancel();
    }
}
#[tauri::command]
pub fn install_active() -> Vec<InstallProgress> {
    INSTALLS.lock().unwrap().values().map(|t| t.progress.clone()).collect()
}
#[tauri::command]
pub async fn install_verify(instance_id: String, repair: Option<bool>) -> Result<VerifyResult, String> {
    let inst = instances::get(&STORE.lock().unwrap(), &instance_id).ok_or("Сборка не найдена")?;
    installer::verify_instance(&inst, repair.unwrap_or(false), 12).await
}
#[tauri::command]
pub async fn install_repair(app: AppHandle, instance_id: String) -> Result<VerifyResult, String> {
    let inst = instances::get(&STORE.lock().unwrap(), &instance_id).ok_or("Сборка не найдена")?;
    let res = installer::verify_instance(&inst, true, 12).await?;
    notify(&app, "success", "Восстановление", &format!("Проверено файлов: {}, исправлено: {}", res.checked, res.issues.len()));
    Ok(res)
}

// ---------------------------------------------------------------------------
// Instances
// ---------------------------------------------------------------------------
#[tauri::command]
pub fn instances_list() -> Vec<Instance> {
    instances::list(&STORE.lock().unwrap())
}
#[tauri::command]
pub fn instances_create(input: Value) -> Result<Instance, String> {
    let parsed: instances::CreateInstanceInput = serde_json::from_value(input).map_err(|e| e.to_string())?;
    Ok(instances::create(&mut STORE.lock().unwrap(), parsed))
}
#[tauri::command]
pub fn instances_update(id: String, patch: Value) -> Result<Instance, String> {
    let parsed: instances::UpdateInstanceInput = serde_json::from_value(patch).map_err(|e| e.to_string())?;
    instances::update(&mut STORE.lock().unwrap(), &id, parsed)
}
#[tauri::command]
pub fn instances_remove(app: AppHandle, id: String) {
    let _ = instances::remove(&mut STORE.lock().unwrap(), &id, true);
    let _ = app.emit("instancesChanged", json!([]));
}
#[tauri::command]
pub fn instances_duplicate(app: AppHandle, id: String, name: Option<String>) -> Result<Instance, String> {
    let inst = instances::duplicate(&mut STORE.lock().unwrap(), &id, name)?;
    let _ = app.emit("instancesChanged", json!([]));
    Ok(inst)
}
#[tauri::command]
pub fn instances_rename(app: AppHandle, id: String, name: String) -> Result<Instance, String> {
    let out = instances::update(&mut STORE.lock().unwrap(), &id, instances::UpdateInstanceInput { name: Some(name), ..Default::default() })?;
    let _ = app.emit("instancesChanged", json!([]));
    Ok(out)
}
#[tauri::command]
pub async fn instances_export(app: AppHandle, id: String, dest: Option<String>) -> Result<String, String> {
    let target = match dest {
        Some(d) if !d.is_empty() => d,
        _ => {
            let name = instances::get(&STORE.lock().unwrap(), &id).map(|i| i.name).unwrap_or_else(|| "build".into());
            app.dialog()
                .file()
                .set_file_name(format!("{name}.claudemine.json"))
                .blocking_save_file()
                .ok_or("Экспорт отменён")?
                .to_string()
        }
    };
    instances::export(&STORE.lock().unwrap(), &id, &target)
}
#[tauri::command]
pub async fn instances_import(app: AppHandle, src: Option<String>) -> Result<Instance, String> {
    let file = match src {
        Some(s) if !s.is_empty() => s,
        _ => app
            .dialog()
            .file()
            .add_filter("CLAUDEMINE build", &["json"])
            .blocking_pick_file()
            .ok_or("Импорт отменён")?
            .to_string(),
    };
    let inst = instances::import(&mut STORE.lock().unwrap(), &file)?;
    let _ = app.emit("instancesChanged", json!([]));
    Ok(inst)
}
#[tauri::command]
pub async fn instances_launch(app: AppHandle, id: String) -> Result<Value, String> {
    let _ = app.emit("launchState", json!({ "instanceId": id, "status": "preparing", "at": now_ms() }));
    let (instance, account, settings_java) = {
        let store = STORE.lock().unwrap();
        let inst = instances::get(&store, &id).ok_or("Сборка не найдена")?;
        let acc = auth::get_default(&store).ok_or("Нет аккаунта. Добавьте профиль во вкладке «Профиль».")?;
        (inst, acc, store.data.settings.java_path.clone())
    };
    let access = resolve_access_token(&account.id).await?;
    let result = launcher::launch(instance, account, access, settings_java).await?;
    {
        let mut store = STORE.lock().unwrap();
        if let Some(inst) = store.data.instances.iter_mut().find(|i| i.id == id) {
            inst.last_launched = Some(now_ms());
            inst.launch_count = Some(inst.launch_count.unwrap_or(0) + 1);
        }
        store.save();
    }
    let _ = app.emit("launchState", json!({ "instanceId": id, "status": "running", "pid": result.pid, "at": now_ms() }));

    // Watch for exit to update playtime.
    let app2 = app.clone();
    let pid = result.pid;
    tauri::async_runtime::spawn(async move {
        loop {
            tokio::time::sleep(std::time::Duration::from_secs(3)).await;
            if !launcher::running().contains(&pid) {
                break;
            }
        }
        let started = launcher::STARTED_AT.lock().unwrap().remove(&id).unwrap_or_else(now_ms);
        {
            let mut store = STORE.lock().unwrap();
            if let Some(inst) = store.data.instances.iter_mut().find(|i| i.id == id) {
                inst.total_playtime_ms = Some(inst.total_playtime_ms.unwrap_or(0) + (now_ms() - started));
            }
            store.save();
        }
        let _ = app2.emit("launchState", json!({ "instanceId": id, "status": "exited", "at": now_ms() }));
    });

    Ok(json!(result))
}
#[tauri::command]
pub fn instances_running() -> Vec<u32> {
    launcher::running()
}
#[tauri::command]
pub fn instances_kill(id: String) {
    launcher::kill(&id);
}

/// Register an existing, fully-populated Minecraft folder as a ready build
/// (no re-download). Used for the personal "comfort" build.
#[tauri::command]
pub fn instances_add_local_folder(app: AppHandle, input: Value) -> Result<Instance, String> {
    let game_dir = input.get("gameDir").and_then(|v| v.as_str()).ok_or("gameDir required")?.to_string();
    let path = std::path::PathBuf::from(&game_dir);
    if !path.exists() {
        return Err(format!("Папка не найдена: {game_dir}"));
    }

    {
        let store = STORE.lock().unwrap();
        if let Some(existing) = store.data.instances.iter().find(|i| std::path::Path::new(&i.game_dir) == path) {
            return Ok(existing.clone());
        }
    }

    // Detect the launch profile from versions/.
    let mut launch_version = input.get("launchVersion").and_then(|v| v.as_str()).map(|s| s.to_string());
    if launch_version.is_none() {
        let vdir = path.join("versions");
        if let Ok(entries) = std::fs::read_dir(&vdir) {
            let mut cands: Vec<String> = entries
                .flatten()
                .filter_map(|e| e.file_name().into_string().ok())
                .filter(|d| vdir.join(d).join(format!("{d}.json")).exists())
                .collect();
            cands.sort_by_key(|c| {
                if c.contains("fabric") || c.contains("forge") || c.contains("quilt") || c.contains("neoforge") {
                    0
                } else {
                    1
                }
            });
            launch_version = cands.first().cloned();
        }
    }

    let loader = {
        let explicit = input.get("loader").and_then(|v| v.as_str()).map(|s| s.to_string());
        explicit.unwrap_or_else(|| {
            let lv = launch_version.clone().unwrap_or_default().to_lowercase();
            if lv.contains("neoforge") {
                "neoforge".into()
            } else if lv.contains("fabric") {
                "fabric".into()
            } else if lv.contains("quilt") {
                "quilt".into()
            } else if lv.contains("forge") {
                "forge".into()
            } else {
                "vanilla".into()
            }
        })
    };

    let mc_version = {
        let explicit = input.get("mcVersion").and_then(|v| v.as_str()).map(|s| s.to_string());
        explicit.unwrap_or_else(|| {
            launch_version
                .clone()
                .and_then(|lv| lv.rsplit('-').next().map(|s| s.to_string()))
                .unwrap_or_default()
        })
    };

    let loader_version = input.get("loaderVersion").and_then(|v| v.as_str()).map(|s| s.to_string()).or_else(|| {
        launch_version.clone().and_then(|lv| {
            if let Some(rest) = lv.strip_prefix("fabric-loader-") {
                if let Some((ver, _mc)) = rest.rsplit_once('-') {
                    return Some(ver.to_string());
                }
            }
            None
        })
    });

    let ram = input.get("ramMb").and_then(|v| v.as_u64()).unwrap_or(8192) as u32;
    let name = input
        .get("name")
        .and_then(|v| v.as_str())
        .map(|s| s.to_string())
        .unwrap_or_else(|| "Комфортная красивая игра".to_string());

    let now = now_ms();
    let mut instance = Instance {
        id: uuid::Uuid::new_v4().to_string(),
        name,
        mc_version,
        loader,
        loader_version,
        launch_version,
        game_dir: game_dir.clone(),
        java_path: None,
        ram_mb: ram,
        jvm_args: String::new(),
        graphics_profile: Some("beautiful".into()),
        mods: Vec::new(),
        preset: Some("comfort".into()),
        created_at: now,
        updated_at: now,
        last_launched: None,
        total_playtime_ms: Some(0),
        launch_count: Some(0),
        installed: true,
    };
    instance.mods = mods::scan_manual(&instance);
    {
        let mut store = STORE.lock().unwrap();
        store.data.instances.push(instance.clone());
        store.save();
    }
    let _ = app.emit("instancesChanged", json!([]));
    notify(&app, "success", "Сборка добавлена", &format!("{} готова к запуску", instance.name));
    Ok(instance)
}
// ---------------------------------------------------------------------------
// Mods
// ---------------------------------------------------------------------------
#[tauri::command]
pub async fn mods_search(query: Value) -> Result<Vec<SearchHit>, String> {
    let parsed: mods::ModSearchQuery = serde_json::from_value(query).map_err(|e| e.to_string())?;
    mods::search(&parsed).await
}
#[tauri::command]
pub async fn mods_project(id: String) -> Result<Option<ModVersion>, String> {
    Ok(mods::get_all_versions(&id).await?.into_iter().next())
}
#[tauri::command]
pub async fn mods_versions(project_id: String, mc_version: String, loader: String) -> Result<Vec<ModVersion>, String> {
    mods::get_versions(&project_id, &mc_version, &loader).await
}
#[tauri::command]
pub async fn mods_install(app: AppHandle, input: Value) -> Result<Vec<String>, String> {
    let instance_id = input.get("instanceId").and_then(|v| v.as_str()).ok_or("instanceId required")?.to_string();
    let project_id = input.get("projectId").and_then(|v| v.as_str()).ok_or("projectId required")?.to_string();
    let version_id = input.get("versionId").and_then(|v| v.as_str()).map(|s| s.to_string());
    let instance = instances::get(&STORE.lock().unwrap(), &instance_id).ok_or("Сборка не найдена")?;
    let (names, new_mods) = mods::install(&instance, &project_id, version_id).await?;
    persist_mods(&instance_id, new_mods);
    let _ = app.emit("instancesChanged", json!([]));
    notify(&app, "success", "Моды установлены", &names.join(", "));
    Ok(names)
}
#[tauri::command]
pub fn mods_uninstall(app: AppHandle, instance_id: String, mod_id: String) -> Result<(), String> {
    mods::uninstall(&mut STORE.lock().unwrap(), &instance_id, &mod_id)?;
    let _ = app.emit("instancesChanged", json!([]));
    Ok(())
}
#[tauri::command]
pub fn mods_toggle(app: AppHandle, instance_id: String, mod_id: String, enabled: bool) -> Result<(), String> {
    mods::toggle(&mut STORE.lock().unwrap(), &instance_id, &mod_id, enabled)?;
    let _ = app.emit("instancesChanged", json!([]));
    Ok(())
}
#[tauri::command]
pub async fn mods_conflicts(instance_id: String) -> Result<Vec<ModConflict>, String> {
    let mut inst = instances::get(&STORE.lock().unwrap(), &instance_id).ok_or("Сборка не найдена")?;
    let manual = mods::scan_manual(&inst);
    if !manual.is_empty() {
        inst.mods.extend(manual.clone());
        if let Some(i) = STORE.lock().unwrap().data.instances.iter_mut().find(|i| i.id == instance_id) {
            i.mods.extend(manual);
        }
    }
    Ok(mods::conflicts(&inst).await)
}
#[tauri::command]
pub fn mods_presets() -> Vec<BuildPreset> {
    presets::list()
}
#[tauri::command]
pub async fn mods_install_preset(app: AppHandle, input: Value) -> Result<Value, String> {
    let instance_id = input.get("instanceId").and_then(|v| v.as_str()).unwrap_or("").to_string();
    let preset = input.get("preset").and_then(|v| v.as_str()).unwrap_or("balanced").to_string();
    let accepted: Vec<String> = input
        .get("acceptedProjects")
        .and_then(|v| v.as_array())
        .map(|a| a.iter().filter_map(|x| x.as_str().map(|s| s.to_string())).collect())
        .unwrap_or_default();
    let instance = instances::get(&STORE.lock().unwrap(), &instance_id).ok_or("Сборка не найдена")?;
    let (res, new_mods) = presets::install(&instance, &preset, &accepted).await?;
    persist_mods(&instance_id, new_mods);
    let _ = app.emit("instancesChanged", json!([]));
    notify(&app, "success", "Сборка применена", &format!("Установлено: {}. Пропущено: {}.", res.installed.len(), res.skipped.len()));
    serde_json::to_value(res).map_err(|e| e.to_string())
}
#[tauri::command]
pub fn mods_install_local_preset(app: AppHandle, input: Value) -> Result<Value, String> {
    let instance_id = input.get("instanceId").and_then(|v| v.as_str()).ok_or("instanceId required")?.to_string();
    let preset_id = input.get("presetId").and_then(|v| v.as_str()).ok_or("presetId required")?.to_string();
    let (res, new_mods) = presets::install_local(&mut STORE.lock().unwrap(), &instance_id, &preset_id)?;
    persist_mods(&instance_id, new_mods);
    let _ = app.emit("instancesChanged", json!([]));
    notify(
        &app,
        "success",
        "Сборка применена",
        &format!("Скопировано: {}. Пропущено: {}.", res.installed.len(), res.skipped.len()),
    );
    serde_json::to_value(res).map_err(|e| e.to_string())
}

// ---------------------------------------------------------------------------
// LAN
// ---------------------------------------------------------------------------
#[tauri::command]
pub fn lan_scan_start(app: AppHandle) {
    lan::start_scan(app);
}
#[tauri::command]
pub fn lan_scan_stop() {
    lan::stop_scan();
}
#[tauri::command]
pub fn lan_detect() -> Vec<LanWorld> {
    lan::list_worlds()
}
#[tauri::command]
pub async fn lan_host(app: AppHandle, world: LanWorld, mc_version: Option<String>) -> Result<LanRoom, String> {
    let host_name = auth::get_default(&STORE.lock().unwrap()).map(|a| a.username).unwrap_or_else(|| "Хост".into());
    lan::host(app, world, mc_version.unwrap_or_default(), host_name).await
}
#[tauri::command]
pub async fn lan_join(app: AppHandle, code: String, mc_version: Option<String>) -> Result<LanRoom, String> {
    lan::join(app, code, mc_version.unwrap_or_default()).await
}
#[tauri::command]
pub async fn lan_leave(app: AppHandle) {
    lan::leave(&app).await;
}
#[tauri::command]
pub fn lan_get_room() -> Option<LanRoom> {
    lan::get_room()
}

// ---------------------------------------------------------------------------
// System
// ---------------------------------------------------------------------------
#[tauri::command]
pub async fn system_info() -> SystemInfo {
    system::get_system_info().await
}
#[tauri::command]
pub async fn system_metrics() -> SystemInfo {
    let _ = system::detect_java(false).await;
    system::get_light_metrics()
}
#[tauri::command]
pub async fn system_java() -> Vec<JavaInstallation> {
    system::detect_java(true).await
}
#[tauri::command]
pub async fn system_recommend(profile: String) -> Recommendation {
    let info = system::get_system_info().await;
    system::recommend(&profile, info.memory.total_mb, info.cpu.threads)
}
#[tauri::command]
pub fn system_cleanup(targets: Vec<String>) -> Value {
    let (freed, removed) = system::cleanup(&targets);
    json!({ "freedBytes": freed, "removed": removed })
}

// ---------------------------------------------------------------------------
// Logs / screenshots
// ---------------------------------------------------------------------------
#[tauri::command]
pub fn logs_list(instance_id: Option<String>) -> Vec<LogFile> {
    logs::list(&STORE.lock().unwrap(), instance_id.as_deref())
}
#[tauri::command]
pub fn logs_read(path: String, tail: Option<usize>) -> Result<String, String> {
    logs::read(&path, tail.unwrap_or(500))
}
#[tauri::command]
pub fn logs_analyze(path: String) -> Result<CrashAnalysis, String> {
    logs::analyze(&path)
}
#[tauri::command]
pub fn logs_clear() {
    logs::clear();
}
#[tauri::command]
pub fn screenshots_list(instance_id: Option<String>) -> Vec<Screenshot> {
    screenshots::list(&STORE.lock().unwrap(), instance_id.as_deref())
}
#[tauri::command]
pub async fn screenshots_open_folder(instance_id: Option<String>) -> Result<(), String> {
    let store = STORE.lock().unwrap();
    let dir = match instance_id {
        Some(id) => instances::get(&store, &id).map(|i| std::path::PathBuf::from(i.game_dir).join("screenshots")),
        None => store.data.instances.first().map(|i| std::path::PathBuf::from(&i.game_dir).join("screenshots")),
    };
    drop(store);
    if let Some(dir) = dir {
        let _ = paths::ensure_dir(&dir);
        let _ = std::process::Command::new("explorer").arg(&dir).spawn();
    }
    Ok(())
}
#[tauri::command]
pub fn screenshots_reveal(path: String) {
    let _ = std::process::Command::new("explorer").arg(format!("/select,{path}")).spawn();
}
