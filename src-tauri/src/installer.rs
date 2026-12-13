use crate::download::{
    is_satisfied, run_downloads, DlError, DownloadControl, DownloadItem, DownloadStats,
};
use crate::model::*;
use crate::paths;
use crate::versions::{self, library_path_from_name, native_classifier, rule_applies};
use serde_json::Value;
use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::Arc;

pub struct InstallCtx {
    pub task_id: String,
    pub instance_id: String,
    pub control: DownloadControl,
    pub emit: Arc<dyn Fn(InstallProgress) + Send + Sync>,
    pub log: Arc<dyn Fn(String) + Send + Sync>,
}

impl InstallCtx {
    fn progress(&self, phase: &str, progress: f64, message: impl Into<String>) {
        (self.emit)(InstallProgress {
            task_id: self.task_id.clone(),
            instance_id: self.instance_id.clone(),
            phase: phase.into(),
            progress: progress.clamp(0.0, 1.0),
            message: message.into(),
            ..Default::default()
        });
    }
}

fn flatten_args(arr: Option<&Vec<Value>>, features: &HashMap<String, bool>) -> Vec<String> {
    let mut out = Vec::new();
    if let Some(list) = arr {
        for a in list {
            if let Some(s) = a.as_str() {
                out.push(s.to_string());
            } else if let Some(obj) = a.as_object() {
                let rules: Vec<Rule> = obj
                    .get("rules")
                    .and_then(|r| serde_json::from_value(r.clone()).ok())
                    .unwrap_or_default();
                if rule_applies(&Some(rules), features) {
                    if let Some(v) = obj.get("value") {
                        if let Some(s) = v.as_str() {
                            out.push(s.to_string());
                        } else if let Some(arr) = v.as_array() {
                            for x in arr {
                                if let Some(s) = x.as_str() {
                                    out.push(s.to_string());
                                }
                            }
                        }
                    }
                }
            }
        }
    }
    out
}

pub struct Plan {
    pub items: Vec<DownloadItem>,
    pub natives: Vec<(PathBuf, Vec<String>)>,
    pub asset_index_dest: Option<PathBuf>,
    pub client_jar: Option<PathBuf>,
}

pub async fn build_plan(version: &VersionJson, game_dir: &Path) -> Result<Plan, String> {
    let mut items: Vec<DownloadItem> = Vec::new();
    let mut natives: Vec<(PathBuf, Vec<String>)> = Vec::new();
    let features: HashMap<String, bool> = HashMap::new();

    for lib in version.libraries.clone().unwrap_or_default() {
        if !rule_applies(&lib.rules, &features) {
            continue;
        }
        if let Some(dl) = &lib.downloads {
            if let Some(art) = &dl.artifact {
                if let Some(url) = &art.url {
                    let rel = art.path.clone().unwrap_or_else(|| library_path_from_name(&lib.name));
                    let dest = paths::safe_join(game_dir, &format!("libraries/{rel}"))?;
                    items.push(DownloadItem::new(url.clone(), dest).with_sha1(art.sha1.clone()).with_size(art.size));
                }
            }
        } else if let Some(base) = &lib.url {
            let rel = library_path_from_name(&lib.name);
            let dest = paths::safe_join(game_dir, &format!("libraries/{rel}"))?;
            items.push(DownloadItem::new(format!("{}/{}", base.trim_end_matches('/'), rel), dest));
        }
        if let Some(classifier) = native_classifier(&lib.natives) {
            if let Some(dl) = &lib.downloads {
                if let Some(cls) = dl.classifiers.as_ref().and_then(|m| m.get(&classifier)) {
                    if let Some(url) = &cls.url {
                        let rel = cls.path.clone().unwrap_or_else(|| {
                            library_path_from_name(&format!("{}:{classifier}", lib.name.split('@').next().unwrap_or(&lib.name)))
                        });
                        let dest = paths::safe_join(game_dir, &format!("libraries/{rel}"))?;
                        items.push(DownloadItem::new(url.clone(), dest.clone()).with_sha1(cls.sha1.clone()).with_size(cls.size));
                        let exclude = lib.extract.as_ref().and_then(|e| e.exclude.clone()).unwrap_or_else(|| vec!["META-INF/".into()]);
                        natives.push((dest, exclude));
                    }
                }
            }
        }
    }

    let mut client_jar = None;
    if let Some(dl) = &version.downloads {
        if let Some(c) = &dl.client {
            if let Some(url) = &c.url {
                let dest = paths::safe_join(game_dir, &format!("versions/{}/{}.jar", version.id, version.id))?;
                items.push(DownloadItem::new(url.clone(), dest.clone()).with_sha1(c.sha1.clone()).with_size(c.size));
                client_jar = Some(dest);
            }
        }
    }

    let mut asset_index_dest = None;
    if let Some(ai) = &version.asset_index {
        let dest = paths::safe_join(game_dir, &format!("assets/indexes/{}.json", ai.id))?;
        items.push(DownloadItem::new(ai.url.clone(), dest.clone()).with_sha1(Some(ai.sha1.clone())).with_size(Some(ai.size)));
        asset_index_dest = Some(dest);
    }

    Ok(Plan { items, natives, asset_index_dest, client_jar })
}

pub async fn asset_object_items(index_dest: &Option<PathBuf>, game_dir: &Path) -> Result<Vec<DownloadItem>, String> {
    let Some(index_dest) = index_dest else {
        return Ok(Vec::new());
    };
    let raw = std::fs::read_to_string(index_dest).map_err(|e| e.to_string())?;
    let json: Value = serde_json::from_str(&raw).map_err(|e| e.to_string())?;
    let mut items = Vec::new();
    let mut seen = HashSet::new();
    if let Some(objs) = json.get("objects").and_then(|o| o.as_object()) {
        for obj in objs.values() {
            let hash = obj.get("hash").and_then(|h| h.as_str()).unwrap_or("");
            let size = obj.get("size").and_then(|s| s.as_u64()).unwrap_or(0);
            if hash.is_empty() || !seen.insert(hash.to_string()) {
                continue;
            }
            let sub = &hash[..2];
            let dest = paths::safe_join(game_dir, &format!("assets/objects/{sub}/{hash}"))?;
            items.push(
                DownloadItem::new(format!("{}/{sub}/{hash}", versions::RESOURCES_BASE), dest)
                    .with_sha1(Some(hash.to_string()))
                    .with_size(Some(size)),
            );
        }
    }
    Ok(items)
}

fn extract_natives(jar: &Path, natives_dir: &Path, exclude: &[String]) -> Result<(), String> {
    paths::ensure_dir(natives_dir).map_err(|e| e.to_string())?;
    let file = std::fs::File::open(jar).map_err(|e| e.to_string())?;
    let mut archive = zip::ZipArchive::new(file).map_err(|e| e.to_string())?;
    for i in 0..archive.len() {
        let mut entry = match archive.by_index(i) {
            Ok(e) => e,
            Err(_) => continue,
        };
        let name = entry.name().to_string();
        if entry.is_dir() || name.is_empty() {
            continue;
        }
        if exclude.iter().any(|ex| name.starts_with(ex.as_str())) {
            continue;
        }
        let out = natives_dir.join(&name);
        if let Some(parent) = out.parent() {
            let _ = paths::ensure_dir(parent);
        }
        let mut buf = Vec::with_capacity(entry.size() as usize);
        use std::io::Read;
        if entry.read_to_end(&mut buf).is_ok() {
            let _ = std::fs::write(&out, buf);
        }
    }
    Ok(())
}

pub async fn download_java_runtime(component: &str, log: Arc<dyn Fn(String) + Send + Sync>) -> Result<String, String> {
    let all: Value = versions::http()
        .get("https://launchermeta.mojang.com/v1/products/java-runtime/2ec0cc96c44e5a76b9c8b7c39df7210883d12871/all.json")
        .send()
        .await
        .map_err(|e| e.to_string())?
        .json()
        .await
        .map_err(|e| e.to_string())?;
    let plat = versions::platform_key();
    let manifest_url = all
        .get(plat)
        .and_then(|p| p.get(component))
        .and_then(|c| c.get(0))
        .and_then(|e| e.get("manifest"))
        .and_then(|m| m.get("url"))
        .and_then(|u| u.as_str())
        .ok_or(format!("Java-рантайм {component} недоступен для {plat}"))?
        .to_string();

    let manifest: Value = versions::http()
        .get(&manifest_url)
        .send()
        .await
        .map_err(|e| e.to_string())?
        .json()
        .await
        .map_err(|e| e.to_string())?;

    let dest_root = paths::user_data().join("runtime").join(component);
    let _ = std::fs::remove_dir_all(&dest_root);
    paths::ensure_dir(&dest_root).map_err(|e| e.to_string())?;

    let mut items = Vec::new();
    if let Some(files) = manifest.get("files").and_then(|f| f.as_object()) {
        for (rel, info) in files {
            if info.get("type").and_then(|t| t.as_str()) != Some("file") {
                continue;
            }
            let dl = info.get("downloads").and_then(|d| d.get("raw"));
            let url = dl.and_then(|d| d.get("url")).and_then(|u| u.as_str());
            if let Some(url) = url {
                let dest = paths::safe_join(&dest_root, rel)?;
                items.push(
                    DownloadItem::new(url.to_string(), dest)
                        .with_sha1(dl.and_then(|d| d.get("sha1")).and_then(|s| s.as_str()).map(|s| s.to_string()))
                        .with_size(dl.and_then(|d| d.get("size")).and_then(|s| s.as_u64())),
                );
            }
        }
    }
    log(format!("Загрузка Java ({component}) — {} файлов...", items.len()));
    let ctl = DownloadControl::new();
    let noop: Arc<dyn Fn(DownloadStats) + Send + Sync> = Arc::new(|_: DownloadStats| {});
    run_downloads(items, 16, &ctl, noop).await.map_err(|e| format!("{e:?}"))?;
    log("Java-рантайм установлен.".into());
    Ok(dest_root.join("bin").join("java.exe").to_string_lossy().to_string())
}

async fn resolve_java(instance: &Instance, ctx: &InstallCtx) -> Result<String, String> {
    if let Some(p) = &instance.java_path {
        return Ok(p.clone());
    }
    let version = versions::resolve_version(&instance.mc_version, Some(Path::new(&instance.game_dir))).await.ok();
    let (major, component) = match &version {
        Some(v) => {
            let jv = v.java_version.as_ref();
            (
                jv.map(|j| j.major_version).unwrap_or(17),
                jv.map(|j| j.component.clone()).filter(|c| !c.is_empty()).unwrap_or_else(|| "java-runtime-gamma".into()),
            )
        }
        None => (17, "java-runtime-gamma".to_string()),
    };
    let detected = crate::system::detect_java(true).await;
    if let Some(j) = crate::system::pick_java(major, &detected) {
        (ctx.log)(format!("Используется Java {} ({})", j.version, j.path));
        return Ok(j.path);
    }
    (ctx.log)(format!("Подходящая Java не найдена, скачивание рантайма Mojang ({component})..."));
    download_java_runtime(&component, ctx.log.clone()).await
}

async fn run_phase(
    items: Vec<DownloadItem>,
    ctl: &DownloadControl,
    ctx: &InstallCtx,
    phase: &str,
    prefix: &str,
    base: f64,
    span: f64,
    concurrency: usize,
) -> Result<(), DlError> {
    if items.is_empty() {
        return Ok(());
    }
    loop {
        let phase_s = phase.to_string();
        let prefix_s = prefix.to_string();
        let emit_fn = ctx.emit.clone();
        let task_id = ctx.task_id.clone();
        let instance_id = ctx.instance_id.clone();
        let emit = Arc::new(move |s: DownloadStats| {
            let frac = if s.total_bytes > 0 {
                s.done_bytes as f64 / s.total_bytes as f64
            } else {
                s.done_files as f64 / s.total_files.max(1) as f64
            };
            let speed = if s.speed > 0.0 { s.speed } else { 0.0 };
            emit_fn(InstallProgress {
                task_id: task_id.clone(),
                instance_id: instance_id.clone(),
                phase: phase_s.clone(),
                progress: base + span * frac,
                message: format!(
                    "{} — {}/{} ({})",
                    prefix_s,
                    s.done_files,
                    s.total_files,
                    if speed > 1.0 {
                        format!("{:.1} МБ/с", speed / 1_048_576.0)
                    } else {
                        "...".into()
                    }
                ),
                speed,
                eta: s.eta,
                current: s.done_bytes,
                total: s.total_bytes,
                error: None,
            });
        }) as Arc<dyn Fn(DownloadStats) + Send + Sync>;
        match run_downloads(items.clone(), concurrency, ctl, emit).await {
            Ok(()) => return Ok(()),
            Err(DlError::Paused) => {
                loop {
                    tokio::time::sleep(std::time::Duration::from_millis(200)).await;
                    if ctl.is_cancelled() {
                        return Err(DlError::Cancelled);
                    }
                    if !ctl.is_paused() {
                        break;
                    }
                }
                continue;
            }
            Err(e) => return Err(e),
        }
    }
}

pub async fn install_instance(instance: &Instance, ctx: &InstallCtx, concurrency: usize) -> Result<(String, Option<String>), String> {
    let game_dir = PathBuf::from(&instance.game_dir);
    paths::ensure_dir(&game_dir).map_err(|e| e.to_string())?;

    ctx.progress("manifest", 0.02, "Получение манифеста версии...");
    let mut version = versions::resolve_version(&instance.mc_version, Some(&game_dir)).await?;
    (ctx.log)(format!("Версия: {} ({})", instance.mc_version, instance.loader));

    if (instance.loader == "forge" || instance.loader == "neoforge") && instance.loader_version.is_some() {
        ctx.progress("loader", 0.05, format!("Установка загрузчика {}...", instance.loader));
        let id = versions::install_forge_like(
            &instance.loader,
            &instance.mc_version,
            instance.loader_version.as_deref().unwrap_or(""),
            &game_dir,
            ctx.log.clone(),
        )
        .await?;
        version = versions::resolve_version(&id, Some(&game_dir)).await?;
    } else if (instance.loader == "fabric" || instance.loader == "quilt") && instance.loader_version.is_some() {
        ctx.progress("loader", 0.05, format!("Установка загрузчика {}...", instance.loader));
        let id = versions::install_fabric_like(
            &instance.loader,
            &instance.mc_version,
            instance.loader_version.as_deref().unwrap_or(""),
            &game_dir,
        )
        .await?;
        version = versions::resolve_version(&id, Some(&game_dir)).await?;
    }

    let launch_version = version.id.clone();

    ctx.progress("client", 0.1, "Подготовка списка файлов...");
    let plan = build_plan(&version, &game_dir).await?;
    run_phase(plan.items.clone(), &ctx.control, ctx, "client", "Загрузка клиента и библиотек", 0.1, 0.4, concurrency).await.map_err(fmt_dl)?;

    if !plan.natives.is_empty() {
        ctx.progress("libraries", 0.52, "Распаковка нативных библиотек...");
        let natives_dir = game_dir.join("natives");
        for (jar, exclude) in &plan.natives {
            if let Err(e) = extract_natives(jar, &natives_dir, exclude) {
                (ctx.log)(format!("Не удалось распаковать native: {e}"));
            }
        }
    }

    ctx.progress("assets", 0.55, "Подготовка ресурсов...");
    let assets = asset_object_items(&plan.asset_index_dest, &game_dir).await?;
    run_phase(assets, &ctx.control, ctx, "assets", "Загрузка ресурсов", 0.55, 0.32, concurrency).await.map_err(fmt_dl)?;

    let java = resolve_java(instance, ctx).await.ok();

    ctx.progress("done", 1.0, "Установка завершена");
    Ok((launch_version, java))
}

fn fmt_dl(e: DlError) -> String {
    match e {
        DlError::Cancelled => "cancelled".into(),
        DlError::Paused => "paused".into(),
        DlError::Failed(m) => m,
    }
}

pub async fn verify_instance(instance: &Instance, repair: bool, concurrency: usize) -> Result<VerifyResult, String> {
    let game_dir = PathBuf::from(&instance.game_dir);
    let version_id = instance.launch_version.clone().unwrap_or_else(|| instance.mc_version.clone());
    let version = match versions::resolve_version(&version_id, Some(&game_dir)).await {
        Ok(v) => v,
        Err(_) => versions::resolve_version(&instance.mc_version, Some(&game_dir)).await?,
    };
    let plan = build_plan(&version, &game_dir).await?;
    let assets = asset_object_items(&plan.asset_index_dest, &game_dir).await?;

    let mut issues = Vec::new();
    let mut checked = 0u32;
    let mut missing = Vec::new();
    for item in plan.items.iter().chain(assets.iter()) {
        checked += 1;
        if is_satisfied(item) {
            continue;
        }
        issues.push(FileIssue {
            path: item.dest.to_string_lossy().to_string(),
            reason: if item.dest.exists() { "hash_mismatch".into() } else { "missing".into() },
            expected: item.sha1.clone().or_else(|| item.size.map(|s| s.to_string())),
            actual: None,
        });
        if repair {
            missing.push(item.clone());
        }
    }

    if repair && !missing.is_empty() {
        let ctl = DownloadControl::new();
        let noop: Arc<dyn Fn(DownloadStats) + Send + Sync> = Arc::new(|_: DownloadStats| {});
        run_downloads(missing, concurrency, &ctl, noop).await.map_err(fmt_dl)?;
    }

    Ok(VerifyResult { ok: issues.is_empty(), checked, issues })
}
