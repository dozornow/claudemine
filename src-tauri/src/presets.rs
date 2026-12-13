use crate::model::*;
use crate::store::Store;
use std::path::{Path, PathBuf};

/// Folder with the user's personal "comfort" build (mods/shaderpacks/resourcepacks).
const COMFORT_SOURCE: &str = r"E:\mine\instance-1797103494508";

fn project(slug: &str, name: &str, reason: &str, optional: bool) -> PresetProject {
    PresetProject {
        slug: slug.into(),
        name: name.into(),
        reason: reason.into(),
        optional: if optional { Some(true) } else { None },
    }
}

fn list_files(dir: &Path, exts: &[&str]) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    if let Ok(entries) = std::fs::read_dir(dir) {
        for e in entries.flatten() {
            let name = e.file_name().to_string_lossy().to_string();
            let lower = name.to_lowercase();
            if e.path().is_file() && exts.iter().any(|x| lower.ends_with(x)) {
                out.push(name);
            }
        }
    }
    out.sort();
    out
}

/// The personal "comfort" build, described by scanning the source folder.
fn comfort_preset() -> BuildPreset {
    let root = PathBuf::from(COMFORT_SOURCE);
    BuildPreset {
        id: "comfort".into(),
        name: "Комфортная красивая игра".into(),
        description: "Личная сборка: производительные моды, шейдеры и ресурспаки для красивой и комфортной игры.".into(),
        loader: "fabric".into(),
        projects: Vec::new(),
        notes: vec![
            "Ваши моды, шейдеры и ресурспаки копируются из личной папки.".into(),
            "Также копируются options.txt и папка config (настройки графики, шейдеров и модов).".into(),
            "Рекомендуется профиль «Красивая графика», 8+ ГБ RAM и Java 25.".into(),
        ],
        kind: "local".into(),
        mc_version: Some("26.3".into()),
        source_dir: Some(COMFORT_SOURCE.to_string()),
        mods: list_files(&root.join("mods"), &[".jar"]),
        shaderpacks: list_files(&root.join("shaderpacks"), &[".zip"]),
        resourcepacks: list_files(&root.join("resourcepacks"), &[".zip"]),
        copies_config: true,
    }
}

pub fn list() -> Vec<BuildPreset> {
    vec![
        BuildPreset {
            id: "graphics".into(),
            name: "Красивая графика".into(),
            description: "Максимум визуального качества: производительный рендер, шейдеры, динамическое освещение и мелкие визуальные улучшения.".into(),
            loader: "fabric".into(),
            notes: vec![
                "Sodium + Iris дают высокий FPS и полную поддержку шейдеров.".into(),
                "Для шейдеров положите папку шейдерпака в .minecraft/shaderpacks.".into(),
                "Рекомендуется выделить от 6 ГБ RAM и использовать профиль «Красивая графика».".into(),
            ],
            projects: vec![
                project("sodium", "Sodium", "Быстрый и качественный рендерер.", false),
                project("iris", "Iris Shaders", "Поддержка шейдеров (совместим с Sodium).", false),
                project("entityculling", "Entity Culling", "Отсекает невидимые сущности.", false),
                project("immediatelyfast", "ImmediatelyFast", "Ускоряет immediate-рендеринг.", false),
                project("lambdynamiclights", "LambDynamicLights", "Динамическое освещение.", false),
                project("continuity", "Continuity", "Связанные текстуры для ресурс-паков.", false),
                project("fallingleaves", "Falling Leaves", "Красивое падение листвы.", false),
            ],
            kind: "modrinth".into(),
            ..Default::default()
        },
        BuildPreset {
            id: "fps".into(),
            name: "Максимальный FPS".into(),
            description: "Для слабых компьютеров: максимальная частота кадров и минимальное потребление памяти.".into(),
            loader: "fabric".into(),
            notes: vec![
                "Только оптимизация — без тяжёлой графики.".into(),
                "Отлично подходит для ноутбуков и старых ПК.".into(),
                "Используйте профиль «Максимальный FPS» и 3–4 ГБ RAM.".into(),
            ],
            projects: vec![
                project("sodium", "Sodium", "Главный ускоритель рендеринга.", false),
                project("lithium", "Lithium", "Оптимизация логики и физики.", false),
                project("ferrite-core", "FerriteCore", "Снижает потребление памяти.", false),
                project("modernfix", "ModernFix", "Ускоряет запуск и снижает лаги.", false),
                project("entityculling", "Entity Culling", "Не рендерит скрытые сущности.", false),
                project("immediatelyfast", "ImmediatelyFast", "Ускоряет рендеринг интерфейса и мира.", false),
                project("krypton", "Krypton", "Оптимизация сетевого стека.", false),
                project("moreculling", "More Culling", "Дополнительная отсечка невидимого.", false),
            ],
            kind: "modrinth".into(),
            ..Default::default()
        },
        BuildPreset {
            id: "balanced".into(),
            name: "Нормальная игра".into(),
            description: "Сбалансированная сборка на каждый день: оптимизация + умеренная графика и удобства.".into(),
            loader: "fabric".into(),
            notes: vec![
                "Подходит для большинства ПК.".into(),
                "Шейдеры поддерживаются, но включены как опция.".into(),
                "Стабильна при длительных сессиях.".into(),
            ],
            projects: vec![
                project("sodium", "Sodium", "Базовая производительность.", false),
                project("lithium", "Lithium", "Оптимизация серверной логики.", false),
                project("iris", "Iris Shaders", "Поддержка шейдеров (опционально).", true),
                project("entityculling", "Entity Culling", "Меньше лишнего рендера.", false),
                project("immediatelyfast", "ImmediatelyFast", "Плавнее интерфейс.", false),
                project("modmenu", "Mod Menu", "Удобный список модов в игре.", false),
                project("cloth-config", "Cloth Config", "Конфигурация модов (зависимость).", false),
            ],
            kind: "modrinth".into(),
            ..Default::default()
        },
        comfort_preset(),
    ]
}

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PresetInstallResult {
    pub installed: Vec<String>,
    pub skipped: Vec<String>,
}

pub async fn install(instance: &Instance, preset_id: &str, accepted: &[String]) -> Result<(PresetInstallResult, Vec<InstalledMod>), String> {
    let preset = list().into_iter().find(|p| p.id == preset_id).ok_or("Пресет не найден")?;
    let accepted_set: std::collections::HashSet<&String> = accepted.iter().collect();
    let mut installed = Vec::new();
    let mut skipped = Vec::new();
    let mut new_mods: Vec<InstalledMod> = Vec::new();

    for proj in &preset.projects {
        if !accepted_set.contains(&proj.slug) && !accepted_set.contains(&proj.name) {
            skipped.push(proj.name.clone());
            continue;
        }
        match crate::mods::get_versions(&proj.slug, &instance.mc_version, &instance.loader).await {
            Ok(versions) => {
                if let Some(v) = versions.first() {
                    match crate::mods::install(instance, &proj.slug, Some(v.id.clone())).await {
                        Ok((names, mut mods)) => {
                            installed.extend(names);
                            new_mods.append(&mut mods);
                        }
                        Err(e) => skipped.push(format!("{} — {}", proj.name, e)),
                    }
                } else {
                    skipped.push(format!("{} — нет версии под {}/{}", proj.name, instance.mc_version, instance.loader));
                }
            }
            Err(e) => skipped.push(format!("{} — {}", proj.name, e)),
        }
    }
    Ok((PresetInstallResult { installed, skipped }, new_mods))
}

fn copy_file(src: &Path, dst: &Path, installed: &mut Vec<String>, skipped: &mut Vec<String>) {
    if let Some(parent) = dst.parent() {
        let _ = crate::paths::ensure_dir(parent);
    }
    match std::fs::copy(src, dst) {
        Ok(_) => installed.push(dst.file_name().unwrap_or_default().to_string_lossy().to_string()),
        Err(e) => skipped.push(format!("{}: {}", src.file_name().unwrap_or_default().to_string_lossy(), e)),
    }
}

fn copy_dir_recursive(src: &Path, dst: &Path) {
    if !src.exists() {
        return;
    }
    let _ = crate::paths::ensure_dir(dst);
    if let Ok(entries) = std::fs::read_dir(src) {
        for e in entries.flatten() {
            let p = e.path();
            let target = dst.join(e.file_name());
            if p.is_dir() {
                copy_dir_recursive(&p, &target);
            } else {
                let _ = std::fs::copy(&p, &target);
            }
        }
    }
}

/// Apply the local "comfort" preset by copying files into the instance.
pub fn install_local(store: &mut Store, instance_id: &str, preset_id: &str) -> Result<(PresetInstallResult, Vec<InstalledMod>), String> {
    let preset = list().into_iter().find(|p| p.id == preset_id).ok_or("Пресет не найден")?;
    if preset.kind != "local" {
        return Err("Этот пресет не является локальной сборкой".into());
    }
    let source = PathBuf::from(preset.source_dir.clone().ok_or("Не задана исходная папка")?);
    if !source.exists() {
        return Err(format!("Исходная папка не найдена: {}", source.to_string_lossy()));
    }
    let instance = crate::instances::get(store, instance_id).ok_or("Сборка не найдена")?;
    let game_dir = PathBuf::from(&instance.game_dir);

    let mut installed: Vec<String> = Vec::new();
    let mut skipped: Vec<String> = Vec::new();
    let mut new_mods: Vec<InstalledMod> = Vec::new();

    // --- mods ---
    let mods_src = source.join("mods");
    let mods_dst = game_dir.join("mods");
    let _ = crate::paths::ensure_dir(&mods_dst);
    for name in &preset.mods {
        let src = mods_src.join(name);
        let dst = mods_dst.join(name);
        copy_file(&src, &dst, &mut installed, &mut skipped);
        let stem = name.trim_end_matches(".jar").to_string();
        new_mods.push(InstalledMod {
            id: format!("local:{name}"),
            name: stem,
            file_name: name.clone(),
            version_id: String::new(),
            version_number: "локально".into(),
            source: "local".into(),
            project_id: None,
            icon_url: None,
            enabled: true,
            size_bytes: std::fs::metadata(&src).ok().map(|m| m.len()),
            installed_at: crate::paths::now_ms(),
            dependencies: None,
        });
    }

    // --- shaderpacks ---
    let shaders_dst = game_dir.join("shaderpacks");
    for name in &preset.shaderpacks {
        copy_file(&source.join("shaderpacks").join(name), &shaders_dst.join(name), &mut installed, &mut skipped);
    }

    // --- resourcepacks ---
    let rp_dst = game_dir.join("resourcepacks");
    for name in &preset.resourcepacks {
        copy_file(&source.join("resourcepacks").join(name), &rp_dst.join(name), &mut installed, &mut skipped);
    }

    // --- options.txt + config (comfort settings) ---
    if preset.copies_config {
        let options_src = source.join("options.txt");
        if options_src.exists() {
            copy_file(&options_src, &game_dir.join("options.txt"), &mut installed, &mut skipped);
        }
        copy_dir_recursive(&source.join("config"), &game_dir.join("config"));
        installed.push("config/".into());
    }

    Ok((PresetInstallResult { installed, skipped }, new_mods))
}
