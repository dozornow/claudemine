use crate::model::*;
use crate::paths;
use crate::versions::{library_path_from_name, resolve_version, rule_applies};
use std::collections::HashMap;
use std::path::PathBuf;
use std::process::Stdio;
use std::sync::{LazyLock, Mutex};

pub static RUNNING: LazyLock<Mutex<HashMap<String, u32>>> = LazyLock::new(|| Mutex::new(HashMap::new()));
pub static STARTED_AT: LazyLock<Mutex<HashMap<String, i64>>> = LazyLock::new(|| Mutex::new(HashMap::new()));

fn flatten_args(arr: Option<&Vec<serde_json::Value>>, features: &HashMap<String, bool>) -> Vec<String> {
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

fn substitute(arg: &str, vars: &HashMap<String, String>) -> String {
    let mut out = String::new();
    let mut chars = arg.chars().peekable();
    while let Some(c) = chars.next() {
        if c == '$' && chars.peek() == Some(&'{') {
            chars.next();
            let mut key = String::new();
            while let Some(&nc) = chars.peek() {
                if nc == '}' {
                    chars.next();
                    break;
                }
                key.push(nc);
                chars.next();
            }
            if let Some(v) = vars.get(&key) {
                out.push_str(v);
            } else {
                out.push_str("${");
                out.push_str(&key);
                out.push('}');
            }
        } else {
            out.push(c);
        }
    }
    out
}

async fn build_classpath(version: &VersionJson, game_dir: &std::path::Path) -> String {
    let features = HashMap::new();
    let mut entries: Vec<String> = Vec::new();
    for lib in version.libraries.clone().unwrap_or_default() {
        if !rule_applies(&lib.rules, &features) {
            continue;
        }
        if lib.natives.as_ref().map(|n| !n.is_empty()).unwrap_or(false) {
            continue;
        }
        let art = lib.downloads.as_ref().and_then(|d| d.artifact.clone());
        if let Some(art) = art {
            if let Some(p) = art.path {
                entries.push(game_dir.join("libraries").join(p.replace('/', std::path::MAIN_SEPARATOR_STR)).to_string_lossy().to_string());
            } else if art.url.is_some() {
                entries.push(game_dir.join("libraries").join(library_path_from_name(&lib.name).replace('/', std::path::MAIN_SEPARATOR_STR)).to_string_lossy().to_string());
            }
        } else if lib.url.is_some() {
            entries.push(game_dir.join("libraries").join(library_path_from_name(&lib.name).replace('/', std::path::MAIN_SEPARATOR_STR)).to_string_lossy().to_string());
        }
    }
    let jar = game_dir.join("versions").join(&version.id).join(format!("{}.jar", version.id));
    if jar.exists() {
        entries.push(jar.to_string_lossy().to_string());
    }
    entries.join(";")
}

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LaunchResult {
    pub instance_id: String,
    pub pid: u32,
    pub started_at: i64,
    pub command: String,
}

pub async fn launch(
    instance: Instance,
    account: Account,
    access_token: String,
    settings_java: Option<String>,
) -> Result<LaunchResult, String> {
    if !instance.installed {
        return Err("Сборка ещё не установлена. Сначала установите игру.".into());
    }
    let instance_id = instance.id.clone();
    let game_dir = PathBuf::from(&instance.game_dir);
    let _ = paths::ensure_dir(&game_dir);

    let version_id = instance.launch_version.clone().unwrap_or_else(|| instance.mc_version.clone());
    let version = resolve_version(&version_id, Some(&game_dir)).await?;

    let java = if let Some(j) = &settings_java {
        j.clone()
    } else if let Some(j) = &instance.java_path {
        j.clone()
    } else {
        let major = version.java_version.as_ref().map(|j| j.major_version).unwrap_or(17);
        let detected = crate::system::detect_java(false).await;
        match crate::system::pick_java(major, &detected) {
            Some(j) => j.path,
            None => {
                // No suitable Java installed — download the official Mojang runtime.
                let component = version
                    .java_version
                    .as_ref()
                    .map(|j| j.component.clone())
                    .filter(|c| !c.is_empty())
                    .unwrap_or_else(|| "java-runtime-gamma".into());
                let log = std::sync::Arc::new(|_l: String| {}) as std::sync::Arc<dyn Fn(String) + Send + Sync>;
                crate::installer::download_java_runtime(&component, log).await?
            }
        }
    };

    let user_type = if account.kind == "microsoft" { "msa" } else { "legacy" };

    let classpath = build_classpath(&version, &game_dir).await;
    let natives_dir = game_dir.join("natives");
    let assets_dir = game_dir.join("assets");
    let mut vars: HashMap<String, String> = HashMap::new();
    let m = |s: &str| s.to_string();
    vars.insert("auth_player_name".into(), account.username.clone());
    vars.insert("version_name".into(), version.id.clone());
    vars.insert("game_directory".into(), m(&game_dir.to_string_lossy()));
    vars.insert("assets_root".into(), m(&assets_dir.to_string_lossy()));
    vars.insert("assets_index_name".into(), version.assets.clone().or_else(|| version.asset_index.as_ref().map(|a| a.id.clone())).unwrap_or_else(|| "legacy".into()));
    vars.insert("auth_uuid".into(), account.uuid.clone());
    vars.insert("auth_access_token".into(), access_token.clone());
    vars.insert("auth_session".into(), access_token);
    vars.insert("user_type".into(), user_type.into());
    vars.insert("version_type".into(), version.kind.clone().unwrap_or_else(|| "release".into()));
    vars.insert("clientid".into(), "claudemine".into());
    vars.insert("auth_xuid".into(), "0".into());
    vars.insert("user_properties".into(), "{}".into());
    vars.insert("resolution_width".into(), "1280".into());
    vars.insert("resolution_height".into(), "720".into());
    vars.insert("natives_directory".into(), m(&natives_dir.to_string_lossy()));
    vars.insert("launcher_name".into(), "CLAUDEMINE".into());
    vars.insert("launcher_version".into(), "0.1.0".into());
    vars.insert("classpath".into(), classpath.clone());
    vars.insert("classpath_separator".into(), ";".into());
    vars.insert("library_directory".into(), m(&game_dir.join("libraries").to_string_lossy()));
    vars.insert("primary_jar".into(), m(&game_dir.join("versions").join(&version.id).join(format!("{}.jar", version.id)).to_string_lossy()));

    let features: HashMap<String, bool> = HashMap::new();
    let ram = instance.ram_mb.max(512);
    let mut jvm_args: Vec<String> = vec![format!("-Xmx{ram}M"), format!("-Xms{}M", ram.min(1024))];
    jvm_args.push("-Dfile.encoding=UTF-8".into());
    jvm_args.push("-Dminecraft.launcher.brand=CLAUDEMINE".into());
    jvm_args.push("-Dminecraft.launcher.version=0.1.0".into());
    if !instance.jvm_args.trim().is_empty() {
        for a in instance.jvm_args.split_whitespace() {
            jvm_args.push(a.to_string());
        }
    }
    let mut has_cp = false;
    if let Some(args) = version.arguments.as_ref().and_then(|a| a.jvm.clone()) {
        let flat: Vec<String> = flatten_args(Some(&args), &features).iter().map(|a| substitute(a, &vars)).collect();
        if flat.iter().any(|a| a == "-cp" || a == "-classpath") {
            has_cp = true;
        }
        jvm_args.extend(flat);
    }
    if !has_cp {
        jvm_args.push(format!("-Djava.library.path={}", natives_dir.to_string_lossy()));
        jvm_args.push("-cp".into());
        jvm_args.push(classpath.clone());
    }

    let mut game_args: Vec<String> = Vec::new();
    if let Some(args) = version.arguments.as_ref().and_then(|a| a.game.clone()) {
        game_args = flatten_args(Some(&args), &features).iter().map(|a| substitute(a, &vars)).collect();
    } else if let Some(legacy) = &version.minecraft_arguments {
        game_args = legacy.split_whitespace().map(|a| substitute(a, &vars)).collect();
    }

    let main_class = version.main_class.clone().unwrap_or_else(|| "net.minecraft.client.main.Main".into());
    let mut full_args = jvm_args.clone();
    full_args.push(main_class);
    full_args.extend(game_args);

    let log_dir = game_dir.join("logs");
    let _ = paths::ensure_dir(&log_dir);
    let launch_log = log_dir.join("claudemine-launch.log");
    use std::io::Write;
    let mut log = std::fs::OpenOptions::new().create(true).append(true).open(&launch_log).ok();
    if let Some(f) = log.as_mut() {
        let _ = writeln!(f, "\n===== CLAUDEMINE launch {} =====", paths::now_ms());
    }

    let mut cmd = tokio::process::Command::new(&java);
    cmd.args(&full_args).current_dir(&game_dir);
    cmd.stdout(Stdio::piped()).stderr(Stdio::piped());
    #[cfg(windows)]
    {
        // Hide console window for the child.
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x08000000);
    }
    let child = cmd.spawn().map_err(|e| format!("Не удалось запустить игру: {e}"))?;
    let pid = child.id().unwrap_or(0);
    let instance_id_owned = instance.id.clone();
    RUNNING.lock().unwrap().insert(instance_id_owned.clone(), pid);
    STARTED_AT.lock().unwrap().insert(instance_id_owned.clone(), paths::now_ms());

    // Waiter task: stream output to the launcher log and clean up on exit.
    let launch_log2 = launch_log.clone();
    tokio::spawn(async move {
        let mut child = child;
        let mut out = child.stdout.take();
        let mut err = child.stderr.take();
        let log_path = launch_log2.clone();
        let stdout_task = tokio::spawn(async move {
            use tokio::io::AsyncReadExt;
            if let Some(s) = out.as_mut() {
                let mut buf = [0u8; 8192];
                while let Ok(n) = s.read(&mut buf).await {
                    if n == 0 {
                        break;
                    }
                    append_log(&log_path, &buf[..n]);
                }
            }
        });
        let log_path2 = launch_log2.clone();
        let stderr_task = tokio::spawn(async move {
            use tokio::io::AsyncReadExt;
            if let Some(s) = err.as_mut() {
                let mut buf = [0u8; 8192];
                while let Ok(n) = s.read(&mut buf).await {
                    if n == 0 {
                        break;
                    }
                    append_log(&log_path2, &buf[..n]);
                }
            }
        });
        let _ = child.wait().await;
        let _ = stdout_task.await;
        let _ = stderr_task.await;
        RUNNING.lock().unwrap().remove(&instance_id_owned);
    });

    Ok(LaunchResult {
        instance_id: instance.id.clone(),
        pid,
        started_at: paths::now_ms(),
        command: format!("{} {}", java, full_args.join(" ")),
    })
}

fn append_log(path: &std::path::Path, data: &[u8]) {
    use std::io::Write;
    if let Ok(mut f) = std::fs::OpenOptions::new().create(true).append(true).open(path) {
        let _ = f.write_all(data);
    }
}

pub fn running() -> Vec<u32> {
    RUNNING.lock().unwrap().values().copied().collect()
}

pub fn kill(instance_id: &str) {
    let pid = RUNNING.lock().unwrap().remove(instance_id);
    if let Some(pid) = pid {
        let _ = std::process::Command::new("taskkill")
            .args(["/PID", &pid.to_string(), "/T", "/F"])
            .creation_flags_no_window()
            .output();
    }
}

trait NoWindow {
    fn creation_flags_no_window(&mut self) -> &mut Self;
}
#[cfg(windows)]
impl NoWindow for std::process::Command {
    fn creation_flags_no_window(&mut self) -> &mut Self {
        use std::os::windows::process::CommandExt;
        self.creation_flags(0x08000000)
    }
}
#[cfg(not(windows))]
impl NoWindow for std::process::Command {
    fn creation_flags_no_window(&mut self) -> &mut Self {
        self
    }
}
