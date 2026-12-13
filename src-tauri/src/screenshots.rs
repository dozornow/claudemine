use crate::model::*;
use crate::store::Store;
use std::path::PathBuf;

pub fn list(store: &Store, instance_id: Option<&str>) -> Vec<Screenshot> {
    let mut out = Vec::new();
    let instances: Vec<Instance> = match instance_id {
        Some(id) => crate::instances::get(store, id).into_iter().collect(),
        None => store.data.instances.clone(),
    };
    for inst in instances {
        let dir = PathBuf::from(&inst.game_dir).join("screenshots");
        let Ok(entries) = std::fs::read_dir(&dir) else { continue };
        for e in entries.flatten() {
            let name = e.file_name().to_string_lossy().to_string();
            let lower = name.to_lowercase();
            if !(lower.ends_with(".png") || lower.ends_with(".jpg") || lower.ends_with(".jpeg")) {
                continue;
            }
            let Ok(meta) = e.metadata() else { continue };
            if !meta.is_file() {
                continue;
            }
            out.push(Screenshot {
                name,
                path: e.path().to_string_lossy().to_string(),
                instance_id: Some(inst.id.clone()),
                size_bytes: meta.len(),
                modified: meta
                    .modified()
                    .ok()
                    .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
                    .map(|d| d.as_millis() as i64)
                    .unwrap_or(0),
            });
        }
    }
    out.sort_by(|a, b| b.modified.cmp(&a.modified));
    out
}
