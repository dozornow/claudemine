use crate::model::*;
use crate::paths;
use serde_json::Value;
use std::process::Command;
use std::sync::{LazyLock, Mutex, OnceLock};
use sysinfo::System;

static SYS: LazyLock<Mutex<System>> = LazyLock::new(|| Mutex::new(System::new_all()));
static STATIC: OnceLock<Mutex<Option<(CpuInfo, Vec<GpuInfo>, Vec<DiskInfo>, OsInfo)>>> = OnceLock::new();
static JAVA_CACHE: OnceLock<Mutex<Option<(i64, Vec<JavaInstallation>)>>> = OnceLock::new();

/// Run a PowerShell snippet that prints JSON, returning the parsed value.
pub async fn ps(script: &str) -> Option<Value> {
    let script = script.to_string();
    tokio::task::spawn_blocking(move || ps_blocking(&script)).await.ok().flatten()
}

fn ps_blocking(script: &str) -> Option<Value> {
    let wrapped = format!(
        "$OutputEncoding=[Console]::OutputEncoding=[Text.Encoding]::UTF8; {}",
        script
    );
    let mut cmd = Command::new("powershell.exe");
    cmd.args(["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", &wrapped]);
    hide_console(&mut cmd);
    let out = cmd.output().ok()?;
    let text = String::from_utf8_lossy(&out.stdout).trim().to_string();
    if text.is_empty() {
        return None;
    }
    serde_json::from_str::<Value>(&text).ok()
}

/// Hide the console window for child processes (no flashing PowerShell/java windows).
#[cfg(windows)]
fn hide_console(cmd: &mut std::process::Command) {
    use std::os::windows::process::CommandExt;
    cmd.creation_flags(0x08000000);
}
#[cfg(not(windows))]
fn hide_console(_cmd: &mut std::process::Command) {}

fn first(value: &Value) -> Value {
    if let Some(arr) = value.as_array() {
        arr.first().cloned().unwrap_or(Value::Null)
    } else {
        value.clone()
    }
}

fn s(v: &Value, key: &str) -> String {
    v.get(key).and_then(|x| x.as_str()).unwrap_or("").to_string()
}

pub async fn get_system_info() -> SystemInfo {
    let (cpu_static, gpus, disks, os) = load_static().await;
    let (usage, total_mb, free_mb) = live_cpu_mem();
    let mut cpu = cpu_static.clone();
    cpu.usage_percent = usage;
    // optional temperature
    if let Some(temp) = ps("try { Get-CimInstance -Namespace root/OpenHardwareMonitor -Class Sensor -ErrorAction Stop | Where-Object { $_.SensorType -eq 'Temperature' } | Select-Object Name,Value | ConvertTo-Json -Compress } catch { $null }").await {
        if let Some(arr) = temp.as_array() {
            for t in arr {
                let name = s(t, "Name").to_lowercase();
                let val = t.get("Value").and_then(|v| v.as_f64()).map(|f| f.round() as i64);
                if let Some(val) = val {
                    if name.contains("cpu") || name.contains("package") {
                        cpu.temperature_c = Some(val);
                    }
                }
            }
        }
    }
    let java = detect_java(false).await;
    SystemInfo {
        cpu,
        gpu: gpus,
        memory: MemoryInfo {
            total_mb,
            free_mb,
            used_percent: if total_mb > 0 { ((total_mb - free_mb) as f64 / total_mb as f64) * 100.0 } else { 0.0 },
        },
        disks,
        os,
        java: JavaInfo { detected: java },
        uptime_sec: System::uptime(),
    }
}

fn live_cpu_mem() -> (f64, u64, u64) {
    let mut sys = SYS.lock().unwrap();
    sys.refresh_cpu_usage();
    sys.refresh_memory();
    let usage = sys.global_cpu_usage() as f64;
    let total = sys.total_memory() / 1_048_576;
    let avail = sys.available_memory() / 1_048_576;
    (usage, total, avail)
}

async fn load_static() -> (CpuInfo, Vec<GpuInfo>, Vec<DiskInfo>, OsInfo) {
    let cell = STATIC.get_or_init(|| Mutex::new(None));
    if let Some(v) = cell.lock().unwrap().clone() {
        return v;
    }

    let cpu_raw = ps("Get-CimInstance Win32_Processor | Select-Object Name,NumberOfCores,NumberOfLogicalProcessors,MaxClockSpeed | ConvertTo-Json -Compress").await;
    let cpu_first = cpu_raw.as_ref().map(|v| first(v)).unwrap_or(Value::Null);
    let (brand, freq) = read_cpu_from_sys();

    let model = {
        let m = s(&cpu_first, "Name");
        if m.is_empty() { brand } else { m }
    };
    let threads = cpu_first
        .get("NumberOfLogicalProcessors")
        .and_then(|v| v.as_u64())
        .unwrap_or_else(|| num_cpus_threads()) as u32;
    let cores = cpu_first.get("NumberOfCores").and_then(|v| v.as_u64()).unwrap_or(threads as u64) as u32;
    let speed_ghz = {
        let mhz = cpu_first.get("MaxClockSpeed").and_then(|v| v.as_u64()).unwrap_or(freq);
        (mhz as f64 / 1000.0 * 10.0).round() / 10.0
    };
    let cpu = CpuInfo { model, cores, threads, speed_ghz, usage_percent: 0.0, temperature_c: None };

    let gpu_raw = ps("Get-CimInstance Win32_VideoController | Select-Object Name,AdapterRAM | ConvertTo-Json -Compress").await;
    let mut gpus: Vec<GpuInfo> = Vec::new();
    if let Some(v) = gpu_raw.as_ref() {
        let items: Vec<Value> = if let Some(arr) = v.as_array() {
            arr.clone()
        } else if v.is_object() {
            vec![v.clone()]
        } else {
            Vec::new()
        };
        for g in &items {
            let name = s(g, "Name");
            if name.is_empty() {
                continue;
            }
            let vendor = if name.to_lowercase().contains("nvidia") {
                "NVIDIA"
            } else if name.to_lowercase().contains("amd") || name.to_lowercase().contains("radeon") {
                "AMD"
            } else if name.to_lowercase().contains("intel") {
                "Intel"
            } else {
                "Unknown"
            };
            gpus.push(GpuInfo {
                model: name,
                vendor: vendor.into(),
                vram_mb: g.get("AdapterRAM").and_then(|v| v.as_u64()).map(|b| b / 1_048_576),
                usage_percent: None,
                temperature_c: None,
            });
        }
    }
    if gpus.is_empty() {
        gpus.push(GpuInfo { model: "Не обнаружено".into(), vendor: "Unknown".into(), vram_mb: None, usage_percent: None, temperature_c: None });
    }

    let disk_raw = ps("Get-CimInstance Win32_LogicalDisk -Filter \"DriveType=3\" | Select-Object DeviceID,Size,FreeSpace | ConvertTo-Json -Compress").await;
    let mut disks = Vec::new();
    if let Some(v) = disk_raw.as_ref() {
        let items: Vec<Value> = if let Some(arr) = v.as_array() {
            arr.clone()
        } else if v.is_object() {
            vec![v.clone()]
        } else {
            Vec::new()
        };
        for d in &items {
            disks.push(DiskInfo {
                mount: s(d, "DeviceID"),
                total_gb: d.get("Size").and_then(|v| v.as_u64()).unwrap_or(0) / 1_073_741_824,
                free_gb: d.get("FreeSpace").and_then(|v| v.as_u64()).unwrap_or(0) / 1_073_741_824,
            });
        }
    }

    let os_raw = ps("Get-CimInstance Win32_OperatingSystem | Select-Object Caption,Version,OSArchitecture | ConvertTo-Json -Compress").await;
    let os_first = os_raw.as_ref().map(|v| first(v)).unwrap_or(Value::Null);
    let os = OsInfo {
        platform: "Windows".into(),
        release: {
            let c = s(&os_first, "Caption");
            if c.is_empty() { format!("Windows {}", std::env::consts::OS) } else { c }
        },
        version: {
            let v = s(&os_first, "Version");
            if v.is_empty() { std::env::consts::OS.into() } else { v }
        },
        arch: {
            let a = s(&os_first, "OSArchitecture");
            if a.is_empty() { std::env::consts::ARCH.into() } else { a }
        },
        hostname: System::host_name().unwrap_or_else(|| "PC".into()),
    };

    let bundle = (cpu, gpus, disks, os);
    *cell.lock().unwrap() = Some(bundle.clone());
    bundle
}

fn num_cpus_threads() -> u64 {
    let sys = SYS.lock().unwrap();
    sys.cpus().len() as u64
}

/// Read CPU brand and frequency from the cached sysinfo handle (sync, guard-safe).
fn read_cpu_from_sys() -> (String, u64) {
    let mut sys = SYS.lock().unwrap();
    sys.refresh_cpu_usage();
    sys.refresh_memory();
    let brand = sys.cpus().first().map(|c| c.brand().trim().to_string()).unwrap_or_default();
    let freq = sys.cpus().first().map(|c| c.frequency()).unwrap_or(0);
    (brand, freq)
}

pub fn get_light_metrics() -> SystemInfo {
    let (usage, total_mb, free_mb) = live_cpu_mem();
    let cached = STATIC.get_or_init(|| Mutex::new(None)).lock().unwrap().clone();
    let (mut cpu, gpus, disks, os) = cached.unwrap_or_else(|| {
        (
            CpuInfo::default(),
            vec![GpuInfo::default()],
            Vec::new(),
            OsInfo { platform: "Windows".into(), ..Default::default() },
        )
    });
    cpu.usage_percent = usage;
    SystemInfo {
        cpu,
        gpu: gpus,
        memory: MemoryInfo {
            total_mb,
            free_mb,
            used_percent: if total_mb > 0 { ((total_mb - free_mb) as f64 / total_mb as f64) * 100.0 } else { 0.0 },
        },
        disks,
        os,
        java: JavaInfo { detected: JAVA_CACHE.get_or_init(|| Mutex::new(None)).lock().unwrap().clone().map(|(_, v)| v).unwrap_or_default() },
        uptime_sec: System::uptime(),
    }
}

// ---------------------------------------------------------------------------
// Java
// ---------------------------------------------------------------------------
const JAVA_DIRS: &[&str] = &[
    "C:\\Program Files\\Java",
    "C:\\Program Files\\Eclipse Adoptium",
    "C:\\Program Files\\Microsoft",
    "C:\\Program Files\\Zulu",
    "C:\\Program Files\\Amazon Corretto",
    "C:\\Program Files\\BellSoft",
    "C:\\Program Files (x86)\\Java",
];

fn probe_java(exe: &std::path::Path) -> Option<JavaInstallation> {
    let mut cmd = Command::new(exe);
    cmd.args(["-XshowSettings:properties", "-version"]);
    hide_console(&mut cmd);
    let out = cmd.output().ok()?;
    let text = format!(
        "{}\n{}",
        String::from_utf8_lossy(&out.stdout),
        String::from_utf8_lossy(&out.stderr)
    );
    let mut version = String::new();
    let mut vendor = String::new();
    let mut arch = String::new();
    for line in text.lines() {
        let l = line.trim();
        if let Some(v) = l.strip_prefix("java.version =") {
            version = v.trim().to_string();
        } else if let Some(v) = l.strip_prefix("java.vendor =") {
            vendor = v.trim().to_string();
        } else if let Some(v) = l.strip_prefix("os.arch =") {
            arch = v.trim().to_string();
        }
    }
    if version.is_empty() {
        return None;
    }
    let major = if let Some(rest) = version.strip_prefix("1.") {
        rest.split('.').next().and_then(|x| x.parse::<u32>().ok()).unwrap_or(0)
    } else {
        version.split('.').next().and_then(|x| x.parse::<u32>().ok()).unwrap_or(0)
    };
    Some(JavaInstallation {
        path: exe.to_string_lossy().to_string(),
        version,
        major,
        vendor: if vendor.is_empty() { None } else { Some(vendor) },
        arch: if arch.is_empty() { None } else { Some(arch) },
    })
}

pub async fn detect_java(force: bool) -> Vec<JavaInstallation> {
    let cell = JAVA_CACHE.get_or_init(|| Mutex::new(None));
    {
        let guard = cell.lock().unwrap();
        if !force {
            if let Some((at, data)) = guard.as_ref() {
                if paths::now_ms() - at < 60_000 {
                    return data.clone();
                }
            }
        }
    }
    let result = tokio::task::spawn_blocking(detect_java_blocking).await.unwrap_or_default();
    *cell.lock().unwrap() = Some((paths::now_ms(), result.clone()));
    result
}

fn detect_java_blocking() -> Vec<JavaInstallation> {
    let mut candidates: Vec<std::path::PathBuf> = Vec::new();
    if let Ok(home) = std::env::var("JAVA_HOME") {
        candidates.push(std::path::PathBuf::from(home).join("bin").join("java.exe"));
    }
    // User-configured Java (Settings → Путь к Java) always participates.
    if let Some(p) = crate::commands::settings_snapshot().java_path {
        if !p.trim().is_empty() {
            candidates.push(std::path::PathBuf::from(p));
        }
    }
    for base in JAVA_DIRS {
        let base = std::path::Path::new(base);
        if !base.exists() {
            continue;
        }
        if let Ok(entries) = std::fs::read_dir(base) {
            for e in entries.flatten() {
                let p = e.path();
                let direct = p.join("bin").join("java.exe");
                if direct.exists() {
                    candidates.push(direct);
                }
                if let Ok(subs) = std::fs::read_dir(&p) {
                    for s in subs.flatten() {
                        let sj = s.path().join("bin").join("java.exe");
                        if sj.exists() {
                            candidates.push(sj);
                        }
                    }
                }
            }
        }
    }
    // Mojang runtime + managed runtimes
    let mut rt_bases = Vec::new();
    if let Some(appdata) = dirs::config_dir() {
        rt_bases.push(appdata.join(".minecraft").join("runtime"));
    }
    rt_bases.push(paths::user_data().join("runtime"));
    for base in rt_bases {
        if let Ok(comps) = std::fs::read_dir(&base) {
            for comp in comps.flatten() {
                let cpath = comp.path();
                let direct = cpath.join("bin").join("java.exe");
                if direct.exists() {
                    candidates.push(direct);
                    continue;
                }
                if let Ok(plats) = std::fs::read_dir(&cpath) {
                    for pl in plats.flatten() {
                        let sub = pl.path().join(comp.file_name()).join("bin").join("java.exe");
                        if sub.exists() {
                            candidates.push(sub);
                        }
                    }
                }
            }
        }
    }
    // PATH java
    let mut where_cmd = Command::new("where");
    where_cmd.arg("java");
    hide_console(&mut where_cmd);
    if let Ok(out) = where_cmd.output() {
        for line in String::from_utf8_lossy(&out.stdout).lines() {
            let p = line.trim();
            if !p.is_empty() {
                candidates.push(std::path::PathBuf::from(p));
            }
        }
    }

    let mut seen = std::collections::HashSet::new();
    let mut result = Vec::new();
    for c in candidates {
        let key = c.to_string_lossy().to_lowercase();
        if !seen.insert(key) {
            continue;
        }
        if let Some(info) = probe_java(&c) {
            result.push(info);
        }
    }
    result.sort_by(|a, b| b.major.cmp(&a.major));
    result
}

pub fn pick_java(major: u32, detected: &[JavaInstallation]) -> Option<JavaInstallation> {
    if let Some(exact) = detected.iter().find(|j| j.major == major) {
        return Some(exact.clone());
    }
    let at_least = detected.iter().filter(|j| j.major >= major).min_by_key(|j| j.major);
    at_least.cloned().or_else(|| detected.first().cloned())
}

// ---------------------------------------------------------------------------
// Recommendations
// ---------------------------------------------------------------------------
pub fn recommend(profile: &str, total_ram_mb: u64, threads: u32) -> Recommendation {
    let usable = ((total_ram_mb as f64 * 0.5) as u64).max(2048);
    let cap: u64 = 16384;
    let mut reason: Vec<String> = Vec::new();
    let mut ram: u64 = match profile {
        "max_fps" => {
            reason.push("Профиль «Максимальный FPS»: умеренное выделение RAM, агрессивная оптимизация.".into());
            ((total_ram_mb as f64 * 0.4) as u64).max(3072)
        }
        "low_end" => {
            reason.push("Слабый ПК: минимально достаточный объём памяти, чтобы ОС оставалось свободное место.".into());
            ((total_ram_mb as f64 * 0.35) as u64).clamp(2048, 4096)
        }
        "beautiful" => {
            reason.push("Красивая графика и шейдеры требуют больше памяти и ресурсов.".into());
            ((total_ram_mb as f64 * 0.6) as u64).max(6144)
        }
        _ => {
            reason.push("Сбалансированный профиль: разумный компромисс между стабильностью и качеством.".into());
            usable
        }
    };
    ram = ram.min(cap);
    ram = ((ram + 256) / 512) * 512;
    if ram > usable {
        ram = (usable / 512) * 512;
        reason.push(format!("Ограничено ~50% доступной памяти ({total_ram_mb} МБ всего)."));
    }
    let _ = threads;
    let jvm_args = [
        "-XX:+UseG1GC",
        "-XX:+ParallelRefProcEnabled",
        "-XX:MaxGCPauseMillis=200",
        "-XX:+UnlockExperimentalVMOptions",
        "-XX:+DisableExplicitGC",
        "-XX:G1NewSizePercent=30",
        "-XX:G1MaxNewSizePercent=40",
        "-XX:G1HeapRegionSize=8M",
        "-XX:G1ReservePercent=20",
        "-XX:G1HeapWastePercent=5",
        "-XX:G1MixedGCCountTarget=4",
        "-XX:InitiatingHeapOccupancyPercent=15",
        "-XX:G1MixedGCLiveThresholdPercent=90",
        "-XX:G1RSetUpdatingPauseTimePercent=5",
        "-XX:SurvivorRatio=32",
        "-XX:+PerfDisableSharedMem",
        "-XX:MaxTenuringThreshold=1",
    ]
    .join(" ");
    let max_fps: Value = match profile {
        "max_fps" => Value::String("unlimited".into()),
        "beautiful" => Value::from(120),
        _ => Value::from(260),
    };
    let render_distance = match profile {
        "beautiful" => 16,
        "low_end" => 6,
        "max_fps" => 8,
        _ => 12,
    };
    Recommendation {
        ram_mb: ram as u32,
        java_path: None,
        jvm_args,
        graphics_profile: profile.into(),
        reason,
        render_distance,
        simulation_distance: render_distance.clamp(5, 12),
        max_fps,
    }
}

// ---------------------------------------------------------------------------
// Safe cleanup
// ---------------------------------------------------------------------------
pub fn cleanup(targets: &[String]) -> (u64, Vec<String>) {
    let mut freed = 0u64;
    let mut removed = Vec::new();
    let mut dirs: Vec<std::path::PathBuf> = Vec::new();
    if targets.iter().any(|t| t == "cache") {
        dirs.push(paths::cache_dir().join("installers"));
    }
    if targets.iter().any(|t| t == "temp") {
        dirs.push(paths::cache_dir().join("tmp"));
    }
    for dir in dirs {
        if let Ok(entries) = std::fs::read_dir(&dir) {
            for e in entries.flatten() {
                let p = e.path();
                let size = if p.is_dir() { dir_size(&p) } else { p.metadata().map(|m| m.len()).unwrap_or(0) };
                let ok = if p.is_dir() {
                    std::fs::remove_dir_all(&p).is_ok()
                } else {
                    std::fs::remove_file(&p).is_ok()
                };
                if ok {
                    freed += size;
                    removed.push(p.to_string_lossy().to_string());
                }
            }
        }
    }
    (freed, removed)
}

fn dir_size(dir: &std::path::Path) -> u64 {
    let mut size = 0;
    if let Ok(entries) = std::fs::read_dir(dir) {
        for e in entries.flatten() {
            let p = e.path();
            if p.is_dir() {
                size += dir_size(&p);
            } else {
                size += p.metadata().map(|m| m.len()).unwrap_or(0);
            }
        }
    }
    size
}
