use crate::model::*;
use crate::paths;
use crate::store::Store;
use serde::Deserialize;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreateInstanceInput {
    pub name: String,
    pub mc_version: String,
    pub loader: String,
    #[serde(default)]
    pub loader_version: Option<String>,
    #[serde(default)]
    pub game_dir: Option<String>,
    pub ram_mb: u32,
    #[serde(default)]
    pub jvm_args: Option<String>,
    #[serde(default)]
    pub java_path: Option<String>,
}

#[derive(Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct UpdateInstanceInput {
    #[serde(default)]
    pub name: Option<String>,
    #[serde(default)]
    pub ram_mb: Option<u32>,
    #[serde(default)]
    pub jvm_args: Option<String>,
    #[serde(default)]
    pub java_path: Option<String>,
    #[serde(default)]
    pub graphics_profile: Option<String>,
    #[serde(default)]
    pub installed: Option<bool>,
    #[serde(default)]
    pub launch_version: Option<String>,
    #[serde(default)]
    pub mods: Option<Vec<InstalledMod>>,
}

pub fn slugify(name: &str) -> String {
    let mut out = String::new();
    for c in name.trim().to_lowercase().chars() {
        if c.is_ascii_alphanumeric() || c == '_' || c == '-' || c == ' ' {
            out.push(c);
        }
    }
    let s = out.replace(' ', "-");
    let s = s.trim_matches('-').to_string();
    if s.is_empty() {
        format!("instance-{}", paths::now_ms())
    } else {
        s.chars().take(40).collect()
    }
}

pub fn list(store: &Store) -> Vec<Instance> {
    store.data.instances.clone()
}

pub fn get(store: &Store, id: &str) -> Option<Instance> {
    store.data.instances.iter().find(|i| i.id == id).cloned()
}

pub fn create(store: &mut Store, input: CreateInstanceInput) -> Instance {
    let id = uuid::Uuid::new_v4().to_string();
    let root = input
        .game_dir
        .clone()
        .filter(|s| !s.trim().is_empty())
        .unwrap_or_else(|| store.data.settings.install_root.clone());
    let folder = slugify(&input.name);
    let game_dir = std::path::PathBuf::from(&root).join(&folder);
    let _ = paths::ensure_dir(&game_dir);
    let _ = paths::ensure_dir(&game_dir.join("mods"));
    let _ = paths::ensure_dir(&game_dir.join("saves"));
    let _ = paths::ensure_dir(&game_dir.join("screenshots"));
    let now = paths::now_ms();
    let instance = Instance {
        id,
        name: if input.name.trim().is_empty() { "Новая сборка".into() } else { input.name.trim().to_string() },
        mc_version: input.mc_version,
        loader: input.loader,
        loader_version: input.loader_version,
        launch_version: None,
        game_dir: game_dir.to_string_lossy().to_string(),
        java_path: input.java_path,
        ram_mb: input.ram_mb,
        jvm_args: input.jvm_args.unwrap_or_default(),
        graphics_profile: None,
        mods: Vec::new(),
        preset: None,
        created_at: now,
        updated_at: now,
        last_launched: None,
        total_playtime_ms: Some(0),
        launch_count: Some(0),
        installed: false,
    };
    store.data.instances.push(instance.clone());
    store.save();
    instance
}

pub fn update(store: &mut Store, id: &str, patch: UpdateInstanceInput) -> Result<Instance, String> {
    let inst = store.data.instances.iter_mut().find(|i| i.id == id).ok_or("Сборка не найдена")?;
    if let Some(v) = patch.name {
        inst.name = v;
    }
    if let Some(v) = patch.ram_mb {
        inst.ram_mb = v;
    }
    if let Some(v) = patch.jvm_args {
        inst.jvm_args = v;
    }
    if let Some(v) = patch.java_path {
        inst.java_path = if v.trim().is_empty() { None } else { Some(v) };
    }
    if let Some(v) = patch.graphics_profile {
        inst.graphics_profile = Some(v);
    }
    if let Some(v) = patch.installed {
        inst.installed = v;
    }
    if let Some(v) = patch.launch_version {
        inst.launch_version = Some(v);
    }
    if let Some(v) = patch.mods {
        inst.mods = v;
    }
    inst.updated_at = paths::now_ms();
    let out = inst.clone();
    store.save();
    Ok(out)
}

pub fn remove(store: &mut Store, id: &str, delete_files: bool) -> Result<(), String> {
    let inst = store.data.instances.iter().find(|i| i.id == id).cloned().ok_or("Сборка не найдена")?;
    if delete_files {
        let root = std::path::PathBuf::from(&store.data.settings.install_root);
        let dir = std::path::PathBuf::from(&inst.game_dir);
        if dir.starts_with(&root) && dir != root {
            let _ = std::fs::remove_dir_all(&dir);
        }
    }
    store.data.instances.retain(|i| i.id != id);
    store.save();
    Ok(())
}

pub fn duplicate(store: &mut Store, id: &str, name: Option<String>) -> Result<Instance, String> {
    let src = get(store, id).ok_or("Сборка не найдена")?;
    let new_name = name.unwrap_or_else(|| format!("{} (копия)", src.name));
    let game_dir = std::path::Path::new(&src.game_dir)
        .parent()
        .map(|p| p.join(slugify(&new_name)))
        .unwrap_or_else(|| std::path::PathBuf::from(&src.game_dir));
    let _ = copy_dir(std::path::Path::new(&src.game_dir), &game_dir);
    let now = paths::now_ms();
    let mut copy = src.clone();
    copy.id = uuid::Uuid::new_v4().to_string();
    copy.name = new_name;
    copy.game_dir = game_dir.to_string_lossy().to_string();
    copy.created_at = now;
    copy.updated_at = now;
    copy.last_launched = None;
    copy.launch_count = Some(0);
    copy.total_playtime_ms = Some(0);
    store.data.instances.push(copy.clone());
    store.save();
    Ok(copy)
}

fn copy_dir(src: &std::path::Path, dst: &std::path::Path) -> std::io::Result<()> {
    if !src.exists() {
        return paths::ensure_dir(dst);
    }
    paths::ensure_dir(dst)?;
    for e in std::fs::read_dir(src)?.flatten() {
        let p = e.path();
        let target = dst.join(e.file_name());
        if p.is_dir() {
            copy_dir(&p, &target)?;
        } else {
            let _ = std::fs::copy(&p, &target);
        }
    }
    Ok(())
}

pub fn export(store: &Store, id: &str, dest: &str) -> Result<String, String> {
    let inst = get(store, id).ok_or("Сборка не найдена")?;
    let bundle = serde_json::json!({
        "claudemine": "1",
        "exportedAt": paths::now_ms(),
        "instance": {
            "name": inst.name,
            "mcVersion": inst.mc_version,
            "loader": inst.loader,
            "loaderVersion": inst.loader_version,
            "ramMb": inst.ram_mb,
            "jvmArgs": inst.jvm_args,
            "graphicsProfile": inst.graphics_profile,
            "mods": inst.mods,
        }
    });
    std::fs::write(dest, serde_json::to_string_pretty(&bundle).unwrap()).map_err(|e| e.to_string())?;
    Ok(dest.to_string())
}

pub fn import(store: &mut Store, src: &str) -> Result<Instance, String> {
    let raw = std::fs::read_to_string(src).map_err(|e| e.to_string())?;
    let bundle: serde_json::Value = serde_json::from_str(&raw).map_err(|_| "Файл сборки повреждён")?;
    let inst = bundle.get("instance").ok_or("Файл сборки повреждён или не является экспортом CLAUDEMINE")?.clone();
    let created = create(
        store,
        CreateInstanceInput {
            name: inst.get("name").and_then(|v| v.as_str()).unwrap_or("Импорт").to_string(),
            mc_version: inst.get("mcVersion").and_then(|v| v.as_str()).unwrap_or("").to_string(),
            loader: inst.get("loader").and_then(|v| v.as_str()).unwrap_or("vanilla").to_string(),
            loader_version: inst.get("loaderVersion").and_then(|v| v.as_str()).map(|s| s.to_string()),
            game_dir: None,
            ram_mb: inst.get("ramMb").and_then(|v| v.as_u64()).unwrap_or(4096) as u32,
            jvm_args: inst.get("jvmArgs").and_then(|v| v.as_str()).map(|s| s.to_string()),
            java_path: None,
        },
    );
    let mods: Vec<InstalledMod> = inst
        .get("mods")
        .and_then(|m| serde_json::from_value(m.clone()).ok())
        .unwrap_or_default();
    let _ = update(
        store,
        &created.id,
        UpdateInstanceInput {
            mods: Some(mods),
            graphics_profile: inst.get("graphicsProfile").and_then(|v| v.as_str()).map(|s| s.to_string()),
            ..Default::default()
        },
    );
    get(store, &created.id).ok_or_else(|| "Не удалось импортировать".into())
}
