use std::path::{Path, PathBuf};

fn appdata() -> PathBuf {
    dirs::data_dir().unwrap_or_else(|| PathBuf::from("."))
}

/// Root application data directory (%APPDATA%\claudemine).
pub fn user_data() -> PathBuf {
    appdata().join("claudemine")
}

pub fn config_dir() -> PathBuf {
    user_data().join("config")
}

pub fn cache_dir() -> PathBuf {
    user_data().join("cache")
}

pub fn shared_dir() -> PathBuf {
    user_data().join("shared")
}

pub fn logs_dir() -> PathBuf {
    user_data().join("logs")
}

pub fn default_install_root() -> PathBuf {
    appdata().join(".claudemine")
}

pub fn ensure_dir(dir: &Path) -> std::io::Result<()> {
    std::fs::create_dir_all(dir)
}

pub fn ensure_all() {
    let _ = ensure_dir(&config_dir());
    let _ = ensure_dir(&cache_dir());
    let _ = ensure_dir(&shared_dir());
    let _ = ensure_dir(&logs_dir());
}

/// Join a path, refusing to escape the given root.
pub fn safe_join(root: &Path, rel: &str) -> Result<PathBuf, String> {
    let cleaned = rel.replace('\\', "/");
    let mut out = root.to_path_buf();
    for part in cleaned.split('/') {
        if part.is_empty() || part == "." {
            continue;
        }
        if part == ".." {
            return Err(format!("path escapes root: {rel}"));
        }
        out.push(part);
    }
    Ok(out)
}

pub fn now_ms() -> i64 {
    use std::time::{SystemTime, UNIX_EPOCH};
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis() as i64).unwrap_or(0)
}
