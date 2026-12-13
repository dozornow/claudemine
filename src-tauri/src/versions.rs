use crate::download::{DownloadItem, DownloadControl, DownloadStats, DlError};
use crate::model::*;
use crate::paths;
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, OnceLock};

const MANIFEST_URL: &str = "https://piston-meta.mojang.com/mc/game/version_manifest_v2.json";
pub const RESOURCES_BASE: &str = "https://resources.download.minecraft.net";

pub fn http() -> reqwest::Client {
    static CLIENT: OnceLock<reqwest::Client> = OnceLock::new();
    CLIENT
        .get_or_init(|| {
            reqwest::Client::builder()
                .user_agent("CLAUDEMINE/0.1 (personal launcher)")
                .timeout(std::time::Duration::from_secs(60))
                .build()
                .unwrap_or_else(|_| reqwest::Client::new())
        })
        .clone()
}

async fn get_json(url: &str) -> Result<serde_json::Value, String> {
    let res = http().get(url).send().await.map_err(|e| e.to_string())?;
    if !res.status().is_success() {
        return Err(format!("HTTP {} — {}", res.status(), url));
    }
    res.json().await.map_err(|e| e.to_string())
}

async fn get_text(url: &str) -> Result<String, String> {
    let res = http().get(url).send().await.map_err(|e| e.to_string())?;
    if !res.status().is_success() {
        return Err(format!("HTTP {} — {}", res.status(), url));
    }
    res.text().await.map_err(|e| e.to_string())
}

#[derive(Clone)]
struct ManifestEntry {
    id: String,
    kind: String,
    url: String,
    release_time: String,
}

static MANIFEST: OnceLock<Mutex<Option<(i64, Vec<ManifestEntry>)>>> = OnceLock::new();

async fn manifest() -> Result<Vec<ManifestEntry>, String> {
    let cell = MANIFEST.get_or_init(|| Mutex::new(None));
    {
        let guard = cell.lock().unwrap();
        if let Some((at, data)) = guard.as_ref() {
            if crate::paths::now_ms() - at < 10 * 60 * 1000 {
                return Ok(data.clone());
            }
        }
    }
    let json = get_json(MANIFEST_URL).await?;
    let mut out = Vec::new();
    if let Some(arr) = json.get("versions").and_then(|v| v.as_array()) {
        for v in arr {
            out.push(ManifestEntry {
                id: v.get("id").and_then(|x| x.as_str()).unwrap_or("").to_string(),
                kind: v.get("type").and_then(|x| x.as_str()).unwrap_or("release").to_string(),
                url: v.get("url").and_then(|x| x.as_str()).unwrap_or("").to_string(),
                release_time: v.get("releaseTime").and_then(|x| x.as_str()).unwrap_or("").to_string(),
            });
        }
    }
    *cell.lock().unwrap() = Some((crate::paths::now_ms(), out.clone()));
    Ok(out)
}

pub async fn list_versions(include_snapshots: bool) -> Result<Vec<McVersion>, String> {
    let m = manifest().await?;
    Ok(m.into_iter()
        .filter(|v| include_snapshots || v.kind == "release")
        .map(|v| McVersion { id: v.id, kind: v.kind, release_time: v.release_time, url: v.url })
        .collect())
}

static VERSION_CACHE: OnceLock<Mutex<HashMap<String, VersionJson>>> = OnceLock::new();

pub async fn get_version_json(id: &str) -> Result<VersionJson, String> {
    let cache = VERSION_CACHE.get_or_init(|| Mutex::new(HashMap::new()));
    if let Some(v) = cache.lock().unwrap().get(id).cloned() {
        return Ok(v);
    }
    let entry = manifest().await?.into_iter().find(|v| v.id == id).ok_or(format!("Версия {id} не найдена"))?;
    let json = get_json(&entry.url).await?;
    let ver: VersionJson = serde_json::from_value(json).map_err(|e| e.to_string())?;
    cache.lock().unwrap().insert(id.to_string(), ver.clone());
    Ok(ver)
}

fn read_local_version(game_dir: &Path, id: &str) -> Option<VersionJson> {
    let file = game_dir.join("versions").join(id).join(format!("{id}.json"));
    let raw = std::fs::read_to_string(file).ok()?;
    serde_json::from_str::<VersionJson>(&raw).ok()
}

fn merge(parent: VersionJson, child: VersionJson) -> VersionJson {
    let mut libs = child.libraries.clone().unwrap_or_default();
    let seen: std::collections::HashSet<String> =
        libs.iter().map(|l| l.name.split('@').next().unwrap_or(&l.name).to_string()).collect();
    for l in parent.libraries.clone().unwrap_or_default() {
        let key = l.name.split('@').next().unwrap_or(&l.name).to_string();
        if !seen.contains(&key) {
            libs.push(l);
        }
    }
    let pg = parent.arguments.as_ref().and_then(|a| a.game.clone()).unwrap_or_default();
    let cg = child.arguments.as_ref().and_then(|a| a.game.clone()).unwrap_or_default();
    let pj = parent.arguments.as_ref().and_then(|a| a.jvm.clone()).unwrap_or_default();
    let cj = child.arguments.as_ref().and_then(|a| a.jvm.clone()).unwrap_or_default();
    VersionJson {
        id: if child.id.is_empty() { parent.id.clone() } else { child.id.clone() },
        inherits_from: child.inherits_from.clone(),
        kind: child.kind.clone().or(parent.kind.clone()),
        main_class: child.main_class.clone().or(parent.main_class.clone()),
        minecraft_arguments: child.minecraft_arguments.clone().or(parent.minecraft_arguments.clone()),
        arguments: Some(Arguments { game: Some([pg, cg].concat()), jvm: Some([pj, cj].concat()) }),
        libraries: Some(libs),
        asset_index: child.asset_index.clone().or(parent.asset_index.clone()),
        assets: child.assets.clone().or(parent.assets.clone()),
        downloads: child.downloads.clone().or(parent.downloads.clone()),
        java_version: child.java_version.clone().or(parent.java_version.clone()),
        logging: child.logging.clone().or(parent.logging.clone()),
    }
}

pub async fn resolve_version(id: &str, game_dir: Option<&Path>) -> Result<VersionJson, String> {
    resolve_version_depth(id, game_dir, 0).await
}

fn boxed<'a>(
    id: &'a str,
    game_dir: Option<&'a Path>,
    depth: u32,
) -> std::pin::Pin<Box<dyn std::future::Future<Output = Result<VersionJson, String>> + Send + 'a>> {
    Box::pin(resolve_version_depth(id, game_dir, depth))
}

async fn resolve_version_depth(id: &str, game_dir: Option<&Path>, depth: u32) -> Result<VersionJson, String> {
    if depth > 6 {
        return Err("Слишком глубокая цепочка наследования версий".into());
    }
    let mut json = game_dir.and_then(|g| read_local_version(g, id));
    if json.is_none() {
        json = Some(get_version_json(id).await?);
    }
    let json = json.unwrap();
    if let Some(parent_id) = json.inherits_from.clone() {
        let parent = boxed(&parent_id, game_dir, depth + 1).await?;
        return Ok(merge(parent, json));
    }
    Ok(json)
}

pub fn rule_applies(rules: &Option<Vec<Rule>>, features: &HashMap<String, bool>) -> bool {
    let rules = match rules {
        None => return true,
        Some(r) if r.is_empty() => return true,
        Some(r) => r,
    };
    let mut allowed = false;
    for rule in rules {
        let mut matches = true;
        if let Some(os) = &rule.os {
            if let Some(name) = &os.name {
                if name != "windows" {
                    matches = false;
                }
            }
            if let Some(arch) = &os.arch {
                if arch != "x86_64" && arch != "amd64" {
                    matches = false;
                }
            }
        }
        if let Some(feats) = &rule.features {
            for (k, v) in feats {
                if features.get(k).copied().unwrap_or(false) != *v {
                    matches = false;
                }
            }
        }
        if matches {
            allowed = rule.action == "allow";
        }
    }
    allowed
}

pub fn library_path_from_name(name: &str) -> String {
    let (coords_raw, ext) = match name.split_once('@') {
        Some((c, e)) => (c, e),
        None => (name, "jar"),
    };
    let parts: Vec<&str> = coords_raw.split(':').collect();
    let group = parts.first().copied().unwrap_or("");
    let artifact = parts.get(1).copied().unwrap_or("");
    let version = parts.get(2).copied().unwrap_or("");
    let classifier = parts.get(3).copied();
    let group_path = group.replace('.', "/");
    let file = match classifier {
        Some(c) => format!("{artifact}-{version}-{c}.{ext}"),
        None => format!("{artifact}-{version}.{ext}"),
    };
    format!("{group_path}/{artifact}/{version}/{file}")
}

pub fn native_classifier(natives: &Option<HashMap<String, String>>) -> Option<String> {
    let n = natives.as_ref()?;
    n.get("windows").map(|s| s.replace("${arch}", "64"))
}

// ---------------------------------------------------------------------------
// Loaders
// ---------------------------------------------------------------------------
pub async fn list_loader_versions(kind: &str, mc: &str) -> Result<Vec<LoaderVersionInfo>, String> {
    match kind {
        "vanilla" => Ok(Vec::new()),
        "fabric" => {
            let arr = get_json(&format!("https://meta.fabricmc.net/v2/versions/loader/{mc}")).await?;
            Ok(arr
                .as_array()
                .map(|a| {
                    a.iter()
                        .map(|d| LoaderVersionInfo {
                            version: d.pointer("/loader/version").and_then(|v| v.as_str()).unwrap_or("").into(),
                            stable: d.pointer("/loader/stable").and_then(|v| v.as_bool()).unwrap_or(true),
                        })
                        .collect()
                })
                .unwrap_or_default())
        }
        "quilt" => {
            let arr = get_json(&format!("https://meta.quiltmc.org/v3/versions/loader/{mc}")).await?;
            Ok(arr
                .as_array()
                .map(|a| {
                    a.iter()
                        .map(|d| LoaderVersionInfo {
                            version: d.pointer("/loader/version").and_then(|v| v.as_str()).unwrap_or("").into(),
                            stable: true,
                        })
                        .collect()
                })
                .unwrap_or_default())
        }
        "forge" => {
            let xml = get_text("https://maven.minecraftforge.net/net/minecraftforge/forge/maven-metadata.xml").await?;
            let prefix = format!("{mc}-");
            let mut versions: Vec<String> = Vec::new();
            for cap in xml.split("<version>").skip(1) {
                if let Some(end) = cap.find("</version>") {
                    let v = &cap[..end];
                    if let Some(rest) = v.strip_prefix(&prefix) {
                        versions.push(rest.to_string());
                    }
                }
            }
            versions.reverse();
            Ok(versions.into_iter().map(|v| LoaderVersionInfo { version: v, stable: false }).collect())
        }
        "neoforge" => {
            let json = get_json("https://maven.neoforged.net/api/maven/versions/releases/net/neoforged/neoforge").await?;
            let mc_short = mc.strip_prefix("1.").unwrap_or(mc);
            let mc_parts: Vec<&str> = mc_short.split('.').collect();
            let mut out: Vec<String> = Vec::new();
            if let Some(arr) = json.get("versions").and_then(|v| v.as_array()) {
                for v in arr {
                    let s = v.as_str().unwrap_or("");
                    let parts: Vec<&str> = s.split('.').collect();
                    if parts.len() < 3 {
                        continue;
                    }
                    if mc_parts.len() == 2 {
                        if parts[0] == mc_parts[0] && parts[1] == mc_parts[1] {
                            out.push(s.to_string());
                        }
                    } else if parts[0] == mc_parts[0] {
                        out.push(s.to_string());
                    }
                }
            }
            out.reverse();
            Ok(out.into_iter().map(|v| LoaderVersionInfo { version: v, stable: true }).collect())
        }
        _ => Ok(Vec::new()),
    }
}

pub async fn install_fabric_like(kind: &str, mc: &str, loader: &str, game_dir: &Path) -> Result<String, String> {
    let base = if kind == "fabric" {
        format!("https://meta.fabricmc.net/v2/versions/loader/{mc}/{loader}/profile/json")
    } else {
        format!("https://meta.quiltmc.org/v3/versions/loader/{mc}/{loader}/profile/json")
    };
    let json = get_json(&base).await?;
    let ver: VersionJson = serde_json::from_value(json).map_err(|e| e.to_string())?;
    let id = ver.id.clone();
    let dir = game_dir.join("versions").join(&id);
    paths::ensure_dir(&dir).map_err(|e| e.to_string())?;
    std::fs::write(dir.join(format!("{id}.json")), serde_json::to_string_pretty(&ver).unwrap()).map_err(|e| e.to_string())?;
    Ok(id)
}

async fn java_path_for(game_dir: &Path, mc: &str) -> String {
    if let Some(p) = crate::commands::settings_snapshot().java_path {
        if !p.trim().is_empty() {
            return p;
        }
    }
    let major = resolve_version(mc, Some(game_dir)).await.ok().and_then(|v| v.java_version.map(|j| j.major_version)).unwrap_or(17);
    let detected = crate::system::detect_java(true).await;
    for j in &detected {
        if j.major == major {
            return j.path.clone();
        }
    }
    detected.first().map(|j| j.path.clone()).unwrap_or_else(|| "java".into())
}

pub async fn install_forge_like(
    kind: &str,
    mc: &str,
    loader: &str,
    game_dir: &Path,
    on_log: Arc<dyn Fn(String) + Send + Sync>,
) -> Result<String, String> {
    let cache = paths::cache_dir().join("installers");
    paths::ensure_dir(&cache).map_err(|e| e.to_string())?;
    let (url, file_name) = if kind == "forge" {
        let full = format!("{mc}-{loader}");
        (
            format!("https://maven.minecraftforge.net/net/minecraftforge/forge/{full}/forge-{full}-installer.jar"),
            format!("forge-{full}-installer.jar"),
        )
    } else {
        (
            format!("https://maven.neoforged.net/releases/net/neoforged/neoforge/{loader}/neoforge-{loader}-installer.jar"),
            format!("neoforge-{loader}-installer.jar"),
        )
    };
    let dest = cache.join(&file_name);
    if !dest.exists() {
        on_log(format!("Скачивание установщика {kind}..."));
        let ctl = DownloadControl::new();
        let noop: Arc<dyn Fn(DownloadStats) + Send + Sync> = Arc::new(|_: DownloadStats| {});
        match crate::download::run_downloads(vec![DownloadItem::new(url, dest.clone())], 1, &ctl, noop).await {
            Ok(()) => {}
            Err(e) => return Err(format!("{e:?}")),
        }
    }

    let java = java_path_for(game_dir, mc).await;
    on_log(format!("Запуск официального установщика {kind}..."));
    let mut cmd = tokio::process::Command::new(&java);
    cmd.arg("-jar")
        .arg(&dest)
        .arg("--installClient")
        .arg(game_dir)
        .current_dir(game_dir)
        .stdout(std::process::Stdio::piped())
        .stderr(std::process::Stdio::piped());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x08000000);
    }
    let status = cmd.status().await.map_err(|e| e.to_string())?;
    if !status.success() {
        return Err(format!("Установщик {kind} завершился с кодом {:?}", status.code()));
    }

    // Discover produced version id.
    let versions_dir = game_dir.join("versions");
    if let Ok(entries) = std::fs::read_dir(&versions_dir) {
        let mut candidates: Vec<String> = entries
            .flatten()
            .filter_map(|e| e.file_name().into_string().ok())
            .filter(|d| {
                if kind == "forge" {
                    d.contains("forge") && d.contains(mc)
                } else {
                    d.contains("neoforge")
                }
            })
            .collect();
        candidates.sort();
        if let Some(last) = candidates.last() {
            return Ok(last.clone());
        }
    }
    Ok(if kind == "forge" { format!("{mc}-forge-{loader}") } else { format!("neoforge-{loader}") })
}

pub fn platform_key() -> &'static str {
    if cfg!(target_arch = "aarch64") {
        "windows-arm64"
    } else {
        "windows-x64"
    }
}

pub fn _touch(_: &PathBuf, _: DlError) {}
