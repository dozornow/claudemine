# CLAUDEMINE

[![Release](https://img.shields.io/github/v/release/dozornow/claudemine?label=release)](https://github.com/dozornow/claudemine/releases/latest)
[![Website](https://img.shields.io/badge/website-claudemine-d97757)](https://dozornow.github.io/claudemine/)

**Скачать:** [последний релиз](https://github.com/dozornow/claudemine/releases/latest) · **Сайт:** https://dozornow.github.io/claudemine/

Персональный Minecraft-лаунчер для двух игроков: интерфейс в стиле **Material 3
Expressive**, реальная установка игры, менеджер модов (Modrinth), готовые сборки,
совместная игра по LAN/интернету и оптимизация ПК.

**Стек:** Tauri 2 (Rust) + React 18 + TypeScript + Vite + Tailwind CSS.
UI (React) общается с Rust-бэкендом через типизированный IPC-мост
(`window.claudemine`, команды `invoke`).

## Готовый установщик

После сборки NSIS-инсталлятор лежит здесь:

```
src-tauri/target/release/bundle/nsis/CLAUDEMINE_0.1.0_x64-setup.exe
```

## Сборка (Windows, без Visual Studio)

Проект собран на **GNU-цепочке** (Rust `stable-x86_64-pc-windows-gnu` + MinGW-w64),
чтобы не требовать многогигабайтных MSVC Build Tools.

Используемые инструменты (уже установлены в этой среде):

- Rust 1.100 (GNU) — `E:\cm-tools\rustup`, `E:\cm-tools\cargo`
- MinGW-w64 16.2 (GCC) — `E:\cm-tools\mingw\mingw64`
- Ссылка на линкер закреплена в `src-tauri/.cargo/config.toml`

Команды:

```powershell
$env:RUSTUP_HOME='E:\cm-tools\rustup'
$env:CARGO_HOME='E:\cm-tools\cargo'
$env:PATH="E:\cm-tools\cargo\bin;E:\cm-tools\mingw\mingw64\bin;$env:PATH"

npm install
npm run tauri dev      # разработка (Vite + Tauri)
npm run tauri build    # релиз + NSIS setup.exe
```

Обычная веб-разработка без Rust:

```powershell
npm run dev
npm run typecheck
npm run build
```

## Архитектура

```
src/
  shared/            # общие типы + IPC-контракт (ClaudemineApi)
  renderer/          # React UI (Vite root)
    index.html
    src/
      bridge.ts      # мост window.claudemine → invoke/listen (Tauri)
      pages/         # Dashboard, Install, Builds, Mods, Lan, Optimizer, ...
      components/ui  # Material 3 Expressive компоненты
      theme/         # темы и акцентные цвета
      state/store.ts # zustand
src-tauri/           # Rust-бэкенд (Tauri 2)
  src/
    lib.rs           # builder, команды, тикер метрик
    commands.rs      # все #[tauri::command]
    model.rs         # serde-модели (camelCase)
    paths.rs store.rs
    download.rs      # загрузчик: докачка, пауза, отмена, ретраи, скорость/ETA
    versions.rs      # Mojang + Fabric/Quilt/Forge/NeoForge, inheritsFrom
    installer.rs     # пайплайн установки, нативы, Java-рантайм, проверка
    launcher.rs      # сборка JVM-команды, запуск, лог
    auth.rs          # Microsoft device-code → XBL → XSTS → Minecraft; offline
    mods.rs presets.rs
    lan.rs upnp.rs   # multicast-обнаружение, TCP-туннель, UPnP, relay
    system.rs logs.rs screenshots.rs updater.rs
  tauri.conf.json    # окно, asset-протокол, NSIS
  capabilities/      # разрешения окна (minimize/maximize/close/drag)
  icons/             # сгенерированные иконки (PNG + ICO)
scripts/
  make-icons.mjs     # генератор иконок без зависимостей
  relay.mjs          # standalone relay-сервер для игры через интернет
legacy-electron/     # предыдущая Electron-версия бэкенда (для справки)
```

## Что реализовано по-настоящему

- **Установка Minecraft** — реальный манифест Mojang, клиент, библиотеки
  (правила ОС, нативы), ресурсы, распаковка нативов (крейт `zip`), выбор Java
  и загрузка официального рантайма Mojang. Всё — в выбранную папку.
- **Загрузчик** — докачка `.part`, пауза/продолжение/отмена, скорость и ETA,
  3 попытки с backoff, проверка SHA-1.
- **Загрузчики** — Vanilla, Fabric, Quilt (профили), Forge, NeoForge
  (официальный установщик через Java), корректная обработка `inheritsFrom`.
- **Авторизация** — официальный Microsoft device-code flow → Xbox Live → XSTS →
  Minecraft, профиль и скин. Offline-профили помечены (только одиночная игра
  и локальные серверы).
- **Mods (Modrinth)** — живой API: поиск, установка с рекурсивным разрешением
  зависимостей, включение/удаление, поиск дубликатов и отсутствующих зависимостей.
- **Три готовые сборки** с выбором модов и пропуском несовместимых версий.
- **Совместная игра** — обнаружение LAN-миров (UDP-multicast 224.0.2.60:4445),
  реальный TCP-туннель к порту мира, общий секрет в коде комнаты, авто-открытие
  порта через UPnP и relay-фолбэк.
- **PC Optimizer** — железо (sysinfo + PowerShell CIM), поиск Java, подбор
  RAM/JVM/графики, безопасная очистка только кэша лаунчера.
- **Логи и вылеты** — чтение и анализ причин; **скриншоты**; **профили**.

## Проверка

Встроенный self-test бэкенда (реальные API):

```powershell
$env:CLAUDEMINE_SMOKE="1"
.\src-tauri\target\debug\claudemine.exe
```

Проверено: 104 версии Mojang, реальные CPU/GPU/RAM/диски/Java, поиск Modrinth,
3 пресета, все 10 страниц UI.

## Известные ограничения

- Локализация: интерфейс на русском (настройка языка сохраняется).
- Автообновление: проверка по фиду не настроена (честно сообщает о локальной сборке).
- Игра через интернет: прямое соединение через UPnP; при строгом NAT — relay
  (`node scripts/relay.mjs`, хост/порт задаётся в настройках).
- CurseForge не подключён (нужен API-ключ).
- Токены Microsoft хранятся в файле конфигурации в профиле пользователя.