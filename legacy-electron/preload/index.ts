import { contextBridge, ipcRenderer } from 'electron'
import { CH, EV, type ClaudemineApi } from '../shared/ipc'

function subscribe<T>(channel: string, cb: (payload: T) => void): () => void {
  const listener = (_e: Electron.IpcRendererEvent, payload: T): void => cb(payload)
  ipcRenderer.on(channel, listener)
  return () => ipcRenderer.removeListener(channel, listener)
}

const invoke = <T>(channel: string, ...args: unknown[]): Promise<T> =>
  ipcRenderer.invoke(channel, ...args) as Promise<T>

const api: ClaudemineApi = {
  app: {
    info: () => invoke(CH.app.info),
    minimize: () => ipcRenderer.send(CH.app.minimize),
    maximize: () => ipcRenderer.send(CH.app.maximize),
    close: () => ipcRenderer.send(CH.app.close),
    openExternal: (url) => invoke(CH.app.openExternal, url),
    openPath: (p) => invoke(CH.app.openPath, p),
    revealPath: (p) => invoke(CH.app.revealPath, p),
    pickDirectory: (title, defaultPath) => invoke(CH.app.pickDirectory, title, defaultPath),
    pickFile: (filters) => invoke(CH.app.pickFile, filters),
    saveFile: (defaultName) => invoke(CH.app.saveFile, defaultName),
    checkUpdates: () => invoke(CH.app.checkUpdates),
    changelog: () => invoke(CH.app.changelog)
  },
  settings: {
    get: () => invoke(CH.settings.get),
    set: (patch) => invoke(CH.settings.set, patch)
  },
  accounts: {
    list: () => invoke(CH.accounts.list),
    getDefault: () => invoke(CH.accounts.getDefault),
    addOffline: (username) => invoke(CH.accounts.addOffline, username),
    msStart: () => invoke(CH.accounts.msStart),
    msPoll: (flowId) => invoke(CH.accounts.msPoll, flowId),
    msCancel: (flowId) => invoke(CH.accounts.msCancel, flowId),
    remove: (id) => invoke(CH.accounts.remove, id),
    setDefault: (id) => invoke(CH.accounts.setDefault, id),
    refresh: (id) => invoke(CH.accounts.refresh, id)
  },
  versions: {
    list: () => invoke(CH.versions.list),
    loaders: (kind, mcVersion) => invoke(CH.versions.loaders, kind, mcVersion)
  },
  install: {
    start: (input) => invoke(CH.install.start, input),
    pause: (taskId) => invoke(CH.install.pause, taskId),
    resume: (taskId) => invoke(CH.install.resume, taskId),
    cancel: (taskId) => invoke(CH.install.cancel, taskId),
    verify: (instanceId, repair) => invoke(CH.install.verify, instanceId, repair),
    repair: (instanceId) => invoke(CH.install.repair, instanceId),
    active: () => invoke(CH.install.active)
  },
  instances: {
    list: () => invoke(CH.instances.list),
    create: (input) => invoke(CH.instances.create, input),
    update: (id, patch) => invoke(CH.instances.update, id, patch),
    remove: (id) => invoke(CH.instances.remove, id, true),
    duplicate: (id, name) => invoke(CH.instances.duplicate, id, name),
    rename: (id, name) => invoke(CH.instances.rename, id, name),
    export: (id, dest) => invoke(CH.instances.export, id, dest),
    import: (src) => invoke(CH.instances.import, src),
    launch: (id) => invoke(CH.instances.launch, id),
    running: () => invoke(CH.instances.running),
    kill: (id) => invoke(CH.instances.kill, id)
  },
  mods: {
    search: (q) => invoke(CH.mods.search, q),
    project: (id, source) => invoke(CH.mods.project, id, source),
    versions: (projectId, mcVersion, loader) => invoke(CH.mods.versions, projectId, mcVersion, loader),
    install: (input) => invoke(CH.mods.install, input),
    uninstall: (instanceId, modId) => invoke(CH.mods.uninstall, instanceId, modId),
    toggle: (instanceId, modId, enabled) => invoke(CH.mods.toggle, instanceId, modId, enabled),
    conflicts: (instanceId) => invoke(CH.mods.conflicts, instanceId),
    presets: () => invoke(CH.mods.presets),
    installPreset: (input) => invoke(CH.mods.installPreset, input)
  },
  lan: {
    scanStart: () => invoke(CH.lan.scanStart),
    scanStop: () => invoke(CH.lan.scanStop),
    detect: () => invoke(CH.lan.detect),
    host: (world, mcVersion) => invoke(CH.lan.host, world, mcVersion),
    join: (code, mcVersion) => invoke(CH.lan.join, code, mcVersion),
    leave: () => invoke(CH.lan.leave),
    getRoom: () => invoke(CH.lan.getRoom)
  },
  system: {
    info: () => invoke(CH.system.info),
    metrics: () => invoke(CH.system.metrics),
    java: () => invoke(CH.system.java),
    recommend: (profile) => invoke(CH.system.recommend, profile),
    cleanup: (targets) => invoke(CH.system.cleanup, targets)
  },
  logs: {
    list: (instanceId) => invoke(CH.logs.list, instanceId),
    read: (p, tail) => invoke(CH.logs.read, p, tail),
    analyze: (p) => invoke(CH.logs.analyze, p),
    clear: () => invoke(CH.logs.clear)
  },
  screenshots: {
    list: (instanceId) => invoke(CH.screenshots.list, instanceId),
    openFolder: (instanceId) => invoke(CH.screenshots.openFolder, instanceId),
    reveal: (p) => invoke(CH.screenshots.reveal, p)
  },
  on: {
    installProgress: (cb) => subscribe(EV.installProgress, cb),
    launchState: (cb) => subscribe(EV.launchState, cb),
    lanWorlds: (cb) => subscribe(EV.lanWorlds, cb),
    lanRoom: (cb) => subscribe(EV.lanRoom, cb),
    metrics: (cb) => subscribe(EV.metrics, cb),
    notification: (cb) => subscribe(EV.notification, cb),
    updateState: (cb) => subscribe(EV.updateState, cb),
    accountsChanged: (cb) => subscribe(EV.accountsChanged, cb),
    instancesChanged: (cb) => subscribe(EV.instancesChanged, cb)
  }
}

if (process.contextIsolated) {
  contextBridge.exposeInMainWorld('claudemine', api)
} else {
  // @ts-ignore fallback
  window.claudemine = api
}
