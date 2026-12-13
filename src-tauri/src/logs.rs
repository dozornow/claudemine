use crate::model::*;
use crate::paths;
use crate::store::Store;
use std::collections::HashSet;
use std::path::{Path, PathBuf};

fn classify(name: &str) -> Option<&'static str> {
    let lower = name.to_lowercase();
    if lower == "latest.log" {
        return Some("latest");
    }
    if lower.ends_with(".log.gz") {
        return Some("archive");
    }
    if lower.ends_with(".log") {
        return Some("launcher");
    }
    None
}

fn collect_dir(dir: &Path, kinds: &dyn Fn(&str) -> Option<&'static str>, out: &mut Vec<LogFile>) {
    if let Ok(entries) = std::fs::read_dir(dir) {
        for e in entries.flatten() {
            let name = e.file_name().to_string_lossy().to_string();
            let path = e.path();
            let Ok(meta) = e.metadata() else { continue };
            if !meta.is_file() {
                continue;
            }
            if let Some(kind) = kinds(&name) {
                out.push(LogFile {
                    name,
                    path: path.to_string_lossy().to_string(),
                    size_bytes: meta.len(),
                    modified: meta
                        .modified()
                        .ok()
                        .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
                        .map(|d| d.as_millis() as i64)
                        .unwrap_or(0),
                    kind: kind.into(),
                });
            }
        }
    }
}

pub fn list(store: &Store, instance_id: Option<&str>) -> Vec<LogFile> {
    let mut out = Vec::new();
    let instances: Vec<Instance> = match instance_id {
        Some(id) => crate::instances::get(store, id).into_iter().collect(),
        None => store.data.instances.clone(),
    };
    let crash_kinds = |name: &str| -> Option<&'static str> {
        if name.to_lowercase().ends_with(".txt") {
            Some("crash")
        } else {
            None
        }
    };
    for inst in instances {
        collect_dir(&PathBuf::from(&inst.game_dir).join("logs"), &classify, &mut out);
        collect_dir(&PathBuf::from(&inst.game_dir).join("crash-reports"), &crash_kinds, &mut out);
    }
    if instance_id.is_none() {
        let logs = paths::logs_dir();
        let _ = paths::ensure_dir(&logs);
        collect_dir(&logs, &|n: &str| if n.ends_with(".log") { Some("launcher") } else { None }, &mut out);
    }
    out.sort_by(|a, b| b.modified.cmp(&a.modified));
    out
}

pub fn read(file: &str, tail_lines: usize) -> Result<String, String> {
    let content = std::fs::read(file).map_err(|e| e.to_string())?;
    let text = String::from_utf8_lossy(&content);
    let lines: Vec<&str> = text.lines().collect();
    let start = lines.len().saturating_sub(tail_lines.max(1).min(5000));
    Ok(lines[start..].join("\n"))
}

pub fn analyze(file: &str) -> Result<CrashAnalysis, String> {
    let text = read(file, 5000)?;
    let mut findings: Vec<Finding> = Vec::new();
    let mut culprit_mods: HashSet<String> = HashSet::new();
    let mut level = "ok".to_string();

    for line in text.lines() {
        if let Some(idx) = line.find("mods\\").or_else(|| line.find("mods/")) {
            let rest = &line[idx + 5..];
            let name: String = rest.split_whitespace().next().unwrap_or("").to_string();
            if name.contains(".jar") {
                culprit_mods.insert(name);
            }
        }
    }

    let mut push = |severity: &str, title: &str, detail: String, fix: Option<String>, findings: &mut Vec<Finding>, level: &mut String| {
        findings.push(Finding { severity: severity.into(), title: title.into(), detail, fix });
        if severity == "error" {
            *level = "crash".into();
        } else if severity == "warn" && level == "ok" {
            *level = "warning".into();
        }
    };

    let tests: Vec<(&str, &str, String, Option<String>)> = {
        let mut t: Vec<(&str, &str, String, Option<String>)> = Vec::new();
        if text.contains("java.lang.OutOfMemoryError") {
            t.push((
                "error",
                "Не хватает оперативной памяти",
                "Игра вылетела из-за нехватки RAM (OutOfMemoryError).".into(),
                Some("Увеличьте выделяемую память в настройках сборки на 1–2 ГБ.".into()),
            ));
        }
        if text.contains("UnsupportedClassVersionError") {
            t.push((
                "error",
                "Неподходящая версия Java",
                "Игра запущена на неправильной версии Java.".into(),
                Some("1.18–1.20 — Java 17, 1.20.5+ — Java 21, старые версии — Java 8.".into()),
            ));
        }
        if text.contains("Pixel format not accelerated") || text.contains("Failed to create window") {
            t.push((
                "error",
                "Проблема с видеодрайвером",
                "Не удалось создать окно/контекст OpenGL.".into(),
                Some("Обновите драйверы видеокарты, для ноутбуков выберите дискретную GPU.".into()),
            ));
        }
        if text.contains("Missing or unsupported mandatory dependencies") || text.contains("requires") && text.contains("which is missing") {
            t.push((
                "error",
                "Отсутствует зависимость мода",
                "Мод требует отсутствующую зависимость.".into(),
                Some("Откройте «Моды» → «Проверить конфликты» и установите недостающие зависимости.".into()),
            ));
        }
        if text.contains("Incompatible mod set") || text.contains("ModResolutionException") || text.contains("DuplicateModsFoundException") {
            t.push((
                "error",
                "Конфликт модов",
                "Набор модов несовместим или содержит дубликаты.".into(),
                Some("Проверьте конфликты и удалите несовместимые/повторяющиеся моды.".into()),
            ));
        }
        if text.contains("Mixin apply") && text.contains("failed") {
            t.push(("error", "Ошибка миксинов (несовместимость модов)", "Один из модов несовместим с текущей версией.".into(), Some("Обновите или удалите конфликтующий мод.".into())));
        }
        if text.contains("NoClassDefFoundError") || text.contains("ClassNotFoundException") {
            t.push(("warn", "Отсутствует класс", "Повреждённый или неполный мод/библиотека.".into(), Some("Запустите «Проверку целостности» и восстановление сборки.".into())));
        }
        if text.contains("EXCEPTION_ACCESS_VIOLATION") || text.contains("A fatal error has been detected") {
            t.push(("error", "Критическая ошибка JVM", "Аварийное завершение виртуальной машины (обычно драйвер GPU или native-библиотека).".into(), Some("Обновите драйверы GPU и Java, уберите конфликтующие native-моды.".into())));
        }
        if text.contains("Invalid session") || text.contains("Authentication servers are down") {
            t.push(("warn", "Проблема с авторизацией", "Сессия входа недействительна.".into(), Some("Войдите в аккаунт Microsoft заново во вкладке «Профиль».".into())));
        }
        t
    };

    for (sev, title, detail, fix) in tests {
        push(sev, title, detail, fix, &mut findings, &mut level);
    }

    let summary = if level == "crash" {
        text.lines()
            .find(|l| (l.contains("Caused by:") || l.contains("Exception") || l.contains("Error:")) && l.len() < 220)
            .unwrap_or("Обнаружены ошибки, приводящие к вылету.")
            .trim()
            .to_string()
    } else if level == "warning" {
        "Обнаружены предупреждения, стоит проверить.".to_string()
    } else {
        "Явных ошибок не обнаружено.".to_string()
    };

    Ok(CrashAnalysis {
        log_name: Path::new(file).file_name().map(|f| f.to_string_lossy().to_string()).unwrap_or_default(),
        level,
        summary,
        findings,
        culprit_mods: culprit_mods.into_iter().take(12).collect(),
    })
}

pub fn clear() {
    let logs = paths::logs_dir();
    let _ = paths::ensure_dir(&logs);
    if let Ok(entries) = std::fs::read_dir(&logs) {
        for e in entries.flatten() {
            let _ = std::fs::remove_file(e.path());
        }
    }
}
