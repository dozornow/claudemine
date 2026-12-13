import { invoke } from '@tauri-apps/api/core'
import { listen, type UnlistenFn } from '@tauri-apps/api/event'
import type { ClaudemineApi } from '@shared/ipc'

const inv = <T>(cmd: string, args?: Record<string, unknown>): Promise<T> => invoke<T>(cmd, args)

function sub<T>(event: string, cb: (payload: T) => void): () => void {
  let un: UnlistenFn | null = null
  let disposed = false
  listen<T>(event, (e) => cb(e.payload)).then((u) => {
    if (disposed) u()
    else un = u
  })
  return () => {
    disposed = true
    un?.()
  }
}

const api: ClaudemineApi = {
  app: {
    info: () => inv('app_info'),
    minimize: () => void inv('app_minimize'),
    maximize: () => void inv('app_maximize'),
    close: () => void inv('app_close'),
    openExternal: (url) => inv('app_open_external', { url }),
    openPath: (path) => inv('app_open_path', { path }),
    revealPath: (path) => inv('app_reveal_path', { path }),
    pickDirectory: (title, defaultPath) => inv('app_pick_directory', { title, defaultPath }),
    pickFile: (filters) => inv('app_pick_file', { filters }),
    saveFile: (defaultName) => inv('app_save_file', { defaultName }),
    checkUpdates: () => inv('app_check_updates'),
    changelog: () => inv('app_changelog')
  },
  settings: {
    get: () => inv('settings_get'),
    set: (patch) => inv('settings_set', { patch })
  },
  accounts: {
    list: () => inv('accounts_list'),
    getDefault: () => inv('accounts_get_default'),
    addOffline: (username) => inv('accounts_add_offline', { username }),
    msStart: () => inv('accounts_ms_start'),
    msPoll: (flowId) => inv('accounts_ms_poll', { flowId }),
    msCancel: (flowId) => inv('accounts_ms_cancel', { flowId }),
    remove: (id) => inv('accounts_remove', { id }),
    setDefault: (id) => inv('accounts_set_default', { id }),
    refresh: (id) => inv('accounts_refresh', { id })
  },
  versions: {
    list: () => inv('versions_list'),
    loaders: (kind, mcVersion) => inv('versions_loaders', { kind, mcVersion })
  },
  install: {
    start: (input) => inv('install_start', { input }),
    pause: (taskId) => inv('install_pause', { taskId }),
    resume: (taskId) => inv('install_resume', { taskId }),
    cancel: (taskId) => inv('install_cancel', { taskId }),
    verify: (instanceId, repair) => inv('install_verify', { instanceId, repair }),
    repair: (instanceId) => inv('install_repair', { instanceId }),
    active: () => inv('install_active')
  },
  instances: {
    list: () => inv('instances_list'),
    create: (input) => inv('instances_create', { input }),
    update: (id, patch) => inv('instances_update', { id, patch }),
    remove: (id) => inv('instances_remove', { id }),
    duplicate: (id, name) => inv('instances_duplicate', { id, name }),
    rename: (id, name) => inv('instances_rename', { id, name }),
    export: (id, dest) => inv('instances_export', { id, dest }),
    import: (src) => inv('instances_import', { src }),
    launch: (id) => inv('instances_launch', { id }),
    running: () => inv('instances_running'),
    kill: (id) => inv('instances_kill', { id }),
    addLocalFolder: (input) => inv('instances_add_local_folder', { input })
  },
  mods: {
    search: (q) => inv('mods_search', { query: q }),
    project: (id) => inv('mods_project', { id }),
    versions: (projectId, mcVersion, loader) => inv('mods_versions', { projectId, mcVersion, loader }),
    install: (input) => inv('mods_install', { input }),
    uninstall: (instanceId, modId) => inv('mods_uninstall', { instanceId, modId }),
    toggle: (instanceId, modId, enabled) => inv('mods_toggle', { instanceId, modId, enabled }),
    conflicts: (instanceId) => inv('mods_conflicts', { instanceId }),
    presets: () => inv('mods_presets'),
    installPreset: (input) => inv('mods_install_preset', { input }),
    installLocalPreset: (input) => inv('mods_install_local_preset', { input })
  },
  lan: {
    scanStart: () => inv('lan_scan_start'),
    scanStop: () => inv('lan_scan_stop'),
    detect: () => inv('lan_detect'),
    host: (world, mcVersion) => inv('lan_host', { world, mcVersion }),
    join: (code, mcVersion) => inv('lan_join', { code, mcVersion }),
    leave: () => inv('lan_leave'),
    getRoom: () => inv('lan_get_room')
  },
  system: {
    info: () => inv('system_info'),
    metrics: () => inv('system_metrics'),
    java: () => inv('system_java'),
    recommend: (profile) => inv('system_recommend', { profile }),
    cleanup: (targets) => inv('system_cleanup', { targets })
  },
  logs: {
    list: (instanceId) => inv('logs_list', { instanceId }),
    read: (path, tail) => inv('logs_read', { path, tail }),
    analyze: (path) => inv('logs_analyze', { path }),
    clear: () => inv('logs_clear')
  },
  screenshots: {
    list: (instanceId) => inv('screenshots_list', { instanceId }),
    openFolder: (instanceId) => inv('screenshots_open_folder', { instanceId }),
    reveal: (path) => inv('screenshots_reveal', { path })
  },
  on: {
    installProgress: (cb) => sub('installProgress', cb),
    launchState: (cb) => sub('launchState', cb),
    lanWorlds: (cb) => sub('lanWorlds', cb),
    lanRoom: (cb) => sub('lanRoom', cb),
    metrics: (cb) => sub('metrics', cb),
    notification: (cb) => sub('notification', cb),
    updateState: (cb) => sub('updateState', cb),
    accountsChanged: (cb) => sub('accountsChanged', cb),
    instancesChanged: (cb) => sub('instancesChanged', cb)
  }
}

export function installBridge(): void {
  ;(window as unknown as { claudemine: ClaudemineApi }).claudemine = api
}
