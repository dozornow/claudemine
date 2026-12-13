import { BrowserWindow, dialog, ipcMain, shell, app } from 'electron'
import path from 'node:path'
import { CH, EV, type CreateInstanceInput, type ModSearchQuery, type InstallPresetInput } from '../shared/ipc'
import type { AppSettings, GraphicsProfile, LanWorld } from '../shared/types'
import { ensureAll, paths } from './core/paths'
import { getSettings, setSettings, store } from './core/store'
import { authService } from './services/auth'
import { loaderService, listVersions } from './services/versions'
import {
  getActive,
  startInstall,
  pauseInstall,
  resumeInstall,
  cancelInstall
} from './services/installManager'
import { verifyInstance } from './services/installer'
import {
  createInstance,
  duplicateInstance,
  exportInstance,
  getInstance,
  importInstance,
  listInstances,
  removeInstance,
  renameInstance,
  updateInstance
} from './services/instances'
import { launchInstance, killInstance, runningProcesses } from './services/launcher'
import { modrinthService, scanManualMods } from './services/mods'
import { presetService } from './services/presets'
import { lanService } from './services/lan'
import { detectJava, getSystemInfo, getLightMetrics, cleanup, recommend } from './services/system'
import { logsService } from './services/logs'
import { screenshotsService } from './services/screenshots'
import { updaterService } from './services/updater'
import { notify } from './services/notify'
import { broadcast } from './broadcast'

const launchStartedAt = new Map<string, number>()

function winOf(e: Electron.IpcMainInvokeEvent): BrowserWindow | null {
  return BrowserWindow.fromWebContents(e.sender)
}

export function registerIpc(): void {
  ensureAll()

  // ---- App / window ----
  ipcMain.handle(CH.app.info, () => ({
    name: 'CLAUDEMINE',
    version: app.getVersion(),
    electron: process.versions.electron,
    node: process.versions.node,
    chrome: process.versions.chrome,
    platform: process.platform,
    isDev: !app.isPackaged,
    userData: app.getPath('userData')
  }))
  ipcMain.on(CH.app.minimize, (e) => BrowserWindow.fromWebContents(e.sender)?.minimize())
  ipcMain.on(CH.app.maximize, (e) => {
    const w = BrowserWindow.fromWebContents(e.sender)
    if (!w) return
    if (w.isMaximized()) w.unmaximize()
    else w.maximize()
  })
  ipcMain.on(CH.app.close, (e) => BrowserWindow.fromWebContents(e.sender)?.close())
  ipcMain.handle(CH.app.openExternal, async (_e, url: string) => {
    if (/^https?:\/\//i.test(url)) await shell.openExternal(url)
  })
  ipcMain.handle(CH.app.openPath, async (_e, p: string) => {
    await shell.openPath(p)
  })
  ipcMain.handle(CH.app.revealPath, async (_e, p: string) => {
    shell.showItemInFolder(p)
  })
  ipcMain.handle(CH.app.pickDirectory, async (e, title?: string, defaultPath?: string) => {
    const res = await dialog.showOpenDialog(winOf(e)!, {
      title: title ?? 'Выберите папку',
      defaultPath: defaultPath ?? getSettings().installRoot,
      properties: ['openDirectory', 'createDirectory']
    })
    return res.canceled ? null : res.filePaths[0]
  })
  ipcMain.handle(CH.app.pickFile, async (e, filters?: { name: string; extensions: string[] }[]) => {
    const res = await dialog.showOpenDialog(winOf(e)!, {
      properties: ['openFile'],
      filters: filters ?? [{ name: 'Все файлы', extensions: ['*'] }]
    })
    return res.canceled ? null : res.filePaths[0]
  })
  ipcMain.handle(CH.app.saveFile, async (e, defaultName?: string) => {
    const res = await dialog.showSaveDialog(winOf(e)!, { defaultPath: defaultName })
    return res.canceled ? null : res.filePath
  })
  ipcMain.handle(CH.app.checkUpdates, () => updaterService.check())
  ipcMain.handle(CH.app.changelog, () => updaterService.changelog())

  // ---- Settings ----
  ipcMain.handle(CH.settings.get, () => getSettings())
  ipcMain.handle(CH.settings.set, (_e, patch: Partial<AppSettings>) => setSettings(patch))

  // ---- Accounts ----
  ipcMain.handle(CH.accounts.list, () => authService.list())
  ipcMain.handle(CH.accounts.getDefault, () => authService.getDefault())
  ipcMain.handle(CH.accounts.addOffline, (_e, username: string) => {
    const acc = authService.addOffline(username)
    broadcast(EV.accountsChanged, authService.list())
    return acc
  })
  ipcMain.handle(CH.accounts.msStart, () => authService.msStart())
  ipcMain.handle(CH.accounts.msPoll, async (_e, flowId: string) => {
    const acc = await authService.msPoll(flowId)
    if (acc) broadcast(EV.accountsChanged, authService.list())
    return acc
  })
  ipcMain.handle(CH.accounts.msCancel, (_e, flowId: string) => authService.msCancel(flowId))
  ipcMain.handle(CH.accounts.remove, (_e, id: string) => {
    authService.remove(id)
    broadcast(EV.accountsChanged, authService.list())
  })
  ipcMain.handle(CH.accounts.setDefault, (_e, id: string) => {
    authService.setDefault(id)
    broadcast(EV.accountsChanged, authService.list())
  })
  ipcMain.handle(CH.accounts.refresh, async (_e, id: string) => {
    const acc = await authService.refresh(id)
    broadcast(EV.accountsChanged, authService.list())
    return acc
  })

  // ---- Versions ----
  ipcMain.handle(CH.versions.list, () => {
    void store
    return listVersions(getSettings().showSnapshots)
  })
  ipcMain.handle(CH.versions.loaders, (_e, kind, mcVersion: string) =>
    loaderService.listLoaderVersions(kind, mcVersion)
  )

  // ---- Install ----
  ipcMain.handle(CH.install.start, (_e, input: CreateInstanceInput) => startInstall(input))
  ipcMain.handle(CH.install.pause, (_e, taskId: string) => pauseInstall(taskId))
  ipcMain.handle(CH.install.resume, (_e, taskId: string) => resumeInstall(taskId))
  ipcMain.handle(CH.install.cancel, (_e, taskId: string) => cancelInstall(taskId))
  ipcMain.handle(CH.install.active, () => getActive())
  ipcMain.handle(CH.install.verify, async (_e, instanceId: string, repair?: boolean) => {
    const inst = getInstance(instanceId)
    if (!inst) throw new Error('Сборка не найдена')
    return verifyInstance(inst, repair)
  })
  ipcMain.handle(CH.install.repair, async (_e, instanceId: string) => {
    const inst = getInstance(instanceId)
    if (!inst) throw new Error('Сборка не найдена')
    const result = await verifyInstance(inst, true)
    notify({ kind: 'success', title: 'Восстановление', message: `Проверено файлов: ${result.checked}, исправлено: ${result.issues.length}` })
    return result
  })

  // ---- Instances ----
  ipcMain.handle(CH.instances.list, async () => {
    const list = listInstances()
    // merge manually-added mod jars into metadata on demand
    return list
  })
  ipcMain.handle(CH.instances.create, (_e, input: CreateInstanceInput) => createInstance(input))
  ipcMain.handle(CH.instances.update, (_e, id: string, patch) => updateInstance(id, patch))
  ipcMain.handle(CH.instances.remove, async (_e, id: string, deleteFiles: boolean) => {
    await removeInstance(id, deleteFiles)
    broadcast(EV.instancesChanged, listInstances())
  })
  ipcMain.handle(CH.instances.duplicate, async (_e, id: string, name?: string) => {
    const inst = await duplicateInstance(id, name)
    broadcast(EV.instancesChanged, listInstances())
    return inst
  })
  ipcMain.handle(CH.instances.rename, (_e, id: string, name: string) => {
    const inst = renameInstance(id, name)
    broadcast(EV.instancesChanged, listInstances())
    return inst
  })
  ipcMain.handle(CH.instances.export, async (e, id: string, dest?: string) => {
    let target = dest
    if (!target) {
      const res = await dialog.showSaveDialog(winOf(e)!, {
        title: 'Экспорт сборки',
        defaultPath: `${getInstance(id)?.name ?? 'build'}.claudemine.json`,
        filters: [{ name: 'CLAUDEMINE build', extensions: ['json'] }]
      })
      if (res.canceled || !res.filePath) throw new Error('Экспорт отменён')
      target = res.filePath
    }
    return exportInstance(id, target)
  })
  ipcMain.handle(CH.instances.import, async (e, src?: string) => {
    let file = src
    if (!file) {
      const res = await dialog.showOpenDialog(winOf(e)!, {
        title: 'Импорт сборки',
        properties: ['openFile'],
        filters: [{ name: 'CLAUDEMINE build', extensions: ['json'] }]
      })
      if (res.canceled || !res.filePaths[0]) throw new Error('Импорт отменён')
      file = res.filePaths[0]
    }
    const inst = await importInstance(file)
    broadcast(EV.instancesChanged, listInstances())
    return inst
  })
  ipcMain.handle(CH.instances.launch, async (_e, id: string) => {
    const inst = getInstance(id)
    if (!inst) throw new Error('Сборка не найдена')
    if (!inst.installed) throw new Error('Сборка ещё не установлена. Сначала установите игру.')
    const account = authService.getDefault()
    if (!account) throw new Error('Нет аккаунта. Добавьте профиль во вкладке «Профиль».')
    broadcast(EV.launchState, { instanceId: id, status: 'preparing', at: Date.now() })
    launchStartedAt.set(id, Date.now())
    const result = await launchInstance(inst, account, {
      onLog: () => {
        /* logs streamed to file; UI reads via Logs page */
      },
      onExit: (code) => {
        const started = launchStartedAt.get(id) ?? Date.now()
        launchStartedAt.delete(id)
        const current = getInstance(id)
        const playtime = (current?.totalPlaytimeMs ?? 0) + (Date.now() - started)
        updateInstance(id, { totalPlaytimeMs: playtime })
        broadcast(EV.launchState, { instanceId: id, status: code === 0 ? 'exited' : 'crashed', exitCode: code ?? undefined, at: Date.now() })
        if (code !== 0) {
          notify({ kind: 'warning', title: 'Игра завершилась с ошибкой', message: 'Проверьте логи в разделе «Логи» для анализа причины.' })
        }
      }
    })
    updateInstance(id, { lastLaunched: Date.now(), launchCount: (inst.launchCount ?? 0) + 1 })
    broadcast(EV.launchState, { instanceId: id, status: 'running', pid: result.pid, at: Date.now() })
    return result
  })
  ipcMain.handle(CH.instances.running, () => runningProcesses())
  ipcMain.handle(CH.instances.kill, (_e, id: string) => killInstance(id))

  // ---- Mods ----
  ipcMain.handle(CH.mods.search, (_e, q: ModSearchQuery) => modrinthService.search(q))
  ipcMain.handle(CH.mods.project, (_e, id: string) => modrinthService.getAllVersions(id).then((v) => v[0]))
  ipcMain.handle(CH.mods.versions, (_e, projectId: string, mcVersion: string, loader) =>
    modrinthService.getVersions(projectId, mcVersion, loader)
  )
  ipcMain.handle(CH.mods.install, async (_e, input: { instanceId: string; projectId: string; versionId?: string }) => {
    const installed = await modrinthService.install(input.instanceId, input.projectId, input.versionId)
    broadcast(EV.instancesChanged, listInstances())
    notify({ kind: 'success', title: 'Моды установлены', message: installed.join(', ') })
    return installed
  })
  ipcMain.handle(CH.mods.uninstall, async (_e, instanceId: string, modId: string) => {
    await modrinthService.uninstall(instanceId, modId)
    broadcast(EV.instancesChanged, listInstances())
  })
  ipcMain.handle(CH.mods.toggle, async (_e, instanceId: string, modId: string, enabled: boolean) => {
    await modrinthService.toggle(instanceId, modId, enabled)
    broadcast(EV.instancesChanged, listInstances())
  })
  ipcMain.handle(CH.mods.conflicts, async (_e, instanceId: string) => {
    const inst = getInstance(instanceId)
    if (inst) {
      const manual = await scanManualMods(inst)
      if (manual.length) {
        updateInstance(instanceId, { mods: [...inst.mods, ...manual] })
      }
    }
    return modrinthService.conflicts(instanceId)
  })
  ipcMain.handle(CH.mods.presets, () => presetService.list())
  ipcMain.handle(CH.mods.installPreset, async (_e, input: InstallPresetInput) => {
    const result = await presetService.install(input.instanceId, input.preset, input.acceptedProjects)
    broadcast(EV.instancesChanged, listInstances())
    notify({
      kind: 'success',
      title: 'Сборка применена',
      message: `Установлено: ${result.installed.length}. Пропущено: ${result.skipped.length}.`
    })
    return result
  })

  // ---- LAN ----
  lanService.on('worlds', (w: LanWorld[]) => broadcast(EV.lanWorlds, w))
  lanService.on('room', (r) => broadcast(EV.lanRoom, r))
  ipcMain.handle(CH.lan.scanStart, () => lanService.startScan())
  ipcMain.handle(CH.lan.scanStop, () => lanService.stopScan())
  ipcMain.handle(CH.lan.detect, () => lanService.listWorlds())
  ipcMain.handle(CH.lan.host, async (_e, world: LanWorld, mcVersion?: string) => {
    const account = authService.getDefault()
    return lanService.host(world, mcVersion, account?.username ?? 'Хост')
  })
  ipcMain.handle(CH.lan.join, (_e, code: string, mcVersion?: string) => lanService.join(code, mcVersion))
  ipcMain.handle(CH.lan.leave, () => lanService.leave())
  ipcMain.handle(CH.lan.getRoom, () => lanService.getRoom())

  // ---- System / optimizer ----
  ipcMain.handle(CH.system.info, () => getSystemInfo(true))
  ipcMain.handle(CH.system.metrics, () => getLightMetrics() ?? getSystemInfo(false))
  ipcMain.handle(CH.system.java, () => detectJava(true))
  ipcMain.handle(CH.system.recommend, async (_e, profile: GraphicsProfile) => {
    const info = await getSystemInfo(false)
    return recommend(profile, info.memory.totalMb, info.cpu.threads)
  })
  ipcMain.handle(CH.system.cleanup, (_e, targets) => cleanup(targets))

  // ---- Logs ----
  ipcMain.handle(CH.logs.list, (_e, instanceId?: string) => logsService.list(instanceId))
  ipcMain.handle(CH.logs.read, (_e, file: string, tail?: number) => logsService.read(file, tail))
  ipcMain.handle(CH.logs.analyze, (_e, file: string) => logsService.analyze(file))
  ipcMain.handle(CH.logs.clear, () => logsService.clear())

  // ---- Screenshots ----
  ipcMain.handle(CH.screenshots.list, (_e, instanceId?: string) => screenshotsService.list(instanceId))
  ipcMain.handle(CH.screenshots.openFolder, (_e, instanceId?: string) => screenshotsService.openFolder(instanceId))
  ipcMain.handle(CH.screenshots.reveal, (_e, file: string) => screenshotsService.reveal(file))

  // ---- Live metrics ticker ----
  setInterval(() => {
    const metrics = getLightMetrics()
    if (metrics) broadcast(EV.metrics, metrics)
  }, 3000)

  // Mark changelog seen on boot
  updaterService.markSeen(app.getVersion())
  void path
}
