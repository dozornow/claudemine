use serde_json::json;

const VERSION: &str = env!("CARGO_PKG_VERSION");

pub fn changelog() -> serde_json::Value {
    json!([
        {
            "version": VERSION,
            "date": "2026-12-12",
            "channel": "stable",
            "notes": "Первый релиз CLAUDEMINE (Tauri).\n• Dashboard, установка Minecraft (Vanilla/Fabric/Quilt/Forge/NeoForge)\n• Manager модов через Modrinth с проверкой зависимостей\n• Три готовые сборки: Графика, Максимальный FPS, Нормальная игра\n• LAN-комнаты: обнаружение миров, TCP-туннель, UPnP, relay-фолбэк\n• PC Optimizer: анализ системы, подбор RAM/JVM/графики\n• Профили, логи, скриншоты, настройки, уведомления"
        }
    ])
}

pub async fn check() -> serde_json::Value {
    json!({
        "status": "current",
        "currentVersion": VERSION,
        "message": "Автообновление не настроено (локальная сборка)."
    })
}
