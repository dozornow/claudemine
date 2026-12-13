use crate::download::{run_downloads, DownloadControl, DownloadItem, DownloadStats};
use crate::model::*;
use crate::paths;
use crate::store::Store;
use serde::Deserialize;
use serde_json::Value;
use std::collections::HashSet;
use std::path::PathBuf;
use std::sync::Arc;

const API: &str = "https://api.modrinth.com/v2";

#[derive(Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct ModSearchQuery {
    pub query: String,
    #[serde(default)]
    pub source: Option<String>,
    #[serde(default)]
    pub mc_version: Option<String>,
    #[serde(default)]
    pub loader: Option<String>,
    #[serde(default)]
    pub categories: Option<Vec<String>>,
    #[serde(default)]
    pub offset: Option<u32>,
    #[serde(default)]
    pub limit: Option<u32>,
    #[serde(default)]
    pub sort: Option<String>,
}

fn loader_facet(loader: &str) -> Option<&'static str> {
    match loader {
        "fabric" => Some("fabric"),
        "quilt" => Some("quilt"),
        "forge" => Some("forge"),
        "neoforge" => Some("neoforge"),
        _ => None,
    }
}

async fn get(path: &str) -> Result<Value, String> {
    let url = format!("{API}{path}");
    let res = crate::versions::http().get(&url).send().await.map_err(|e| e.to_string())?;
    if !res.status().is_success() {
        return Err(format!("Modrinth HTTP {}", res.status()));
    }
    res.json().await.map_err(|e| e.to_string())
}

pub async fn search(q: &ModSearchQuery) -> Result<Vec<SearchHit>, String> {
    let mut facets: Vec<Vec<String>> = vec![vec!["project_type:mod".into()]];
    if let Some(loader) = &q.loader {
        if let Some(lf) = loader_facet(loader) {
            facets.push(vec![format!("categories:{lf}")]);
        }
    }
    if let Some(mc) = &q.mc_version {
        if !mc.is_empty() {
            facets.push(vec![format!("versions:{mc}")]);
        }
    }
    if let Some(cats) = &q.categories {
        if !cats.is_empty() {
            facets.push(cats.iter().map(|c| format!("categories:{c}")).collect());
        }
    }
    let facets_json = serde_json::to_string(&facets).unwrap();
    let url = format!(
        "{API}/search?query={}&limit={}&offset={}&index={}&facets={}",
        urlencode(&q.query),
        q.limit.unwrap_or(20),
        q.offset.unwrap_or(0),
        q.sort.clone().unwrap_or_else(|| "relevance".into()),
        urlencode(&facets_json)
    );
    let data = get(url.trim_start_matches(API)).await?;
    let mut out = Vec::new();
    if let Some(hits) = data.get("hits").and_then(|h| h.as_array()) {
        for h in hits {
            out.push(SearchHit {
                id: str_of(h, "project_id"),
                source: "modrinth".into(),
                name: str_of(h, "title"),
                slug: str_of(h, "slug"),
                description: str_of(h, "description"),
                icon_url: h.get("icon_url").and_then(|v| v.as_str()).map(|s| s.to_string()),
                downloads: h.get("downloads").and_then(|v| v.as_u64()).unwrap_or(0),
                categories: str_arr(h, "categories"),
                loaders: str_arr(h, "loaders"),
                game_versions: str_arr(h, "versions"),
                author: h.get("author").and_then(|v| v.as_str()).map(|s| s.to_string()),
                updated: h.get("date_modified").and_then(|v| v.as_str()).map(|s| s.to_string()),
            });
        }
    }
    Ok(out)
}

pub async fn get_versions(project: &str, mc: &str, loader: &str) -> Result<Vec<ModVersion>, String> {
    let mut params: Vec<String> = Vec::new();
    if let Some(lf) = loader_facet(loader) {
        params.push(format!("loaders={}", urlencode(&format!("[\"{lf}\"]"))));
    }
    if !mc.is_empty() {
        params.push(format!("game_versions={}", urlencode(&format!("[\"{mc}\"]"))));
    }
    let path = format!("/project/{project}/version?{}", params.join("&"));
    let data = get(&path).await?;
    Ok(map_versions(&data))
}

pub async fn get_all_versions(project: &str) -> Result<Vec<ModVersion>, String> {
    let data = get(&format!("/project/{project}/version")).await?;
    Ok(map_versions(&data))
}

pub async fn get_version_by_id(id: &str) -> Result<ModVersion, String> {
    let data = get(&format!("/version/{id}")).await?;
    Ok(map_version(&data))
}

pub async fn get_project(project: &str) -> Option<Value> {
    get(&format!("/project/{project}")).await.ok()
}

fn map_versions(data: &Value) -> Vec<ModVersion> {
    data.as_array().map(|a| a.iter().map(map_version).collect()).unwrap_or_default()
}

fn map_version(v: &Value) -> ModVersion {
    ModVersion {
        id: str_of(v, "id"),
        name: str_of(v, "name"),
        version_number: str_of(v, "version_number"),
        game_versions: str_arr(v, "game_versions"),
        loaders: str_arr(v, "loaders"),
        downloads: v.get("downloads").and_then(|x| x.as_u64()).unwrap_or(0),
        date_published: str_of(v, "date_published"),
        files: v
            .get("files")
            .and_then(|f| f.as_array())
            .map(|arr| {
                arr.iter()
                    .map(|f| ModFile {
                        url: str_of(f, "url"),
                        file_name: str_of(f, "filename"),
                        size: f.get("size").and_then(|x| x.as_u64()).unwrap_or(0),
                        primary: f.get("primary").and_then(|x| x.as_bool()).unwrap_or(false),
                        hashes: f.get("hashes").cloned(),
                    })
                    .collect()
            })
            .unwrap_or_default(),
        dependencies: v
            .get("dependencies")
            .and_then(|d| d.as_array())
            .map(|arr| {
                arr.iter()
                    .map(|d| ModDependency {
                        project_id: d.get("project_id").and_then(|x| x.as_str()).unwrap_or("").to_string(),
                        version_id: d.get("version_id").and_then(|x| x.as_str()).map(|s| s.to_string()),
                        dependency_type: d.get("dependency_type").and_then(|x| x.as_str()).unwrap_or("").to_string(),
                    })
                    .collect()
            })
            .unwrap_or_default(),
    }
}

fn str_of(v: &Value, key: &str) -> String {
    v.get(key).and_then(|x| x.as_str()).unwrap_or("").to_string()
}
fn str_arr(v: &Value, key: &str) -> Vec<String> {
    v.get(key)
        .and_then(|x| x.as_array())
        .map(|a| a.iter().filter_map(|s| s.as_str().map(|s| s.to_string())).collect())
        .unwrap_or_default()
}

fn urlencode(s: &str) -> String {
    let mut out = String::new();
    for b in s.bytes() {
        let c = b as char;
        if c.is_ascii_alphanumeric() || "-_.~".contains(c) {
            out.push(c);
        } else {
            out.push_str(&format!("%{:02X}", b));
        }
    }
    out
}

pub fn mods_dir(instance: &Instance) -> PathBuf {
    let dir = PathBuf::from(&instance.game_dir).join("mods");
    let _ = paths::ensure_dir(&dir);
    dir
}

async fn download_mod_file(url: &str, dest: &PathBuf, sha1: Option<String>, size: Option<u64>) -> Result<(), String> {
    if crate::download::is_satisfied(&DownloadItem {
        url: url.into(),
        dest: dest.clone(),
        sha1: sha1.clone(),
        size,
        mirrors: vec![],
    }) {
        return Ok(());
    }
    let ctl = DownloadControl::new();
    let noop: Arc<dyn Fn(DownloadStats) + Send + Sync> = Arc::new(|_: DownloadStats| {});
    let item = DownloadItem { url: url.into(), dest: dest.clone(), sha1, size, mirrors: vec![] };
    run_downloads(vec![item], 1, &ctl, noop).await.map_err(|e| format!("{e:?}"))
}

/// Install a mod and all required dependencies into an instance's mods folder.
/// Store-free: returns the installed names and the new mod records for the caller to persist.
pub async fn install(instance: &Instance, project: &str, version_id: Option<String>) -> Result<(Vec<String>, Vec<InstalledMod>), String> {
    let dir = mods_dir(instance);
    let mut visited: HashSet<String> = HashSet::new();
    let mut queue: Vec<(String, Option<String>)> = vec![(project.to_string(), version_id)];
    let mut installed_names: Vec<String> = Vec::new();
    let mut new_mods: Vec<InstalledMod> = Vec::new();

    while let Some((proj, ver_id)) = queue.pop() {
        if !visited.insert(proj.clone()) {
            continue;
        }
        let version = match ver_id {
            Some(id) => get_version_by_id(&id).await?,
            None => {
                let list = get_versions(&proj, &instance.mc_version, &instance.loader).await?;
                list.into_iter()
                    .next()
                    .ok_or(format!("Для проекта {proj} нет версии, совместимой с {} / {}", instance.mc_version, instance.loader))?
            }
        };
        let mut deps_for_mod: Vec<String> = Vec::new();
        for dep in version.dependencies.iter().filter(|d| d.dependency_type == "required") {
            if !dep.project_id.is_empty() {
                deps_for_mod.push(dep.project_id.clone());
                if !visited.contains(&dep.project_id) {
                    queue.push((dep.project_id.clone(), dep.version_id.clone()));
                }
            }
        }
        let file = version
            .files
            .iter()
            .find(|f| f.primary)
            .or_else(|| version.files.first())
            .ok_or(format!("У версии {} нет файлов", version.version_number))?;
        let sha1 = file.hashes.as_ref().and_then(|h| h.get("sha1")).and_then(|v| v.as_str()).map(|s| s.to_string());
        let dest = dir.join(&file.file_name);
        download_mod_file(&file.url, &dest, sha1, Some(file.size)).await?;

        let project_meta = get_project(&proj).await;
        let title = project_meta
            .as_ref()
            .and_then(|p| p.get("title"))
            .and_then(|t| t.as_str())
            .unwrap_or(&version.name)
            .to_string();
        let icon = project_meta
            .as_ref()
            .and_then(|p| p.get("icon_url"))
            .and_then(|t| t.as_str())
            .map(|s| s.to_string());
        new_mods.push(InstalledMod {
            id: format!("modrinth:{proj}"),
            name: title.clone(),
            file_name: file.file_name.clone(),
            version_id: version.id.clone(),
            version_number: version.version_number.clone(),
            source: "modrinth".into(),
            project_id: Some(proj.clone()),
            icon_url: icon,
            enabled: true,
            size_bytes: Some(file.size),
            installed_at: paths::now_ms(),
            dependencies: Some(deps_for_mod),
        });
        installed_names.push(title);
    }

    Ok((installed_names, new_mods))
}

pub fn uninstall(store: &mut Store, instance_id: &str, mod_id: &str) -> Result<(), String> {
    let instance = crate::instances::get(store, instance_id).ok_or("Сборка не найдена")?;
    if let Some(m) = instance.mods.iter().find(|m| m.id == mod_id) {
        let dir = mods_dir(&instance);
        let _ = std::fs::remove_file(dir.join(&m.file_name));
        let _ = std::fs::remove_file(dir.join(format!("{}.disabled", m.file_name)));
    }
    if let Some(inst) = store.data.instances.iter_mut().find(|i| i.id == instance_id) {
        inst.mods.retain(|m| m.id != mod_id);
    }
    store.save();
    Ok(())
}

pub fn toggle(store: &mut Store, instance_id: &str, mod_id: &str, enabled: bool) -> Result<(), String> {
    let instance = crate::instances::get(store, instance_id).ok_or("Сборка не найдена")?;
    let dir = mods_dir(&instance);
    if let Some(m) = instance.mods.iter().find(|m| m.id == mod_id) {
        let active = dir.join(&m.file_name);
        let disabled = dir.join(format!("{}.disabled", m.file_name));
        if enabled {
            if disabled.exists() {
                let _ = std::fs::rename(&disabled, &active);
            }
        } else if active.exists() {
            let _ = std::fs::rename(&active, &disabled);
        }
    }
    if let Some(inst) = store.data.instances.iter_mut().find(|i| i.id == instance_id) {
        if let Some(m) = inst.mods.iter_mut().find(|m| m.id == mod_id) {
            m.enabled = enabled;
        }
    }
    store.save();
    Ok(())
}

pub fn scan_manual(instance: &Instance) -> Vec<InstalledMod> {
    let dir = PathBuf::from(&instance.game_dir).join("mods");
    let mut out = Vec::new();
    if let Ok(entries) = std::fs::read_dir(&dir) {
        for e in entries.flatten() {
            let name = e.file_name().to_string_lossy().to_string();
            let enabled = name.ends_with(".jar");
            let disabled = name.ends_with(".jar.disabled");
            if !enabled && !disabled {
                continue;
            }
            let file_name = name.trim_end_matches(".disabled").to_string();
            if instance.mods.iter().any(|m| m.file_name == file_name) {
                continue;
            }
            let size = e.metadata().ok().map(|m| m.len());
            out.push(InstalledMod {
                id: format!("manual:{}", &file_name),
                name: file_name.trim_end_matches(".jar").to_string(),
                file_name,
                version_id: String::new(),
                version_number: "вручную".into(),
                source: "manual".into(),
                project_id: None,
                icon_url: None,
                enabled,
                size_bytes: size,
                installed_at: paths::now_ms(),
                dependencies: None,
            });
        }
    }
    out
}

pub async fn conflicts(instance: &Instance) -> Vec<ModConflict> {
    let mut result = Vec::new();
    // duplicates by project
    let mut by_project: std::collections::HashMap<String, Vec<String>> = std::collections::HashMap::new();
    for m in &instance.mods {
        if let Some(p) = &m.project_id {
            by_project.entry(p.clone()).or_default().push(m.name.clone());
        }
    }
    for (_, mods) in by_project {
        if mods.len() > 1 {
            result.push(ModConflict {
                kind: "duplicate".into(),
                mods: mods.clone(),
                message: format!("Мод «{}» установлен {} раза.", mods[0], mods.len()),
                suggestion: Some("Удалите дубликаты, оставив одну версию.".into()),
            });
        }
    }
    let installed: HashSet<String> = instance.mods.iter().filter_map(|m| m.project_id.clone()).collect();
    for m in &instance.mods {
        if let Some(deps) = &m.dependencies {
            for dep in deps {
                if dep.is_empty() || installed.contains(dep) {
                    continue;
                }
                let proj = get_project(dep).await;
                let name = proj
                    .as_ref()
                    .and_then(|p| p.get("title"))
                    .and_then(|t| t.as_str())
                    .unwrap_or(dep)
                    .to_string();
                result.push(ModConflict {
                    kind: "missing_dependency".into(),
                    mods: vec![m.name.clone()],
                    message: format!("Мод «{}» требует зависимость «{}», которая не установлена.", m.name, name),
                    suggestion: Some("Установите отсутствующую зависимость.".into()),
                });
            }
        }
    }
    result
}
