use crate::model::*;
use crate::paths;
use std::path::PathBuf;

#[derive(serde::Serialize, serde::Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct PersistedRoot {
    pub settings: AppSettings,
    pub accounts: Vec<StoredAccount>,
    pub default_account_id: Option<String>,
    pub instances: Vec<Instance>,
    pub seen_changelog: String,
}

impl Default for AppSettings {
    fn default() -> Self {
        AppSettings {
            language: "ru".into(),
            theme: "dark".into(),
            accent: "violet".into(),
            install_root: paths::default_install_root().to_string_lossy().to_string(),
            default_ram_mb: 4096,
            max_concurrent_downloads: 8,
            auto_update: true,
            check_mod_updates: true,
            notifications: Notifications::default(),
            show_snapshots: false,
            java_path: None,
            close_to_tray: true,
            max_download_threads: 8,
            lan_relay_host: None,
            lan_relay_port: None,
        }
    }
}

impl Default for PersistedRoot {
    fn default() -> Self {
        PersistedRoot {
            settings: AppSettings::default(),
            accounts: Vec::new(),
            default_account_id: None,
            instances: Vec::new(),
            seen_changelog: String::new(),
        }
    }
}

pub struct Store {
    pub data: PersistedRoot,
    file: PathBuf,
}

impl Store {
    pub fn load() -> Self {
        let file = paths::config_dir().join("claudemine.json");
        let data = std::fs::read_to_string(&file)
            .ok()
            .and_then(|raw| serde_json::from_str::<PersistedRoot>(&raw).ok())
            .unwrap_or_default();
        Store { data, file }
    }

    pub fn save(&self) {
        let _ = paths::ensure_dir(&paths::config_dir());
        if let Ok(text) = serde_json::to_string_pretty(&self.data) {
            let tmp = self.file.with_extension("json.tmp");
            if std::fs::write(&tmp, text).is_ok() {
                let _ = std::fs::rename(&tmp, &self.file);
            }
        }
    }

    pub fn settings(&self) -> &AppSettings {
        &self.data.settings
    }
}
