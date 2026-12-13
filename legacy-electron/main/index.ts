import { app, BrowserWindow, shell, protocol, net } from 'electron'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { registerIpc } from './ipc'
import { ensureAll, paths } from './core/paths'
import { store } from './core/store'

protocol.registerSchemesAsPrivileged([
  { scheme: 'cmfile', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, bypassCSP: false } }
])

function resolveMediaPath(url: string): string | null {
  try {
    let p = decodeURIComponent(new URL(url).pathname)
    if (/^\/[A-Za-z]:/.test(p)) p = p.slice(1)
    return p
  } catch {
    return null
  }
}

const gotLock = app.requestSingleInstanceLock()
if (!gotLock) {
  app.quit()
}

let mainWindow: BrowserWindow | null = null

function createWindow(): void {
  mainWindow = new BrowserWindow({
    width: 1320,
    height: 860,
    minWidth: 1040,
    minHeight: 700,
    show: false,
    frame: false,
    titleBarStyle: 'hidden',
    backgroundColor: '#0f0e13',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, '../preload/index.mjs'),
      sandbox: false,
      contextIsolation: true,
      nodeIntegration: false,
      webSecurity: true
    }
  })

  mainWindow.on('ready-to-show', () => mainWindow?.show())

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) shell.openExternal(url)
    return { action: 'deny' }
  })

  const devUrl = process.env['ELECTRON_RENDERER_URL']
  if (devUrl) {
    mainWindow.loadURL(devUrl)
  } else {
    mainWindow.loadFile(path.join(__dirname, '../renderer/index.html'))
  }

  if (process.env['CLAUDEMINE_SMOKE']) {
    mainWindow.webContents.once('did-finish-load', async () => {
      const res = await mainWindow!.webContents
        .executeJavaScript(
          `(async () => {
            try {
              const info = await window.claudemine.app.info()
              const settings = await window.claudemine.settings.get()
              const versions = await window.claudemine.versions.list()
              const presets = await window.claudemine.mods.presets()
              const search = await window.claudemine.mods.search({ query: 'sodium', mcVersion: '1.20.1', loader: 'fabric', limit: 3 })
              const sys = await window.claudemine.system.info()
              const logs = await window.claudemine.logs.list()
              const shots = await window.claudemine.screenshots.list()
              const fabric = await window.claudemine.versions.loaders('fabric', '1.20.1')
              const sodiumVersions = await window.claudemine.mods.versions('sodium', '1.20.1', 'fabric')
              const rec = await window.claudemine.system.recommend('balanced')
              await window.claudemine.lan.scanStart()
              const detected = await window.claudemine.lan.detect()
              await window.claudemine.lan.scanStop()
              return {
                api: typeof window.claudemine,
                nav: document.querySelectorAll('nav a').length,
                rootChildren: document.getElementById('root').children.length,
                app: info.name + ' ' + info.version,
                theme: settings.theme,
                versions: versions.length,
                presets: presets.length,
                searchHits: search.length,
                firstHit: search[0] ? search[0].name : null,
                cpu: sys.cpu.model,
                threads: sys.cpu.threads,
                gpu: sys.gpu[0] ? sys.gpu[0].model : null,
                javaCount: sys.java.detected.length,
                javaMajors: sys.java.detected.map((j) => j.major).join(','),
                disks: sys.disks.length,
                logs: logs.length,
                screenshots: shots.length,
                fabricLoaders: fabric.length,
                sodiumVersions: sodiumVersions.length,
                sodiumLatest: sodiumVersions[0] ? sodiumVersions[0].versionNumber : null,
                recRam: rec.ramMb,
                recRender: rec.renderDistance,
                lanScanning: Array.isArray(detected)
              }
            } catch (e) { return { error: String(e && e.message ? e.message : e) } }
          })()`
        )
        .catch((e) => ({ error: String(e) }))
      const navRes = await mainWindow!.webContents
        .executeJavaScript(
          `(async () => {
            const errs = []
            window.addEventListener('error', (e) => errs.push('err: ' + e.message))
            window.addEventListener('unhandledrejection', (e) => errs.push('reject: ' + (e.reason && e.reason.message || e.reason)))
            const routes = ['/dashboard','/install','/builds','/mods','/lan','/optimizer','/logs','/screenshots','/profile','/settings']
            const counts = {}
            for (const r of routes) {
              location.hash = '#' + r
              await new Promise((res) => setTimeout(res, 700))
              counts[r] = document.querySelectorAll('main *').length
            }
            return { counts, errors: errs }
          })()`
        )
        .catch((e) => ({ error: String(e) }))
      console.log('SMOKE_RESULT ' + JSON.stringify(res))
      console.log('NAV_RESULT ' + JSON.stringify(navRes))
      setTimeout(() => app.quit(), 300)
    })
  }
}

app.whenReady().then(() => {
  ensureAll()

  // Serve local media (screenshots) to the renderer under a restricted scheme.
  protocol.handle('cmfile', (request) => {
    const filePath = resolveMediaPath(request.url)
    if (!filePath) return new Response('Bad request', { status: 400 })
    return net.fetch(pathToFileURL(filePath).toString())
  })

  registerIpc()
  createWindow()

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('second-instance', () => {
  if (mainWindow) {
    if (mainWindow.isMinimized()) mainWindow.restore()
    mainWindow.focus()
  }
})

app.on('window-all-closed', () => {
  store.saveNow()
  if (process.platform !== 'darwin') app.quit()
})

app.on('before-quit', () => {
  store.saveNow()
})

void paths
